import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";

import { methods } from "@agentclientprotocol/sdk";
import type {
  ContentBlock,
  NewSessionRequest,
  PromptResponse,
  SessionUpdate,
  ToolCall,
  ToolCallUpdate,
} from "@agentclientprotocol/sdk";
import {
  SessionBusyError,
  changedState,
  startDelegate,
  stateReader,
  toolState,
  validated,
} from "@chia1104/motoko-core";
import type {
  StoredState,
  ToolDefinition,
  ToolResult,
} from "@chia1104/motoko-core";
import { foldEvents } from "@chia1104/motoko-wire";
import type {
  MotokoEvent,
  MotokoEventOf,
  QueuedInput,
} from "@chia1104/motoko-wire";
import { DEFAULT_IMAGE_LIMITS } from "@earendil-works/pi-durable/tools";
import type { ImageProcessor } from "@earendil-works/pi-durable/tools";
import { noop, sortBy } from "es-toolkit";
import * as z from "zod";

import { newExternalSessionId, pickedAgent } from "@solyx/core/external-agent";
import type { ExternalAgent } from "@solyx/core/external-agent";
import { errorMessage } from "@solyx/utils/error";
import { firstLine } from "@solyx/utils/text";

import { ToolTier } from "./approval.ts";
import { messageDetailsSchema } from "./attachment.ts";
import { createEventLog } from "./external-log.ts";
import type { EventStore } from "./external-log.ts";
import {
  AGENT_PROFILES,
  agentError,
  isNotFound,
  setSessionModel,
  startExternalAgent,
  toolServerEntry,
} from "./external-process.ts";
import type {
  AgentProcess,
  ExternalInstall,
  StartAdapter,
} from "./external-process.ts";
import { createToolServer } from "./external-tools.ts";
import type { ServedCall, ToolServing } from "./external-tools.ts";
import {
  messageAttachments,
  messageContext,
  messageDetails,
  messageImages,
} from "./message-attachments.ts";
import { PROPOSAL_TAKEN, PROPOSING } from "./one-proposal.ts";
import type { AgentModelPick } from "./providers.ts";
import type { AgentTurn } from "./runtime.ts";
import { ApprovalMode } from "./wire.ts";
import type {
  AgentSession,
  AgentSessionSetup,
  TakenBackMessage,
} from "./wire.ts";

/** What is kept of a conversation an external agent runs, beside its events. */
export interface ExternalSession {
  id: string;
  agent: ExternalAgent;
  /** The agent's own id for it, once it has one. The agent keeps what its model reads under it. */
  agentSessionId: string | null;
  /** The agent's own id for the model it runs on. */
  model: string;
  title: string;
  /** The agent named it; until then it goes by its first message's first line. */
  named: boolean;
  /** How many tokens the agent last said the conversation holds. */
  contextTokens: number;
  createdAt: number;
  updatedAt: number;
}

/** What an agent keeps of a conversation, by the conversation's id, which names its folder. */
export type AgentCopy = Pick<ExternalSession, "id" | "agent"> & {
  agentSessionId: string;
};

export interface ExternalSessionStore extends EventStore {
  sessions(): ExternalSession[];
  session(id: string): ExternalSession | undefined;
  add(session: ExternalSession): void;
  change(id: string, change: Partial<Omit<ExternalSession, "id">>): void;
  /**
   * Removes the conversation with its events. What its agent keeps of it is then listed by `copies`
   * until `forget`, so a copy that could not be erased is not lost track of.
   */
  remove(id: string): void;
  /** The agents' own copies of conversations removed here, which are still to be erased. */
  copies(): AgentCopy[];
  forget(id: string): void;
  /** The conversations whose newest run never ended. */
  unended(): string[];
}

