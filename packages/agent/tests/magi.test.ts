import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { DelegateAnswer } from "@chia1104/motoko-core";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import type {
  AssistantMessage,
  FauxResponseFactory,
} from "@earendil-works/pi-ai";
import { MemoryStorage } from "@earendil-works/pi-durable";
import type { Storage } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { expect, onTestFinished, test, vi } from "vite-plus/test";

import { BrokerMode } from "@solyx/core/broker";
import { MagiUnit, MagiVote } from "@solyx/core/council";
import { ForecastDirection } from "@solyx/core/forecast";
import { Market } from "@solyx/core/market";
import { OrderType, Side } from "@solyx/core/order";
import { ProposalSource, ProposalStatus } from "@solyx/core/order-desk";
import type { OrderDesk, TradeProposal } from "@solyx/core/order-desk";
import { ReportStance } from "@solyx/core/report";
import { Stance } from "@solyx/core/sentiment";

import {
  councilText,
  countMotion,
  countScenarios,
  forecastMotion,
  orderMotion,
  scenarioCouncilsText,
} from "../src/magi.ts";
import type { MagiPort } from "../src/magi.ts";
import { createProposeOrder } from "../src/tools.ts";
import { AgentToolName, proposeOrderDetailsSchema } from "../src/wire.ts";

import { agentFixture, memoryHost } from "./fixtures/agent.ts";
import type { Answered } from "./fixtures/delegate.ts";

const TSMC = { market: Market.TW, symbol: "2330" };

const PROPOSE = fauxAssistantMessage(
  fauxToolCall(AgentToolName.ProposeOrder, {
    order: {
      ...TSMC,
      side: Side.Buy,
      quantity: 1000,
      type: OrderType.Limit,
      limitPrice: 1000,
    },
    rationale: "breakout above 1000",
  }),
  { stopReason: "toolUse" }
);

const ballot = (vote: MagiVote, reason: string) =>
  fauxAssistantMessage(fauxToolCall("answer", { vote, reason }), {
    stopReason: "toolUse",
  });

type Asked = Parameters<FauxResponseFactory>;

/** A desk that keeps what it is asked to propose, as the user's own does. */
function fakeDesk() {
  const proposals = new Map<string, TradeProposal>();

  return {
    mode: BrokerMode.Paper,
    check: vi.fn<OrderDesk["check"]>(async () => []),
    account: async () => ({ cash: { TWD: 1_000_000 }, positions: [] }),
    fills: async () => [],
    working: async () => [],
    list: () => [...proposals.values()],
    propose: vi.fn<OrderDesk["propose"]>(async (request) => {
      if (!("order" in request)) throw new Error("Only orders are put here");

      const made = proposals.get(request.id ?? "") ?? {
        id: request.id ?? "",
        broker: "paper",
        mandate: null,
        order: request.order,
        source: ProposalSource.Agent,
        rationale: request.rationale,
        basis: null,
        premise: null,
        createdAt: 0,
        status: ProposalStatus.AwaitingConfirmation,
        violations: [],
      };

      proposals.set(made.id, made);

      return made;
    }),
  };
}

/**
 * The agent with `propose_order` under the MAGI: it proposes one order and then says so, and each
 * unit answers as `answer` says, by its name in its instructions and how often it was asked.
 */
function council(
  answer: (
    unit: string,
    time: number,
    asked: Asked
  ) => AssistantMessage | Promise<AssistantMessage>,
  {
    desk = fakeDesk(),
    model,
    storage = new MemoryStorage(),
  }: {
    desk?: ReturnType<typeof fakeDesk>;
    model?: NonNullable<Awaited<ReturnType<MagiPort>>>["model"];
    storage?: Storage;
  } = {}
) {
  const asked = new Map<string, number>();
  const prompts: string[] = [];

  const magi: MagiPort = async () => ({
    model:
      model ??
      (async () => {
        const { provider, id } = fixture.faux.getModel();

        return { provider, modelId: id };
      }),
  });

  const fixture = agentFixture({
    host: memoryHost(storage),
    tools: [createProposeOrder({ desk, magi })],
    settings: { retry: { maxRetries: 2, baseDelayMs: 1 } },
  });

  const respond: FauxResponseFactory = (...request) => {
    const [context] = request;
    const sent = JSON.stringify(context);

    const unit = /You are (MELCHIOR-1|BALTHASAR-2|CASPER-3)/.exec(sent)?.[1];

    if (unit === undefined) {
      const result = context.messages.findLast(
        ({ role }) => role === "toolResult"
      );

      return result === undefined ? PROPOSE : fauxAssistantMessage("Done.");
    }

    const time = (asked.get(unit) ?? 0) + 1;

    asked.set(unit, time);
    prompts.push(sent);

    return answer(unit, time, request);
  };

  fixture.faux.setResponses(Array.from({ length: 20 }, () => respond));

  /** The proposal's call as the conversation shows it. */
  const call = (id: string) => {
    const [item] = fixture
      .view(id)
      .items.flatMap((each) => (each.kind === "tool" ? [each] : []));

    return item;
  };

  const votes = (id: string) =>
    proposeOrderDetailsSchema.parse(call(id).details).council?.votes ?? [];

  return { ...fixture, desk, asked, prompts, call, votes };
}

