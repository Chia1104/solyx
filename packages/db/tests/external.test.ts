import { fileURLToPath } from "node:url";

import { expect, test } from "vite-plus/test";

import { ExternalAgent } from "@solyx/core/external-agent";

import { openExternal } from "../src/external.ts";

import { testDatabase } from "./database.ts";

const MIGRATIONS = fileURLToPath(
  new URL("../migrations/external", import.meta.url)
);

const { open, reopen } = testDatabase("external", (path) =>
  openExternal(path, MIGRATIONS)
);

const session = (id: string) => ({
  id,
  agent: ExternalAgent.ClaudeCode,
  agentSessionId: null,
  model: "default",
  title: "",
  named: false,
  contextTokens: 0,
  createdAt: 1,
  updatedAt: 1,
});

const START = { type: "run:start" } as const;

const END = { type: "run:end", reason: "done" } as const;

test("a conversation and its events are kept across opens, each event in its place", () => {
  const first = open().store;

  first.add(session("a"));
  first.add(session("b"));
  first.change("a", { title: "TSMC", named: true, agentSessionId: "s1" });

  const start = first.append("a", START);

  first.append("b", START);

  const end = first.append("a", END);

  const { store } = reopen();

  expect(store.session("a")).toEqual({
    ...session("a"),
    title: "TSMC",
    named: true,
    agentSessionId: "s1",
  });
  expect(store.events("a", 0)).toEqual([
    { entry: start, event: START },
    { entry: end, event: END },
  ]);
  expect(store.events("a", start)).toEqual([{ entry: end, event: END }]);
});

test("only a conversation whose newest run never ended is unended", () => {
  const { store } = open();

  for (const id of ["ended", "cut", "idle"]) store.add(session(id));

  store.append("ended", START);
  store.append("ended", END);
  store.append("cut", START);
  store.append("cut", END);
  store.append("cut", START);
  store.append("cut", {
    type: "user",
    messageId: "m1",
    // Only an event's own type counts, not what a message says.
    text: '{"type":"run:end"}',
  });

  expect(store.unended()).toEqual(["cut"]);
});

test("what an agent keeps of a removed conversation is listed until it is forgotten", () => {
  const first = open().store;

  first.add({ ...session("a"), agentSessionId: "s1" });
  // One its agent never started on left nothing with it.
  first.add(session("b"));
  first.remove("a");
  first.remove("b");

  const { store } = reopen();

  expect(store.copies()).toEqual([
    { id: "a", agent: ExternalAgent.ClaudeCode, agentSessionId: "s1" },
  ]);

  store.forget("a");
  expect(store.copies()).toEqual([]);
});

test("a removed conversation takes its events, whose places are never given again", () => {
  const { store } = open();

  store.add(session("a"));
  store.add(session("b"));

  const last = store.append("a", START);

  store.remove("a");

  expect(store.session("a")).toBeUndefined();
  expect(store.events("a", 0)).toEqual([]);
  expect(store.append("b", START)).toBeGreaterThan(last);
});
