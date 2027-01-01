import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Writable } from "node:stream";

import { foldEvents } from "@chia1104/motoko-wire";
import type { MotokoEvent } from "@chia1104/motoko-wire";
import { noop } from "es-toolkit";
import { onTestFinished, vi } from "vite-plus/test";

import { ExternalAgent } from "@solyx/core/external-agent";

import type { KeptEvent } from "../../src/external-log.ts";
import type { StartAdapter } from "../../src/external-process.ts";
import { createExternalRuntime } from "../../src/external-runtime.ts";
import type {
  AgentCopy,
  ExternalRuntimeOptions,
  ExternalSession,
  ExternalSessionStore,
} from "../../src/external-runtime.ts";
import { ApprovalMode } from "../../src/wire.ts";

import type { Step } from "./acp-agent.ts";

/** Keeps conversations in memory, as the app's database keeps them. */
export function memoryStore(): ExternalSessionStore {
  const sessions = new Map<string, ExternalSession>();
  const events: (KeptEvent & { sessionId: string })[] = [];
  const copies = new Map<string, AgentCopy>();

  return {
    sessions: () => [...sessions.values()],
    session: (id) => sessions.get(id),
    add: (session) => void sessions.set(session.id, session),
    change(id, change) {
      const session = sessions.get(id);

      if (session) sessions.set(id, { ...session, ...change });
    },
    remove(id) {
      const session = sessions.get(id);

      sessions.delete(id);

      if (session?.agentSessionId) {
        const { agent, agentSessionId } = session;

        copies.set(id, { id, agent, agentSessionId });
      }
    },
    copies: () => [...copies.values()],
    forget: (id) => void copies.delete(id),
    append(sessionId, event) {
      const entry = events.length + 1;

      events.push({ sessionId, entry, event });

      return entry;
    },
    events: (sessionId, after) =>
      events.filter(
        (kept) => kept.sessionId === sessionId && kept.entry > after
      ),
    unended: () =>
      [...sessions.keys()].filter(
        (id) =>
          events.findLast(
            ({ sessionId, event }) =>
              sessionId === id && event.type.startsWith("run:")
          )?.event.type === "run:start"
      ),
  };
}

const SCRIPT = join(import.meta.dirname, "acp-agent.ts");

/** Starts the scripted agent in place of the app's copy of the adapter. */
export const startScripted: StartAdapter = async (_agent, { cwd, env }) => {
  const child = spawn(process.execPath, [SCRIPT], {
    cwd,
    env,
    stdio: ["pipe", "pipe", "inherit"],
  });

  const exited = new Promise<void>((resolve) => {
    child.once("exit", () => resolve());
  });

  // One that ended may still be written to.
  child.stdin.on("error", noop);

  return {
    input: Writable.toWeb(child.stdin),
    // SAFETY: Node types its web streams apart from the global ones it implements.
    output: Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>,
    end: () => child.stdin.end(),
    kill: () => child.kill("SIGKILL"),
    onExit: (listener) => void exited.then(listener),
  };
};

const SETUP = {
  model: { provider: ExternalAgent.ClaudeCode, id: "default" },
  thinking: null,
  approvalMode: ApprovalMode.Ask,
};

/** External conversations on the scripted agent, each in a folder the test erases. */
export async function externalFixture({
  store = memoryStore(),
  ...options
}: Partial<ExternalRuntimeOptions> = {}) {
  const folder = await mkdtemp(join(tmpdir(), "solyx-external-"));
  const events = new Map<string, MotokoEvent[]>();
  const started = vi.fn(startScripted);
  const named = vi.fn();

  const install = async () => ({
    program: "claude",
    path: process.env.PATH,
  });

  const runtime = createExternalRuntime({
    store,
    version: "1.0.0",
    install,
    erasingInstall: install,
    workspace: (id) => join(folder, id),
    prompt: async () => "You are the market analyst inside Solyx.",
    tools: [],
    start: started,
    onNamed: named,
    onEvent: (id, event) =>
      void events.set(id, [...(events.get(id) ?? []), event]),
    ...options,
  });

  onTestFinished(async () => {
    await runtime.close();
    await rm(folder, { recursive: true, force: true });
  });

  const ends = (id: string) =>
    (events.get(id) ?? []).filter(({ type }) => type === "run:end").length;

  return {
    runtime,
    store,
    started,
    named,
    events: (id: string) => events.get(id) ?? [],
    view: (id: string) => foldEvents(events.get(id) ?? []),
    create: async () => (await runtime.create(SETUP)).id,
    /** Sends what the agent is to do as a message of the user's. */
    send: (id: string, ...steps: Step[]) =>
      runtime.send(id, { text: JSON.stringify(steps), context: "time: now" }),
    ended: (id: string, count = 1) =>
      vi.waitFor(
        () => {
          if (ends(id) < count) throw new Error("The run goes on");
        },
        { timeout: 10_000, interval: 5 }
      ),
    /** The sessions the agent keeps of a conversation, by its own ids. */
    agentSessions: async (id: string): Promise<string[]> =>
      JSON.parse(await readFile(join(folder, id, "sessions.json"), "utf8")),
    folder: (id: string) => join(folder, id),
  };
}