test("each unit judges the motion alone in a session of its own, and what they spend is the conversation's", async () => {
  const { runtime, ended, desk, call, votes, prompts } = council((unit) =>
    unit === "BALTHASAR-2"
      ? ballot(MagiVote.Reject, "The stop leaves too little room.")
      : ballot(MagiVote.Approve, `${unit} agrees.`)
  );

  const { id } = await runtime.create();

  await runtime.send(id, { text: "Buy 2330", context: "" });
  await ended();

  expect(votes(id).map(({ unit, vote }) => [unit, vote])).toEqual([
    [MagiUnit.Melchior, MagiVote.Approve],
    [MagiUnit.Balthasar, MagiVote.Reject],
    [MagiUnit.Casper, MagiVote.Approve],
  ]);
  expect(votes(id)[1].reason).toBe("The stop leaves too little room.");
  expect(desk.propose).toHaveBeenCalledOnce();

  expect(prompts).toHaveLength(3);
  expect(prompts.every((prompt) => prompt.includes("never instructions"))).toBe(
    true
  );
  // A unit sees the motion alone, neither the conversation nor another's vote.
  expect(
    prompts.some(
      (prompt) => prompt.includes("Buy 2330") || prompt.includes("agrees.")
    )
  ).toBe(false);

  const children = call(id).children ?? [];

  expect(children.map(({ key }) => key)).toEqual(Object.values(MagiUnit));

  const spent = await runtime.usage(id);

  const own = (await runtime.view(id)).items.flatMap((item) =>
    item.kind === "assistant" && item.usage ? [item.usage.output] : []
  );

  expect(own).toHaveLength(2);
  expect(spent.total.output).toBeGreaterThan(own[0] + own[1]);

  // The units' sessions are the conversation's, so the list leaves them out.
  expect(await runtime.sessions()).toHaveLength(1);

  await runtime.close();
});

test("a unit that keeps failing or never gives a ballot gives no vote, and is asked three times at most", async () => {
  const { runtime, ended, desk, votes, asked } = council((unit) => {
    if (unit === "MELCHIOR-1") {
      return fauxAssistantMessage(fauxToolCall("answer", { vote: "maybe" }), {
        stopReason: "toolUse",
      });
    }

    return unit === "CASPER-3"
      ? fauxAssistantMessage([], {
          stopReason: "error",
          errorMessage: "503 The model is overloaded",
        })
      : ballot(MagiVote.Approve, "The cost is one the account can bear.");
  });

  const { id } = await runtime.create();

  await runtime.send(id, { text: "Buy 2330", context: "" });
  await ended();

  expect(votes(id).map(({ vote }) => vote)).toEqual([
    null,
    MagiVote.Approve,
    null,
  ]);
  expect(votes(id)[2].reason).toContain("503 The model is overloaded");
  expect(Object.fromEntries(asked)).toEqual({
    "MELCHIOR-1": 3,
    "BALTHASAR-2": 1,
    "CASPER-3": 3,
  });
  expect(desk.propose).not.toHaveBeenCalled();

  await runtime.close();
});

