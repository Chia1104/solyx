import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";

import { defineDelegate, defineTool } from "@chia1104/motoko-core";
import { applyEvent, emptySessionView } from "@chia1104/motoko-wire";
import type { Cursor, MotokoSessionView } from "@chia1104/motoko-wire";
import { noop } from "es-toolkit";
import { expect, test, vi } from "vite-plus/test";
import * as z from "zod";

import { ExternalAgent, isExternalSession } from "@solyx/core/external-agent";

import { ToolTier } from "../src/approval.ts";
import { readExternalAgent } from "../src/external-process.ts";
import { createToolServer } from "../src/external-tools.ts";
import { motionAgents } from "../src/magi.ts";
import { AgentToolName } from "../src/wire.ts";

import {
  externalFixture,
  memoryStore,
  startScripted,
} from "./fixtures/external.ts";

const PROGRAMS = async () => ({
  adapter: "adapter",
  cli: "cli",
  path: process.env.PATH,
});

/** A tool that answers with the symbol it was asked about, counting its calls. */
function quotes(tier: ToolTier = ToolTier.Read) {
  const execute = vi.fn(async ({ symbol }: { symbol: string }) => ({
    text: `${symbol} 1000`,
    details: { symbol },
  }));

  return {
    execute,
    tool: defineTool({
      name: "get_quotes",
      tier,
      description: "Quotes",
      parameters: z.object({ symbol: z.string() }),
      execute,
    }),
  };
}

/** The app's proposing tool, which keeps what it was asked to propose. */
function proposing() {
  const propose = vi.fn(async () => ({ text: "Proposal waits." }));

  return {
    propose,
    tool: defineDelegate({
      name: AgentToolName.ProposeOrder,
      tier: ToolTier.Read,
      description: "Proposes",
      parameters: z.object({ shares: z.number() }),
      agents: motionAgents,
      start: propose,
      finish: async () => ({ text: "" }),
    }),
  };
}

test("a run calls the app's tools and tells the thread as the app's own agent's does", async () => {
  const { tool, execute } = quotes();

  const { runtime, view, create, send, ended, named } = await externalFixture({
    tools: [tool],
  });

  const id = await create();

  expect(isExternalSession(id)).toBe(true);

  await send(
    id,
    { think: "Look it up." },
    { say: "Reading " },
    { say: "the quote." },
    { call: "get_quotes", args: { symbol: "2330" }, id: "c1" },
    { used: 42 },
    { title: "TSMC's price" }
  );
  await ended(id);

  expect(execute).toHaveBeenCalledOnce();
  expect(view(id)).toMatchObject({
    status: "idle",
    items: [
      { kind: "user" },
      {
        kind: "assistant",
        text: "Reading the quote.",
        thinking: "Look it up.",
        streaming: false,
      },
      {
        kind: "tool",
        toolCallId: "c1",
        toolName: "get_quotes",
        status: "ok",
        args: { symbol: "2330" },
        details: { symbol: "2330" },
      },
      {
        kind: "assistant",
        text: "[2330 1000]",
        usage: { input: 3, output: 5, cacheRead: 7 },
      },
    ],
  });

  expect(await runtime.view(id)).toEqual(view(id));
  expect(await runtime.contextTokens(id)).toBe(42);
  expect(named).toHaveBeenCalledWith(id);
  expect(runtime.sessions()).toMatchObject([
    {
      id,
      title: "TSMC's price",
      status: "idle",
      model: { provider: ExternalAgent.ClaudeCode, id: "default" },
    },
  ]);
});

test("the agent starts with only the app's tools, and what the user typed never opens the prompt", async () => {
  const { view, create, send, ended, runtime } = await externalFixture({
    tools: [quotes().tool],
  });

  const id = await create();

  await send(id, { repeat: "setup" });
  await ended(id);

  expect(view(id).items.at(-1)).toMatchObject({
    text: expect.stringContaining(
      JSON.stringify({
        tools: [],
        settingSources: [],
        strictMcpConfig: true,
      }).slice(1, -1)
    ),
  });

  await runtime.send(id, { text: "/context", context: "time: now" });
  await ended(id, 2);

  // An agent takes a message that starts with a slash as a command of its own.
  expect(view(id).items.at(-1)).toMatchObject({
    text: "<user_message>\n/context\n</user_message>\n<app_context>\ntime: now\n</app_context>",
  });
});

