import type { spawn as spawnChild } from "node:child_process";
import { Readable, Writable } from "node:stream";

import {
  PROTOCOL_VERSION,
  RequestError,
  client,
  methods,
  ndJsonStream,
} from "@agentclientprotocol/sdk";
import type {
  McpServer,
  NewSessionRequest,
  SessionUpdate,
} from "@agentclientprotocol/sdk";
import crossSpawn from "cross-spawn";
import { noop } from "es-toolkit";
import * as z from "zod";

import { ExternalAgent } from "@solyx/core/external-agent";

import { TOOL_SERVER_NAME } from "./external-tools.ts";
import type { ToolServing } from "./external-tools.ts";
import { inheritedEnv } from "./process-env.ts";

/** The programs an external agent runs on, as the user installed them. */
export interface ExternalPrograms {
  /** What speaks the Agent Client Protocol. */
  adapter: string;
  /** The agent itself, where the adapter drives one the user installed apart from it. */
  cli: string;
  /** The PATH the user's shell sets up, which the adapter finds its own runtime on. */
  path: string | undefined;
}

/** What tells one external agent from another: its programs, and how it is held to the app's tools. */
interface AgentProfile {
  name: string;
  /** The names of the programs to find, and what the user runs to install the adapter. */
  programs: { adapter: string; cli: string; install: string };
  env(programs: ExternalPrograms): Record<string, string>;
  /** What a session starts with so the agent has the app's tools and no other. */
  session(model: string): NonNullable<NewSessionRequest["_meta"]>;
  /** The notification by which the agent says which tools it offers its model. */
  toolsReport: { method: string; tools: z.ZodType<readonly string[]> };
  /** Before each of the app's tools' own names, as the agent names them. */
  toolPrefix: string;
  /** Where a tool call's request names the call as the agent's updates do. */
  callIdMeta: string;
}

const CLAUDE_TOOL_SERVER = `mcp__${TOOL_SERVER_NAME}`;

export const AGENT_PROFILES: Record<ExternalAgent, AgentProfile> = {
  [ExternalAgent.ClaudeCode]: {
    name: "Claude Code",
    programs: {
      adapter: "claude-agent-acp",
      cli: "claude",
      install: "npm install -g @agentclientprotocol/claude-agent-acp",
    },
    env: ({ cli }) => ({
      CLAUDE_CODE_EXECUTABLE: cli,
      // Past its own limit Claude Code puts a result in a file, which it has no tool to read here.
      MAX_MCP_OUTPUT_TOKENS: "100000",
    }),
    session: (model) => ({
      claudeCode: {
        options: {
          model,
          // None of its own tools, and nothing of the user's settings, plugins, hooks or servers:
          // each could act outside the order desk.
          tools: [],
          settingSources: [],
          strictMcpConfig: true,
          // The app's own gate decides on each call, so Claude Code never asks about one.
          allowedTools: [CLAUDE_TOOL_SERVER],
        },
        emitRawSDKMessages: [{ type: "system", subtype: "init" }],
      },
    }),
    toolsReport: {
      method: "_claude/sdkMessage",
      tools: z
        .object({ message: z.object({ tools: z.array(z.string()) }) })
        .transform(({ message }) => message.tools),
    },
    toolPrefix: `${CLAUDE_TOOL_SERVER}__`,
    callIdMeta: "claudecode/toolUseId",
  },
};

// JSON-RPC codes ACP gives these failures.
const AUTH_REQUIRED = -32_000;

const NOT_FOUND = -32_002;

export const isNotFound = (cause: unknown) =>
  cause instanceof RequestError && cause.code === NOT_FOUND;

/** What an agent's failure means to its user, whose sign-in is the agent's own. */
export function agentError(agent: ExternalAgent, cause: unknown): Error {
  const { name, programs } = AGENT_PROFILES[agent];

  if (cause instanceof RequestError && cause.code === AUTH_REQUIRED) {
    return new Error(
      `${name} is not signed in; run \`${programs.cli}\` in a terminal and sign in there`
    );
  }

  return cause instanceof Error ? cause : new Error(String(cause));
}

/** What the agent does in its session, as it happens. */
export interface AgentListener {
  update(update: SessionUpdate): void;
  /** The tools the agent says it offers its model, each by the agent's name for it. */
  tools(names: readonly string[]): void;
  /** The process ended, whoever ended it. */
  closed(): void;
}

const NO_LISTENER: AgentListener = { update: noop, tools: noop, closed: noop };

/** How long a process has to end by itself before it is killed. */
const EXIT_GRACE_MS = 2000;

/** Starts the agent's adapter; tests start one of their own. */
export type StartProcess = (
  programs: ExternalPrograms,
  options: { cwd: string; env: Record<string, string> }
) => ReturnType<typeof spawnChild>;

const startAdapter: StartProcess = ({ adapter }, { cwd, env }) =>
  crossSpawn(adapter, [], {
    cwd,
    env,
    // Its log holds what the conversation says, so it is never kept.
    stdio: ["pipe", "pipe", "ignore"],
    windowsHide: true,
  });