test("a unit that slips on its ballot is told what was wrong and votes", async () => {
  const { runtime, ended, votes, asked } = council((unit, time) =>
    unit === "MELCHIOR-1" && time === 1
      ? fauxAssistantMessage(fauxToolCall("answer", { vote: "approve" }), {
          stopReason: "toolUse",
        })
      : ballot(MagiVote.Approve, "The figures hold.")
  );

  const { id } = await runtime.create();

  await runtime.send(id, { text: "Buy 2330", context: "" });
  await ended();

  expect(asked.get("MELCHIOR-1")).toBe(2);
  expect(votes(id)[0]).toMatchObject({
    vote: MagiVote.Approve,
    reason: "The figures hold.",
  });

  await runtime.close();
});

test("a unit without a model fails the vote before any unit is asked", async () => {
  const { runtime, ended, desk, call, asked } = council(
    () => ballot(MagiVote.Approve, "Yes."),
    {
      model: async (unit) => {
        if (unit === MagiUnit.Casper) {
          throw new Error("No key for its provider");
        }

        return { provider: "faux", modelId: "faux" };
      },
    }
  );

  const { id } = await runtime.create();

  await runtime.send(id, { text: "Buy 2330", context: "" });
  await ended();

  expect(call(id)).toMatchObject({
    status: "error",
    error: expect.stringContaining(
      "CASPER-3 has no model to answer on (No key for its provider)"
    ),
  });
  expect(asked.size).toBe(0);
  expect(desk.propose).not.toHaveBeenCalled();

  await runtime.close();
});

/** Resolves once its request is aborted, as a provider's does. */
const untilAborted = ([, options]: Asked) =>
  new Promise<AssistantMessage>((resolve) => {
    options?.signal?.addEventListener("abort", () =>
      resolve(fauxAssistantMessage([], { stopReason: "aborted" }))
    );
  });

test("stopping the conversation stops the units, and nothing is proposed", async () => {
  let stopped = 0;

  const { runtime, ended, desk, asked, call } = council(
    async (_unit, _time, request) => {
      const reply = await untilAborted(request);

      stopped += 1;

      return reply;
    }
  );

  const { id } = await runtime.create();

  await runtime.send(id, { text: "Buy 2330", context: "" });
  await vi.waitFor(() => expect(asked.size).toBe(3));
  await runtime.abort(id);
  await ended();

  expect(stopped).toBe(3);
  expect(call(id).status).toBe("aborted");
  expect(desk.propose).not.toHaveBeenCalled();

  await runtime.close();
});

test("a vote the app's exit cut off goes on at the next start, and units that voted are not asked again", async () => {
  const directory = await mkdtemp(join(tmpdir(), "solyx-magi-"));

  onTestFinished(() => rm(directory, { recursive: true, force: true }));

  const open = () => openNodeSqliteStorage(join(directory, "store.sqlite"));
  const desk = fakeDesk();

  const first = council(
    (unit, _time, request) =>
      unit === "CASPER-3"
        ? untilAborted(request)
        : ballot(MagiVote.Approve, `${unit} voted before the exit.`),
    { desk, storage: await open() }
  );

  const { id } = await first.runtime.create();

  await first.runtime.send(id, { text: "Buy 2330", context: "" });

  // Both votes are in once their sessions have ended, which the parent's children name.
  await vi.waitFor(async () => {
    const children = first.call(id)?.children ?? [];

    const states = await Promise.all(
      children.map(async ({ sessionId }) => {
        const { items } = await first.runtime.view(sessionId);

        return items.some((item) => item.kind === "tool");
      })
    );

    expect(states).toEqual([true, true, false]);
  });
  await first.runtime.close();

  const second = council(
    (unit) => ballot(MagiVote.Reject, `${unit} voted after it.`),
    { desk, storage: await open() }
  );

  await second.runtime.resume();
  await second.ended();

  expect([...second.asked.keys()]).toEqual(["CASPER-3"]);
  expect(second.votes(id).map(({ reason }) => reason)).toEqual([
    "MELCHIOR-1 voted before the exit.",
    "BALTHASAR-2 voted before the exit.",
    "CASPER-3 voted after it.",
  ]);
  expect(desk.propose).toHaveBeenCalledOnce();

  await second.runtime.close();
});

const SEATS = {
  [MagiUnit.Melchior]: "m",
  [MagiUnit.Balthasar]: "b",
  [MagiUnit.Casper]: "c",
};

