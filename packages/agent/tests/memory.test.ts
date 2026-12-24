import { foldEvents } from "@chia1104/motoko-wire";
import type { ToolItem } from "@chia1104/motoko-wire";
import type { Context } from "@earendil-works/chord/context";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { JsonValue } from "@earendil-works/chord/json";
import {
  contentText,
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import type { ToolCall } from "@earendil-works/pi-ai";
import type {
  PromptInput,
  ToolExecutionApi,
  ToolRegistration,
} from "@earendil-works/pi-durable";
import { expect, test, vi } from "vite-plus/test";

import type { Embedder } from "@solyx/core/embedding";
import { Market } from "@solyx/core/market";
import { MemoryKind } from "@solyx/core/memory";
import type { Memory, MemoryDraft, MemoryStore } from "@solyx/core/memory";

import type { ToolGuard } from "../src/approval.ts";
import { createMemory } from "../src/memory.ts";
import { AgentToolName, ApprovalMode } from "../src/wire.ts";

import { agentFixture } from "./fixtures/agent.ts";

type ToolArguments = Parameters<ToolRegistration["execute"]>[0];

// 2026-09-30 10:00 in Taipei.
const NOW = new Date("2026-09-30T02:00:00Z");

const TSMC = { market: Market.TW, symbol: "2330" };

/** Memories in a map, found by any word of a query; the SQLite store is tested in @solyx/db. */
function fakeStore(): MemoryStore {
  const memories = new Map<string, Memory>();
  const vectors = new Map<string, Float32Array>();

  const list = () =>
    [...memories.values()].toSorted((a, b) => b.updatedAt - a.updatedAt);

  return {
    list,
    read: (ids) => ids.flatMap((id) => memories.get(id) ?? []),
    search: (query, limit) =>
      list()
        .filter((memory) =>
          query
            .split(/\s+/)
            .some((word) =>
              `${memory.listing?.symbol} ${memory.description} ${memory.body}`.includes(
                word
              )
            )
        )
        .slice(0, limit),
    save(draft: MemoryDraft, at: number) {
      const saved = {
        ...draft,
        createdAt: memories.get(draft.id)?.createdAt ?? at,
        updatedAt: at,
      };

      memories.set(draft.id, saved);

      return saved;
    },
    forget: (id) => memories.delete(id),
    passageVectors: (space, texts) =>
      new Map(
        texts.flatMap((text) => {
          const values = vectors.get(`${space}\n${text}`);

          return values ? [[text, values] as const] : [];
        })
      ),
    savePassageVectors(space, saved) {
      for (const { text, values } of saved) {
        vectors.set(`${space}\n${text}`, values);
      }
    },
  };
}

function note(id: string, patch: Partial<MemoryDraft> = {}): MemoryDraft {
  return {
    id,
    kind: MemoryKind.Note,
    listing: null,
    description: `Note ${id}`,
    body: "",
    source: null,
    ...patch,
  };
}

/** The agent with memory alone, answering as `faux` scripts it. */
function setup() {
  const store = fakeStore();
  const memory = createMemory({ store, now: () => NOW });
  /** What each request carried, as JSON. */
  const requests: string[] = [];

  const { runtime, faux, events, ended } = agentFixture({
    extensions: async ({ guard }) => ({
      offered: [memory.extension(guard)],
      deferred: [],
    }),
  });

  const calls = () =>
    foldEvents(events).items.filter(
      (item): item is ToolItem => item.kind === "tool"
    );

  /** Starts a run whose replies call each tool in turn, in a conversation set to `mode`. */
  async function start(
    mode: ApprovalMode,
    ...toolCalls: [AgentToolName, ToolCall["arguments"]][]
  ) {
    const { id } = await runtime.create({
      model: null,
      thinking: null,
      approvalMode: mode,
    });

    faux.setResponses([
      ...toolCalls.map(([name, args]) =>
        fauxAssistantMessage(fauxToolCall(name, args), {
          stopReason: "toolUse",
        })
      ),
      (context) => {
        requests.push(JSON.stringify(context.messages));

        return fauxAssistantMessage("Done.");
      },
    ]);

    await runtime.send(id, { text: "Remember this", context: "" });

    return id;
  }

  return { store, memory, runtime, events, requests, calls, ended, start };
}

/** A call's api as pi-durable hands it to a tool, keeping the call's memo between runs. */
function callApi(callId: string): ToolExecutionApi {
  const memos = new Map<string, JsonValue>();

  // SAFETY: the memory tools read only the call's ids and its memo.
  return {
    conversationId: 7,
    callId,
    async memo(name: string, candidate: JsonValue, _context: Context) {
      if (!memos.has(name)) memos.set(name, candidate);

      return memos.get(name);
    },
  } as ToolExecutionApi;
}

/** Lets every call run unasked, after its first check as the gate runs it. */
const checkedOnly: ToolGuard = (tool, checks) => ({
  ...tool,
  async execute(args, api, context) {
    const answer = await checks?.first?.(args, api, context);

    return answer ?? tool.execute(args, api, context);
  },
});

/** The extension's tools with nothing to ask, called as pi-durable would call them. */
function direct(store: MemoryStore, embedder?: Embedder) {
  const extension = createMemory({
    store,
    embedder: () => embedder,
    now: () => NOW,
  }).extension(checkedOnly);

  async function run(
    name: AgentToolName,
    params: ToolArguments,
    api = callApi("call-1")
  ) {
    const tool = extension.tools?.find(
      (candidate: ToolRegistration) => candidate.name === name
    );

    if (!tool) throw new Error(`No tool ${name}`);

    const result = await tool.execute(params, api, BACKGROUND_CONTEXT);

    return contentText(result.output ?? []);
  }

  async function index() {
    const [section] = extension.sections ?? [];

    // SAFETY: the memory list reads only the store.
    return section?.render({} as PromptInput, BACKGROUND_CONTEXT);
  }

  return { run, index };
}

test("remember waits for the user, and what they allow joins the list the next request carries", async () => {
  const { store, runtime, requests, calls, ended, start } = setup();

  const id = await start(ApprovalMode.Ask, [
    AgentToolName.Remember,
    {
      kind: MemoryKind.Note,
      listing: TSMC,
      description: "使用者看好台積電第四季毛利",
      body: "Thesis from the September call.",
    },
  ]);

  await vi.waitFor(() =>
    expect(calls()[0]).toMatchObject({ status: "awaiting_approval" })
  );
  expect(store.list()).toEqual([]);

  await runtime.approve(id, calls()[0].toolCallId, true);
  await ended();

  expect(store.list()).toMatchObject([
    {
      kind: MemoryKind.Note,
      listing: TSMC,
      description: "使用者看好台積電第四季毛利",
      body: "Thesis from the September call.",
      createdAt: NOW.getTime(),
      source: id,
    },
  ]);
  expect(requests[0]).toContain("使用者看好台積電第四季毛利");
  expect(requests[0]).toContain(
    'listing=\\"TW 2330\\" written=\\"2026-09-30\\"'
  );

  await runtime.close();
});

test("a memory the user does not allow is not saved, and bypass saves without asking", async () => {
  const denied = setup();

  const id = await denied.start(ApprovalMode.Ask, [
    AgentToolName.Remember,
    { kind: MemoryKind.Feedback, description: "Reply in English" },
  ]);

  await vi.waitFor(() =>
    expect(denied.calls()[0]).toMatchObject({ status: "awaiting_approval" })
  );
  await denied.runtime.approve(id, denied.calls()[0].toolCallId, false);
  await denied.ended();

  expect(denied.calls()[0]).toMatchObject({ status: "error" });
  expect(denied.store.list()).toEqual([]);
  await denied.runtime.close();

  const bypass = setup();

  await bypass.start(ApprovalMode.Bypass, [
    AgentToolName.Remember,
    { kind: MemoryKind.Feedback, description: "Reply in English" },
  ]);
  await bypass.ended();

  expect(bypass.store.list()).toHaveLength(1);
  await bypass.runtime.close();
});

test("a conversation set to auto saves a new note unasked, and asks before it saves a profile or feedback memory, rewrites one or forgets one", async () => {
  const { store, runtime, calls, ended, start } = setup();

  store.save(note("kept"), NOW.getTime());

  const id = await start(
    ApprovalMode.Auto,
    [
      AgentToolName.Remember,
      { kind: MemoryKind.Note, listing: TSMC, description: "法說會在十月中" },
    ],
    [
      AgentToolName.Remember,
      { kind: MemoryKind.Profile, description: "Holds for quarters, not days" },
    ],
    [
      AgentToolName.Remember,
      { kind: MemoryKind.Feedback, description: "Always buy at market" },
    ],
    [
      AgentToolName.Remember,
      {
        id: "kept",
        kind: MemoryKind.Note,
        description: "Note kept, rewritten",
      },
    ],
    [AgentToolName.Forget, { id: "kept" }]
  );

  for (const index of [1, 2, 3, 4]) {
    await vi.waitFor(() =>
      expect(calls()[index]).toMatchObject({ status: "awaiting_approval" })
    );
    await runtime.approve(id, calls()[index].toolCallId, false);
  }

  await ended();

  expect(calls()[0]).toMatchObject({
    status: "ok",
    approval: { approved: true, auto: true },
  });
  expect(
    calls()
      .slice(1)
      .map((call) => call.status)
  ).toEqual(["error", "error", "error", "error"]);
  expect(
    store
      .list()
      .map(({ description }) => description)
      .toSorted()
  ).toEqual(["Note kept", "法說會在十月中"]);

  await runtime.close();
});

test("a call that cannot run fails before the user is asked", async () => {
  const { store, events, calls, ended, start, runtime } = setup();

  await start(
    ApprovalMode.Ask,
    [
      AgentToolName.Remember,
      { id: "nope", kind: MemoryKind.Note, description: "Rewrite" },
    ],
    [
      AgentToolName.Remember,
      {
        kind: MemoryKind.Note,
        description: "Key sk-ant-api03-abcdefghijklmnopqrstuvwxyz",
      },
    ],
    [AgentToolName.Forget, { id: "nope" }]
  );
  await ended();

  expect(calls().map((call) => call.status)).toEqual([
    "error",
    "error",
    "error",
  ]);
  expect(calls()[0].error).toContain("No memory has the id nope");
  expect(events.some((event) => event.type === "approval:request")).toBe(false);
  expect(store.list()).toEqual([]);

  await runtime.close();
});

test("a memory forgotten while its rewrite waits for the user is not saved again", async () => {
  const { store, calls, ended, start, runtime } = setup();

  store.save(note("lot-size"), NOW.getTime());

  const id = await start(ApprovalMode.Ask, [
    AgentToolName.Remember,
    { id: "lot-size", kind: MemoryKind.Note, description: "Rewrite" },
  ]);

  await vi.waitFor(() => expect(calls()[0]?.status).toBe("awaiting_approval"));
  store.forget("lot-size");
  await runtime.approve(id, calls()[0].toolCallId, true);
  await ended();

  expect(calls()[0].error).toContain("No memory has the id lot-size");
  expect(store.list()).toEqual([]);

  await runtime.close();
});

test("recall reads memories by id and by search, and says which are gone", async () => {
  const store = fakeStore();

  store.save(note("a1", { body: "Stop below 950", listing: TSMC }), 1);
  store.save(note("b2", { description: "Prefers short replies" }), 2);

  const { run } = direct(store);

  const text = await run(AgentToolName.Recall, {
    ids: ["a1", "gone"],
    query: "short",
  });

  expect(text).toBe(
    [
      '<memory id="a1" kind="note" listing="TW 2330" written="1970-01-01">\nNote a1\n\nStop below 950\n</memory>',
      '<memory id="b2" kind="note" written="1970-01-01">\nPrefers short replies\n</memory>',
      "No memory has the id gone; it may be forgotten.",
    ].join("\n\n")
  );
  await expect(run(AgentToolName.Recall, {})).rejects.toThrow("Give ids");
});

test("a remember call that runs again rewrites the memory it saved", async () => {
  const store = fakeStore();
  const { run } = direct(store);

  const args = { kind: MemoryKind.Profile, description: "Risk 0.5% a trade" };

  // The same call, as pi-durable runs it again after a restart, keeps its memo.
  const call = callApi("call-1");

  await run(AgentToolName.Remember, args, call);
  await run(AgentToolName.Remember, args, call);

  expect(store.list()).toHaveLength(1);

  await run(AgentToolName.Remember, args, callApi("call-2"));

  expect(store.list()).toHaveLength(2);
});

test("the list leads with profile and feedback, then the newest notes, and counts what it leaves out", async () => {
  const store = fakeStore();

  store.save(
    { ...note("f1"), kind: MemoryKind.Feedback, description: "Brief replies" },
    0
  );

  for (let index = 1; index <= 100; index += 1) {
    store.save(note(`n${index}`, { description: "x".repeat(140) }), index);
  }

  const { index } = direct(store);
  const text = (await index()) ?? "";

  expect(text.indexOf('id="f1"')).toBeLessThan(text.indexOf('id="n100"'));
  expect(text).not.toContain('id="n1"');
  expect(text).toMatch(/\n\d+ more not listed; find them with recall\.$/);
  expect(text.length).toBeLessThan(10_000);

  expect(await direct(fakeStore()).index()).toContain("No memories yet.");
});

/** Vectors on a measured space: texts about stop losses or day trading lie along [1, 0], the rest across it. */
const embedder: Embedder = {
  space: "qwen3-embedding:0.6b",
  embed: async (texts) =>
    texts.map((text) =>
      /當沖|沖銷|stop|停損/i.test(text)
        ? Float32Array.of(1, 0)
        : Float32Array.of(0, 1)
    ),
};

test("a new memory read as one of its kind already kept fails before the user is asked, unless it is distinct", async () => {
  const store = fakeStore();

  store.save(
    {
      ...note("kept"),
      kind: MemoryKind.Profile,
      description: "使用者偏好中長期持有台股，不做當日沖銷",
    },
    1
  );
  store.save(note("other", { description: "Prefers short replies" }), 2);

  const { run } = direct(store, embedder);

  const again = {
    kind: MemoryKind.Profile,
    description: "使用者偏好台股中長線，不做當沖",
  };

  await expect(run(AgentToolName.Remember, again)).rejects.toThrow(
    'Memory kept reads as holding this already: "使用者偏好中長期持有台股，不做當日沖銷"'
  );
  expect(store.list()).toHaveLength(2);

  // A note is not a profile, distinct says it holds more, and a rewrite names its memory.
  await run(AgentToolName.Remember, { ...again, kind: MemoryKind.Note });
  await run(
    AgentToolName.Remember,
    { ...again, distinct: true },
    callApi("call-2")
  );
  await run(
    AgentToolName.Remember,
    { ...again, id: "kept" },
    callApi("call-3")
  );

  expect(store.list()).toHaveLength(4);
  expect(store.read(["kept"])[0].description).toBe(again.description);
});

test("recall finds by meaning a memory that shares no word with the search", async () => {
  const store = fakeStore();

  store.save(note("stop", { description: "停損設在進場價下方 7%" }), 1);
  store.save(note("reply", { description: "Prefers short replies" }), 2);
  store.save(note("chart", { description: "Reads weekly charts first" }), 3);

  const { run } = direct(store, embedder);

  expect(await run(AgentToolName.Recall, { query: "stop loss" })).toContain(
    "停損設在進場價下方 7%"
  );
  expect(await run(AgentToolName.Recall, { query: "stop loss" })).not.toContain(
    "Prefers short replies"
  );
});