/**
 * Runs an external agent's adapter and speaks the Agent Client Protocol to it. The app offers it no
 * file and no terminal of its own, and refuses whatever it asks leave for: the app's tools never
 * ask, so what does is not one of them.
 */
export async function startExternalAgent({
  agent,
  programs,
  cwd,
  version,
  listener = NO_LISTENER,
  start = startAdapter,
}: {
  agent: ExternalAgent;
  programs: ExternalPrograms;
  cwd: string;
  /** The app's version, which the agent is told. */
  version: string;
  listener?: AgentListener;
  start?: StartProcess;
}) {
  const profile = AGENT_PROFILES[agent];

  const child = start(programs, {
    cwd,
    env: {
      ...inheritedEnv(),
      ...(programs.path !== undefined && { PATH: programs.path }),
      ...profile.env(programs),
    },
  });

  const { stdin, stdout } = child;

  if (!stdin || !stdout) throw new Error(`${profile.name} has no pipes`);

  // A process that ends while it is written to fails the write; its end is heard below.
  stdin.on("error", noop);

  const connection = client({ name: "solyx" })
    .onRequest(methods.client.session.requestPermission, () => ({
      outcome: { outcome: "cancelled" },
    }))
    .onNotification(methods.client.session.update, ({ params }) =>
      listener.update(params.update)
    )
    .onNotification(
      profile.toolsReport.method,
      (params) => profile.toolsReport.tools.parse(params),
      ({ params }) => listener.tools(params)
    )
    .connect(
      ndJsonStream(
        Writable.toWeb(stdin),
        // SAFETY: Node types its web streams apart from the global ones it implements.
        Readable.toWeb(stdout) as ReadableStream<Uint8Array>
      )
    );

  let failure = new Error(`${profile.name} ended`);

  child.once("error", (error) => {
    failure = new Error(`${profile.name} could not start: ${error.message}`);
    connection.close(failure);
  });
  child.once("exit", () => connection.close(failure));

  function close() {
    connection.close(failure);

    // Ending its input is how it is asked to end, which lets it end what it started first.
    const kill = setTimeout(() => child.kill("SIGKILL"), EXIT_GRACE_MS);

    child.once("exit", () => clearTimeout(kill));
    stdin?.end();
    child.kill();
  }

  // Its output may end a moment before it does, and nothing can be asked of it from then on.
  void connection.closed.then(() => {
    close();
    listener.closed();
  });

  const request = connection.agent;

  try {
    const { protocolVersion } = await request.request(
      methods.agent.initialize,
      {
        protocolVersion: PROTOCOL_VERSION,
        clientInfo: { name: "solyx", title: "Solyx", version },
        clientCapabilities: {},
      }
    );

    if (protocolVersion !== PROTOCOL_VERSION) {
      throw new Error(
        `${profile.name}'s adapter speaks version ${protocolVersion} of the Agent Client Protocol, not ${PROTOCOL_VERSION}`
      );
    }
  } catch (error) {
    const ended = connection.signal.aborted ? failure : error;

    close();

    throw agentError(agent, ended);
  }

  return {
    agent: request,
    close,
    /** Why nothing more can be asked of it; `undefined` while it runs. */
    failure: () => (connection.signal.aborted ? failure : undefined),
  };
}

export type AgentProcess = Awaited<ReturnType<typeof startExternalAgent>>;

/** The app's tools as the agent connects to them. */
export const toolServerEntry = ({ url, token }: ToolServing): McpServer => ({
  type: "http",
  name: TOOL_SERVER_NAME,
  url,
  headers: [{ name: "Authorization", value: `Bearer ${token}` }],
});

/** A model the agent offers, by the agent's own id and name for it. */
export interface ExternalModel {
  id: string;
  name: string;
}

/** What an external agent says of itself. */
export interface ExternalAgentReading {
  signedIn: boolean;
  models: ExternalModel[];
}

const MODEL_OPTION = "model";

/** What the agent says of its sign-in and its models, without starting a session or asking a model. */
export async function readExternalAgent(
  options: Omit<Parameters<typeof startExternalAgent>[0], "listener">
): Promise<ExternalAgentReading> {
  const { agent, close } = await startExternalAgent(options);

  try {
    const [{ state }, { configOptions }] = await Promise.all([
      agent.request(methods.agent.auth.status, {}),
      agent.request(methods.agent.session.options, { cwd: options.cwd }),
    ]);

    const models = configOptions?.find(({ id }) => id === MODEL_OPTION);

    return {
      signedIn: state !== "unauthenticated",
      models:
        models?.type === "select"
          ? models.options
              .flatMap((option) =>
                "options" in option ? option.options : [option]
              )
              .map(({ value, name }) => ({ id: value, name }))
          : [],
    };
  } catch (error) {
    throw agentError(options.agent, error);
  } finally {
    close();
  }
}

/** Has the agent's session go on with `model` from its next prompt. */
export const setSessionModel = (
  { agent }: AgentProcess,
  sessionId: string,
  model: string
) =>
  agent.request(methods.agent.session.setConfigOption, {
    sessionId,
    configId: MODEL_OPTION,
    value: model,
  });