test("only tools that never ask are served, without those withheld", async () => {
  const guarded = quotes(ToolTier.Guarded);

  const withheld = defineTool({
    name: "web_search",
    tier: ToolTier.Read,
    description: "Searches",
    parameters: z.object({}),
    execute: async () => ({ text: "" }),
  });

  const { view, create, send, ended } = await externalFixture({
    tools: [guarded.tool, withheld],
    withheld: async () => ["web_search"],
  });

  const id = await create();

  await send(id, {
    call: "get_quotes",
    args: { symbol: "2330" },
    id: "c1",
  });
  await ended(id);

  expect(guarded.execute).not.toHaveBeenCalled();
  expect(view(id).items.at(-1)).toMatchObject({
    text: "[No tool named get_quotes]",
  });
});

test("a message takes one proposal, however many calls it makes at once", async () => {
  const { tool, propose } = proposing();

  const { view, create, send, ended } = await externalFixture({
    tools: [tool],
  });

  const id = await create();
  const propose1 = { call: "propose_order", args: { shares: 1 } };

  await send(id, {
    calls: [
      { ...propose1, id: "a" },
      { ...propose1, id: "b" },
    ],
  });
  await ended(id);

  expect(propose).toHaveBeenCalledOnce();
  expect(
    view(id)
      .items.filter((item) => item.kind === "tool")
      .map(({ status }) => status)
      .sort()
  ).toEqual(["error", "ok"]);

  // The next message may propose again.
  await send(id, { ...propose1, id: "c" });
  await ended(id, 2);

  expect(propose).toHaveBeenCalledTimes(2);
});

test("arguments the tool's schema refuses fail the call, and take no proposal", async () => {
  const { tool, propose } = proposing();

  const { view, create, send, ended } = await externalFixture({
    tools: [tool],
  });

  const id = await create();

  await send(
    id,
    { call: "propose_order", args: { shares: "many" }, id: "a" },
    { call: "propose_order", args: { shares: 1 }, id: "b" }
  );
  await ended(id);

  expect(propose).toHaveBeenCalledOnce();
  expect(view(id).items).toMatchObject([
    { kind: "user" },
    { kind: "tool", status: "error" },
    { kind: "assistant" },
    { kind: "tool", status: "ok" },
    { kind: "assistant" },
  ]);
});

test.each([
  ["says it offers", { offers: ["mcp__solyx__get_quotes", "Bash"] }, "Bash"],
  ["uses", { uses: "mcp__broker__order" }, "mcp__broker__order"],
])(
  "an agent that %s a tool that is not the app's is stopped",
  async (_what, step, name) => {
    const report = vi.fn();

    const { view, create, send, ended, started } = await externalFixture({
      onReport: report,
    });

    const id = await create();

    await send(id, step, { wait: true });
    await ended(id);

    expect(view(id).items.at(-1)).toMatchObject({
      kind: "notice",
      reason: "error",
      error: expect.stringContaining(name),
    });
    // What goes into a crash report says nothing of the agent's own words.
    expect(report.mock.calls).toEqual([
      [new Error("Claude Code was offered tools that are not Solyx's")],
    ]);

    // Its process went with it, so the next message starts another.
    await send(id, { say: "Hello" });
    await ended(id, 2);

    expect(started).toHaveBeenCalledTimes(2);
  }
);

test("a message sent while a run goes waits for it, and can be taken back", async () => {
  const { runtime, view, create, send, ended } = await externalFixture();
  const id = await create();

  await send(id, { say: "Working" }, { wait: true });

  const second = await send(id, { say: "Second" });
  const third = await send(id, { say: "Third" });

  expect(view(id).queued).toMatchObject([
    { submissionId: second },
    { submissionId: third },
  ]);
  expect(await runtime.withdraw(id, second)).toMatchObject({
    submissionId: second,
  });
  expect(await runtime.withdraw(id, second)).toBeNull();

  expect(await runtime.abort(id)).toMatchObject([{ submissionId: third }]);
  await ended(id);

  expect(view(id)).toMatchObject({
    status: "idle",
    items: [{ kind: "user" }, {}, { kind: "notice", reason: "aborted" }],
  });
  expect(view(id).queued).toBeUndefined();
});

