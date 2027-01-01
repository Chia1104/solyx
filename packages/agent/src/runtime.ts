import { SessionBusyError, defineAgent } from "@chia1104/motoko-core";
import type {
  HistoryEntry,
  Image,
  ModelRef,
  SessionInfo,
  Spent,
  ToolDefinition,
} from "@chia1104/motoko-core";
import { createPiRuntime } from "@chia1104/motoko-pi";
import type {
  AppExtension,
  InstanceReport,
  MotokoHost,
  PiInstance,
} from "@chia1104/motoko-pi";
import { applyEvent, emptySessionView } from "@chia1104/motoko-wire";
import type {
  MotokoEvent,
  MotokoSessionView,
  QueuedInput,
} from "@chia1104/motoko-wire";
import { clampThinkingLevel } from "@earendil-works/pi-ai";
import type { Api, Model, Models } from "@earendil-works/pi-ai";
import { defineExtension } from "@earendil-works/pi-durable";
import type {
  HarnessOptions,
  HarnessSettings,
} from "@earendil-works/pi-durable";
import { imageLimits } from "@earendil-works/pi-durable/tools";
import type { ImageProcessor } from "@earendil-works/pi-durable/tools";
import * as z from "zod";

import { ASKING_TIERS, GUARDED_TIERS, autoApproveBy } from "./approval.ts";
import type { AutoChecks } from "./approval.ts";
import {
  AttachmentKind,
  MAX_TEXT_ATTACHMENT_BYTES,
  messageDetailsSchema,
} from "./attachment.ts";
import type { MessageDetails, ReadAttachment } from "./attachment.ts";
import { agentModelRefSchema, agentThinkingSchema } from "./providers.ts";
import type {
  AgentModelPick,
  AgentModelRef,
  AgentThinking,
} from "./providers.ts";
import { runHooks } from "./run-hooks.ts";
import { createTitles } from "./title.ts";
import { attachmentsText } from "./transcript.ts";
import type { MessageAttachment } from "./transcript.ts";
import { ApprovalMode } from "./wire.ts";
import type {
  AgentSession,
  AgentSessionSetup,
  SessionSchedule,
  TakenBackMessage,
} from "./wire.ts";

/** The model the user configured, which pi-ai authenticates through the host's credentials. */
export interface AgentModelChoice {
  model: Model<Api>;
  thinking: AgentThinking;
}

export interface AgentRuntimeOptions {
  /** Where conversations persist, as `@solyx/db/agent` opens them. */
  host: MotokoHost;
  models: Models;
  /**
   * The model a run uses: the conversation's `pick`, or the user's default where it has none.
   * Rejects with a message the user can act on while that model or its key is not set up.
   */
  model(pick: AgentModelPick): Promise<AgentModelChoice>;
  /** The agent's own tools. */
  tools?: readonly ToolDefinition[];
  /** Names those of `tools` a run that starts now goes without, as what they need is not set up. */
  withheld?: () => Promise<readonly string[]>;
  /** Which guarded calls run unasked in a conversation set to auto, by their tools' names. */
  autoChecks?: AutoChecks;
  /**
   * The host's pi-durable extensions, built as the agent opens and again before each run, so runs
   * see the servers, policies and switches of the moment. Each says the `ToolTier` of its tools.
   */
  extensions(): Promise<readonly AppExtension[]>;
  /** Where a conversation's shell commands run; without it no tool has an environment. */
  env?: HarnessOptions["env"];
  /**
   * Every event of every conversation once it is stored, whoever started what it tells of, and none
   * of the sessions its sub-agents work in. It tells nothing again, so what a conversation was
   * doing before is its `status`, and the end of a run that deleting its conversation stopped may
   * go untold.
   */
  onEvent?: (sessionId: string, event: MotokoEvent) => void;
  /** What went wrong without failing a call of the app's, such as a task that threw. */
  onReport?: (report: InstanceReport) => void;
  settings?: HarnessSettings;
  /** Scales and re-encodes the images a message carries to fit its model; without it, none rides. */
  images?: ImageProcessor;
  /**
   * Has a model name each conversation once a run of it has answered, a short request of its own:
   * the model this names, or the conversation's own where it names none. Without it a
   * conversation keeps its first message's first line.
   */
  names?: () => AgentModelRef | null;
  /** The model named a conversation, which no event of its own tells. */
  onNamed?: (sessionId: string) => void;
}

