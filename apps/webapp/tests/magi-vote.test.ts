import type {
  MotokoSessionView,
  RunNoticeItem,
  ToolItem,
} from "@chia1104/motoko-wire";
import { expect, test } from "vite-plus/test";

import { CouncilOutcome, MagiUnit, MagiVote } from "@solyx/core/council";

import { heldMotions, unitReply } from "../src/modules/agent/magi-vote.ts";

const answer = (fields: Partial<ToolItem>): ToolItem => ({
  kind: "tool",
  toolCallId: "a1",
  toolName: "answer",
  label: "Answer",
  tier: "answer",
  args: {},
  status: "ok",
  ...fields,
});

const view = (
  status: MotokoSessionView["status"],
  items: MotokoSessionView["items"]
): MotokoSessionView => ({ status, items, pendingApprovals: [] });

const ballot = (vote: MagiVote, reason: string) =>
  answer({ args: { vote, reason } });

const FAILED: RunNoticeItem = {
  kind: "notice",
  reason: "error",
  error: "The model is overloaded",
};

test("a unit deliberates until a ballot its schema takes is in, or its run ends without one", () => {
  const refused = answer({ toolCallId: "a0", status: "error" });
  const taken = answer({});

  expect(unitReply(view("idle", []))).toBeUndefined();
  expect(unitReply(view("running", [refused]))).toBeUndefined();
  expect(unitReply(view("running", [refused, taken]))).toBe(taken);
  expect(unitReply(view("idle", [refused, FAILED]))).toBe(FAILED);
});

test("an order's motion has no outcome until the last vote is in, even once two have carried it", () => {
  const replies = {
    [MagiUnit.Melchior]: ballot(MagiVote.Approve, "The figures hold."),
    [MagiUnit.Balthasar]: ballot(MagiVote.Approve, "The cost is bearable."),
    [MagiUnit.Casper]: undefined,
  };

  expect(heldMotions(replies, ["Order"], false)).toEqual([
    {
      subject: "Order",
      votes: [
        {
          unit: MagiUnit.Melchior,
          vote: MagiVote.Approve,
          reason: "The figures hold.",
        },
        {
          unit: MagiUnit.Balthasar,
          vote: MagiVote.Approve,
          reason: "The cost is bearable.",
        },
      ],
      outcome: undefined,
    },
  ]);

  expect(
    heldMotions({ ...replies, [MagiUnit.Casper]: FAILED }, ["Order"], false)[0]
  ).toMatchObject({
    votes: [
      {},
      {},
      {
        unit: MagiUnit.Casper,
        vote: null,
        reason: "The model is overloaded",
      },
    ],
    outcome: CouncilOutcome.Carried,
  });
});

test("a unit's ballot on a forecast's scenarios goes to each by its number, and one it passed over has no vote", () => {
  const cast = (motion: number, vote: MagiVote) => ({
    motion,
    vote,
    reason: `On ${motion}.`,
  });

  const motions = heldMotions(
    {
      [MagiUnit.Melchior]: undefined,
      [MagiUnit.Balthasar]: answer({
        args: {
          votes: [cast(2, MagiVote.Approve), cast(1, MagiVote.Reject)],
        },
      }),
      [MagiUnit.Casper]: answer({
        args: { votes: [cast(1, MagiVote.Approve)] },
      }),
    },
    ["Down", "Up"],
    true
  );

  expect(motions).toEqual([
    {
      subject: "Down",
      votes: [
        { unit: MagiUnit.Balthasar, vote: MagiVote.Reject, reason: "On 1." },
        { unit: MagiUnit.Casper, vote: MagiVote.Approve, reason: "On 1." },
      ],
      outcome: undefined,
    },
    {
      subject: "Up",
      votes: [
        { unit: MagiUnit.Balthasar, vote: MagiVote.Approve, reason: "On 2." },
        { unit: MagiUnit.Casper, vote: null, reason: "" },
      ],
      outcome: undefined,
    },
  ]);
});
