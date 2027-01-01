import type { ToolItem } from "@chia1104/motoko-wire";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import type { ToolCall } from "@earendil-works/pi-ai";
import { section } from "@earendil-works/pi-durable";
import { omit } from "es-toolkit";
import { expect, test, vi } from "vite-plus/test";

import { BrokerMode, BrokerOrderStatus } from "@solyx/core/broker";
import { EventTiming, ListingEventKind } from "@solyx/core/calendar";
import type { UpcomingEvents } from "@solyx/core/calendar";
import { Interval } from "@solyx/core/candles";
import type { Candle } from "@solyx/core/candles";
import { MagiUnit, MagiVote, resolveCouncil } from "@solyx/core/council";
import { ForecastDirection } from "@solyx/core/forecast";
import { MacroFigure, MacroIndicator, MacroUnit } from "@solyx/core/macro";
import { MandateViolationCode } from "@solyx/core/mandate";
import { Market } from "@solyx/core/market";
import type { MarketData } from "@solyx/core/market-data";
import { NewsChannel, TimePrecision, readNews } from "@solyx/core/news";
import type {
  NewsCollection,
  NewsDesk,
  NewsItem,
  NewsRecord,
} from "@solyx/core/news";
import { OrderType, Side } from "@solyx/core/order";
import { ProposalSource, ProposalStatus } from "@solyx/core/order-desk";
import type { OrderDesk, TradeProposal } from "@solyx/core/order-desk";
import { ReportStance } from "@solyx/core/report";
import { RiskViolationCode } from "@solyx/core/risk";
import {
  Stance,
  TextKind,
  TextSpeaker,
  TextTopic,
} from "@solyx/core/sentiment";
import type { SentimentScore } from "@solyx/core/sentiment";
import { listedTradingDays, weekdays } from "@solyx/core/session";
import { HOUR_MS } from "@solyx/utils/date";

import { SkillSource } from "../src/skill-source.ts";
import {
  createProposeOrder,
  createTrading,
  describeProposal,
} from "../src/tools.ts";
import type { TradingToolPorts } from "../src/tools.ts";
import { AgentToolName } from "../src/wire.ts";

import { agentFixture, runCall } from "./fixtures/agent.ts";
import { runDelegate } from "./fixtures/delegate.ts";
import { LINKS } from "./fixtures/links.ts";
import { callTool } from "./fixtures/tool.ts";
import type { ToolArguments } from "./fixtures/tool.ts";

// 2026-09-30 10:00 in Taipei, during the regular session.
const NOW = new Date("2026-09-30T02:00:00Z");

const TSMC = { market: Market.TW, symbol: "2330" };

function dailyBars(count: number): Candle[] {
  return Array.from({ length: count }, (_, i) => {
    const close = 1000 + i;

    return {
      // Midnight Taipei time on consecutive days ending the day before NOW.
      time: Date.UTC(2026, 8, 30 - count + i, -8) / 1000,
      open: close - 2,
      high: close + 3,
      low: close - 4,
      close,
      volume: 1000 * (i + 1),
    };
  });
}

function newsRecord(
  item: NewsItem,
  score: SentimentScore | null = null,
  channel: NewsChannel = NewsChannel.Article
): NewsRecord {
  return { source: "fake-news", channel, item, foundAt: NOW, score };
}

/** What the news desk hands back for `records`, as it groups and orders them. */
function collection(
  records: NewsRecord[],
  overrides: Partial<NewsCollection> = {}
): NewsCollection {
  return {
    ...readNews(records, { symbol: TSMC, listing: null }, NOW),
    failures: [],
    scored: true,
    ...overrides,
  };
}

/** An order the agent proposed, waiting for the user. */
const proposal = (overrides: Partial<TradeProposal> = {}): TradeProposal => ({
  id: "p1",
  broker: "paper",
  mandate: null,
  order: {
    instrument: TSMC,
    side: Side.Buy,
    quantity: 1000,
    type: OrderType.Limit,
    limitPrice: 1000,
  },
  source: ProposalSource.Agent,
  rationale: "breakout",
  basis: null,
  premise: null,
  createdAt: NOW.getTime(),
  status: ProposalStatus.AwaitingConfirmation,
  violations: [],
  ...overrides,
});

function setup(candles: Candle[] = dailyBars(80)) {
  const marketData = {
    candles: vi.fn<MarketData["candles"]>(async () => candles),
    listing: vi.fn<MarketData["listing"]>(async () => null),
  };

  const desk = {
    check: vi.fn<OrderDesk["check"]>(async () => []),
    propose: vi.fn<OrderDesk["propose"]>(async () => proposal()),
    list: vi.fn<OrderDesk["list"]>(() => []),
    account: vi.fn<OrderDesk["account"]>(async () => ({
      cash: { TWD: 1_000_000 },
      positions: [],
    })),
    fills: vi.fn<OrderDesk["fills"]>(async () => []),
    working: vi.fn<OrderDesk["working"]>(async () => []),
    mode: BrokerMode.Paper,
  };

  const news = {
    collect: vi.fn<NewsDesk["collect"]>(async () => collection([])),
  };

  const tradingDays = vi.fn<TradingToolPorts["tradingDays"]>(
    async () => weekdays
  );

  const calendar = vi.fn<TradingToolPorts["calendar"]>(
    async (): Promise<UpcomingEvents> => ({
      events: [],
      research: [],
      unread: [],
      releases: [],
      closures: [],
      unreadMarkets: [],
    })
  );

  const figures = vi.fn<TradingToolPorts["figures"]>(async () => []);

  const exchangeRate = vi.fn<TradingToolPorts["exchangeRate"]>(async () => ({
    date: "2026-10-07",
    twdPerUsd: 32.5,
  }));

  const searchListings = vi.fn<TradingToolPorts["searchListings"]>(
    async () => ({ matches: [], unread: [] })
  );

  const ports = {
    marketData,
    watchlist: () => [TSMC],
    news,
    tradingDays,
    searchListings,
    calendar,
    figures,
    exchangeRate,
    desk,
    links: LINKS,
    skills: async () => [
      {
        name: "breakout-watch",
        description: "Mine",
        body: "# Breakout watch",
        source: SkillSource.Solyx,
        userInvocable: true,
      },
    ],
    instructions: async () => "Risk at most 0.5% per trade.",
    now: () => NOW,
  };

  const { tools } = createTrading(ports);

  const run = (name: AgentToolName, params: ToolArguments) =>
    callTool(tools, name, params);

  return {
    run,
    desk,
    ports,
    marketData,
    news,
    tradingDays,
    searchListings,
    calendar,
    figures,
    exchangeRate,
  };
}

function newsItem(title: string, hoursAgo: number | null): NewsItem {
  return {
    id: title,
    url: `https://news.test/${encodeURIComponent(title)}`,
    title,
    snippet: `${title} snippet`,
    site: "news.test",
    // Ages from a search engine, so only to about the hour.
    published:
      hoursAgo === null
        ? null
        : {
            at: new Date(NOW.getTime() - hoursAgo * HOUR_MS),
            precision: TimePrecision.Hour,
          },
    votes: null,
  };
}