/**
 * A file a message carries, where the host keeps it in the conversation's folder. A PDF comes as
 * the text the host read of it, with how many pages it has.
 */
export type AgentAttachment = Exclude<
  ReadAttachment,
  { kind: typeof AttachmentKind.Pdf }
> & {
  /** Where the conversation's folder keeps its text; an image's one copy rides in its message. */
  path?: string;
  pages?: number;
};

export interface AgentTurn {
  text: string;
  /** The app's context for the model, from `formatContext`. */
  context: string;
  /**
   * Whether its run asks before every call that can ask, whatever the conversation's mode;
   * otherwise it asks as the mode says.
   */
  asksEveryCall?: boolean;
  attachments?: readonly AgentAttachment[];
}

/** What a run does at most before it is made to answer with what it has. */
export interface RunBounds {
  maxToolCalls?: number;
  /** In US dollars, at the prices its model lists; what its sub-agents spend counts too. */
  maxRunCost?: number;
}

/** A conversation the app kept before it ran on Motoko, as `importConversations` takes it. */
export interface ImportedConversation {
  /** Its id where it was kept before. */
  id: string;
  createdAt: number;
  updatedAt: number;
  /** The name the model gave it; one it never named goes by `firstMessage`. */
  title?: string;
  firstMessage?: string;
  setup: AgentSessionSetup;
  schedule: SessionSchedule | null;
  /** The tool rounds a run of it takes at most, which its scheduled task set. */
  maxTurns?: number;
  history: HistoryEntry[];
  ownUsage: Spent;
}

/** What the runtime keeps of a conversation in its session's metadata. */
const sessionMetadataSchema = z.object({
  approvalMode: z.enum(ApprovalMode).catch(ApprovalMode.Ask),
  /** The model the user picked for it; `null` follows the default. */
  model: agentModelRefSchema.nullable().catch(null),
  thinking: agentThinkingSchema.nullable().catch(null),
  /** The scheduled task that started it, which only the host sets as it makes it. */
  schedule: z
    .object({ id: z.string(), name: z.string() })
    .nullable()
    .catch(null),
  /** The model named it; until then it goes by its first message's first line. */
  named: z.boolean().catch(false),
});

type SessionMetadata = z.infer<typeof sessionMetadataSchema>;

const metadataOf = (info: Pick<SessionInfo, "metadata">): SessionMetadata =>
  sessionMetadataSchema.parse(info.metadata ?? {});

/** The app's one instance of the agent, whose sessions are the conversations. */
const INSTANCE = "desktop";

// pi-durable's defaults start a summary 32K tokens before the window's reserve, which the prompt and
// tools (about 26K) are past on their own in a window this small, so each message or two would start
// one. Here it waits for the reserve and keeps less, which leaves the conversation room to go on.
const SMALL_WINDOW = 65_536;

const SMALL_WINDOW_COMPACTION = { keepRecentTokens: 8000, backgroundTokens: 0 };

// A model request needs one; every run configures the conversation's own before it starts.
const PLACEHOLDER_MODEL: ModelRef = {
  provider: "anthropic",
  modelId: "claude-fable-5-1",
};

// The rounds a run that reached a bound has to answer in, being told so at each call past it.
const ANSWERING_TURNS = 3;

/** Every round within the bound makes a call, so only a run that calls on past it is ended. */
const turnsFor = (maxToolCalls: number) => maxToolCalls + ANSWERING_TURNS;