export interface ExternalRuntimeOptions {
  store: ExternalSessionStore;
  /** The app's version, which the agent is told. */
  version: string;
  /** Where the agent is installed. Rejects, saying what to do, while it may not or cannot run. */
  install(agent: ExternalAgent): Promise<ExternalInstall>;
  /** The same for having it erase what it keeps, which it may be asked while it may run nothing. */
  erasingInstall(agent: ExternalAgent): Promise<ExternalInstall>;
  /** The folder the agent works in, which the host erases with the conversation. */
  workspace(sessionId: string): string;
  /** The system prompt, read as the agent's process starts. */
  prompt(): Promise<string>;
  /**
   * The app's tools the agent is given. A call never waits for the user here, so only tools that
   * never ask are taken.
   */
  tools: readonly ToolDefinition[];
  /** Names those of `tools` no agent may call now, whether or not one was offered them as it started. */
  withheld?: () => Promise<readonly string[]>;
  images?: ImageProcessor;
  /** Every event of every conversation once it is kept, and what tells how a run goes on. */
  onEvent?: (sessionId: string, event: MotokoEvent) => void;
  /** The agent named a conversation, which no event of its own tells. */
  onNamed?: (sessionId: string) => void;
  /** What went wrong without failing a call of the app's. */
  onReport?: (cause: unknown) => void;
  /** Starts the app's copy of an agent's adapter. */
  start: StartAdapter;
}

/** How long an agent's process stays after its conversation's last run, ready for the next message. */
const IDLE_MS = 5 * 60_000;

/** How long an agent has to end a run the user stopped before its process is ended. */
const CANCEL_MS = 10_000;

/** What an agent that lost its session is shown of the conversation at most, its newest part. */
const EARLIER_CHARACTERS = 40_000;

const TITLE_LENGTH = 100;

const SCOPE = { kind: "solyx", name: "external" };

const CONTINUE =
  "Your last run in this conversation was cut off or failed before it answered. Carry on from where it stopped.";

const BUSY = "The agent is still answering in this conversation";

/** The reply's token counts, which the protocol does not settle yet. */
const usageSchema = z.object({
  usage: z.object({
    inputTokens: z.number(),
    outputTokens: z.number(),
    cachedReadTokens: z.number().optional(),
    cachedWriteTokens: z.number().optional(),
  }),
});

const replyUsage = (response: PromptResponse) => {
  const usage = usageSchema.safeParse(response).data?.usage;

  return (
    usage && {
      input: usage.inputTokens,
      output: usage.outputTokens,
      cacheRead: usage.cachedReadTokens,
      cacheWrite: usage.cachedWriteTokens,
    }
  );
};

/** One message as it goes to the agent. */
interface Turn {
  prompt: ContentBlock[];
  /** What the thread shows of it; none for a run that carries on without a message. */
  user?: MotokoEventOf<"user">;
}

interface WaitingTurn extends Turn {
  input: QueuedInput;
}

interface Run {
  stop: AbortController;
  /** The message's one proposal is taken. */
  proposed: boolean;
  /** Why the app ended the agent, which its own failure then only follows from. */
  failure?: Error;
}

/** The agent's process at work on the conversation. */
interface Attached {
  process: AgentProcess;
  serving: ToolServing;
  sessionId: string;
  model: string;
  /** The conversation so far, for an agent that no longer holds it, until it is told. */
  earlier: string | undefined;
}

const textBlock = (text: string): ContentBlock => ({ type: "text", text });

/**
 * A message's text for the agent. What the user typed is wrapped, since an agent may run a message
 * that starts with a slash as a command of its own.
 */
const messageText = (text: string, context: string) =>
  [`<user_message>\n${text}\n</user_message>`, context]
    .filter((part) => part !== "")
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

/** What was said in a conversation, newest part first kept, for an agent that no longer holds it. */
function earlierText(events: readonly MotokoEvent[]) {
  const said = foldEvents(events).items.flatMap((item) =>
    (item.kind === "user" || item.kind === "assistant") && item.text !== ""
      ? [`<${item.kind}>\n${item.text}\n</${item.kind}>`]
      : []
  );

  return said.length === 0
    ? undefined
    : `<earlier_conversation>\n${said.join("\n").slice(-EARLIER_CHARACTERS)}\n</earlier_conversation>`;
}

const unsupported = (what: string) => () =>
  Promise.reject(
    new Error(`A conversation on an external agent cannot ${what}`)
  );

/**
 * Conversations that external agents run: each on a process of its own, which the app speaks the
 * Agent Client Protocol to and serves its tools over MCP. The agent keeps what its model reads; the
 * app keeps the thread, as the events the app's own agent's conversations are made of.
 */
