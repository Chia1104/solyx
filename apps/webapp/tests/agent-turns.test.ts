import type {
  MessageItem,
  SessionViewItem,
  ToolItem,
} from "@chia1104/motoko-wire";
import { expect, test } from "vite-plus/test";

import {
  StepKind,
  WorkKind,
  callCards,
  currentStep,
  stepCount,
  threadTurns,
  turnSeconds,
} from "../src/modules/agent/agent-turns.ts";

const user = (messageId: string, at = 0): MessageItem => ({
  kind: "user",
  messageId,
  text: "How is 2330?",
  at,
  streaming: false,
});

const reply = (
  messageId: string,
  fields: Partial<MessageItem> = {}
): MessageItem => ({
  kind: "assistant",
  messageId,
  text: "",
  streaming: false,
  ...fields,
});

const call = (
  toolCallId: string,
  fields: Partial<ToolItem> = {}
): ToolItem => ({
  kind: "tool",
  toolCallId,
  toolName: "get_candles",
  label: "get_candles",
  tier: "read",
  args: {},
  status: "ok",
  ...fields,
});

test("the work folds away and the last reply stands as the answer", () => {
  const [turn] = threadTurns([
    user("u1", 1_000),
    reply("m1", { thinking: "Read the bars.", text: "Reading the bars." }),
    call("c1"),
    reply("m2", { thinking: "It rose.", text: "2330 rose 2%.", at: 13_000 }),
  ]);

  expect(turn?.work.map((work) => work.kind)).toEqual([
    WorkKind.Thinking,
    WorkKind.Text,
    WorkKind.Tool,
    WorkKind.Thinking,
  ]);
  expect(turn?.answer?.messageId).toBe("m2");
  expect(turn && turnSeconds(turn)).toBe(12);
});

test("a reply a call followed is work, so the turn has no answer yet", () => {
  const [turn] = threadTurns([
    user("u1"),
    reply("m1", { text: "Let me write the report." }),
    call("c1", { toolName: "revise_report", status: "drafting" }),
  ]);

  expect(turn?.answer).toBeUndefined();
  expect(turn && currentStep(turn)).toMatchObject({
    kind: StepKind.Tool,
    tool: { toolCallId: "c1" },
  });
});

test("a call that waits on the user or made a proposal stays in view", () => {
  const [turn] = threadTurns([
    user("u1"),
    call("c1", { toolName: "bash", status: "awaiting_approval" }),
    call("c2", {
      toolName: "propose_order",
      details: { proposalId: "p1" },
    }),
    call("c3"),
  ]);

  expect(turn?.cards.map((tool) => tool.toolCallId)).toEqual(["c1", "c2"]);
  expect(turn?.work).toHaveLength(1);
});

test("a vote stays in view from when its units are asked, and a call that ended without one is work", () => {
  const children = [{ key: "melchior", sessionId: "7", agent: "magi" }];

  const scenario = (label: string) => ({
    label,
    probability: 50,
    low: null,
    high: null,
    path: [{ session: 1, price: 1000 }],
  });

  const [turn] = threadTurns([
    user("u1"),
    call("c0", { toolName: "propose_order", status: "running" }),
    call("c1", { toolName: "propose_order", status: "running", children }),
    call("c2", {
      toolName: "submit_forecast",
      status: "running",
      args: { scenarios: [scenario("Down"), scenario("Up")] },
      children,
    }),
    call("c3", { toolName: "propose_order", status: "aborted", children }),
  ]);

  expect(turn?.cards.map((tool) => callCards(tool).vote)).toEqual([
    { units: children },
    { units: children, scenarios: ["Down", "Up"] },
  ]);
  expect(turn?.work).toHaveLength(2);
});

test("the step a turn is on: a waiting call first, else what the reply streams", () => {
  const step = (items: SessionViewItem[]) => {
    const [turn] = threadTurns([user("u1"), ...items]);

    return turn ? currentStep(turn) : undefined;
  };

  expect(
    step([
      reply("m1"),
      call("c1", { status: "running" }),
      call("c2", { status: "awaiting_approval" }),
    ])
  ).toMatchObject({ kind: StepKind.Tool, tool: { toolCallId: "c2" } });

  expect(
    step([reply("m1", { streaming: true, thinking: "Hmm" })])
  ).toMatchObject({ kind: StepKind.Thinking });

  expect(step([reply("m1", { streaming: true, text: "2330" })])).toMatchObject({
    kind: StepKind.Answering,
  });

  // A call ended and the next request is out.
  expect(step([reply("m1"), call("c1")])).toMatchObject({
    kind: StepKind.Working,
  });
});

test("a turn the next items left alone keeps its object", () => {
  const first = [user("u1"), call("c1"), reply("m1", { text: "Done." })];
  const before = threadTurns(first);
  const after = threadTurns([...first, user("u2"), call("c2")], before);

  expect(after[0]).toBe(before[0]);
  expect(after).toHaveLength(2);
});

test("a script waiting on a call it made stays in view as the step the turn is on", () => {
  const question = {
    toolCallId: "script/c1",
    toolName: "mcp_news_search",
    tier: "unknown",
    args: { q: "TSMC" },
  };

  const [waiting] = threadTurns([
    user("u1"),
    reply("m1"),
    call("script", {
      toolName: "codemode",
      status: "running",
      nestedApprovals: [question],
    }),
  ]);

  expect(waiting?.cards.map((tool) => tool.toolCallId)).toEqual(["script"]);
  expect(waiting && currentStep(waiting)).toMatchObject({
    kind: StepKind.Tool,
    tool: { toolCallId: "script" },
  });
  expect(waiting && stepCount(waiting)).toBe(1);

  const [allowed] = threadTurns([
    user("u1"),
    call("script", {
      toolName: "codemode",
      status: "running",
      nestedApprovals: [{ ...question, approval: { approved: true } }],
    }),
  ]);

  expect(allowed?.cards).toEqual([]);
});

test("a streamed reply keeps its place in the work as it is stored under another id", () => {
  const work = (message: MessageItem) =>
    threadTurns([user("u1"), message, call("c1")])[0]?.work[0];

  const streaming = work(
    reply("stream-1", { text: "Let me look.", streaming: true })
  );

  const stored = work(reply("42", { text: "Let me look." }));

  expect(streaming).toMatchObject({ kind: WorkKind.Text, at: 0 });
  expect(stored).toMatchObject({ kind: WorkKind.Text, at: 0 });
});