const BUSY = "The agent is still answering in this conversation";

const encoder = new TextEncoder();

/** Text short enough to carry inside its message, or else how long it is, for `read_attachment`. */
const carriedText = (text: string) =>
  encoder.encode(text).byteLength <= MAX_TEXT_ATTACHMENT_BYTES
    ? { text }
    : { characters: text.length };

/** What the model reads after a message's own text, each part under a tag that says what it is. */
const messageContext = (parts: Readonly<Record<string, string>>) =>
  Object.entries(parts)
    .filter(([, text]) => text !== "")
    .map(([tag, text]) => `<${tag}>\n${text}\n</${tag}>`)
    .join("\n");

const takenBack = ({
  submissionId,
  text,
  details,
}: QueuedInput): TakenBackMessage => ({
  submissionId,
  text,
  attachments: messageDetailsSchema.safeParse(details).data?.attachments ?? [],
});

/**
 * An extension whose tools are the model's alone unless they name their callers, so a script
 * reaches only the tools that name scripts.
 */
const modelOnly = (entry: AppExtension): AppExtension => ({
  ...entry,
  extension: {
    ...entry.extension,
    ...(entry.extension.tools && {
      tools: entry.extension.tools.map((tool) => ({
        ...tool,
        callers: tool.callers ?? ["model"],
      })),
    }),
  },
});

const sessionOf = (info: SessionInfo): AgentSession => {
  const { approvalMode, model, thinking, schedule } = metadataOf(info);

  return {
    id: info.id,
    title: info.title ?? "",
    status: info.status,
    createdAt: info.createdAt,
    updatedAt: info.updatedAt,
    approvalMode,
    model,
    thinking,
    schedule,
  };
};

/** A conversation on the user's default model that asks before every call that must ask. */
const DEFAULT_SETUP: AgentSessionSetup = {
  model: null,
  thinking: null,
  approvalMode: ApprovalMode.Ask,
};

/** A conversation set to bypass lets every call run; the others ask as the agent's policy says. */
const ruleOf = (mode: ApprovalMode) =>
  mode === ApprovalMode.Bypass ? [] : null;

/**
 * The agent's conversations on Motoko: one instance of the agent whose sessions are the
 * conversations, its tools the host's. A conversation's approval mode, model pick, schedule and
 * whether the model named it are kept in its session's metadata.
 */