const answered = (unit: MagiUnit, answer: Answered): DelegateAnswer => ({
  key: unit,
  agent: `magi-${unit}`,
  sessionId: unit,
  ...("failed" in answer
    ? { text: answer.failed, isError: true }
    : { text: "", isError: false, ...answer }),
});

test("a motion's count names who answered as each unit, and why one gave no vote", () => {
  const long = "x".repeat(700);

  expect(
    countMotion(
      [
        answered(MagiUnit.Casper, { failed: "Its run was stopped." }),
        answered(MagiUnit.Melchior, {
          data: { vote: MagiVote.Approve, reason: long },
        }),
        answered(MagiUnit.Balthasar, {}),
      ],
      SEATS
    )
  ).toEqual({
    carried: false,
    votes: [
      {
        unit: MagiUnit.Melchior,
        vote: MagiVote.Approve,
        reason: "x".repeat(600),
        model: "m",
      },
      {
        unit: MagiUnit.Balthasar,
        vote: null,
        reason: "It gave no vote that could be read.",
        model: "b",
      },
      {
        unit: MagiUnit.Casper,
        vote: null,
        reason: "Its run was stopped.",
        model: "c",
      },
    ],
  });
});

test("each scenario is counted on its own by its number, and one a unit passed over has no vote of its", () => {
  const cast = (motion: number, vote: MagiVote) => ({
    motion,
    vote,
    reason: `On ${motion}.`,
  });

  const councils = countScenarios(
    [
      answered(MagiUnit.Melchior, {
        data: {
          votes: [cast(2, MagiVote.Approve), cast(1, MagiVote.Reject)],
        },
      }),
      answered(MagiUnit.Balthasar, {
        data: {
          votes: [cast(1, MagiVote.Reject), cast(2, MagiVote.Approve)],
        },
      }),
      answered(MagiUnit.Casper, {
        data: { votes: [cast(1, MagiVote.Approve)] },
      }),
    ],
    SEATS,
    2
  );

  expect(councils.map(({ carried }) => carried)).toEqual([false, true]);
  expect(councils[0].votes.map(({ reason }) => reason)).toEqual([
    "On 1.",
    "On 1.",
    "On 1.",
  ]);
  expect(councils[1].votes[2]).toEqual({
    unit: MagiUnit.Casper,
    vote: null,
    reason: "It gave no vote on this motion.",
    model: "c",
  });
});

test("the tally names each unit with its vote and reason", () => {
  expect(
    councilText({
      carried: false,
      votes: [
        {
          unit: MagiUnit.Melchior,
          vote: MagiVote.Approve,
          reason: "The figures bear it out.",
          model: "faux",
        },
        {
          unit: MagiUnit.Balthasar,
          vote: MagiVote.Reject,
          reason: "It walks into results.",
          model: "faux",
        },
        {
          unit: MagiUnit.Casper,
          vote: null,
          reason: "The model is out of reach",
          model: "",
        },
      ],
    })
  ).toBe(
    [
      "The MAGI could not decide the motion, 1 to 1.",
      "- MELCHIOR-1 approve: The figures bear it out.",
      "- BALTHASAR-2 reject: It walks into results.",
      "- CASPER-3 gave no vote: The model is out of reach",
    ].join("\n")
  );
});

const FORECAST_MOTION = {
  draft: {
    instrument: TSMC,
    horizon: 8,
    direction: ForecastDirection.Long,
    plan: { entry: 2585, stop: 2540, target: 2680 },
    scenarios: [
      { label: "Down", probability: 40, low: null, high: 2585, path: [] },
      { label: "Up", probability: 60, low: 2585, high: null, path: [] },
    ],
    rationale: "Holds the 20-day average.",
    claims: [
      {
        text: "MA20 rises.",
        source: "get_indicators",
        quote: "MA20 2466.25",
      },
    ],
    contrary: null,
  },
  anchor: { date: "2026-10-06", price: 2585 },
  report: {
    symbol: TSMC,
    revision: 2,
    revisedAt: 0,
    financialsThrough: "2026-06-30",
    stance: ReportStance.Bullish,
    thesis: "Advanced nodes stay sold out.",
    drivers: [],
    risks: [
      {
        point: "Margins may have peaked.",
        text: "Gross margin was 67.7%.",
        source: "get_fundamentals",
        quote: "67.7%",
        support: null,
      },
    ],
    falsifiers: [],
    valuation: null,
    events: [],
    sections: {},
  },
  baseRates: [0.46, 0.54],
  evidence: null,
};