function sentiment(relevance: number, positive: number): SentimentScore {
  return {
    model: "jev-1.13.0",
    relevance,
    stance: {
      [Stance.Negative]: 0,
      [Stance.LeanNegative]: 0,
      [Stance.Neutral]: 1 - positive,
      [Stance.LeanPositive]: 0,
      [Stance.Positive]: positive,
    },
    kind: {
      [TextKind.Report]: 0.2,
      [TextKind.Opinion]: 0.7,
      [TextKind.Promotion]: 0.1,
    },
    topic: {
      [TextTopic.Earnings]: 0,
      [TextTopic.Guidance]: 0.8,
      [TextTopic.Business]: 0.2,
      [TextTopic.Capital]: 0,
      [TextTopic.Analyst]: 0,
      [TextTopic.Legal]: 0,
      [TextTopic.Market]: 0,
      [TextTopic.Other]: 0,
    },
    speaker: {
      [TextSpeaker.Company]: 0,
      [TextSpeaker.Outlet]: 0.9,
      [TextSpeaker.Investor]: 0.1,
      [TextSpeaker.Reference]: 0,
      [TextSpeaker.Other]: 0,
    },
  };
}

/** The agent on the trading tools, answering as `faux` scripts it. */
function agentOn(ports: TradingToolPorts) {
  const trading = createTrading(ports);

  const fixture = agentFixture({
    tools: [...trading.tools, createProposeOrder({ desk: ports.desk })],
    extensions: async () => [{ extension: trading.extension }],
  });

  /** The conversation's tool calls, as its events fold. */
  const calls = (sessionId: string) =>
    fixture
      .view(sessionId)
      .items.filter((item): item is ToolItem => item.kind === "tool");

  return { ...fixture, calls };
}

/** Runs get_news through the agent, since it notes the addresses it shows in the conversation. */
async function getNews(
  ports: ReturnType<typeof setup>["ports"],
  args: ToolCall["arguments"]
) {
  const { tools, extension } = createTrading(ports);

  return runCall(
    { tools, extensions: async () => [{ extension }] },
    AgentToolName.GetNews,
    args
  );
}

const order = {
  market: Market.TW,
  symbol: "2330",
  side: Side.Buy,
  quantity: 1000,
  type: OrderType.Limit,
  limitPrice: 1000,
};

test("candles come oldest first on the exchange's clock, capped to the count", async () => {
  const { run } = setup();

  const { text } = await run(AgentToolName.GetCandles, {
    symbol: TSMC,
    interval: Interval.OneDay,
    count: 3,
  });

  const lines = text.split("\n");

  expect(lines[0]).toContain("as_of 2026-09-29");
  expect(lines.slice(1)).toEqual([
    "time,open,high,low,close,volume",
    "2026-09-27,1075,1080,1073,1077,78000",
    "2026-09-28,1076,1081,1074,1078,79000",
    "2026-09-29,1077,1082,1075,1079,80000",
  ]);
});

test("a day's bar is said to form while its session is open, and a week's to cover the week so far", async () => {
  const { run } = setup();

  const heading = async (interval: Interval) =>
    (
      await run(AgentToolName.GetCandles, { symbol: TSMC, interval })
    ).text.split("\n")[0];

  expect(await heading(Interval.OneDay)).toContain(
    "the latest bar is still forming while its session is open"
  );
  expect(await heading(Interval.OneWeek)).toContain(
    "the latest bar covers its week or month so far, and is dated by its first session"
  );
});

test("indicators report the latest and previous values", async () => {
  const { run } = setup();

  const { text } = await run(AgentToolName.GetIndicators, {
    symbol: TSMC,
    interval: Interval.OneDay,
  });

  expect(text).toContain("close: 1079 (previous 1078)");
  expect(text).toContain("MA5: 1077 (previous 1076)");
  expect(text).toContain("MA10: 1074.5 (previous 1073.5)");
  expect(text).toContain("52-week range: 996-1082");
  expect(text).toMatch(/support zones: .*MA60 1028\.51-1070\.49/);
  expect(text).toContain("zones the close is inside: none");
  expect(text).toContain("resistance zones: none");
});

test("indicators count closed sessions on one side of a long line, and a cross once it holds", async () => {
  /** Bars whose last `sessions` before today closed under MA60, and today's so far. */
  const fell = (sessions: number) => {
    const days = dailyBars(80).map((bar, index) =>
      index < 80 - sessions ? bar : { ...bar, close: 900, low: 890 }
    );

    return [...days, { ...days[79], time: days[79].time + 24 * 60 * 60 }];
  };

  const read = async (sessions: number) =>
    (
      await setup(fell(sessions)).run(AgentToolName.GetIndicators, {
        symbol: TSMC,
        interval: Interval.OneDay,
      })
    ).text;

  expect(await read(2)).toContain(
    "closes against MA60: the last 2 below, not yet the 3 in a row that mark a cross; last cross none in these bars"
  );

  const held = await read(3);

  expect(held).toContain(
    "closes against MA60: the last 3 below; last cross below on 2026-09-27"
  );
  expect(held).toContain("closes against MA240: n/a");
});

/** Eighty days that split one to four on the newest, a share worth the same before and after. */
const splitBars = () =>
  dailyBars(80).map((bar, index) =>
    index < 79
      ? { ...bar, open: 400, high: 404, low: 396, close: 400 }
      : { ...bar, open: 100, high: 101, low: 99, close: 100, reference: 100 }
  );

test("indicators carry prices from before a split onto today's terms", async () => {
  const { run } = setup(splitBars());

  const { text } = await run(AgentToolName.GetIndicators, {
    symbol: TSMC,
    interval: Interval.OneDay,
  });

  expect(text).toContain(
    "Every price before one that split or went ex is carried to the newest bar's terms: 2026-09-29 x0.25"
  );
  expect(text).toContain("close: 100 (previous 100)");
  expect(text).toContain("MA60: 100 (previous 100)");
  expect(text).toContain("BB lower: 100");
  expect(text).toContain("52-week range: 99-101");
});

test("bars read as traded, with what split or went ex among them named", async () => {
  const { run } = setup(splitBars());

  const read = async (count: number) =>
    (
      await run(AgentToolName.GetCandles, {
        symbol: TSMC,
        interval: Interval.OneDay,
        count,
      })
    ).text;

  const across = await read(2);

  expect(across).toContain("Split or went ex: 2026-09-29 x0.25.");
  expect(across).toContain("2026-09-28,400,404,396,400,79000");
  // Nothing before the split is among the bars, so nothing is out of terms.
  expect(await read(1)).not.toContain("Split or went ex");
});

test("intraday indicators take a split from the daily bars", async () => {
  const at = (date: string) => Date.parse(`${date}T09:00:00+08:00`) / 1000;
  const flat = { open: 1, high: 1, low: 1, volume: 10 };

  const { run, marketData } = setup();

  marketData.candles.mockImplementation(async (_symbol, interval) =>
    interval === Interval.OneDay
      ? splitBars()
      : [
          { ...flat, time: at("2026-09-28"), high: 404, close: 400 },
          { ...flat, time: at("2026-09-29"), close: 100 },
        ]
  );

  const { text } = await run(AgentToolName.GetIndicators, {
    symbol: TSMC,
    interval: Interval.OneHour,
  });

  expect(text).toContain("close: 100 (previous 100)");
  expect(text).toContain("previous session: high 101, low 0.25, close 100");
});

