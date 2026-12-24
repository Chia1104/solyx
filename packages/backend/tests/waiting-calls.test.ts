import { foldEvents } from "@chia1104/motoko-wire";
import type { MotokoEvent } from "@chia1104/motoko-wire";
import { expect, test } from "vite-plus/test";

import { createWaitingCalls } from "../src/modules/agent/waiting-calls.ts";

const asks = (toolCallId: string): MotokoEvent => ({
  type: "approval:request",
  toolCallId,
  toolName: "remove",
  tier: "guarded",
  args: {},
});

const answers = (toolCallId: string): MotokoEvent => ({
  type: "approval:resolved",
  toolCallId,
  approved: true,
});

/** Folds each conversation's events as they come, telling the calls each view. */
function conversations() {
  const calls = createWaitingCalls();
  const events = new Map<string, MotokoEvent[]>();

  const follow = (sessionId: string, event: MotokoEvent) => {
    const all = [...(events.get(sessionId) ?? []), event];

    events.set(sessionId, all);

    return calls.follow(sessionId, foldEvents(all));
  };

  return { calls, follow };
}

test("a conversation waits until every call it asked about is answered", () => {
  const { calls, follow } = conversations();

  expect(follow("a", { type: "run:start" })).toBe(true);
  expect(calls.sessions()).toEqual([]);

  expect(follow("a", asks("call-1"))).toBe(true);
  follow("a", asks("call-2"));
  follow("b", { type: "run:start" });
  follow("b", asks("call-3"));

  expect(calls.sessions()).toEqual(["a", "b"]);

  expect(follow("a", answers("call-1"))).toBe(true);
  expect(calls.sessions()).toEqual(["a", "b"]);

  follow("a", answers("call-2"));

  expect(calls.sessions()).toEqual(["b"]);
});

test("a question still open ends with its run, and is dropped with its conversation", () => {
  const { calls, follow } = conversations();

  follow("a", { type: "run:start" });
  follow("a", asks("call-1"));
  follow("b", { type: "run:start" });
  follow("b", asks("call-2"));

  expect(follow("a", { type: "run:end", reason: "aborted" })).toBe(true);
  expect(calls.sessions()).toEqual(["b"]);

  calls.forget("b");

  expect(calls.sessions()).toEqual([]);
});

test("what a reply streams changes nothing the tray shows", () => {
  const { follow } = conversations();

  follow("a", { type: "run:start" });

  expect(
    follow("a", {
      type: "assistant:delta",
      messageId: "1",
      channel: "text",
      delta: "Hi",
    })
  ).toBe(false);
});