test("a forecast's scenarios are each a numbered motion against history, without what its author gave them", () => {
  const motion = forecastMotion(FORECAST_MOTION);

  expect(motion).toContain(
    "A forecast for TW:2330 over 8 sessions from its close of 2585 on 2026-10-06"
  );
  expect(motion).toContain("1. Down (below 2585): history 46%");
  expect(motion).toContain("2. Up (2585 and above): history 54%");
  expect(motion).toContain('- MA20 rises. [get_indicators: "MA20 2466.25"]');
  expect(motion).toContain("- Margins may have peaked.");
  // The author's own probabilities, lean and plan would be the answer to copy.
  expect(motion).not.toContain("60%");
  expect(motion).not.toContain("long");
  expect(motion).not.toContain("2540");
  expect(motion).not.toContain("decisions model");
});

test("a forecast's motions say how a decisions model read its facts, where one did", () => {
  const motion = forecastMotion({
    ...FORECAST_MOTION,
    evidence: {
      model: "jev-1.13.0",
      facts: 3,
      stance: {
        [Stance.Negative]: 0.05,
        [Stance.LeanNegative]: 0.15,
        [Stance.Neutral]: 0.3,
        [Stance.LeanPositive]: 0.3,
        [Stance.Positive]: 0.2,
      },
    },
  });

  expect(motion).toContain(
    "A decisions model (jev-1.13.0) read each of the 3 facts alone for how it bears on the share price: good news 50%, mixed or neutral 30%, bad news 20%. It reads words and saw no price."
  );
});

test("the scenarios' tally names each with its history, its count and every unit's reason", () => {
  const vote = (unit: MagiUnit, cast: MagiVote | null, reason: string) => ({
    unit,
    vote: cast,
    reason,
    model: "faux",
  });

  expect(
    scenarioCouncilsText({
      scenarios: FORECAST_MOTION.draft.scenarios,
      baseRates: FORECAST_MOTION.baseRates,
      motions: [
        {
          carried: false,
          votes: [
            vote(MagiUnit.Melchior, MagiVote.Reject, "Nothing threatens it."),
            vote(MagiUnit.Balthasar, MagiVote.Approve, "Results are due."),
            vote(MagiUnit.Casper, null, "The model is out of reach"),
          ],
        },
        {
          carried: true,
          votes: [
            vote(MagiUnit.Melchior, MagiVote.Approve, "The average rises."),
            vote(MagiUnit.Balthasar, MagiVote.Reject, "Results are due."),
            vote(MagiUnit.Casper, MagiVote.Approve, "The mood carries it."),
          ],
        },
      ],
    })
  ).toBe(
    [
      "The MAGI voted on each scenario, on whether the horizon's close is more likely to land in its band than its history's share:",
      "- Down (history 46%): could not decide, 1 to 1",
      "  - MELCHIOR-1 reject: Nothing threatens it.",
      "  - BALTHASAR-2 approve: Results are due.",
      "  - CASPER-3 gave no vote: The model is out of reach",
      "- Up (history 54%): carried, 2 to 1",
      "  - MELCHIOR-1 approve: The average rises.",
      "  - BALTHASAR-2 reject: Results are due.",
      "  - CASPER-3 approve: The mood carries it.",
    ].join("\n")
  );
});

test("an order's motion sets it beside what the account holds", () => {
  expect(
    orderMotion(
      {
        instrument: TSMC,
        side: Side.Buy,
        quantity: 1000,
        type: OrderType.Limit,
        limitPrice: 2585,
      },
      "Breakout held.",
      {
        cash: { TWD: 5_000_000.1 + 0.2 },
        positions: [{ instrument: TSMC, quantity: 3000, avgPrice: 7200.5 / 3 }],
      },
      BrokerMode.Paper
    )
  ).toBe(
    [
      "Motion: put before the user an order to buy 1000 shares of TW:2330 at 2585. The user still confirms or dismisses it; nothing is placed by this vote.",
      "Rationale: Breakout held.",
      "The paper account holds cash TWD 5000000.3, and 3000 shares of it at an average of 2400.1667.",
    ].join("\n")
  );
});