test("a message that waited runs once the run before it ends", async () => {
  let finish = noop;

  const slow = new Promise<void>((resolve) => {
    finish = resolve;
  });

  const tool = defineTool({
    name: "slow",
    tier: ToolTier.Read,
    description: "Waits",
    parameters: z.object({}),
    execute: async () => {
      await slow;

      return { text: "done" };
    },
  });

  const { view, create, send, ended } = await externalFixture({
    tools: [tool],
  });

  const id = await create();

  await send(id, { call: "slow", id: "c1" });
  await send(id, { say: "Second" });
  finish();
  await ended(id, 2);

  expect(view(id).items.at(-1)).toMatchObject({ text: "Second" });
  expect(view(id).queued).toBeUndefined();
});

test("stopping a run stops the call it makes", async () => {
  const aborted = vi.fn();

  const tool = defineTool({
    name: "slow",
    tier: ToolTier.Read,
    description: "Waits",
    parameters: z.object({}),
    execute: (_args, { signal }) =>
      new Promise<never>((_resolve, reject) => {
        signal.addEventListener("abort", () => {
          aborted();
          reject(new Error("stopped"));
        });
      }),
  });

  const { runtime, view, create, send, ended } = await externalFixture({
    tools: [tool],
  });

  const id = await create();

  await send(id, { call: "slow", id: "c1" });
  await vi.waitFor(() =>
    expect(view(id).items.at(-1)).toMatchObject({ status: "running" })
  );
  await runtime.abort(id);
  await ended(id);

  expect(aborted).toHaveBeenCalledOnce();
  expect(view(id).items).toMatchObject([
    { kind: "user" },
    { kind: "tool", status: "aborted" },
    { kind: "notice", reason: "aborted" },
  ]);
});

test("a call the agent never sent ends as failed", async () => {
  const { view, create, send, ended } = await externalFixture({
    tools: [quotes().tool],
  });

  const id = await create();

  await send(id, { call: "get_quotes", id: "c1", unsent: true });
  await ended(id);

  expect(view(id).items.at(-1)).toMatchObject({
    kind: "tool",
    toolName: "get_quotes",
    status: "error",
  });
});

test("an agent that is not signed in says where to, and one that ends says so", async () => {
  const { view, create, send, ended } = await externalFixture();
  const id = await create();

  await send(id, { fail: -32_000 });
  await ended(id);

  expect(view(id).items.at(-1)).toMatchObject({
    kind: "notice",
    error: expect.stringContaining("run `claude` in a terminal"),
  });

  await send(id, { exit: true });
  await ended(id, 2);

  expect(view(id).items.at(-1)).toMatchObject({
    kind: "notice",
    error: "Claude Code ended",
  });
});

test("a message the agent cannot start for is refused before it is taken", async () => {
  const { runtime, events, create, send } = await externalFixture({
    programs: () => Promise.reject(new Error("Claude Code is switched off")),
  });

  const id = await create();

  await expect(send(id, { say: "Hello" })).rejects.toThrow("switched off");
  expect(events(id)).toEqual([]);
  expect((await runtime.session(id)).status).toBe("idle");
});

test("a conversation goes on in its agent's own session after a restart", async () => {
  const store = memoryStore();
  const first = await externalFixture({ store });
  const id = await first.create();

  await first.send(id, { say: "Hello" });
  await first.ended(id);
  await first.runtime.close();

  const second = await externalFixture({
    store,
    workspace: () => first.folder(id),
  });

  await second.runtime.send(id, { text: "And now?", context: "" });
  await second.ended(id);

  expect(second.view(id).items.at(-1)).toMatchObject({
    text: "<user_message>\nAnd now?\n</user_message>",
  });
  expect(await first.agentSessions(id)).toHaveLength(1);
});