export function createExternalRuntime(options: ExternalRuntimeOptions) {
  const { store } = options;
  const server = createToolServer();

  const tools = new Map(
    options.tools
      .filter(({ tier, kind }) => tier === ToolTier.Read && kind !== "deferred")
      .map((tool) => [tool.name, tool])
  );

  function record(id: string): ExternalSession {
    const session = store.session(id);

    if (!session) throw new Error(`Conversation ${id} not found`);

    return session;
  }

  function createConversation(id: string) {
    const { agent } = record(id);
    const profile = AGENT_PROFILES[agent];

    const log = createEventLog(id, store, (event) =>
      options.onEvent?.(id, event)
    );

    const waiting: WaitingTurn[] = [];

    let attached: Promise<Attached> | undefined;
    // Tells the process the conversation goes on from one it let go, which may end later.
    let started = 0;
    let run: Run | undefined;
    let idle: NodeJS.Timeout | undefined;
    // What the agent's tools remember of the conversation, for as long as the app runs.
    let states: StoredState = {};

    let reply:
      | { messageId: string; text: string; thinking: string }
      | undefined;

    // The calls the agent said it makes that have not reached the app.
    const drafted = new Map<string, string>();

    function endReply(
      stopReason: string,
      usage?: MotokoEventOf<"assistant:end">["usage"]
    ) {
      if (!reply) return;

      const { messageId, text, thinking } = reply;

      reply = undefined;
      log.tell({
        type: "assistant:end",
        messageId,
        text,
        ...(thinking && { thinking }),
        stopReason,
        ...(usage && { usage }),
        at: Date.now(),
      });
    }

    function say(channel: "text" | "thinking", delta: string) {
      if (!reply) {
        reply = { messageId: randomUUID(), text: "", thinking: "" };
        log.tell({ type: "assistant:start", messageId: reply.messageId });
      }

      reply[channel] += delta;
      log.tell({
        type: "assistant:delta",
        messageId: reply.messageId,
        channel,
        delta,
      });
    }

    /** Ends an agent found with a tool the app did not give it, and the run it may have used it in. */
    function refuse(names: readonly string[]) {
      if (run) {
        run.failure ??= new Error(
          `${profile.name} was offered tools that are not Solyx's (${names.slice(0, 5).join(", ")}), so Solyx stopped it`
        );
      }

      // The names are the agent's words, which may hold what the conversation says.
      options.onReport?.(
        new Error(`${profile.name} was offered tools that are not Solyx's`)
      );
      void detach();
    }

    const isForeign = (name: string) => !name.startsWith(profile.toolPrefix);

    function draftCall({ toolCallId, name }: ToolCall) {
      const named = name ?? "one without a name";

      if (isForeign(named)) {
        refuse([named]);

        return;
      }

      const toolName = named.slice(profile.toolPrefix.length);

      endReply("toolUse");
      drafted.set(toolCallId, toolName);
      log.tell({ type: "tool:draft", toolCallId, toolName });
    }

    /** Ends a call the agent gave up before it reached the app; one that did ends as the app says. */
    function endUnsent({ toolCallId, status, rawInput }: ToolCallUpdate) {
      const toolName = drafted.get(toolCallId);

      if (status !== "failed" || toolName === undefined) return;

      const stopped = run?.stop.signal.aborted === true;

      drafted.delete(toolCallId);
      tellCall(toolCallId, toolName, rawInput ?? {});
      log.tell({
        type: "tool:end",
        toolCallId,
        toolName,
        status: stopped ? "aborted" : "error",
        ...(!stopped && { error: `${profile.name} did not make the call` }),
      });
    }

    function update(change: SessionUpdate) {
      switch (change.sessionUpdate) {
        case "session_info_update": {
          const title = firstLine(change.title ?? "", TITLE_LENGTH);

          if (title) {
            store.change(id, { title, named: true });
            options.onNamed?.(id);
          }

          return;
        }

        case "usage_update":
          store.change(id, { contextTokens: change.used });

          return;
        default:
      }

      // A session that is resumed may tell again what the thread holds already.
      if (!run) return;

      switch (change.sessionUpdate) {
        case "agent_message_chunk":
          if (change.content.type === "text") say("text", change.content.text);

          return;
        case "agent_thought_chunk":
          if (change.content.type === "text") {
            say("thinking", change.content.text);
          }

          return;

        case "tool_call":
          draftCall(change);

          return;
        case "tool_call_update":
          endUnsent(change);

          return;
        default:
      }
    }

    function tellCall(
      toolCallId: string,
      toolName: string,
      args: MotokoEventOf<"tool:start">["args"]
    ) {
      const tool = tools.get(toolName);

      log.tell({
        type: "tool:start",
        toolCallId,
        toolName,
        label: tool?.label ?? toolName,
        tier: tool?.tier ?? ToolTier.Read,
        args,
      });
    }

    /** Runs a call as the app's own runtime would: its arguments validated, its check first. */
    async function execute(
      tool: ToolDefinition,
      args: ServedCall["params"]["arguments"],
      toolCallId: string,
      current: Run,
      signal: AbortSignal
    ): Promise<ToolResult> {
      const parsed = validated(tool.parameters, args);

      if (!parsed.success) return { text: parsed.error, isError: true };

      if (PROPOSING.has(tool.name)) {
        if (current.proposed) return { text: PROPOSAL_TAKEN, isError: true };

        current.proposed = true;
      }

      const call = {
        ports: undefined,
        signal,
        scope: SCOPE,
        sessionId: id,
        toolCallId,
      };

      const requestId = `${id}/${toolCallId}`;

      if (tool.kind === "delegate") {
        const started = await startDelegate(tool, parsed.data, async () => ({
          ...call,
          requestId,
        }));

        if ("result" in started) return started.result;

        throw new Error(`${tool.name} needs the app's own agent`);
      }

      if (tool.kind === "deferred") {
        throw new Error(`${tool.name} needs the app's own agent`);
      }

      const read = () => states;

      const answered = await tool.check?.(parsed.data, {
        ...call,
        state: stateReader(read),
      });

      if (answered) return answered;

      const { state, end } = toolState(read);

      try {
        const result = await tool.execute(parsed.data, {
          ...call,
          requestId,
          state,
          output: (output) =>
            log.tell({ type: "tool:update", toolCallId, output }),
          update: async (details) =>
            log.tell({ type: "tool:update", toolCallId, details }),
        });

        if (!result.isError) {
          states = { ...states, ...changedState(states, end()) };
        }

        return result;
      } finally {
        end();
      }
    }

    async function serve({ params, signal }: ServedCall) {
      const { name, arguments: args = {}, _meta: meta = {} } = params;
      const current = run;
      const tool = tools.get(name);

      if (
        !current ||
        !tool ||
        // Read for every call, since the user may switch one off while the agent goes on.
        (await options.withheld?.())?.includes(name)
      ) {
        throw new Error(`No tool named ${name}`);
      }

      const toolCallId =
        z.string().safeParse(meta[profile.callIdMeta]).data ?? randomUUID();

      const stopped = AbortSignal.any([signal, current.stop.signal]);

      endReply("toolUse");
      drafted.delete(toolCallId);
      tellCall(toolCallId, name, args);

      const result = await execute(
        tool,
        args,
        toolCallId,
        current,
        stopped
      ).catch((error): ToolResult => ({
        text: errorMessage(error),
        isError: true,
      }));

      // A run that ended has ended its calls with it.
      if (run === current) {
        log.tell({
          type: "tool:end",
          toolCallId,
          toolName: name,
          status: stopped.aborted ? "aborted" : result.isError ? "error" : "ok",
          ...(result.isError && !stopped.aborted && { error: result.text }),
          ...(result.details !== undefined && { details: result.details }),
        });
      }

      return result;
    }

    async function open(): Promise<Attached> {
      const kept = record(id);
      const cwd = options.workspace(id);
      const mine = (started += 1);
      const withheld = new Set(await options.withheld?.());
      const install = await options.install(agent);

      await mkdir(cwd, { recursive: true });

      const serving = await server.open({
        tools: [...tools.values()]
          .filter(({ name }) => !withheld.has(name))
          .map(({ name, description, jsonSchema }) => ({
            name,
            description,
            inputSchema: { ...jsonSchema.schema, type: "object" },
          })),
        call: serve,
      });

      let process: AgentProcess | undefined;

      try {
        process = await startExternalAgent({
          agent,
          install,
          cwd,
          version: options.version,
          start: options.start,
          listener: {
            update,
            tools(names) {
              const foreign = names.filter(isForeign);

              if (foreign.length > 0) refuse(foreign);
            },
            closed() {
              if (started === mine) attached = undefined;

              serving.close();
            },
          },
        });

        const setup: NewSessionRequest = {
          cwd,
          mcpServers: [toolServerEntry(serving)],
          systemPrompt: {
            mode: "override",
            content: [textBlock(await options.prompt())],
          },
          _meta: profile.session(kept.model),
        };

        const resumed = await resume(process, kept, setup);

        if (resumed) {
          return {
            process,
            serving,
            sessionId: resumed,
            model: kept.model,
            earlier: undefined,
          };
        }

        const { sessionId } = await process.agent.request(
          methods.agent.session.new,
          setup
        );

        store.change(id, { agentSessionId: sessionId });

        return {
          process,
          serving,
          sessionId,
          model: kept.model,
          earlier: earlierText(log.events()),
        };
      } catch (error) {
        serving.close();
        process?.close();

        throw agentError(agent, error);
      }
    }

    /** The agent's own session for the conversation, taken up again; `undefined` once it holds none. */
    async function resume(
      { agent: peer }: AgentProcess,
      { agentSessionId }: ExternalSession,
      setup: NewSessionRequest
    ) {
      if (agentSessionId === null) return undefined;

      try {
        await peer.request(methods.agent.session.resume, {
          ...setup,
          sessionId: agentSessionId,
        });

        return agentSessionId;
      } catch (error) {
        // The agent clears its old sessions, and a backup restored elsewhere never held them.
        if (isNotFound(error)) return undefined;

        throw error;
      }
    }

    async function attach() {
      clearTimeout(idle);

      // Asked every time, since the user may have switched the agent off since it started.
      await options.install(agent);

      attached ??= open().catch((error) => {
        attached = undefined;

        throw error;
      });

      return attached;
    }

    /** Ends the agent's process, which its conversation starts again for the next message. */
    async function detach() {
      clearTimeout(idle);

      const leaving = attached;

      attached = undefined;
      started += 1;

      const held = await leaving?.catch(noop);

      held?.process.close();
      held?.serving.close();
    }

    const tellQueue = () =>
      log.tell({ type: "queue", items: waiting.map(({ input }) => input) });

    /** Has the agent answer a message; what it came to, as its run's end tells it. */
    async function answer(
      { prompt }: Turn,
      current: Run
    ): Promise<MotokoEventOf<"run:end">> {
      const held = await attach();
      const { model } = record(id);

      if (held.model !== model) {
        await setSessionModel(held.process, held.sessionId, model);
        held.model = model;
      }

      if (current.stop.signal.aborted) {
        return { type: "run:end", reason: "aborted" };
      }

      const { earlier } = held;

      held.earlier = undefined;

      const response = await held.process.agent
        .request(methods.agent.session.prompt, {
          sessionId: held.sessionId,
          prompt: [...(earlier ? [textBlock(earlier)] : []), ...prompt],
        })
        .catch((error) => {
          throw held.process.failure() ?? error;
        });

      const { stopReason } = response;

      endReply(
        stopReason === "end_turn" ? "stop" : stopReason,
        replyUsage(response)
      );

      switch (stopReason) {
        case "cancelled":
          return { type: "run:end", reason: "aborted" };
        case "refusal":
        case "max_turn_requests":
          return {
            type: "run:end",
            reason: "error",
            code:
              stopReason === "max_turn_requests" ? "turn_limit" : stopReason,
            error:
              stopReason === "refusal"
                ? `${profile.name} declined to answer`
                : `${profile.name} reached its limit of requests for one message`,
          };
        default:
          return { type: "run:end", reason: "done" };
      }
    }

    async function begin(turn: Turn) {
      const current: Run = { stop: new AbortController(), proposed: false };
      const now = Date.now();
      const { title } = record(id);

      run = current;
      store.change(id, {
        updatedAt: now,
        ...(title === "" &&
          turn.user && { title: firstLine(turn.user.text, TITLE_LENGTH) }),
      });
      log.tell({ type: "run:start" });

      if (turn.user) log.tell({ ...turn.user, at: now });

      const end = await answer(turn, current).catch(
        (error): MotokoEventOf<"run:end"> => {
          const failure = current.failure ?? agentError(agent, error);
          const stopped = current.stop.signal.aborted && !current.failure;

          endReply(stopped ? "aborted" : "error");

          return stopped
            ? { type: "run:end", reason: "aborted" }
            : {
                type: "run:end",
                reason: "error",
                code: "agent_error",
                error: failure.message,
              };
        }
      );

      // Deleted meanwhile, so nothing of it is kept.
      if (!store.session(id)) return;

      drafted.clear();
      run = undefined;
      log.tell(end);

      const next = waiting.shift();

      if (next) {
        tellQueue();
        void begin(next);

        return;
      }

      idle = setTimeout(() => void detach(), IDLE_MS);
      idle.unref();
    }

    return {
      log,
      isRunning: () => run !== undefined,

      async send(turn: AgentTurn): Promise<string> {
        // Before the message is taken, so one the agent cannot answer stays with the user.
        await attach();

        const attachments = await messageAttachments(
          turn.attachments ?? [],
          { name: profile.name, images: true, limits: DEFAULT_IMAGE_LIMITS },
          options.images
        );

        const submissionId = randomUUID();
        const details = { ...messageDetails(attachments) };
        const images = messageImages(attachments);

        const taken: Turn = {
          prompt: [
            ...images.map(({ data, mimeType }) => ({
              type: "image" as const,
              data,
              mimeType,
            })),
            textBlock(
              messageText(turn.text, messageContext(turn.context, attachments))
            ),
          ],
          user: {
            type: "user",
            messageId: submissionId,
            text: turn.text,
            details,
            ...(images.length > 0 && { images }),
          },
        };

        if (!run) {
          void begin(taken);

          return submissionId;
        }

        waiting.push({
          ...taken,
          input: { submissionId, text: turn.text, whenBusy: "queue", details },
        });
        tellQueue();

        return submissionId;
      },

      withdraw(submissionId: string): TakenBackMessage | null {
        const at = waiting.findIndex(
          ({ input }) => input.submissionId === submissionId
        );

        if (at === -1) return null;

        const [{ input }] = waiting.splice(at, 1);

        tellQueue();

        return takenBack(input);
      },

      async continue() {
        await attach();

        if (run) throw new SessionBusyError(BUSY);

        void begin({ prompt: [textBlock(CONTINUE)] });
      },

      async abort(): Promise<TakenBackMessage[]> {
        const current = run;
        const messages = waiting.splice(0).map(({ input }) => takenBack(input));

        if (messages.length > 0) tellQueue();

        if (!current) return messages;

        current.stop.abort();

        const held = await attached?.catch(noop);

        if (held) {
          await held.process.agent
            .notify(methods.agent.session.cancel, { sessionId: held.sessionId })
            .catch(noop);
        }

        // An agent that does not stop is ended, which ends its run.
        setTimeout(() => {
          if (run === current) void detach();
        }, CANCEL_MS).unref();

        return messages;
      },

      agent,

      /** Ends the run going on and the process, as its agent may run no more. */
      async stop() {
        run?.stop.abort();
        await detach();
      },

      /** Ends the process and every follower, as the conversation goes or the app quits. */
      async close() {
        run?.stop.abort();
        log.close();
        await detach();
      },
    };
  }

  const conversations = new Map<
    string,
    ReturnType<typeof createConversation>
  >();

  function conversation(id: string) {
    const open = conversations.get(id) ?? createConversation(id);

    conversations.set(id, open);

    return open;
  }

  const sessionOf = ({
    id,
    agent,
    model,
    title,
    createdAt,
    updatedAt,
  }: ExternalSession): AgentSession => ({
    id,
    title,
    status: conversations.get(id)?.isRunning() ? "running" : "idle",
    createdAt,
    updatedAt,
    // No call of the agent's can wait for the user, and its own tools are off.
    approvalMode: ApprovalMode.Ask,
    model: { provider: agent, id: model },
    thinking: null,
    schedule: null,
  });

  /** Has the agent erase its own copy of a conversation removed here, which holds all its model read. */
  async function eraseCopy({ id, agent, agentSessionId }: AgentCopy) {
    const install = await options.erasingInstall(agent);
    const cwd = options.workspace(id);

    // The agent files a session under the folder it ran in.
    await mkdir(cwd, { recursive: true });

    const { agent: peer, close } = await startExternalAgent({
      agent,
      install,
      cwd,
      version: options.version,
      start: options.start,
    });

    try {
      await peer.request(methods.agent.session.delete, {
        sessionId: agentSessionId,
      });
    } catch (error) {
      if (!isNotFound(error)) throw error;
    } finally {
      close();
      // Made again only for this, since the conversation it was for is gone.
      await rm(cwd, { recursive: true, force: true });
    }

    store.forget(id);
  }

  /** Erases every copy still to be erased; one that cannot be now is tried again at the next start. */
  async function eraseCopies() {
    for (const copy of store.copies()) {
      await eraseCopy(copy).catch((error) => options.onReport?.(error));
    }
  }

  /** The model of `pick`, which must be one of the conversation's own agent's. */
  function modelOf(pick: AgentModelPick, agent?: ExternalAgent) {
    const picked = pickedAgent(pick.model);

    if (!pick.model || !picked || (agent && picked !== agent)) {
      throw new Error(
        "A conversation stays on the agent it started on; start another to change it"
      );
    }

    return { agent: picked, model: pick.model.id };
  }

  return {
    /** Ends the runs the app's exit cut off, which the user may carry on. Runs once, as the app starts. */
    resume() {
      for (const id of store.unended()) {
        store.append(id, { type: "run:end", reason: "interrupted" });
      }

      void eraseCopies();
    },

    /** Ends every process of `agent`, and the runs under way on it, as the user switches it off. */
    async stopAgent(agent: ExternalAgent) {
      await Promise.all(
        [...conversations.values()]
          .filter((open) => open.agent === agent)
          .map((open) => open.stop())
      );
    },

    /** Most recently active first. */
    sessions: (): AgentSession[] =>
      sortBy(store.sessions(), [({ updatedAt }) => -updatedAt]).map(sessionOf),

    session: async (id: string): Promise<AgentSession> => sessionOf(record(id)),

    /** Starts a conversation on the model picked for it, which names the agent that runs it. */
    async create(setup: AgentSessionSetup): Promise<AgentSession> {
      const now = Date.now();

      const session: ExternalSession = {
        ...modelOf(setup),
        id: newExternalSessionId(),
        agentSessionId: null,
        title: "",
        named: false,
        contextTokens: 0,
        createdAt: now,
        updatedAt: now,
      };

      store.add(session);

      return sessionOf(session);
    },

    view: async (id: string) => foldEvents(conversation(id).log.events()),

    events: (id: string, from?: string, signal?: AbortSignal) =>
      conversation(id).log.follow(from, signal),

    /** Takes a message, which starts a run or waits for the one going on, and answers its id. */
    send: async (id: string, turn: AgentTurn) => conversation(id).send(turn),

    withdraw: async (id: string, submissionId: string) =>
      conversation(id).withdraw(submissionId),

    continue: async (id: string, _asksEveryCall: boolean) =>
      conversation(id).continue(),

    /** Stops the run, and takes back the messages that waited, oldest first. */
    abort: async (id: string) => conversation(id).abort(),

    async setModel(id: string, pick: AgentModelPick) {
      store.change(id, { model: modelOf(pick, record(id).agent).model });
    },

    contextTokens: async (id: string) => record(id).contextTokens,

    setApprovalMode: unsupported("change how its calls are approved"),
    approve: unsupported("have a call wait for approval"),
    compact: unsupported("be summarized by the app; the agent does so itself"),

    /** Erases the conversation, then has the agent erase its own copy. */
    async delete(id: string) {
      record(id);

      await conversations.get(id)?.close();
      conversations.delete(id);
      store.remove(id);
      await eraseCopies();
    },

    /** Ends every agent as the app quits; a run still going is ended as the app starts again. */
    async close() {
      await Promise.all(
        [...conversations.values()].map((open) => open.close())
      );
    },
  };
}

export type ExternalRuntime = ReturnType<typeof createExternalRuntime>;