export function createAgentRuntime(options: AgentRuntimeOptions) {
  const solyx = defineAgent({
    kind: "solyx",
    instructions: "",
    tools: options.tools ?? [],
    policy: { requiresApproval: GUARDED_TIERS },
    // Which tools ask is the user's to change, so a run may add a tier no tool has at the moment.
    tiers: ASKING_TIERS,
  });

  // Each conversation's metadata, read once at start and kept as this runtime changes it. A session
  // it does not hold is one a sub-agent works in.
  const metadata = new Map<string, SessionMetadata>();

  const titles = createTitles({
    models: options.models,
    unnamed: (sessionId) => metadata.get(sessionId)?.named === false,
    view,
    // The host refuses a model it cannot run, whether picked for names or for the conversation.
    async model(sessionId) {
      const picked = options.names?.() ?? null;

      const pick = picked
        ? { model: picked, thinking: null }
        : metadataOf(await instance.session(sessionId).settings());

      return (await options.model(pick)).model;
    },
    async name(sessionId, title) {
      await instance.session(sessionId).rename(title);
      await changeMetadata(sessionId, { named: true });
      options.onNamed?.(sessionId);
    },
  });

  // pi-durable reads its settings many times a commit, so what they hold is worked out as a run
  // starts and only handed over at each read.
  let settings: HarnessSettings = { ...options.settings };

  /** Leaves room in every small window among the models of the moment. */
  function fitSmallWindows() {
    settings = {
      ...options.settings,
      compaction: {
        ...options.settings?.compaction,
        modelOverrides: Object.fromEntries(
          options.models
            .getModels()
            .filter(({ contextWindow }) => contextWindow <= SMALL_WINDOW)
            .map(({ provider, id }) => [
              `${provider}/${id}`,
              SMALL_WINDOW_COMPACTION,
            ])
        ),
      },
    };
  }

  const runEnds = defineExtension({
    name: "solyx-run-ends",
    hooks: [
      runHooks({
        answeringTurns: ANSWERING_TURNS,
        async prepareNext(sessionId) {
          // While the pick cannot run, a message waiting behind the run goes on what this one did.
          const next = await resolved(sessionId).catch(() => null);

          if (next) await instance.session(sessionId).configure(next.change);
        },
        async endBy(sessionId, maxTurns) {
          const session = instance.session(sessionId);

          // Only a conversation with a cost limit has its own bound put back for its next run.
          if ((await session.settings()).maxRunCost !== undefined) {
            await session.configure({ maxTurns });
          }
        },
      }),
    ],
  });

  const runtime = createPiRuntime({
    agents: [solyx],
    host: options.host,
    models: options.models,
    ports: {},
    defaultModel: PLACEHOLDER_MODEL,
    settings: () => settings,
    onReport: options.onReport,
    onEvent({ sessionId, event }) {
      if (!metadata.has(sessionId)) return;

      options.onEvent?.(sessionId, event);

      if (
        options.names &&
        event.type === "run:end" &&
        event.reason === "done"
      ) {
        void titles.answered(sessionId);
      }
    },
    autoApprove: autoApproveBy(options.autoChecks ?? {}),
    ...(options.env && { envFor: () => options.env! }),
    extensionsFor: async () => [
      ...(await options.extensions()).map(modelOnly),
      { extension: runEnds },
    ],
  });

  const instance: PiInstance = runtime.get(solyx, INSTANCE);

  // Metadata changes of one conversation, one after another, since each writes the whole object.
  const changes = new Map<string, Promise<unknown>>();

  function changeMetadata(
    sessionId: string,
    change: Partial<SessionMetadata>,
    configure: { requiresApproval?: string[] | null } = {}
  ) {
    const next = (changes.get(sessionId) ?? Promise.resolve())
      .catch(() => undefined)
      .then(async () => {
        const session = instance.session(sessionId);
        const current = metadataOf(await session.settings());
        const changed = { ...current, ...change };

        await session.configure({ ...configure, metadata: changed });
        metadata.set(sessionId, changed);
      });

    changes.set(sessionId, next);

    return next;
  }

  /** The conversation as its newest commit leaves it, a run going on in it included. */
  async function view(sessionId: string): Promise<MotokoSessionView> {
    let folded = emptySessionView();

    for await (const { event } of instance
      .session(sessionId)
      .events({ live: false })) {
      folded = applyEvent(folded, event);
    }

    return folded;
  }

  /** Lists the conversations, keeping what each one's metadata says. */
  async function listed(): Promise<SessionInfo[]> {
    const sessions = await instance.listSessions();

    for (const session of sessions) {
      metadata.set(session.id, metadataOf(session));
    }

    return sessions;
  }

  const isIdle = async (sessionId: string) =>
    (await instance.session(sessionId).info()).status === "idle";

  /** The model the run going on asks, or `undefined` once its provider no longer lists it. */
  async function runningModel(sessionId: string) {
    const { model } = await instance.session(sessionId).settings();

    return options.models.getModel(model.provider, model.modelId);
  }

  /**
   * A message's files as the model takes them. An image is refused for a model that reads none,
   * rather than handed it as a placeholder the user would take for the image.
   */
  async function messageAttachments(
    attachments: readonly AgentAttachment[],
    model: Model<Api>
  ): Promise<MessageAttachment[]> {
    const images = attachments.filter(
      (attachment) => attachment.kind === AttachmentKind.Image
    ).length;

    if (images > 0 && !model.input.includes("image")) {
      throw new Error(
        `${model.name} cannot read images, so pick a model that can before attaching one`
      );
    }

    const most = model.inputLimits?.images?.maxPerMessage;

    if (most !== undefined && images > most) {
      throw new Error(`${model.name} reads at most ${most} images a message`);
    }

    const limits = imageLimits(model);
    const carried: MessageAttachment[] = [];

    // One image at a time, since each decodes every pixel it holds before it is scaled.
    for (const attachment of attachments) {
      const { name, path, mimeType, size } = attachment;

      if (attachment.kind === AttachmentKind.Text) {
        carried.push({
          kind: attachment.kind,
          name,
          path,
          mimeType,
          size,
          pages: attachment.pages,
          ...carriedText(attachment.text),
        });

        continue;
      }

      const prepared = await options.images?.prepare(
        attachment.data,
        mimeType,
        limits
      );

      if (!prepared) {
        throw new Error(`${attachment.name} could not be read as an image`);
      }

      carried.push({
        kind: attachment.kind,
        name,
        mimeType,
        size,
        image: {
          type: "image",
          data: prepared.data,
          mimeType: prepared.mimeType,
        },
      });
    }

    return carried;
  }

  /**
   * The conversation's own model pick or the default, as the host resolves it now, with the change
   * that puts it on the conversation, without the tools withheld and with its own bound on rounds.
   */
  async function resolved(sessionId: string) {
    const kept = await instance.session(sessionId).settings();
    const { model, thinking } = await options.model(metadataOf(kept));
    const withheld = (await options.withheld?.()) ?? [];

    return {
      model,
      change: {
        tools: withheld.length > 0 ? { remove: withheld } : null,
        model: { provider: model.provider, modelId: model.id },
        thinkingLevel: clampThinkingLevel(model, thinking),
        // A run that reached its cost limit ended on a tighter bound than the conversation's.
        ...(kept.maxRunCost !== undefined && {
          maxTurns:
            kept.maxToolCalls === undefined
              ? null
              : turnsFor(kept.maxToolCalls),
        }),
      },
    };
  }

  /** What the conversation's next run goes on, with the host's tools of the moment. */
  async function nextRun(sessionId: string) {
    // Servers, policies and switches, as a run that starts now sees them.
    await instance.refreshExtensions();

    const next = await resolved(sessionId);

    fitSmallWindows();

    return next;
  }

  /**
   * A message's files, as the model that will read them takes them, and whether the message joins
   * the run going on. Scaling images takes a while, so a run that ended meanwhile is not joined.
   */
  async function placed(
    sessionId: string,
    attachments: readonly AgentAttachment[],
    next: Model<Api>
  ) {
    if (!(await isIdle(sessionId))) {
      const carried = await messageAttachments(
        attachments,
        (await runningModel(sessionId)) ?? next
      );

      if (!(await isIdle(sessionId))) {
        return { joins: true, attachments: carried };
      }
    }

    return {
      joins: false,
      attachments: await messageAttachments(attachments, next),
    };
  }

  return {
    /**
     * Opens the agent, which carries on every run the app's exit cut off, and reads every
     * conversation's metadata. Runs once, as the app starts; until then nothing runs.
     */
    async resume() {
      fitSmallWindows();
      await listed();
    },

    /** Builds the host's tools again, so the next request offers those of the moment. */
    refreshTools: () => instance.refreshExtensions(),

    /** Most recently active first. */
    async sessions(): Promise<AgentSession[]> {
      const sessions = (await listed()).map(sessionOf);

      return sessions.sort(
        (a, b) => b.updatedAt - a.updatedAt || Number(b.id) - Number(a.id)
      );
    },

    /** One conversation as `sessions` lists it; rejects for one the agent does not hold. */
    session: async (sessionId: string): Promise<AgentSession> =>
      sessionOf(await instance.session(sessionId).info()),

    /**
     * Starts a conversation on what was picked for it. `schedule` names the scheduled task that
     * starts it, and `bounds` what a run of it does at most, both of which only the host can say.
     */
    async create(
      setup = DEFAULT_SETUP,
      schedule: SessionSchedule | null = null,
      { maxToolCalls, maxRunCost }: RunBounds = {}
    ): Promise<AgentSession> {
      const kept: SessionMetadata = { ...setup, schedule, named: false };

      const rule = ruleOf(setup.approvalMode);

      const info = await instance.createSession({
        metadata: kept,
        ...(maxToolCalls !== undefined && {
          maxToolCalls,
          maxTurns: turnsFor(maxToolCalls),
        }),
        ...(maxRunCost !== undefined && { maxRunCost }),
        ...(rule && { requiresApproval: rule }),
      });

      metadata.set(info.id, kept);

      return sessionOf(info);
    },

    view,

    /**
     * Makes each conversation a session of the instance and answers its session's id by its id in
     * `conversations`. The instance must hold no session of its own yet; importing the same
     * conversations again answers the ids the first import gave.
     */
    async importConversations(
      conversations: readonly ImportedConversation[]
    ): Promise<Readonly<Record<string, string>>> {
      const { sessionIds } = await instance.import({
        format: "motoko.instance",
        version: 1,
        scope: { kind: solyx.kind, name: INSTANCE },
        exportedAt: Date.now(),
        sessions: conversations.map((conversation) => {
          const kept: SessionMetadata = {
            ...conversation.setup,
            schedule: conversation.schedule,
            named: conversation.title !== undefined,
          };

          const rule = ruleOf(conversation.setup.approvalMode);

          return {
            id: conversation.id,
            createdAt: conversation.createdAt,
            updatedAt: conversation.updatedAt,
            ...(conversation.title !== undefined && {
              title: conversation.title,
            }),
            ...(conversation.firstMessage !== undefined && {
              firstMessage: conversation.firstMessage,
            }),
            metadata: kept,
            settings: {
              model: PLACEHOLDER_MODEL,
              ...(conversation.maxTurns !== undefined && {
                maxTurns: conversation.maxTurns,
              }),
              ...(rule && { requiresApproval: rule }),
            },
            history: conversation.history,
            submissions: [],
            ownUsage: conversation.ownUsage,
          };
        }),
      });

      return sessionIds;
    },

    /** Sets what the conversation runs on from its next run: a model of its own, or the default. */
    async setModel(sessionId: string, { model, thinking }: AgentModelPick) {
      await changeMetadata(sessionId, { model, thinking });
    },

    /** Sets how the conversation's calls that must ask get past the gate, from its next call on. */
    async setApprovalMode(sessionId: string, mode: ApprovalMode) {
      await changeMetadata(
        sessionId,
        { approvalMode: mode },
        { requiresApproval: ruleOf(mode) }
      );
    },

    /** The conversation's events from `from`, or from its start, then as they happen. */
    events: (sessionId: string, from?: string, signal?: AbortSignal) =>
      instance.session(sessionId).events({
        ...(from !== undefined && { from }),
        ...(signal && { signal }),
      }),

    /**
     * Admits a message, which starts a run, or joins the one going on once its calls under way
     * end, and answers the id `withdraw` takes it back by until then. Rejects without admitting it
     * while the model is not set up.
     */
    async send(sessionId: string, turn: AgentTurn): Promise<string> {
      const { model, change } = await nextRun(sessionId);

      const { joins, attachments } = await placed(
        sessionId,
        turn.attachments ?? [],
        model
      );

      const details: MessageDetails = {
        attachments: attachments.map(({ name, mimeType, size, path }) => ({
          name,
          mimeType,
          size,
          ...(path !== undefined && { path }),
        })),
      };

      const images: Image[] = attachments.flatMap((attachment) =>
        attachment.kind === AttachmentKind.Image
          ? [
              // SAFETY: the host's image processor encodes only the types models take.
              {
                mimeType: attachment.image.mimeType as Image["mimeType"],
                data: attachment.image.data,
              },
            ]
          : []
      );

      const { submissionId } = await instance.session(sessionId).submit({
        text: turn.text,
        context: messageContext({
          app_context: turn.context,
          attachments: attachmentsText(attachments),
        }),
        requestId: crypto.randomUUID(),
        // A run going on keeps the model it started on, so a message that joins it changes nothing;
        // one that finds no round left to join starts the next run, which `runHooks` prepares.
        ...(joins ? { whenBusy: "steer" } : { configure: change }),
        details,
        ...(images.length > 0 && { images }),
        ...(turn.asksEveryCall && {
          requiresApproval: { add: ASKING_TIERS },
        }),
      });

      return submissionId;
    },

    /** Takes back a message still waiting to be read; `null` once a run took it. */
    async withdraw(
      sessionId: string,
      submissionId: string
    ): Promise<TakenBackMessage | null> {
      const result = await instance.session(sessionId).withdraw(submissionId);

      return result.outcome === "withdrawn" ? takenBack(result.input) : null;
    },

    /**
     * Starts a run on the conversation as it stands, without a new message, as after a run that
     * ended without an answer. Rejects without starting while the conversation is busy or the
     * model is not set up. A conversation whose last reply answered has nothing to carry on from,
     * so its run ends at once, saying so.
     */
    async continue(sessionId: string, asksEveryCall: boolean): Promise<void> {
      const { change } = await nextRun(sessionId);

      try {
        await instance.session(sessionId).continue({
          requestId: crypto.randomUUID(),
          configure: change,
          ...(asksEveryCall && { requiresApproval: { add: ASKING_TIERS } }),
        });
      } catch (error) {
        throw error instanceof SessionBusyError ? new Error(BUSY) : error;
      }
    },

    /** Answers a call waiting for the user to allow it; the model reads `comment` where they decline it. */
    async approve(
      sessionId: string,
      toolCallId: string,
      approved: boolean,
      comment?: string
    ) {
      await instance
        .session(sessionId)
        .approve([
          { toolCallId, approved, ...(comment !== undefined && { comment }) },
        ]);
    },

    /**
     * Summarizes the conversation's older messages on the model its next run would use, or on the
     * model of the run going on while one goes, keeping the latest as they are, and resolves once
     * the summary is admitted; its events show it go.
     */
    async compact(sessionId: string, instructions?: string) {
      // A summary is written beside a run going on, on its model, which the pick must not switch.
      if (await isIdle(sessionId)) {
        const { change } = await nextRun(sessionId);

        await instance.session(sessionId).configure(change);
      }

      await instance
        .session(sessionId)
        .compact(instructions === undefined ? {} : { instructions });
    },

    /** How many tokens the conversation's next request holds, as pi-ai estimates it. */
    contextTokens: (sessionId: string) =>
      instance.session(sessionId).contextTokens(),

    /** What the conversation spent, by model. */
    usage: (sessionId: string) => instance.session(sessionId).usage(),

    /**
     * Stops a run; what it streamed so far is kept, ending as aborted. Answers the messages that
     * still waited to be read, oldest first, which it takes back.
     */
    async abort(sessionId: string): Promise<TakenBackMessage[]> {
      const { withdrawn } = await instance.session(sessionId).abort();

      return withdrawn.map(takenBack);
    },

    /** Stops the conversation's run, if one is going, then erases it. */
    async delete(sessionId: string) {
      titles.stop(sessionId);
      await instance.session(sessionId).delete();
      metadata.delete(sessionId);
    },

    /** Closes the store as the app quits; runs still going continue at the next start. */
    async close() {
      titles.close();
      await runtime.close();
    },
  };
}