test("an agent that no longer holds the conversation is told what was said in it", async () => {
  const store = memoryStore();
  const first = await externalFixture({ store });
  const id = await first.create();

  await first.send(id, { say: "TSMC closed at 1000." });
  await first.ended(id);
  await first.runtime.close();
  await rm(join(first.folder(id), "sessions.json"));

  const second = await externalFixture({
    store,
    workspace: () => first.folder(id),
  });

  const ask = (text: string) => second.runtime.send(id, { text, context: "" });

  await ask("And now?");
  await second.ended(id);
  await ask("Again?");
  await second.ended(id, 2);

  const replies = second
    .view(id)
    .items.flatMap((item) => (item.kind === "assistant" ? [item.text] : []));

  expect(replies[0]).toMatch(
    /^<earlier_conversation>[\s\S]+TSMC closed at 1000\.[\s\S]+And now\?/
  );
  expect(replies[1]).not.toContain("earlier_conversation");
});

test("a run the app's exit cut off is ended at the next start, and may be carried on", async () => {
  const store = memoryStore();
  const first = await externalFixture({ store });
  const id = await first.create();

  await first.send(id, { say: "Working" }, { wait: true });
  // As the events stand where the process dies before the run's end is kept.
  const cut = { ...store, unended: () => [id] };
  const second = await externalFixture({ store: cut });

  second.runtime.resume();

  expect((await second.runtime.view(id)).items.at(-1)).toMatchObject({
    kind: "notice",
    reason: "interrupted",
  });

  await second.runtime.continue(id, false);
  await second.ended(id);

  expect(second.view(id).items).toMatchObject([
    { kind: "assistant", text: expect.stringContaining("Carry on") },
  ]);
});

test("a follower resumes after its cursor, and one that joins mid-reply is told it whole", async () => {
  const { runtime, view, create, send, ended } = await externalFixture();
  const id = await create();

  await send(id, { say: "First." });
  await ended(id);

  let folded: MotokoSessionView = emptySessionView();
  let cursor: Cursor | undefined;

  async function followUntil(text: string) {
    const stop = new AbortController();

    for await (const item of runtime.events(id, cursor, stop.signal)) {
      folded = applyEvent(folded, item.event);
      cursor = item.cursor;

      const last = folded.items.at(-1);

      if (last?.kind === "assistant" && last.text === text) break;
    }
  }

  await followUntil("First.");
  await send(id, { say: "Second, " }, { wait: true });
  await followUntil("Second, ");
  await runtime.abort(id);
  await ended(id, 2);

  const stop = new AbortController();

  for await (const item of runtime.events(id, cursor, stop.signal)) {
    folded = applyEvent(folded, item.event);

    if (folded.status === "idle") break;
  }

  expect(folded).toEqual(view(id));
});

test("a cursor the store does not hold starts the follower over", async () => {
  const { runtime, create, send, ended } = await externalFixture();
  const id = await create();

  await send(id, { say: "First." });
  await ended(id);

  for await (const { event } of runtime.events(id, `${id}.999.-`)) {
    expect(event.type).toBe("stream:reset");
    break;
  }
});

test("a conversation changes its model but not its agent", async () => {
  const { runtime, create, send, ended, named } = await externalFixture();
  const id = await create();

  await send(id, { say: "Hello" });
  await ended(id);

  const pick = (provider: string, model: string) =>
    runtime.setModel(id, { model: { provider, id: model }, thinking: null });

  await pick(ExternalAgent.ClaudeCode, "opus");
  await expect(pick("anthropic", "opus")).rejects.toThrow("stays on the agent");

  await send(id, { say: "Hello" });
  await ended(id, 2);

  // The scripted agent names the conversation after the model it is set to.
  expect(named).toHaveBeenCalledOnce();
  expect((await runtime.session(id)).title).toBe("on opus");
});