test("intraday bars still read while the daily ones cannot, and say what that leaves unknown", async () => {
  const { run, marketData } = setup();
  const bars = dailyBars(3);

  marketData.candles.mockImplementation(async (_symbol, interval) => {
    if (interval === Interval.OneDay) throw new Error("over the limit");

    return bars;
  });

  for (const tool of [AgentToolName.GetCandles, AgentToolName.GetIndicators]) {
    const { text } = await run(tool, {
      symbol: TSMC,
      interval: Interval.FiveMinutes,
    });

    expect(text).toContain("could not be read: over the limit");
    expect(text).toContain(String(bars[2].close));
  }
});

test("indicators measure a daily listing against the market's index", async () => {
  const { run, marketData } = setup();
  const flatIndex = dailyBars(80).map((bar) => ({ ...bar, close: 20_000 }));

  marketData.candles.mockImplementation(async (symbol) =>
    symbol.symbol === "IX0001" ? flatIndex : dailyBars(80)
  );

  const { text } = await run(AgentToolName.GetIndicators, {
    symbol: TSMC,
    interval: Interval.OneDay,
  });

  // Against a flat index, strength is the listing's own return: 1079 from 1059 and from 1019.
  expect(text).toContain(
    "relative strength vs TAIEX, percentage points: 20 sessions +1.89, 60 sessions +5.89, 120 sessions n/a"
  );
});

test("indicators read an intraday session's VWAP, the session before and the opening range", async () => {
  const at = (date: string, time: string) =>
    Date.parse(`${date}T${time}:00+08:00`) / 1000;

  const bar = (time: number, close: number, volume: number): Candle => ({
    time,
    open: close,
    high: close + 1,
    low: close - 1,
    close,
    volume,
  });

  const { run } = setup([
    bar(at("2026-09-28", "09:00"), 1000, 10),
    bar(at("2026-09-28", "13:25"), 1010, 10),
    bar(at("2026-09-29", "09:00"), 1020, 10),
    bar(at("2026-09-29", "09:25"), 1030, 30),
    bar(at("2026-09-29", "09:30"), 1040, 10),
  ]);

  const { text } = await run(AgentToolName.GetIndicators, {
    symbol: TSMC,
    interval: Interval.FiveMinutes,
  });

  expect(text).toContain("VWAP: 1030 (previous 1027.5)");
  expect(text).toContain("previous session: high 1011, low 999, close 1010");
  expect(text).toContain("opening range: 1019-1031");
});

test("indicators leave the daily levels out of intraday bars", async () => {
  const { run } = setup();

  const { text } = await run(AgentToolName.GetIndicators, {
    symbol: TSMC,
    interval: Interval.FiveMinutes,
  });

  expect(text).not.toContain("52-week range");
});

test("a limit order needs its price", async () => {
  const { run, desk } = setup();

  await expect(
    run(AgentToolName.CheckOrder, {
      order: omit(order, ["limitPrice"]),
    })
  ).rejects.toThrow("limitPrice");
  expect(desk.check).not.toHaveBeenCalled();
});

test("the account tells how its closed round trips went by the stance they were opened under", async () => {
  const { run, desk } = setup();

  const fill = (
    orderId: string,
    side: Side,
    filledAt: number,
    realized: number | null
  ) => ({
    orderId,
    instrument: TSMC,
    side,
    quantity: 1000,
    price: 1000,
    filledAt,
    realized,
  });

  desk.fills.mockResolvedValueOnce([
    fill("B-1", Side.Buy, 1, null),
    fill("B-2", Side.Sell, 2, 20_000),
    fill("B-3", Side.Buy, 3, null),
    fill("B-4", Side.Sell, 4, -10_000),
    // The broker has yet to reckon this sale.
    fill("B-5", Side.Buy, 5, null),
    fill("B-6", Side.Sell, 6, null),
  ]);

  desk.list.mockReturnValue([
    proposal({
      basis: {
        report: { revision: 1, revisedAt: 0, stance: ReportStance.Bullish },
        forecast: null,
      },
      status: ProposalStatus.Submitted,
      brokerOrderId: "B-1",
    }),
  ]);

  const { text } = await run(AgentToolName.GetAccount, {});

  expect(text).toContain(
    "- TWD all: 3 trips, 1 of them left out of the rest since the broker has yet to reckon their sales, 1 won (50.0%), average win +20000, average loss -10000, payoff ratio 2, realized +10000"
  );
  expect(text).toContain("- TWD bullish: 1 trips, 1 won (100.0%)");
  expect(text).toContain(
    "- TWD no report: 2 trips, 1 of them left out of the rest since the broker has yet to reckon their sales, 0 won (0.0%)"
  );
  expect(text).toContain("working orders:\nnone");
  expect(desk.fills).toHaveBeenCalledWith(0);
});

test("the account lists its newest fills, so a sale by an exit that ended can be told", async () => {
  const { run, desk } = setup();

  desk.fills.mockResolvedValueOnce(
    Array.from({ length: 21 }, (_, index) => ({
      orderId: `B-${index}`,
      instrument: TSMC,
      side: index === 20 ? Side.Sell : Side.Buy,
      quantity: 1000,
      price: 950 + index,
      filledAt: NOW.getTime() + index * 60_000,
      realized: index === 20 ? -30_000 : null,
    }))
  );

  const { text } = await run(AgentToolName.GetAccount, {});
  const lines = text.split("\n");
  const start = lines.indexOf("newest fills:");

  expect(lines[start + 1]).toMatch(
    /^\d{4}-\d\d-\d\d \d\d:\d\d TW 2330 sell 1000 shares @ 970, realized -30000$/
  );
  expect(lines[start + 2]).toMatch(/ TW 2330 buy 1000 shares @ 969$/);
  // The oldest of the 21 is left out.
  expect(text).not.toContain("@ 950");
  expect(lines[start + 21]).toMatch(/^closed round trips/);
});

test("an account holding US dollars gives the rate and its cash in all at it, and one holding none reads no rate", async () => {
  const { run, desk, exchangeRate } = setup();

  desk.account.mockResolvedValueOnce({
    cash: { TWD: 500_000, USD: 10_000 },
    positions: [],
  });

  const { text } = await run(AgentToolName.GetAccount, {});

  expect(text).toContain(
    "USD/TWD 32.5, the interbank close of 2026-10-07 as Taiwan's central bank published it; cash in all at it: TWD 825000."
  );

  exchangeRate.mockRejectedValueOnce(
    new Error("The central bank answered 503")
  );
  desk.account.mockResolvedValueOnce({
    cash: { TWD: 500_000, USD: null },
    positions: [],
  });

  expect((await run(AgentToolName.GetAccount, {})).text).toContain(
    "USD/TWD could not be read (The central bank answered 503)."
  );

  exchangeRate.mockClear();
  await run(AgentToolName.GetAccount, {});

  expect(exchangeRate).not.toHaveBeenCalled();
});

