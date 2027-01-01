/**
 * An agent that speaks the Agent Client Protocol as Claude Code's adapter does, for tests to run in
 * a process of its own. It does what each message's JSON says, step by step, and keeps its sessions
 * in a file of its folder, so a later process finds them.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Readable, Writable } from "node:stream";

import {
  RequestError,
  agent,
  methods,
  ndJsonStream,
} from "@agentclientprotocol/sdk";
import type {
  NewSessionRequest,
  SessionUpdate,
} from "@agentclientprotocol/sdk";
import type { JsonObject } from "@chia1104/motoko-core";
import { noop } from "es-toolkit";

/** What a message has the agent do. */
export type Step =
  | { say: string }
  | { think: string }
  /** Says the whole prompt it was sent, or what it was set up with. */
  | { repeat: "prompt" | "setup" }
  | { title: string }
  | { used: number }
  /** Calls a tool of the app's, or only says it does where `unsent`. */
  | { call: string; args?: JsonObject; id: string; unsent?: boolean }
  /** Calls several at once. */
  | { calls: { call: string; args?: JsonObject; id: string }[] }
  /** Says which tools its model is offered. */
  | { offers: string[] }
  /** Uses a tool of its own. */
  | { uses: string }
  /** Waits until the run is stopped. */
  | { wait: true }
  | { fail: number }
  | { exit: true };

const FILE = join(process.cwd(), "sessions.json");

const PREFIX = "mcp__solyx__";

const kept = (): string[] =>
  existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : [];

const keep = (ids: string[]) => writeFileSync(FILE, JSON.stringify(ids));

let setup: NewSessionRequest | undefined;

let cancelled: () => void = noop;

/** What the app's tool server answers a request with. */
async function askApp(method: string, params: JsonObject) {
  const server = setup?.mcpServers[0];

  if (!server || !("url" in server)) throw new Error("No server");

  const response = await fetch(server.url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...Object.fromEntries(
        server.headers.map(({ name, value }) => [name, value])
      ),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });

  const body = await response.text();
  const data = body.match(/^data: (\{.+)$/m)?.[1] ?? body;

  return JSON.parse(data);
}

function opened(params: NewSessionRequest) {
  setup = params;
}

const peer = agent({ name: "fake" })
  .onRequest(methods.agent.initialize, () => ({
    protocolVersion: 1,
    agentCapabilities: {},
  }))
  .onRequest(methods.agent.auth.status, () => ({ state: "authenticated" }))
  .onRequest(methods.agent.session.options, () => ({
    configOptions: [
      {
        id: "model",
        name: "Model",
        type: "select",
        currentValue: "default",
        options: [
          { value: "default", name: "Default" },
          { value: "opus", name: "Opus" },
        ],
      },
    ],
  }))
  .onRequest(methods.agent.session.new, ({ params }) => {
    const sessionId = `s${kept().length + 1}-${process.pid}`;

    keep([...kept(), sessionId]);
    opened(params);

    return { sessionId };
  })
  .onRequest(methods.agent.session.resume, ({ params }) => {
    if (!kept().includes(params.sessionId)) {
      throw new RequestError(-32_002, "Resource not found");
    }

    opened({ ...params, mcpServers: params.mcpServers ?? [] });

    return {};
  })
  .onRequest(methods.agent.session.delete, ({ params }) => {
    keep(kept().filter((id) => id !== params.sessionId));

    return {};
  })
  .onRequest(methods.agent.session.setConfigOption, ({ params, client }) => {
    void client.notify(methods.client.session.update, {
      sessionId: params.sessionId,
      update: {
        sessionUpdate: "session_info_update",
        title: `on ${String(params.value)}`,
      },
    });

    return { configOptions: [] };
  })
  .onNotification(methods.agent.session.cancel, () => cancelled())
  .onRequest(methods.agent.session.prompt, async ({ params, client }) => {
    const { sessionId, prompt } = params;

    const text = prompt
      .map((block) => (block.type === "text" ? block.text : block.type))
      .join("\n");

    const update = (change: SessionUpdate) =>
      client.notify(methods.client.session.update, {
        sessionId,
        update: change,
      });

    const say = (said: string) =>
      update({
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: said },
      });

    let stopped = false;

    const stop = new Promise<void>((resolve) => {
      cancelled = () => {
        stopped = true;
        resolve();
      };
    });

    const written = text.match(/<user_message>\n([\s\S]*?)\n<\/user_message>/);

    const steps: Step[] = written?.[1].startsWith("[")
      ? JSON.parse(written[1])
      : [{ repeat: "prompt" }];

    const call = async (name: string, args: JsonObject = {}, id: string) => {
      const { result, error } = await askApp("tools/call", {
        name,
        arguments: args,
        _meta: { "claudecode/toolUseId": id },
      });

      await say(`[${error?.message ?? result.content[0].text}]`);
    };

    const draft = (name: string, id: string) =>
      update({
        sessionUpdate: "tool_call",
        toolCallId: id,
        title: name,
        name,
        status: "pending",
      });

    for (const step of steps) {
      if (stopped) break;

      if ("say" in step) await say(step.say);
      else if ("think" in step) {
        await update({
          sessionUpdate: "agent_thought_chunk",
          content: { type: "text", text: step.think },
        });
      } else if ("repeat" in step) {
        await say(step.repeat === "prompt" ? text : JSON.stringify(setup));
      } else if ("title" in step) {
        await update({
          sessionUpdate: "session_info_update",
          title: step.title,
        });
      } else if ("used" in step) {
        await update({
          sessionUpdate: "usage_update",
          used: step.used,
          size: 1000,
        });
      } else if ("calls" in step) {
        await Promise.all(
          step.calls.map((each) => call(each.call, each.args, each.id))
        );
      } else if ("call" in step) {
        await draft(`${PREFIX}${step.call}`, step.id);

        if (step.unsent) {
          await update({
            sessionUpdate: "tool_call_update",
            toolCallId: step.id,
            status: "failed",
          });
        } else {
          await Promise.race([call(step.call, step.args, step.id), stop]);
        }
      } else if ("offers" in step) {
        await client.notify("_claude/sdkMessage", {
          sessionId,
          message: { type: "system", subtype: "init", tools: step.offers },
        });
      } else if ("uses" in step) await draft(step.uses, "own");
      else if ("wait" in step) await stop;
      else if ("fail" in step) throw new RequestError(step.fail, "Failed");
      else process.exit(1);
    }

    return {
      stopReason: stopped ? "cancelled" : "end_turn",
      usage: { inputTokens: 3, outputTokens: 5, cachedReadTokens: 7 },
    };
  });

peer.connect(
  ndJsonStream(
    Writable.toWeb(process.stdout),
    // SAFETY: Node types its web streams apart from the global ones it implements.
    Readable.toWeb(process.stdin) as ReadableStream<Uint8Array>
  )
);