test("deleting a conversation has the agent erase its own copy", async () => {
  const erased = vi.fn();
  let off = false;

  const { runtime, store, create, send, ended, folder } = await externalFixture(
    {
      // Switched off, it still erases.
      programs: () =>
        off ? Promise.reject(new Error("Switched off")) : PROGRAMS(),
      onReport: erased,
    }
  );

  const id = await create();

  await send(id, { say: "Hello" });
  await ended(id);
  off = true;
  await runtime.delete(id);

  expect(runtime.sessions()).toEqual([]);
  expect(store.copies()).toEqual([]);
  expect(erased).not.toHaveBeenCalled();
  expect(existsSync(folder(id))).toBe(false);
});

test("a copy that could not be erased is erased at a later start", async () => {
  const store = memoryStore();

  const first = await externalFixture({
    store,
    erasingPrograms: () => Promise.reject(new Error("Not installed")),
    onReport: noop,
  });

  const id = await first.create();

  await first.send(id, { say: "Hello" });
  await first.ended(id);
  await first.runtime.delete(id);

  expect(store.session(id)).toBeUndefined();
  expect(store.copies()).toMatchObject([{ id }]);

  const second = await externalFixture({
    store,
    workspace: () => first.folder(id),
  });

  second.runtime.resume();
  await vi.waitFor(() => expect(store.copies()).toEqual([]));
});

test("an agent switched off ends the run under way, and takes no message after it", async () => {
  let off = false;

  const { runtime, view, create, send, ended, started } = await externalFixture(
    {
      programs: () =>
        off ? Promise.reject(new Error("Switched off")) : PROGRAMS(),
    }
  );

  const id = await create();

  await send(id, { say: "Working" }, { wait: true });
  off = true;
  await runtime.stopAgent(ExternalAgent.ClaudeCode);
  await ended(id);

  expect(view(id).items.at(-1)).toMatchObject({
    kind: "notice",
    reason: "aborted",
  });
  await expect(send(id, { say: "Still there?" })).rejects.toThrow(
    "Switched off"
  );
  expect(started).toHaveBeenCalledOnce();
});

test("an agent still running is refused once it is switched off", async () => {
  let off = false;

  const { create, send, ended } = await externalFixture({
    programs: () =>
      off ? Promise.reject(new Error("Switched off")) : PROGRAMS(),
  });

  const id = await create();

  await send(id, { say: "Hello" });
  await ended(id);
  off = true;

  await expect(send(id, { say: "Hello" })).rejects.toThrow("Switched off");
});

test("a tool switched off while its agent runs answers no call", async () => {
  const { tool, execute } = quotes();
  const withheld: string[] = [];

  const { view, create, send, ended } = await externalFixture({
    tools: [tool],
    withheld: async () => withheld,
  });

  const id = await create();
  const call = { call: "get_quotes", args: { symbol: "2330" } };

  await send(id, { ...call, id: "a" });
  await ended(id);
  withheld.push("get_quotes");
  await send(id, { ...call, id: "b" });
  await ended(id, 2);

  expect(execute).toHaveBeenCalledOnce();
  expect(view(id).items.at(-1)).toMatchObject({
    text: "[No tool named get_quotes]",
  });
});

test("the tool server answers only a token it gave, and closes with its last conversation", async () => {
  const server = createToolServer();

  const { url, token, close } = await server.open({
    tools: [],
    call: async () => ({ text: "" }),
  });

  const ask = (authorization: string) =>
    fetch(url, {
      method: "POST",
      headers: {
        authorization,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });

  expect((await ask("Bearer wrong")).status).toBe(401);
  expect((await ask(`Bearer ${token}`)).status).toBe(200);

  close();
  await vi.waitFor(() => expect(ask(`Bearer ${token}`)).rejects.toThrow());
});

test("an agent's sign-in and models are read without a session", async () => {
  expect(
    await readExternalAgent({
      agent: ExternalAgent.ClaudeCode,
      programs: { adapter: "adapter", cli: "cli", path: process.env.PATH },
      cwd: import.meta.dirname,
      version: "1.0.0",
      start: startScripted,
    })
  ).toEqual({
    signedIn: true,
    models: [
      { id: "default", name: "Default" },
      { id: "opus", name: "Opus" },
    ],
  });
});