test("the account's cash and average prices read without the digits arithmetic leaves, and cash the broker cannot read as unknown", async () => {
  const { run, desk } = setup();

  desk.account.mockResolvedValueOnce({
    cash: { TWD: 0.1 + 0.2, USD: null },
    positions: [{ instrument: TSMC, quantity: 3000, avgPrice: 7200.5 / 3 }],
  });

  const { text } = await run(AgentToolName.GetAccount, {});

  expect(text).toContain(
    "cash: TWD 0.3, USD unknown: the broker cannot read it, so buys in it are refused"
  );
  expect(text).toContain("TW 2330: 3000 shares @ 2400.1667");
});

test("the account names each order of the day that may still fill", async () => {
  const { run, desk } = setup();

  desk.working.mockResolvedValueOnce([
    {
      id: "B-7",
      tag: null,
      order: {
        instrument: TSMC,
        side: Side.Sell,
        quantity: 2000,
        type: OrderType.Limit,
        limitPrice: 1010,
      },
      filled: 1000,
      status: BrokerOrderStatus.Working,
      placedAt: NOW.getTime(),
    },
  ]);

  const { text } = await run(AgentToolName.GetAccount, {});

  expect(text).toContain(
    "working orders:\nB-7 TW 2330 sell 2000 shares limit 1010, 1000 filled, working"
  );
});

test("checking reports each violation", async () => {
  const { run, desk } = setup();

  desk.check.mockResolvedValueOnce([
    { code: RiskViolationCode.InvalidPrice, price: 1000.5, tick: 5 },
  ]);

  const { text } = await run(AgentToolName.CheckOrder, {
    order: { ...order, limitPrice: 1000.5 },
  });

  expect(text).toContain("invalid-price");
});

test("a proposal names the research it was made under, as the desk kept it", () => {
  const report = {
    revision: 3,
    revisedAt: Date.parse("2026-09-28T09:00:00+08:00"),
    stance: ReportStance.Bullish,
  };

  expect(
    describeProposal(
      proposal({
        basis: {
          report,
          forecast: {
            id: "f-1",
            createdAt: Date.parse("2026-09-29T14:00:00+08:00"),
            direction: ForecastDirection.Long,
            horizon: 5,
          },
        },
      })
    )
  ).toMatch(
    / \| made under report revision 3 \(bullish, revised 2026-09-28\) and its forecast f-1 \(long over 5 sessions, made 2026-09-29\)$/
  );
  expect(
    describeProposal(proposal({ basis: { report, forecast: null } }))
  ).toMatch(/revised 2026-09-28\), with no forecast under it$/);
  expect(
    describeProposal(proposal({ basis: { report: null, forecast: null } }))
  ).toMatch(/ \| made with no report on the listing$/);
  expect(describeProposal(proposal())).not.toContain("made ");
});

test("proposing goes through the desk as the agent, once per run", async () => {
  const { desk, ports } = setup();
  const { faux, runtime, ended, calls } = agentOn(ports);
  const { id } = await runtime.create();

  const propose = (callId: string) =>
    fauxToolCall(
      AgentToolName.ProposeOrder,
      { order, rationale: "breakout above 1000" },
      { id: callId }
    );

  faux.setResponses([
    // Two at once in one reply: only one may pass.
    fauxAssistantMessage([propose("a"), propose("b")], {
      stopReason: "toolUse",
    }),
    fauxAssistantMessage("It waits for you."),
    fauxAssistantMessage(propose("c"), { stopReason: "toolUse" }),
    fauxAssistantMessage("Another one waits."),
  ]);

  await runtime.send(id, { text: "Buy 2330", context: "" });
  await ended(1);

  expect(desk.propose).toHaveBeenCalledOnce();
  expect(desk.propose).toHaveBeenCalledWith({
    id: expect.any(String),
    order: {
      instrument: TSMC,
      side: Side.Buy,
      quantity: 1000,
      type: OrderType.Limit,
      limitPrice: 1000,
    },
    source: ProposalSource.Agent,
    rationale: "breakout above 1000",
  });

  expect(
    calls(id)
      .map((call) => call.status)
      .toSorted()
  ).toEqual(["error", "ok"]);
  expect(calls(id)).toContainEqual(
    expect.objectContaining({
      error: expect.stringContaining("Only one proposal"),
    })
  );

  // The next reply may propose again.
  await runtime.send(id, { text: "And another", context: "" });
  await ended(2);

  expect(desk.propose).toHaveBeenCalledTimes(2);

  await runtime.close();
});

test("a message that joins the run may be answered with a proposal of its own, and only one", async () => {
  const { desk, ports } = setup();
  const { faux, runtime, ended, calls } = agentOn(ports);
  const { id } = await runtime.create();

  const propose = (callId: string) =>
    fauxAssistantMessage(
      fauxToolCall(
        AgentToolName.ProposeOrder,
        { order, rationale: "breakout above 1000" },
        { id: callId }
      ),
      { stopReason: "toolUse" }
    );

  faux.setResponses([
    async () => {
      // It waits behind the call this reply makes, and joins the run once that call ends.
      await runtime.send(id, { text: "And another", context: "" });

      return propose("a");
    },
    propose("b"),
    propose("c"),
    fauxAssistantMessage("Two wait for you."),
  ]);

  await runtime.send(id, { text: "Buy 2330", context: "" });
  await ended(1);

  expect(calls(id)).toMatchObject([
    { status: "ok" },
    { status: "ok" },
    { error: expect.stringContaining("Only one proposal") },
  ]);
  expect(desk.propose).toHaveBeenCalledTimes(2);

  await runtime.close();
});

test("an exit goes through the desk as the agent's proposal, and shares the reply's one proposal with an order", async () => {
  const { desk, ports } = setup();
  const { faux, runtime, ended, calls } = agentOn(ports);
  const { id } = await runtime.create();

  desk.propose.mockResolvedValue(
    proposal({
      order: {
        instrument: TSMC,
        side: Side.Sell,
        quantity: 1000,
        type: OrderType.Market,
      },
      exit: { stop: 950, target: null, until: "2026-11-18" },
    })
  );

  faux.setResponses([
    fauxAssistantMessage(
      [
        fauxToolCall(
          AgentToolName.ProposeExit,
          {
            exit: {
              market: Market.TW,
              symbol: "2330",
              quantity: 1000,
              stop: 950,
              until: "2026-11-18",
            },
            rationale: "the swing low at 955 breaks the thesis",
          },
          { id: "exit" }
        ),
        fauxToolCall(
          AgentToolName.ProposeOrder,
          { order, rationale: "breakout above 1000" },
          { id: "order" }
        ),
      ],
      { stopReason: "toolUse" }
    ),
    fauxAssistantMessage("It waits for you."),
  ]);

  await runtime.send(id, { text: "Protect my 2330", context: "" });
  await ended(1);

  expect(desk.propose).toHaveBeenCalledOnce();
  expect(desk.propose).toHaveBeenCalledWith({
    id: expect.any(String),
    exit: {
      instrument: TSMC,
      quantity: 1000,
      stop: 950,
      target: null,
      until: "2026-11-18",
    },
    source: ProposalSource.Agent,
    rationale: "the swing low at 955 breaks the thesis",
  });

  expect(calls(id)).toContainEqual(
    expect.objectContaining({
      error: expect.stringContaining("Only one proposal"),
    })
  );

  await runtime.close();
});

