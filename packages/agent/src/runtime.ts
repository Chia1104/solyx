import { SessionBusyError, defineAgent } from "@chia1104/motoko-core";
import type {
  DelegateDefinition,
  HistoryEntry,
  Image,
  JsonObject,
  ModelRef,
  SessionInfo,
  Spent,
} from "@chia1104/motoko-core";
import { createPiRuntime, defineContext } from "@chia1104/motoko-pi";
import type {
  AppExtension,
  InstanceReport,
  MotokoHost,
  PiInstance,
} from "@chia1104/motoko-pi";
import { applyEvent, emptySessionView } from "@chia1104/motoko-wire";
import type { MotokoSessionView } from "@chia1104/motoko-wire";
import { clampThinkingLevel } from "@earendil-works/pi-ai";
import type { Api, Model, Models } from "@earendil-works/pi-ai";
import type {
  Extension,
  HarnessOptions,
  HarnessSettings,
} from "@earendil-works/pi-durable";
import { DEFAULT_IMAGE_LIMITS } from "@earendil-works/pi-durable/tools";
import type {
  ImageLimits,
  ImageProcessor,
} from "@earendil-works/pi-durable/tools";
import * as z from "zod";

import {
  ASKING_TIERS,
  GUARDED_TIERS,
  ToolTier,
  createToolGate,
} from "./approval.ts";
import type { ToolGuards } from "./approval.ts";
import { AttachmentKind, MAX_TEXT_ATTACHMENT_BYTES } from "./attachment.ts";
import type { MessageDetails, ReadAttachment } from "./attachment.ts";
import { createSessionFollower } from "./follow.ts";
import type { SessionListener } from "./follow.ts";
import { agentModelRefSchema, agentThinkingSchema } from "./providers.ts";
import type {
  AgentModelPick,
  AgentModelRef,
  AgentThinking,
} from "./providers.ts";
import { titleExtension } from "./title.ts";
import { installable } from "./toolset.ts";
import type { Toolset } from "./toolset.ts";
import { attachmentsText } from "./transcript.ts";
import type { MessageAttachment } from "./transcript.ts";
import { ApprovalMode } from "./wire.ts";
import type {
  AgentSession,
  AgentSessionSetup,
  SessionSchedule,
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
  /**
   * The host's tools, built again as the agent opens and on `refreshTools`, so runs see the tools,
   * servers and policies of the moment. A tool that must ask goes through `guard`, and one the user
   * lets run unasked through `unasked`.
   */
  tools(guards: ToolGuards): Promise<Toolset>;
  /**
   * The agent's own tools that hand work to sub-agents, offered in every conversation. Each runs its
   * sub-agents in sessions of their own under the conversation, which stop and go with it.
   */
  delegates?: readonly DelegateDefinition[];
  /** Where a conversation's shell commands run; without it no tool has an environment. */
  env?: HarnessOptions["env"];
  /**
   * Every event of a conversation something goes on in, whoever started it, with the view its
   * events fold into, which tells what it waits for now.
   */
  onEvent?: SessionListener;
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

/** The metadata `send` admits a message with, which names the turn its context waits under. */
const turnMetadataSchema = z.object({ turn: z.string() });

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

// A model request needs one; every run configures the conversation's own before it starts.
const PLACEHOLDER_MODEL: ModelRef = {
  provider: "anthropic",
  modelId: "claude-fable-5-1",
};

// A call a script made waits for the user as a direct call does, who may be away for a day.
const NESTED_APPROVAL_MS = 24 * 60 * 60 * 1000;

const BUSY = "The agent is still answering in this conversation";

const encoder = new TextEncoder();

/** Text short enough to carry inside its message, or else how long it is, for `read_attachment`. */
const carriedText = (text: string) =>
  encoder.encode(text).byteLength <= MAX_TEXT_ATTACHMENT_BYTES
    ? { text }
    : { characters: text.length };

/** pi-durable's limits for an image, narrowed where the model's provider takes less. */
function imageLimits(model: Model<Api>): ImageLimits {
  const resize = model.inputLimits?.images?.resize;

  return {
    maxWidth: resize?.maxWidth ?? DEFAULT_IMAGE_LIMITS.maxWidth,
    maxHeight: resize?.maxHeight ?? DEFAULT_IMAGE_LIMITS.maxHeight,
    maxBytes: resize?.maxBytes ?? DEFAULT_IMAGE_LIMITS.maxBytes,
  };
}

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
  // The one agent. Its other tools are the host's too, handed in as the app's extensions.
  const solyx = defineAgent({
    kind: "solyx",
    instructions: "",
    tools: options.delegates ?? [],
    policy: { requiresApproval: GUARDED_TIERS },
  });

  const subAgents = (options.delegates ?? []).flatMap(({ agents }) =>
    agents.map(({ kind }) => kind)
  );

  // Each conversation's metadata, read once at start and kept as this runtime changes it, since
  // the gate's hook reads a conversation's mode at every call.
  const metadata = new Map<string, SessionMetadata>();

  const gate = createToolGate(
    (sessionId) => metadata.get(sessionId)?.approvalMode ?? ApprovalMode.Ask
  );

  // A message's context and files, from `send` to the contexts that store them with it, by the
  // turn its metadata names. Each is taken once, before the message is admitted.
  const turns = new Map<string, { context: string; attachments: string }>();

  const turnOf = (input: { metadata?: JsonObject }) => {
    const turn = turnMetadataSchema.safeParse(input.metadata).data?.turn;

    return turn === undefined ? undefined : turns.get(turn);
  };

  const contexts: AppExtension[] = [
    defineContext({
      name: "app_context",
      input: (input) => turnOf(input)?.context,
    }),
    defineContext({
      name: "attachments",
      input: (input) => turnOf(input)?.attachments || undefined,
    }),
  ];

  const title: Extension | undefined =
    options.names &&
    titleExtension({
      unnamed: (sessionId) => metadata.get(sessionId)?.named === false,
      // The host refuses a model it cannot run, as it does one picked for a conversation.
      async model() {
        const picked = options.names?.() ?? null;

        return picked
          ? (await options.model({ model: picked, thinking: null })).model
          : null;
      },
      async name(sessionId, text) {
        await instance.session(sessionId).rename(text);
        await changeMetadata(sessionId, { named: true });
      },
    });

  const runtime = createPiRuntime({
    agents: [solyx],
    host: options.host,
    models: options.models,
    ports: {},
    defaultModel: PLACEHOLDER_MODEL,
    settings: options.settings,
    onReport: options.onReport,
    nestedApprovalTimeoutMs: NESTED_APPROVAL_MS,
    autoApprove: gate.autoApprove,
    ...(options.env && { envFor: () => options.env! }),
    async extensionsFor() {
      const toolset = gate.toolset();

      const {
        offered,
        deferred,
        delegated = [],
      } = await options.tools(toolset.guards);

      toolset.use();

      const tier = (name: string) => toolset.tierOf(name);

      return [
        gate.checks,
        ...contexts,
        ...(title ? [{ extension: title, tier: () => ToolTier.Read }] : []),
        ...offered.map((extension) => ({
          extension: installable(extension, false),
          tier,
        })),
        ...deferred.map((extension) => ({
          extension: installable(extension, true),
          tier,
        })),
        ...delegated.map((extension) => ({ extension, agents: subAgents })),
      ];
    },
  });

  const instance: PiInstance = runtime.get(solyx, INSTANCE);

  const follower = createSessionFollower(
    (sessionId, { from, live, signal }) =>
      instance.session(sessionId).events({
        ...(from !== undefined && { from }),
        live,
        signal,
      }),
    (sessionId, item, view) => options.onEvent?.(sessionId, item, view)
  );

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

  /** Lists the conversations, keeping what each one's metadata says. */
  async function listed(): Promise<SessionInfo[]> {
    const sessions = await instance.listSessions();

    for (const session of sessions) {
      metadata.set(session.id, metadataOf(session));
    }

    return sessions;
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
   * What the conversation's next run goes on: the host's tools of the moment, and its own model
   * pick or the default, as the host resolves it now, with the change that puts that model on it.
   */
  async function nextRun(sessionId: string) {
    // The host's tools of the moment, as a run that starts now goes on: servers, policies, switches.
    await instance.refreshExtensions();

    const pick = metadataOf(await instance.session(sessionId).settings());
    const { model, thinking } = await options.model(pick);

    return {
      model,
      change: {
        model: { provider: model.provider, modelId: model.id },
        thinkingLevel: clampThinkingLevel(model, thinking),
      },
    };
  }

  return {
    /**
     * Reads every conversation's metadata, then opens the agent, which carries on every run the
     * app's exit cut off. Runs once, as the app starts; until then nothing runs.
     */
    async resume() {
      // Listing opens the instance, which carries on what the app's exit cut off.
      const sessions = await listed();

      await follower.scan(
        sessions
          .filter((session) => session.status !== "idle")
          .map((session) => session.id)
      );
    },

    /**
     * Whether something goes on in the conversation: a run, one waiting for the user among them,
     * its naming, a queued message or a compaction.
     */
    busy: (sessionId: string) => follower.busy(sessionId),

    /** Builds the host's tools again, so the next request offers those of the moment. */
    refreshTools: () => instance.refreshExtensions(),

    /** Most recently active first. */
    async sessions(): Promise<AgentSession[]> {
      const sessions = (await listed()).map((info) => {
        const { approvalMode, model, thinking, schedule } = metadataOf(info);

        return {
          id: info.id,
          title: info.title ?? "",
          createdAt: info.createdAt,
          updatedAt: info.updatedAt,
          approvalMode,
          model,
          thinking,
          schedule,
        };
      });

      return sessions.sort(
        (a, b) => b.updatedAt - a.updatedAt || Number(b.id) - Number(a.id)
      );
    },

    /**
     * Starts a conversation on what was picked for it. `schedule` names the scheduled task that
     * starts it, and `maxTurns` the tool rounds a run of it takes at most, both of which only the
     * host can say.
     */
    async create(
      setup = DEFAULT_SETUP,
      schedule: SessionSchedule | null = null,
      maxTurns?: number
    ): Promise<AgentSession> {
      const kept: SessionMetadata = {
        approvalMode: setup.approvalMode,
        model: setup.model,
        thinking: setup.thinking,
        schedule,
        named: false,
      };

      const rule = ruleOf(setup.approvalMode);

      const info = await instance.createSession({
        metadata: kept,
        ...(maxTurns !== undefined && { maxTurns }),
        ...(rule && { requiresApproval: rule }),
      });

      metadata.set(info.id, kept);

      return {
        id: info.id,
        title: info.title ?? "",
        createdAt: info.createdAt,
        updatedAt: info.updatedAt,
        ...setup,
        schedule,
      };
    },

    /** The conversation as its newest commit leaves it, a run going on in it included. */
    async view(sessionId: string): Promise<MotokoSessionView> {
      let view = emptySessionView();

      for await (const { event } of instance
        .session(sessionId)
        .events({ live: false })) {
        view = applyEvent(view, event);
      }

      return view;
    },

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
            approvalMode: conversation.setup.approvalMode,
            model: conversation.setup.model,
            thinking: conversation.setup.thinking,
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
    async setModel(sessionId: string, pick: AgentModelPick) {
      await changeMetadata(sessionId, {
        model: pick.model,
        thinking: pick.thinking,
      });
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
     * Admits a message, which starts a run, or waits for the one going or the conversation's
     * naming to end. Rejects without admitting it while the model is not set up.
     */
    async send(sessionId: string, turn: AgentTurn): Promise<void> {
      const { model, change } = await nextRun(sessionId);

      const attachments = await messageAttachments(
        turn.attachments ?? [],
        model
      );

      const id = crypto.randomUUID();

      turns.set(id, {
        context: turn.context,
        attachments: attachmentsText(attachments),
      });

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

      try {
        await instance.session(sessionId).submit({
          text: turn.text,
          requestId: id,
          metadata: { turn: id },
          // The run that takes the message goes on it, while one going on keeps its own.
          configure: change,
          details,
          ...(images.length > 0 && { images }),
          ...(turn.asksEveryCall && {
            requiresApproval: { add: ASKING_TIERS },
          }),
        });
      } finally {
        turns.delete(id);
      }

      follower.follow(sessionId);
    },

    /**
     * Starts a run on the conversation as it stands, without a new message, as after a run that
     * ended without an answer. Rejects without starting while the conversation is busy or the
     * model is not set up. A conversation whose last reply answered has nothing to carry on from,
     * so its run ends at once, saying so.
     */
    async continue(sessionId: string, asksEveryCall = false): Promise<void> {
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

      follower.follow(sessionId);
    },

    /** Answers a call waiting for the user to allow it. */
    async approve(sessionId: string, toolCallId: string, approved: boolean) {
      await instance.session(sessionId).approve([{ toolCallId, approved }]);
      follower.follow(sessionId);
    },

    /**
     * Summarizes the conversation's older messages on the model its next run would use, or on the
     * model of the run going on while one goes, keeping the latest as they are, and resolves once
     * the summary is admitted; its events show it go.
     */
    async compact(sessionId: string, instructions?: string) {
      // A summary is written beside a run going on, on its model, which the pick must not switch.
      if (!follower.busy(sessionId)) {
        const { change } = await nextRun(sessionId);

        await instance.session(sessionId).configure(change);
      }

      await instance
        .session(sessionId)
        .compact(instructions === undefined ? {} : { instructions });
      follower.follow(sessionId);
    },

    /** How many tokens the conversation's next request holds, as pi-ai estimates it. */
    contextTokens: (sessionId: string) =>
      instance.session(sessionId).contextTokens(),

    /** What the conversation spent, by model. */
    usage: (sessionId: string) => instance.session(sessionId).usage(),

    /** Stops a run; what it streamed so far is kept, ending as aborted. */
    async abort(sessionId: string) {
      await instance.session(sessionId).abort();
      follower.follow(sessionId);
    },

    /** Stops the conversation's run, if one is going, then erases it. */
    async delete(sessionId: string) {
      await follower.forget(sessionId);
      await instance.session(sessionId).delete();
      metadata.delete(sessionId);
    },

    /** Closes the store as the app quits; runs still going continue at the next start. */
    async close() {
      await follower.close();
      await runtime.close();
    },
  };
}

export type AgentRuntime = ReturnType<typeof createAgentRuntime>;