test("an exit reads as its sale and prices, and whether the broker still watches it", () => {
  const exit = proposal({
    order: {
      instrument: TSMC,
      side: Side.Sell,
      quantity: 1000,
      type: OrderType.Market,
    },
    exit: { stop: 950, target: 1100, until: "2026-11-18" },
    status: ProposalStatus.Submitted,
    exitRefs: ["E-1", "E-2"],
  });

  expect(describeProposal(exit)).toContain(
    "exit: sell 1000 once the price reaches stop 950, target 1100, watched through 2026-11-18, the broker is watching it"
  );
  expect(
    describeProposal({ ...exit, exitEnded: { at: 0, cancelled: true } })
  ).toContain("cancelled by the user");
});

test("a proposal says what the user's mandate made of it", () => {
  expect(
    describeProposal(
      proposal({
        status: ProposalStatus.Submitted,
        mandate: { shadow: false, violations: [] },
      })
    )
  ).toContain("sent under the user's mandate without waiting for them");

  // Covered, but the checks before sending refused it, so nothing was sent.
  expect(
    describeProposal(
      proposal({
        status: ProposalStatus.Rejected,
        mandate: { shadow: false, violations: [] },
      })
    )
  ).toContain("the checks before sending stopped it, so it was not sent");

  expect(
    describeProposal(proposal({ mandate: { shadow: true, violations: [] } }))
  ).toContain("would have sent it, but is in shadow");

  expect(
    describeProposal(
      proposal({
        mandate: {
          shadow: false,
          violations: [{ code: MandateViolationCode.Side }],
        },
      })
    )
  ).toContain('outside the user\'s mandate [{"code":"side"}]');
});

test("under the MAGI a rejected proposal is never made, and a carried one keeps its votes", async () => {
  const { desk } = setup();
  const motions: string[] = [];

  const tool = createProposeOrder({
    desk,
    magi: async () => ({
      model: async () => ({ provider: "faux", modelId: "faux" }),
    }),
  });

  /** Puts the order to units that vote as `cast` says, in their order. */
  const put = (...cast: MagiVote[]) => {
    const units: string[] = Object.values(MagiUnit);

    return runDelegate(
      tool,
      { order, rationale: "breakout above 1000" },
      ({ key, task }) => {
        motions.push(task);

        return {
          data: {
            vote: cast[units.indexOf(key)],
            reason: `${key} has its reason.`,
          },
        };
      }
    );
  };

  const counted = (...cast: MagiVote[]) =>
    resolveCouncil(
      Object.values(MagiUnit).map((unit, index) => ({
        unit,
        vote: cast[index],
        reason: `${unit} has its reason.`,
        model: "faux",
      }))
    );

  const rejected = [MagiVote.Approve, MagiVote.Reject, MagiVote.Reject];
  const carried = [MagiVote.Approve, MagiVote.Approve, MagiVote.Reject];

  // A rejection is the vote's answer, not a failed call.
  expect(await put(...rejected)).toEqual({
    text: expect.stringContaining("No proposal was made"),
    details: { council: counted(...rejected) },
  });
  expect(desk.propose).not.toHaveBeenCalled();
  expect(motions[0]).toContain(
    "put before the user an order to buy 1000 shares of TW:2330 at 1000"
  );

  expect(await put(...carried)).toEqual({
    text: expect.stringContaining("The MAGI carried the motion, 2 to 1."),
    details: { proposalId: "p1", council: counted(...carried) },
  });
  expect(desk.propose).toHaveBeenCalledOnce();
});

test("under the MAGI an order the checks refuse goes to the desk without a vote", async () => {
  const { desk } = setup();
  const vote = vi.fn();

  desk.check.mockResolvedValue([
    { code: RiskViolationCode.MissingReferencePrice },
  ]);

  await runDelegate(
    createProposeOrder({
      desk,
      magi: async () => ({
        model: async () => ({ provider: "faux", modelId: "faux" }),
      }),
    }),
    { order, rationale: "breakout above 1000" },
    vote
  );

  expect(vote).not.toHaveBeenCalled();
  // The desk refuses it for this even where its own checks pass by then.
  expect(desk.propose).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      refused: [{ code: RiskViolationCode.MissingReferencePrice }],
    })
  );
});

test("two proposals of one id in a reply cannot be told apart, so neither is made", async () => {
  const { desk, ports } = setup();
  const { faux, runtime, ended } = agentOn(ports);
  const { id } = await runtime.create();

  const twin = fauxToolCall(
    AgentToolName.ProposeOrder,
    { order, rationale: "breakout above 1000" },
    { id: "call_0" }
  );

  faux.setResponses([
    fauxAssistantMessage([twin, twin], { stopReason: "toolUse" }),
    fauxAssistantMessage("Neither was made."),
  ]);

  await runtime.send(id, { text: "Buy 2330", context: "" });
  await ended(1);

  expect(desk.propose).not.toHaveBeenCalled();

  await runtime.close();
});

test("a call that runs again proposes under the same id, and another call under its own", async () => {
  const { desk } = setup();
  const tool = createProposeOrder({ desk });
  const args = { order, rationale: "breakout above 1000" };
  const run = (callId: string) => runDelegate(tool, args, vi.fn(), callId);

  await run("a");
  await run("a");
  await run("b");

  const [first, again, other] = desk.propose.mock.calls.map(([{ id }]) => id);

  expect(again).toBe(first);
  expect(other).not.toBe(first);
});

test("a proposal refused for its arguments does not take the reply's one, and an earlier round's does", async () => {
  const { desk, ports } = setup();
  const { faux, runtime, ended, calls } = agentOn(ports);
  const { id } = await runtime.create();

  const propose = (rationale: string) =>
    fauxAssistantMessage(
      // A provider may give every round's call the same id.
      fauxToolCall(
        AgentToolName.ProposeOrder,
        { order, rationale },
        { id: "call_0" }
      ),
      { stopReason: "toolUse" }
    );

  faux.setResponses([
    propose(""),
    propose("breakout above 1000"),
    propose("and once more"),
    fauxAssistantMessage("One waits for you."),
  ]);

  await runtime.send(id, { text: "Buy 2330", context: "" });
  await ended(1);

  expect(calls(id)).toMatchObject([
    { status: "error" },
    { status: "ok" },
    { error: expect.stringContaining("Only one proposal") },
  ]);
  expect(desk.propose).toHaveBeenCalledOnce();
  expect(desk.propose.mock.calls[0][0].rationale).toBe("breakout above 1000");

  await runtime.close();
});

test("a script reaches no tool that proposes", async () => {
  const { ports } = setup();
  const trading = createTrading(ports);
  let callable: string[] = [];
  let offered: string[] = [];

  const { faux, runtime, ended } = agentFixture({
    tools: [...trading.tools, createProposeOrder({ desk: ports.desk })],
    extensions: async () => [
      { extension: trading.extension },
      {
        extension: {
          name: "seen",
          sections: [
            section("seen", ({ agent }) => {
              callable = agent.callable.map(({ name }) => name);
              offered = agent.tools.map(({ name }) => name);

              return undefined;
            }),
          ],
        },
      },
    ],
  });

  const { id } = await runtime.create();

  faux.setResponses([fauxAssistantMessage("ok")]);

  await runtime.send(id, { text: "hi", context: "" });
  await ended(1);

  expect(offered).toContain(AgentToolName.ProposeOrder);
  expect(callable).toEqual([]);

  await runtime.close();
});

test("the prompt carries the skills and the user's instructions", async () => {
  const { ports } = setup();
  const { faux, runtime, ended } = agentOn(ports);
  const { id } = await runtime.create();
  let seen = "";

  faux.setResponses([
    (context) => {
      seen = JSON.stringify(context.messages);

      return fauxAssistantMessage("ok");
    },
  ]);

  await runtime.send(id, { text: "hi", context: "" });
  await ended(1);

  expect(seen).toContain("breakout-watch");
  expect(seen).toContain("Risk at most 0.5% per trade.");
  expect(seen.indexOf("# Orders")).toBeLessThan(seen.indexOf("Risk at most"));

  await runtime.close();
});

test("a US release says what the market expected of its period", async () => {
  const { run, calendar, figures } = setup();

  calendar.mockResolvedValueOnce({
    events: [],
    research: [],
    unread: [],
    releases: [
      {
        market: Market.US,
        indicator: MacroIndicator.Employment,
        date: "2026-11-06",
        time: "08:30",
        timing: EventTiming.Set,
        period: "2026-10",
        page: null,
      },
    ],
    closures: [],
    unreadMarkets: [],
  });

  figures.mockResolvedValueOnce([
    {
      market: Market.US,
      indicator: MacroIndicator.Employment,
      figure: MacroFigure.PayrollsAdded,
      unit: MacroUnit.Thousands,
      observations: [
        { period: "2026-08", value: 162, forecast: 56 },
        { period: "2026-09", value: 29, forecast: 90 },
      ],
      expected: { period: "2026-10", forecast: 120 },
    },
  ]);

  const { text } = await run(AgentToolName.GetCalendar, {
    symbols: [{ market: Market.US, symbol: "AAPL" }],
    days: 30,
  });

  expect(figures).toHaveBeenCalledWith(Market.US);
  expect(text).toContain(
    "2026-11-06 08:30 US employment for 2026-10; last out, for 2026-09: payrolls added 29 thousand, 162 thousand the period before, against 90 thousand expected; expected: payrolls added 120 thousand"
  );
});

test("the calendar lists the followed listings' events and their markets' releases, deadlines marked", async () => {
  const { run, desk, calendar, figures } = setup();

  desk.account.mockResolvedValue({
    cash: { TWD: 1_000_000 },
    positions: [
      {
        instrument: {
          market: Market.TW,
          symbol: "6669",
        },
        quantity: 1000,
        avgPrice: 2200,
      },
    ],
  });

  calendar.mockResolvedValue({
    events: [
      {
        symbol: TSMC,
        kind: ListingEventKind.DividendPayment,
        date: "2026-10-08",
        timing: EventTiming.Set,
        subject: "115年第1季",
        amount: 7,
        until: null,
      },
      {
        symbol: { market: Market.TW, symbol: "6669" },
        kind: ListingEventKind.MonthlyRevenue,
        date: "2026-10-10",
        timing: EventTiming.Deadline,
        subject: "2026-09",
        amount: null,
        until: null,
      },
      {
        symbol: { market: Market.TW, symbol: "6669" },
        kind: ListingEventKind.ShortSaleSuspension,
        date: "2026-10-12",
        timing: EventTiming.Set,
        subject: "除息",
        amount: null,
        until: "2026-10-15",
      },
      // Told of only by the exchange's notice, before any amount is set.
      {
        symbol: { market: Market.TW, symbol: "6669" },
        kind: ListingEventKind.ExDividend,
        date: "2026-10-14",
        timing: EventTiming.Set,
        subject: "",
        amount: null,
        until: null,
      },
      {
        symbol: TSMC,
        kind: ListingEventKind.ExDividend,
        date: "2026-10-15",
        timing: EventTiming.Set,
        subject: "",
        amount: 7.5,
        until: null,
      },
      {
        symbol: TSMC,
        kind: ListingEventKind.ExRights,
        date: "2026-10-15",
        timing: EventTiming.Set,
        subject: "",
        amount: null,
        until: null,
      },
      {
        symbol: TSMC,
        kind: ListingEventKind.SpecialMeeting,
        date: "2026-10-20",
        timing: EventTiming.Set,
        subject: "",
        amount: null,
        until: null,
      },
      {
        symbol: TSMC,
        kind: ListingEventKind.DirectorElection,
        date: "2026-10-20",
        timing: EventTiming.Set,
        subject: "",
        amount: null,
        until: null,
      },
    ],
    research: [
      {
        symbol: TSMC,
        date: "2026-10-16",
        label: "Third-quarter earnings call",
        timing: EventTiming.Set,
        source: "https://investor.test/calendar",
        quote: "3Q26 Earnings Conference: October 16, 2026",
      },
      {
        symbol: TSMC,
        date: "2026-10-28",
        label: "Export rule decision",
        timing: EventTiming.Expected,
        source: "news.test",
        quote: "A decision is expected in late October.",
      },
    ],
    unread: [{ market: Market.TW, symbol: "6669" }],
    releases: [
      {
        market: Market.TW,
        indicator: MacroIndicator.Trade,
        date: "2026-10-08",
        time: "16:00",
        timing: EventTiming.Set,
        period: "2026-09",
        page: "https://www.mof.gov.tw/multiplehtml/384",
      },
      {
        market: Market.TW,
        indicator: MacroIndicator.ConsumerPrices,
        date: "2026-11-05",
        time: "16:00",
        timing: EventTiming.Set,
        period: "2026-10",
        page: null,
      },
      {
        market: Market.TW,
        indicator: MacroIndicator.BusinessSignal,
        date: "2026-10-28",
        time: "16:00",
        timing: EventTiming.Set,
        period: "2026-09",
        page: null,
      },
      {
        market: Market.TW,
        indicator: MacroIndicator.PurchasingManagers,
        date: "2026-11-03",
        time: null,
        timing: EventTiming.Deadline,
        period: "2026-10",
        page: null,
      },
    ],
    closures: [{ market: Market.TW, date: "2026-10-09", name: "國慶日" }],
    unreadMarkets: [],
  });

  figures.mockResolvedValue([
    {
      market: Market.TW,
      indicator: MacroIndicator.Trade,
      figure: MacroFigure.Exports,
      unit: MacroUnit.UsdMillions,
      observations: [
        { period: "2025-09", value: 41000, forecast: null },
        { period: "2026-08", value: 50000, forecast: null },
        { period: "2026-09", value: 52000, forecast: null },
      ],
      expected: null,
    },
    {
      market: Market.TW,
      indicator: MacroIndicator.Trade,
      figure: MacroFigure.Imports,
      unit: MacroUnit.UsdMillions,
      observations: [
        { period: "2026-08", value: 36000, forecast: null },
        { period: "2026-09", value: 38000.5, forecast: null },
      ],
      expected: null,
    },
    {
      market: Market.TW,
      indicator: MacroIndicator.ConsumerPrices,
      figure: MacroFigure.ConsumerPrices,
      unit: MacroUnit.Index,
      observations: [
        { period: "2025-09", value: 100, forecast: null },
        { period: "2026-08", value: 102, forecast: null },
        { period: "2026-09", value: 102.5, forecast: null },
      ],
      expected: null,
    },
    {
      market: Market.TW,
      indicator: MacroIndicator.BusinessSignal,
      figure: MacroFigure.BusinessSignal,
      unit: MacroUnit.Points,
      observations: [
        { period: "2026-07", value: 40, forecast: null },
        { period: "2026-08", value: 41, forecast: null },
      ],
      expected: null,
    },
  ]);

  const { text } = await run(AgentToolName.GetCalendar, { days: 30 });

  expect(calendar).toHaveBeenCalledWith(
    [{ market: Market.TW, symbol: "6669" }, TSMC],
    30
  );
  expect(figures).toHaveBeenCalledWith(Market.TW);
  expect(text.split("\n")).toEqual([
    "Calendar of TW 6669, TW 2330 over the next 30 days, each market from its own day today, as_of 2026-09-30 10:00 Taipei; the same list the app's overview shows",
    "Listings' filings, distributions, meetings and restrictions:",
    "2026-10-08 TW 2330 pays its dividend, 7 cash a share (115年第1季)",
    "by 2026-10-10 TW 6669 2026-09 revenue due",
    "2026-10-12 TW 6669 short sale suspension until 2026-10-15 (除息)",
    "2026-10-14 TW 6669 goes ex-dividend by its exchange's notice, the amount not announced yet",
    "2026-10-15 TW 2330 goes ex-dividend, 7.5 cash a share",
    "2026-10-15 TW 2330 goes ex-rights by its exchange's notice, which may be a stock dividend or the right to subscribe to new shares",
    "2026-10-20 TW 2330 holds a special shareholders' meeting",
    "2026-10-20 TW 2330 elects directors at its shareholders' meeting",
    "Dates their reports hold, each as you found it, with its source:",
    "2026-10-16 TW 2330 Third-quarter earnings call [https://investor.test/calendar]",
    "around 2026-10-28 TW 2330 Export rule decision [news.test]",
    "Economic releases of their markets, from 7 days back:",
    "2026-10-08 16:00 TW trade for 2026-09 [https://www.mof.gov.tw/multiplehtml/384]; out: exports USD 52000 million, +26.83% on the year; imports USD 38000.5 million, n/a on the year",
    "2026-11-05 16:00 TW consumer prices for 2026-10; last out, for 2026-09: consumer prices +2.50% on the year (index 102.5)",
    "2026-10-28 16:00 TW business signal for 2026-09; last out, for 2026-08: business signal 41 points, 40 points the period before",
    "by 2026-11-03 TW purchasing managers for 2026-10",
    "Weekdays their markets are closed:",
    "2026-10-09 TW closed (國慶日)",
    "Could not read the fundamentals of TW 6669 this time, so dates may be missing.",
  ]);
});

test("the calendar names a market whose figures cannot be read, and lists its releases without any", async () => {
  const { run, calendar, figures } = setup();

  calendar.mockResolvedValue({
    events: [],
    research: [],
    unread: [],
    releases: [
      {
        market: Market.TW,
        indicator: MacroIndicator.ConsumerPrices,
        date: "2026-11-05",
        time: "16:00",
        timing: EventTiming.Set,
        period: "2026-10",
        page: null,
      },
    ],
    closures: [],
    unreadMarkets: [],
  });
  figures.mockRejectedValue(new Error("DGBAS: Request timed out"));

  const { text } = await run(AgentToolName.GetCalendar, { days: 30 });

  expect(text).toContain("2026-11-05 16:00 TW consumer prices for 2026-10\n");
  expect(text).toContain(
    "Could not read the economic figures of TW this time, so dates may be missing."
  );
});

test("the calendar words a quarter's results a source expects apart from statements due by a deadline", async () => {
  const { run, calendar } = setup();
  const apple = { market: Market.US, symbol: "AAPL" };

  calendar.mockResolvedValue({
    events: [
      {
        symbol: apple,
        kind: ListingEventKind.QuarterlyReport,
        date: "2026-10-30",
        timing: EventTiming.Expected,
        subject: "2026-09-30",
        amount: null,
        until: null,
      },
      {
        symbol: TSMC,
        kind: ListingEventKind.QuarterlyReport,
        date: "2026-11-14",
        timing: EventTiming.Deadline,
        subject: "2026-09-30",
        amount: null,
        until: null,
      },
    ],
    research: [],
    unread: [],
    releases: [],
    closures: [],
    unreadMarkets: [],
  });

  const { text } = await run(AgentToolName.GetCalendar, { days: 30 });

  expect(text).toContain(
    "around 2026-10-30 US AAPL Q3 2026 results expected\n"
  );
  expect(text).toContain("by 2026-11-14 TW 2330 Q3 2026 statements due\n");
});

test("skills are read by name", async () => {
  const { run } = setup();

  const { text } = await run(AgentToolName.ReadSkill, {
    name: "breakout-watch",
  });

  expect(text).toBe("# Breakout watch");
  await expect(run(AgentToolName.ReadSkill, { name: "nope" })).rejects.toThrow(
    "No skill"
  );
});

test("news reads newest first, leaving out stories that only name the listing", async () => {
  const { ports, news } = setup();

  news.collect.mockResolvedValue(
    collection([
      newsRecord(newsItem("法說前瞻", 30), sentiment(0.9, 0.6)),
      newsRecord(newsItem("大盤收紅", 2), sentiment(0.2, 0)),
      newsRecord(newsItem("外資買超", 5), sentiment(0.9, 0.6)),
    ])
  );

  const { text } = await getNews(ports, { symbol: TSMC, days: 3 });

  expect(news.collect).toHaveBeenCalledWith(
    TSMC,
    new Date("2026-09-27T02:00:00Z"),
    10
  );
  expect(text.split("\n")).toEqual([
    "TW 2330 news and posts over the last 3 days, as_of 2026-09-30 10:00, scored by jev-1.13.0",
    "Sentiment, 50 neutral: overall 80/100; press (announcements, articles) 80/100; crowd (forum, social) unscored",
    "Daily stance (n = stories about the listing; each scored story weighed by relevance, promotions left out): 2026-09-29 +0.60 (n=1), 2026-09-30 +0.60 (n=1)",
    "## article: 2 of 3",
    "- ~2026-09-30 05:00 (1 session since) news.test: 外資買超",
    "  stance +0.60, opinion, guidance, speaker outlet",
    "  外資買超 snippet",
    `  ${newsItem("外資買超", 5).url}`,
    "- ~2026-09-29 04:00 (2 sessions since) news.test: 法說前瞻",
    "  stance +0.60, opinion, guidance, speaker outlet",
    "  法說前瞻 snippet",
    `  ${newsItem("法說前瞻", 30).url}`,
  ]);
});

test("a sentiment resting on too little recent news reads as stale, with its newest story", async () => {
  const { ports, news } = setup();

  news.collect.mockResolvedValue(
    collection([newsRecord(newsItem("法說前瞻", 72), sentiment(0.9, 0.6))])
  );

  const { text } = await getNews(ports, { symbol: TSMC });

  expect(text.split("\n")[1]).toBe(
    "Sentiment, 50 neutral: overall 80/100 stale, newest 2026-09-27 10:00; press (announcements, articles) 80/100 stale, newest 2026-09-27 10:00; crowd (forum, social) unscored"
  );
});

test("without a decisions model, news is listed unscored", async () => {
  const { ports, news } = setup();

  news.collect.mockResolvedValue(
    collection(
      [
        newsRecord(newsItem("無日期", null)),
        newsRecord({
          ...newsItem("只知道日期", null),
          published: {
            at: new Date("2026-09-27T16:00:00Z"),
            precision: TimePrecision.Day,
          },
        }),
      ],
      { scored: false }
    )
  );

  const { text } = await getNews(ports, { symbol: TSMC });

  expect(text.split("\n")).toEqual([
    "TW 2330 news and posts over the last 7 days, as_of 2026-09-30 10:00; not scored, since the user has not set up a decisions model",
    "Sentiment, 50 neutral: overall unscored; press (announcements, articles) unscored; crowd (forum, social) unscored",
    "Daily stance (n = stories about the listing; each scored story weighed by relevance, promotions left out): 2026-09-28 unscored (n=1), 2026-09-30 unscored (n=1)",
    "## article: 2 of 2",
    "- undated news.test: 無日期",
    "  無日期 snippet",
    `  ${newsItem("無日期", null).url}`,
    "- 2026-09-28 (2 sessions after that day) news.test: 只知道日期",
    "  只知道日期 snippet",
    `  ${newsItem("只知道日期", null).url}`,
  ]);
});

test("search_listings lists what the app's search finds, with each name once", async () => {
  const { run, searchListings } = setup();

  searchListings.mockResolvedValue({
    matches: [
      {
        symbol: { market: Market.US, symbol: "AAPL" },
        name: "蘋果",
        englishName: "Apple Inc.",
      },
      {
        symbol: { market: Market.TW, symbol: "2330" },
        name: "台積電",
        englishName: null,
      },
      {
        symbol: { market: Market.US, symbol: "RKLB" },
        name: "Rocket Lab",
        englishName: "Rocket Lab",
      },
    ],
    unread: [],
  });

  expect((await run(AgentToolName.SearchListings, { query: "a" })).text).toBe(
    "US AAPL 蘋果 Apple Inc.\nTW 2330 台積電\nUS RKLB Rocket Lab"
  );
  expect(searchListings).toHaveBeenCalledWith("a", null);

  searchListings.mockResolvedValue({
    matches: [],
    unread: [],
  });

  expect(
    (
      await run(AgentToolName.SearchListings, {
        query: "Apple",
        market: Market.US,
      })
    ).text
  ).toContain('No listing matches "Apple"');

  // A market it could not read is said, so its missing matches are not taken for none.
  searchListings.mockResolvedValue({
    matches: [],
    unread: [Market.TW],
  });

  expect((await run(AgentToolName.SearchListings, { query: "台積" })).text)
    .toBe(`TW listings could not be read just now, so any matches there are missing.
No listing matches "台積" among the rest. US listings are found only while the user's Longbridge sign-in works.`);
});

test("sessions since a story leave out the exchange's holidays, or count every weekday when they cannot be read", async () => {
  const { ports, news, tradingDays } = setup();

  news.collect.mockResolvedValue(
    collection([newsRecord(newsItem("法說前瞻", 30), null)], { scored: false })
  );

  // Tuesday 2026-09-29 is a holiday.
  tradingDays.mockResolvedValueOnce(
    listedTradingDays("2026-09-28", {
      trading: ["2026-09-28", "2026-09-30"],
      earlyCloses: [],
    })
  );

  const holiday = await getNews(ports, { symbol: TSMC });

  expect(tradingDays).toHaveBeenCalledWith(Market.TW);
  expect(holiday.text).toContain(
    "- ~2026-09-29 04:00 (1 session since) news.test: 法說前瞻"
  );

  tradingDays.mockRejectedValueOnce(new Error("FinMind answered 402"));

  const unread = (await getNews(ports, { symbol: TSMC })).text.split("\n");

  expect(unread).toContain(
    "- ~2026-09-29 04:00 (2 sessions since) news.test: 法說前瞻"
  );
  expect(unread.at(-1)).toBe(
    "The exchange's trading days could not be read (FinMind answered 402), so every weekday counted as a session."
  );
});

test("channels get sections, a thread is one story, and a failed source says how it has gone", async () => {
  const { ports, news } = setup();

  const post = (id: string, title: string, hour: string, votes: number) => ({
    id,
    url: `https://www.ptt.cc/bbs/Stock/${id}.html`,
    title,
    snippet: "",
    site: "ptt.cc",
    published: {
      at: new Date(`2026-09-30T${hour}:00:00Z`),
      precision: TimePrecision.Minute,
    },
    votes,
  });

  news.collect.mockResolvedValue(
    collection(
      [
        newsRecord(
          post("M.1.A.1", "[新聞] 台積電擬赴美設第二園區", "00", 61),
          null,
          NewsChannel.Forum
        ),
        newsRecord(
          post("M.2.A.2", "Re: [新聞] 台積電擬赴美設第二園區", "01", 3),
          null,
          NewsChannel.Forum
        ),
      ],
      {
        scored: false,
        failures: [
          {
            source: "fake-social",
            lastSuccessAt: null,
            lastFailureAt: NOW,
            failureStreak: 1,
            lastError: "Firecrawl returned 402",
          },
        ],
      }
    )
  );

  const { text } = await getNews(ports, { symbol: TSMC });

  expect(text.split("\n")).toEqual([
    "TW 2330 news and posts over the last 7 days, as_of 2026-09-30 10:00; not scored, since the user has not set up a decisions model",
    "Sentiment, 50 neutral: overall unscored; press (announcements, articles) unscored; crowd (forum, social) unscored",
    "Daily stance (n = stories about the listing; each scored story weighed by relevance, promotions left out): 2026-09-30 unscored (n=1)",
    "## forum: 1 of 1",
    "- 2026-09-30 08:00 (1 session since) ptt.cc, votes +61, also told by 1 more (ptt.cc): [新聞] 台積電擬赴美設第二園區",
    "  https://www.ptt.cc/bbs/Stock/M.1.A.1.html",
    "Sources that failed this time: fake-social (Firecrawl returned 402; 1 failed in a row, never worked yet)",
  ]);
});

test("the market status reads a market as closed all day on a day its exchange does not trade", async () => {
  const { run, tradingDays } = setup();

  // NOW is mid-session in Taipei on a weekday.
  expect((await run(AgentToolName.GetMarketStatus, {})).text).toContain(
    "TW: regular"
  );

  tradingDays.mockResolvedValue(
    Object.assign(() => false, { closesEarly: () => false })
  );

  expect((await run(AgentToolName.GetMarketStatus, {})).text).toContain(
    "TW: closed"
  );
});
