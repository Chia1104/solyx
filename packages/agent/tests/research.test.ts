import type { StartedTask } from "@chia1104/motoko-core";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { HookApi, ToolHooks } from "@earendil-works/pi-durable";
import { omit } from "es-toolkit";
import { expect, test } from "vite-plus/test";

import { EventTiming } from "@solyx/core/calendar";
import { candleDate } from "@solyx/core/candles";
import type { Candle } from "@solyx/core/candles";
import { MagiUnit, MagiVote, resolveCouncil } from "@solyx/core/council";
import type { Council } from "@solyx/core/council";
import { ForecastDirection } from "@solyx/core/forecast";
import type { Forecast } from "@solyx/core/forecast";
import { GovernanceKind } from "@solyx/core/fundamentals";
import type {
  BalanceSheet,
  CashFlow,
  Company,
  Dividend,
  ExchangeMultiples,
  FundCosts,
  FundProfile,
  GovernanceRecord,
  MonthlyRevenue,
  NetAssetValue,
  PeerStanding,
  QuarterStatement,
  Split,
} from "@solyx/core/fundamentals";
import { Market, symbolKey } from "@solyx/core/market";
import { TimePrecision } from "@solyx/core/news";
import { ReportSection, ReportStance } from "@solyx/core/report";
import type { Report } from "@solyx/core/report";
import { FALSIFIER_FLOORS, ResearchDesk } from "@solyx/core/research";
import type {
  FalsifierCheck,
  FalsifierPass,
  ResearchStore,
} from "@solyx/core/research";
import { twFilingDeadline } from "@solyx/core/rules/tw";
import { Stance } from "@solyx/core/sentiment";
import { listedTradingDays } from "@solyx/core/session";

import { createResearch, createSubmitForecast } from "../src/research.ts";
import { AgentToolName } from "../src/wire.ts";

import { runDelegate } from "./fixtures/delegate.ts";
import type { Answered } from "./fixtures/delegate.ts";
import { callTool } from "./fixtures/tool.ts";
import type { ToolArguments } from "./fixtures/tool.ts";

const TSMC = { market: Market.TW, symbol: "2330" };

const AT_ANCHOR = Date.parse("2026-09-29T14:00:00+08:00");

const AFTER_HORIZON = Date.parse("2026-10-01T14:00:00+08:00");

function bar(date: string, close: number, reference?: number): Candle {
  const candle: Candle = {
    time: Date.parse(`${date}T00:00:00+08:00`) / 1000,
    open: close,
    high: close + 5,
    low: close - 5,
    close,
    volume: 1000,
  };

  if (reference !== undefined) candle.reference = reference;

  return candle;
}

const ANCHOR_BAR = bar("2026-09-29", 1000);

// Each counting from the close before, as a source's reference does on a day nothing went ex.
const LATER_BARS = [
  bar("2026-09-30", 1010, 1000),
  bar("2026-10-01", 1045, 1010),
];

/**
 * Sixty-four daily bars that end on the anchor: the close swings between 1100 and 1000 every two
 * sessions, so of its 62 moves over two sessions 32 fall and 30 rise. The 7 that went ex on
 * 2026-09-16, a fall's second session, comes off the close before in that bar's reference.
 */
const HISTORY = Array.from({ length: 64 }, (_, index) => {
  const date = Temporal.PlainDate.from("2026-09-29")
    .subtract({ days: 63 - index })
    .toString();

  return date === "2026-09-16"
    ? bar(date, 1000, 1093)
    : bar(date, index % 4 < 2 ? 1100 : 1000);
});

function quarter(periodEnd: string, revenue: number, eps: number) {
  return {
    periodEnd,
    knownFrom: twFilingDeadline(periodEnd),
    revenue: revenue * 1e6,
    grossProfit: revenue * 0.6e6,
    operatingIncome: revenue * 0.5e6,
    netIncome: revenue * 0.4e6,
    eps,
  } satisfies QuarterStatement;
}

const QUARTERS = [
  quarter("2025-03-31", 800, 10),
  quarter("2025-06-30", 900, 12),
  quarter("2025-09-30", 1000, 14),
  quarter("2025-12-31", 1100, 14),
  quarter("2026-03-31", 1200, 20),
  quarter("2026-06-30", 1350, 24),
];

const MONTHS = [
  { month: "2025-08", revenue: 300e6 },
  { month: "2026-07", revenue: 400e6 },
  { month: "2026-08", revenue: 450e6 },
];

const SHEETS: BalanceSheet[] = [
  {
    periodEnd: "2026-06-30",
    totalAssets: 1500e6,
    totalLiabilities: 1200e6,
    equity: 300e6,
    cash: 120e6,
    receivables: 570e6,
    inventories: 530e6,
    currentAssets: 1380e6,
    currentLiabilities: 1150e6,
    shortTermBorrowings: 425e6,
    longTermBorrowings: 58e6,
    bondsPayable: null,
  },
];

const FLOWS: CashFlow[] = [
  ["2025-09-30", 400e6, 280e6],
  ["2025-12-31", 700e6, 350e6],
  ["2026-03-31", -140e6, 90e6],
  ["2026-06-30", 600e6, 100e6],
].map(([periodEnd, operating, capitalExpenditure]) => ({
  periodEnd: String(periodEnd),
  operating: Number(operating),
  capitalExpenditure: Number(capitalExpenditure),
  investing: -300e6,
  financing: null,
}));

const DIVIDENDS = [
  {
    period: "115年第1季",
    announced: "2026-09-01",
    cash: 7,
    stock: 0,
    cashExDate: "2026-09-16",
    cashPaidOn: "2026-10-08",
    stockExDate: null,
  },
  {
    period: "115年第2季",
    announced: "2026-09-25",
    cash: 7.5,
    stock: 0,
    cashExDate: null,
    cashPaidOn: null,
    stockExDate: null,
  },
];

const REPORT = {
  symbol: TSMC,
  stance: ReportStance.Bullish,
  thesis: "Advanced nodes stay sold out.",
  drivers: [
    {
      point: "Demand is still strong.",
      text: "August revenue rose 53% on the year.",
      source: "TWSE monthly revenue, 2026-08",
      quote: "去年同月增減 53.32%",
    },
  ],
  falsifiers: ["Monthly revenue falls year on year two months running."],
  sections: { [ReportSection.Business]: "Foundry for leading-edge logic." },
};

const FORECAST = {
  instrument: TSMC,
  horizon: 2,
  direction: ForecastDirection.Long,
  plan: { entry: 1000, stop: 980, target: 1040 },
  scenarios: [
    {
      label: "Down",
      probability: 40,
      low: null,
      high: 1000,
      path: [{ session: 2, price: 980 }],
    },
    {
      label: "Up",
      probability: 60,
      low: 1000,
      high: null,
      path: [{ session: 2, price: 1030 }],
    },
  ],
  rationale: "Holds the 20-day average, as_of 2026-09-29.",
};

// The SQLite store is tested in @solyx/db.
function fakeStore(): ResearchStore {
  const reports: Report[] = [];
  const forecasts = new Map<string, Forecast>();
  const checks: FalsifierCheck[] = [];
  let pass: FalsifierPass | undefined;

  return {
    report: (symbol) =>
      reports.findLast(
        (report) => symbolKey(report.symbol) === symbolKey(symbol)
      ),
    addReport: (report) => void reports.push(report),
    forecast: (id) => forecasts.get(id),
    forecasts: (symbol) =>
      [...forecasts.values()].filter(
        (forecast) =>
          !symbol || symbolKey(forecast.instrument) === symbolKey(symbol)
      ),
    addForecast: (forecast) => void forecasts.set(forecast.id, forecast),
    settle(id, outcome) {
      const forecast = forecasts.get(id);

      if (forecast) forecasts.set(id, { ...forecast, outcome });
    },
    searchReports: () => [],
    searchForecasts: () => [],
    falsifierChecks: (_symbol, revision) =>
      checks.filter((check) => check.revision === revision),
    addFalsifierCheck: (_symbol, check) => void checks.push(check),
    falsifierPass: () => pass,
    setFalsifierPass(_symbol, kept) {
      pass = kept;
    },
    reports: () => reports,
    passageVectors: () => new Map(),
    savePassageVectors: () => undefined,
  };
}

/** What the fake source has on file, which a test may change. */
interface Filed {
  /** Whether the source covers US listings as well as Taiwan's. */
  coversUs?: boolean;
  quarters: QuarterStatement[];
  sheets: BalanceSheet[];
  flows: CashFlow[];
  months: MonthlyRevenue[];
  dividends: Dividend[];
  splits: Split[] | Error;
  /** Why the months cannot be read, while they cannot. */
  monthsFailure?: string;
  /** What the listing is as a fund, where its exchange lists it as one. */
  fund?: FundProfile;
  /** Why the exchange's funds cannot be read, while they cannot. */
  fundFailure?: string;
  /** Its newest net asset value, where its issuer reports one. */
  nav?: NetAssetValue;
  /** What it paid out of its assets over the newest month, where its issuer reports them. */
  costs?: FundCosts;
  /** Why what funds report cannot be read, while it cannot. */
  reportsFailure?: string;
  /** The multiples the listing's exchange works out, where it does. */
  multiples?: ExchangeMultiples;
  /** Why the exchange's multiples cannot be read, while they cannot. */
  multiplesFailure?: string;
  /** Where the listing's multiples stand in its industry, where its exchanges class it. */
  peers?: PeerStanding;
  /** The company as its exchange lists it, where it does. */
  company?: Company;
  /** What the exchanges keep on record of how it is run. */
  governance?: GovernanceRecord[];
}

/** `read` is what the conversation read, which quotes are held to: unless given, the sources the fixtures quote. */
function setup(
  councils?: Council[],
  read = ["去年同月增減 53.32%", "3Q26 Earnings Conference: October 16, 2026"],
  watched = false
) {
  const clock = { now: AT_ANCHOR };
  const motions: string[] = [];
  const bars = { daily: [ANCHOR_BAR], failure: "" };

  const filed: Filed = {
    quarters: QUARTERS,
    sheets: SHEETS,
    flows: FLOWS,
    months: MONTHS,
    dividends: DIVIDENDS,
    splits: [],
  };

  const store = fakeStore();

  const marketData = {
    candles: async () => {
      if (bars.failure) throw new Error(bars.failure);

      return bars.daily;
    },
  };

  // Friday 2026-11-27, after Thanksgiving, closes at 13:00 in New York.
  const tradingDays = async () =>
    listedTradingDays("2026-11-02", {
      trading: ["2026-11-25", "2026-11-27", "2026-11-30"],
      earlyCloses: ["2026-11-27"],
    });

  const fundamentals = {
    source: (market: Market) =>
      market === Market.TW || filed.coversUs ? "fake" : undefined,
    statements: async () => filed.quarters,
    balanceSheets: async () => filed.sheets,
    cashFlows: async () => filed.flows,
    monthlyRevenue: async () => {
      if (filed.monthsFailure) throw new Error(filed.monthsFailure);

      return filed.months;
    },
    dividends: async () => filed.dividends,
    splits: async () => {
      if (filed.splits instanceof Error) throw filed.splits;

      return filed.splits;
    },
    expectedReleases: async () => [],
    estimates: async () => null,
    profile: async () => null,
    revenueMix: async () => null,
    industry: async () => null,
    analystOpinion: async () => null,
    restrictions: async () => [],
    fund: async () => {
      if (filed.fundFailure) throw new Error(filed.fundFailure);

      return filed.fund ?? null;
    },
    netAssetValue: async () => {
      if (filed.reportsFailure) throw new Error(filed.reportsFailure);

      return filed.nav ?? null;
    },
    fundCosts: async () => {
      if (filed.reportsFailure) throw new Error(filed.reportsFailure);

      return filed.costs ?? null;
    },
    multiples: async () => {
      if (filed.multiplesFailure) throw new Error(filed.multiplesFailure);

      return filed.multiples ?? null;
    },
    exNotices: async () => [],
    meetings: async () => [],
    peers: async () => filed.peers ?? null,
    company: async () => filed.company ?? null,
    sectorMovers: async () => null,
    governance: async () => filed.governance ?? [],
    priceLimits: async () => null,
    listingNames: async () => [],
  };

  // The fake index's closes are the listing's own, so the two return alike.
  const marketReturns = {
    closes: async () =>
      bars.daily.map((bar) => ({
        date: candleDate(Market.TW, bar.time),
        close: bar.close,
      })),
  };

  const desk = new ResearchDesk({
    store,
    marketData,
    tradingDays,
    marketReturns,
    fundamentals,
    // A decisions model and a model on this computer, so the falsifiers are read against the news.
    ...(watched && {
      auditor: async () => ({
        audit: async () => ({ model: "jev", supported: 1 }),
      }),
      embedder: () => ({
        space: [...FALSIFIER_FLOORS.keys()][0],
        embed: async (texts: readonly string[]) =>
          texts.map(() => Float32Array.of(1, 0)),
      }),
    }),
    now: () => clock.now,
  });

  const conversation = { read };

  const { tools, extension } = createResearch({
    desk,
    fundamentals,
    marketData,
    tradingDays,
    read: async () => conversation.read,
    now: () => new Date(clock.now),
  });

  const submitForecast = createSubmitForecast({
    desk,
    magi: async () =>
      councils && {
        model: async () => ({ provider: "faux", modelId: "faux" }),
      },
  });

  /** A unit's votes in `councils`, each scenario by its number; one with none there failed to answer. */
  function cast({ key, task }: StartedTask): Answered {
    motions.push(task);

    const votes = (councils ?? []).map((council, index) => {
      const own = council.votes.find(({ unit }) => unit === key);

      return {
        motion: index + 1,
        vote: own?.vote ?? null,
        reason: own?.reason ?? "",
      };
    });

    return votes.some(({ vote }) => vote === null)
      ? { failed: votes[0].reason }
      : { data: { votes } };
  }

  /** What the extension's checks refuse the call with, before it runs. */
  async function refused(name: AgentToolName, params: ToolArguments) {
    for (const { handlers } of extension.hooks ?? []) {
      // SAFETY: the extension's one hook is on the tool task and reads only what the call would keep.
      const { beforeTool } = handlers as Pick<ToolHooks, "beforeTool">;

      const decision = await beforeTool(
        { type: "toolCall", id: "call-1", name, arguments: params },
        // SAFETY: the check reads the conversation through `read` alone, which this test stands in for.
        {} as HookApi,
        BACKGROUND_CONTEXT
      );

      if (decision?.block !== undefined) return decision.block;
    }

    return undefined;
  }

  async function run(
    name: AgentToolName,
    params: ToolArguments,
    callId = "call-1"
  ) {
    const refusal = await refused(name, params);

    if (refusal !== undefined) throw new Error(refusal);

    if (name === AgentToolName.SubmitForecast) {
      const { text, details } = await runDelegate(
        submitForecast,
        params,
        cast,
        callId
      );

      return { text, details };
    }

    return callTool(tools, name, params);
  }

  return { run, store, clock, bars, filed, motions, conversation };
}

test("a listing without research says so", async () => {
  const { run } = setup();

  const { text } = await run(AgentToolName.GetResearch, { symbol: TSMC });

  expect(text).toContain("TW 2330 has no report yet.");
  expect(text).toContain("No forecasts yet.");
  expect(text).toContain(
    "Record, every listing: 0 forecasts, none settled yet."
  );
});

test("a revision is kept and read back with its sources and each part's age", async () => {
  const { run } = setup();

  expect(await run(AgentToolName.ReviseReport, REPORT)).toEqual({
    text: "Kept revision 1 of the TW 2330 report.",
  });

  const { text } = await run(AgentToolName.GetResearch, { symbol: TSMC });

  expect(text).toContain("Report revision 1, revised 2026-09-29: bullish");
  expect(text).toContain(
    '- Demand is still strong.\n  rests on: August revenue rose 53% on the year. [TWSE monthly revenue, 2026-08: "去年同月增減 53.32%"]'
  );
  expect(text).toContain("## business, written 2026-09-29");
});

test("a report's events read back with their sources, one behind today is refused, and one that has passed is marked", async () => {
  const { run, clock } = setup();

  const call = {
    date: "2026-10-16",
    label: "Third-quarter earnings call",
    timing: EventTiming.Deadline,
    source: "Investor relations calendar",
    quote: "3Q26 Earnings Conference: October 16, 2026",
  };

  await expect(
    run(AgentToolName.ReviseReport, {
      ...REPORT,
      events: [{ ...call, date: "2026-09-28" }],
    })
  ).rejects.toThrow(
    'The event "Third-quarter earnings call" is dated 2026-09-28, which has passed.'
  );

  await run(AgentToolName.ReviseReport, { ...REPORT, events: [call] });

  const line =
    '- by 2026-10-16 Third-quarter earnings call [Investor relations calendar: "3Q26 Earnings Conference: October 16, 2026"]';

  expect(
    (await run(AgentToolName.GetResearch, { symbol: TSMC })).text
  ).toContain(`Events:\n${line}`);

  clock.now = Date.parse("2026-10-17T09:00:00+08:00");

  expect(
    (await run(AgentToolName.GetResearch, { symbol: TSMC })).text
  ).toContain(
    "- by 2026-10-16 Third-quarter earnings call (passed: say what came of it and drop it when you next revise) [Investor relations calendar:"
  );
});

test("news a decisions model read as stating a falsifier is listed with the report", async () => {
  const { run, store } = setup();

  await run(AgentToolName.ReviseReport, REPORT);

  const read = (title: string, supported: number): FalsifierCheck => ({
    falsifier: "Gross margin falls below 53%",
    revision: 1,
    source: "news",
    item: {
      id: title,
      title,
      url: "https://news.test/margin",
      site: "news.test",
      published: {
        at: new Date("2026-10-01T02:00:00Z"),
        precision: TimePrecision.Minute,
      },
    },
    support: { model: "jev", supported },
    checkedAt: 0,
  });

  store.addFalsifierCheck(TSMC, read("Gross margin slides to 52%", 0.9));
  store.addFalsifierCheck(TSMC, read("Capex rises", 0.1));

  const { text } = await run(AgentToolName.GetResearch, { symbol: TSMC });

  expect(text).toContain(
    '- "Gross margin falls below 53%": 2026-10-01 10:00 news.test: Gross margin slides to 52% (read as stated, 0.90) https://news.test/margin'
  );
  expect(text).not.toContain("Capex rises");
});

test("the report says whether the news is read against its falsifiers", async () => {
  const unwatched = setup();

  await unwatched.run(AgentToolName.ReviseReport, REPORT);

  expect(
    (await unwatched.run(AgentToolName.GetResearch, { symbol: TSMC })).text
  ).toContain(
    "News is not read against the falsifiers while no Ollama model embeds news (in Settings, grouping news by meaning, with vectors from Ollama) and no decisions model is set up, so no signal says nothing of the news."
  );

  const { run, store } = setup(undefined, undefined, true);

  const read = async () =>
    (await run(AgentToolName.GetResearch, { symbol: TSMC })).text;

  await run(AgentToolName.ReviseReport, REPORT);

  expect(await read()).toContain(
    "The falsifiers have not been read against the news since this revision; the listing's next news collection reads them."
  );

  store.setFalsifierPass(TSMC, {
    revision: 1,
    at: AT_ANCHOR,
    items: 12,
    unread: 2,
    failure: null,
  });

  expect(await read()).toContain(
    "The falsifiers were last read against 12 news items of the week before 2026-09-29 14:00. No item has read as stating one. 2 near one could not be read and wait for the next collection."
  );

  store.setFalsifierPass(TSMC, {
    revision: 1,
    at: AT_ANCHOR,
    items: 0,
    unread: 0,
    failure: "Ollama: not running",
  });

  expect(await read()).toContain(
    "Reading the falsifiers against the news failed at 2026-09-29 14:00: Ollama: not running. The next news collection tries again."
  );
});

test("a refused revision tells the model what is missing", async () => {
  const { run } = setup();

  await expect(
    run(AgentToolName.ReviseReport, { symbol: TSMC, thesis: "Sold out." })
  ).rejects.toThrow(
    "The report was not kept.\nThe listing has no report yet, so this one needs a stance."
  );
});

test("a forecast is kept under the report, and the call's second run finds it", async () => {
  const { run, store } = setup();

  await run(AgentToolName.ReviseReport, REPORT);

  const first = await run(AgentToolName.SubmitForecast, FORECAST, "call-2");
  const [kept] = store.forecasts();

  expect(first.text).toContain(
    "long over 2 sessions from 2026-09-29 at 1000, under report revision 1"
  );
  expect(first.text).toContain(
    "scenarios: Down (below 1000) 40%, Up (1000 and above) 60%"
  );
  expect(first.details).toEqual({ symbol: TSMC, forecastId: kept.id });
  expect(kept).toMatchObject({ claims: [], contrary: null });

  expect(await run(AgentToolName.SubmitForecast, FORECAST, "call-2")).toEqual(
    first
  );
  expect(store.forecasts()).toHaveLength(1);
});

test("a refused forecast names every fix and keeps nothing", async () => {
  const { run, store } = setup();

  await expect(
    run(AgentToolName.SubmitForecast, {
      ...FORECAST,
      plan: { entry: 1002, stop: 980, target: 1040 },
      scenarios: [
        { ...FORECAST.scenarios[0], probability: 30 },
        {
          ...FORECAST.scenarios[1],
          path: [{ session: 1, price: 1030 }],
        },
      ],
    })
  ).rejects.toThrow(
    [
      "The forecast was not kept. Fix these and submit again.",
      "The listing has no report. Write one with revise_report first.",
      "The probabilities add up to 90, not 100.",
      'The path of "Up" must list sessions in rising order and end at session 2, the horizon.',
      "The plan's price 1002 is not on the 5 tick.",
    ].join("\n")
  );
  expect(store.forecasts()).toEqual([]);
});

test("base rates tell how the listing's own moves spread over a horizon and land in the bands", async () => {
  const { run, bars } = setup();

  bars.daily = HISTORY;

  const { text } = await run(AgentToolName.GetBaseRates, {
    symbol: TSMC,
    horizon: 2,
    edges: [1000],
  });

  expect(text.split("\n")).toEqual([
    "TW 2330 over 2 sessions from 2026-09-29 at 1000: 62 moves of that length in its daily bars since 2026-07-28",
    // The 7 that went ex on 2026-09-16 makes up part of the two falls that span it, the median among them.
    "Moves, each with the close it would make from 1000: 10th percentile -9.1% (909.09), 25th percentile -9.1% (909.09), 50th percentile -8.5% (914.91), 75th percentile +10.0% (1100), 90th percentile +10.0% (1100)",
    "Base rates: below 1000 52%; 1000 and above 48%",
  ]);

  // Without edges it gives the spread alone.
  expect(
    (
      await run(AgentToolName.GetBaseRates, { symbol: TSMC, horizon: 2 })
    ).text.split("\n")
  ).toHaveLength(2);

  bars.daily = [ANCHOR_BAR];

  expect(
    (
      await run(AgentToolName.GetBaseRates, {
        symbol: TSMC,
        horizon: 2,
        edges: [1000],
      })
    ).text
  ).toBe(
    "TW 2330 has no move of 2 sessions in its daily bars since 2026-09-29."
  );
});

test("a kept forecast shows what history alone gave its bands, and the record measures it against them", async () => {
  const { run, clock, bars } = setup();

  bars.daily = HISTORY;

  await run(AgentToolName.ReviseReport, REPORT);

  const kept = await run(AgentToolName.SubmitForecast, FORECAST);

  expect(kept.text).toContain(
    "  history alone: 52%, 48%, in the scenarios' order"
  );

  clock.now = AFTER_HORIZON;
  bars.daily = [...HISTORY, ...LATER_BARS];

  const { text } = await run(AgentToolName.GetResearch, { symbol: TSMC });

  // The close landed in "Up", which the forecast gave 60% and history 48%.
  expect(text).toContain(
    "  against history's base rates, over 1 settled: Brier 0.32 against 0.53 for the base rates, skill +39.9% (0 is no better than history alone, below it worse)"
  );
});

test("research says how the report's stance has done against the index since it was taken", async () => {
  const { run, clock, bars } = setup();

  await run(AgentToolName.ReviseReport, REPORT);

  clock.now = AFTER_HORIZON;
  bars.daily = [ANCHOR_BAR, ...LATER_BARS];

  expect(
    (await run(AgentToolName.GetResearch, { symbol: TSMC })).text
  ).toContain(
    [
      "Stance against TAIEX total return, each stretch the report kept one, the listing on total return too, splits and capital reductions made up for:",
      "- bullish from 2026-09-29 (revision 1) and standing, 2 sessions: +4.5% against the index's +4.5%, 0.0 points",
    ].join("\n")
  );
});

test("a new quote must be the words of something the conversation read", async () => {
  const { run, store, conversation } = setup(undefined, [
    "month,revenue,yoy\n2026-08,450,+50.0%",
  ]);

  await expect(run(AgentToolName.ReviseReport, REPORT)).rejects.toThrow(
    [
      "The report was not kept.",
      'The quote given for "August revenue rose 53% on the year." is not the words of anything this conversation read: no tool returned "去年同月增減 53.32%" and the user did not write it.',
    ].join("\n")
  );
  expect(store.report(TSMC)).toBeUndefined();

  conversation.read = [
    "month,revenue,yoy\n2026-08,450,+50.0%",
    "營業收入 當月營收 450 去年同月增減 53.32%",
  ];

  expect((await run(AgentToolName.ReviseReport, REPORT)).text).toBe(
    "Kept revision 1 of the TW 2330 report."
  );
});

test("a quote the report already holds may be sent again without being read anew", async () => {
  const { run, conversation } = setup(undefined, ["去年同月增減 53.32%"]);

  await run(AgentToolName.ReviseReport, REPORT);

  // A later conversation that read nothing sends the same driver beside a new thesis.
  conversation.read = [];

  expect(
    (
      await run(AgentToolName.ReviseReport, {
        symbol: TSMC,
        thesis: "Advanced nodes stay sold out into 2027.",
        drivers: REPORT.drivers,
      })
    ).text
  ).toBe("Kept revision 2 of the TW 2330 report.");
});

test("a forecast's claims are held to what the conversation read too", async () => {
  const { run, store, conversation } = setup(undefined, [
    "去年同月增減 53.32%",
  ]);

  await run(AgentToolName.ReviseReport, REPORT);

  const claimed = {
    ...FORECAST,
    claims: [
      {
        text: "The close holds above its 20-day average.",
        source: "get_indicators, 1d",
        quote: "MA20 985.4",
      },
    ],
  };

  await expect(run(AgentToolName.SubmitForecast, claimed)).rejects.toThrow(
    'The quote given for "The close holds above its 20-day average." is not the words of anything this conversation read: no tool returned "MA20 985.4"'
  );
  expect(store.forecasts()).toEqual([]);

  conversation.read = ["TW 2330, 1d bars\nMA20 985.4, MA60 962.1"];

  expect((await run(AgentToolName.SubmitForecast, claimed)).text).toContain(
    "Kept and frozen:"
  );
});

test("an outcome says what it was judged at once what went ex inside the horizon was made up for", async () => {
  const { run, clock, bars } = setup();

  await run(AgentToolName.ReviseReport, REPORT);
  await run(AgentToolName.SubmitForecast, FORECAST);

  clock.now = AFTER_HORIZON;
  // 5 went ex on the horizon's session.
  bars.daily = [ANCHOR_BAR, LATER_BARS[0], bar("2026-10-01", 1045, 1005)];

  expect(
    (await run(AgentToolName.GetResearch, { symbol: TSMC })).text
  ).toContain(
    'outcome: closed 1045 on 2026-10-01, judged at 1050.2 with what went ex or split after the anchor made up for, in "Up", Brier 0.32'
  );
});

test("a neutral forecast needs no plan", async () => {
  const { run, store } = setup();

  await run(AgentToolName.ReviseReport, REPORT);
  await run(AgentToolName.SubmitForecast, {
    ...omit(FORECAST, ["plan"]),
    direction: ForecastDirection.Neutral,
  });

  expect(store.forecasts()[0].plan).toBe(null);
});

test("research shows how a forecast came out and the record it leaves", async () => {
  const { run, clock, bars } = setup();

  await run(AgentToolName.ReviseReport, REPORT);
  await run(AgentToolName.SubmitForecast, FORECAST);

  expect(
    (await run(AgentToolName.GetResearch, { symbol: TSMC })).text
  ).toContain("outcome: open until its horizon's session closes");

  clock.now = AFTER_HORIZON;
  bars.daily = [ANCHOR_BAR, ...LATER_BARS];

  const { text } = await run(AgentToolName.GetResearch, { symbol: TSMC });

  expect(text).toContain(
    'outcome: closed 1045 on 2026-10-01, in "Up", Brier 0.32; plan hit-target at +2.00R'
  );
  expect(text).toContain(
    "Record, this listing: 1 forecasts, 1 settled, mean Brier 0.32"
  );
  expect(text).toContain("; mean +2.00R of those entered");
  expect(text).toContain(
    "scenarios by the probability you gave: 40-60% held 0 of 1; 60-80% held 1 of 1"
  );
});

test("fundamentals show each quarter alone with its growth, and what the shares trade at", async () => {
  const { run } = setup();

  const { text } = await run(AgentToolName.GetFundamentals, { symbol: TSMC });

  expect(text).toContain(
    "TW 2330 fundamentals as filed, from fake, as_of 2026-09-29; amounts in TWD millions"
  );
  expect(text).toContain(
    "2026-06-30,1350,+50.0%,+12.5%,60.0%,50.0%,40.0%,24,+100.0%,72"
  );
  expect(text).toContain("2025-03-31,800,n/a,n/a,60.0%,50.0%,40.0%,10,n/a,n/a");
  // The anchor's close of 1000 over the 72 earned in the four quarters through June.
  expect(text).toContain(
    "Price to earnings: 13.89, the close of 1000 in the week of 2026-09-29 over trailing EPS 72 (four quarters through 2026-06-30, on the shares of that close)."
  );
  expect(text).toContain(
    "low 13.89 in the week of 2026-09-29, median 13.89, high 13.89 in the week of 2026-09-29"
  );
  expect(text).toContain(
    "2026-06-30,120,570,530,1380,1150,1.2,425,58,n/a,1500,1200,80.0%,300"
  );
  expect(text).toContain("2026-06-30,600,100,500,-300,n/a,1560,740");
  expect(text).toContain("2025-09-30,400,280,120,-300,n/a,n/a,n/a");
  expect(text).toContain("2026-08,450,+50.0%,+12.5%");
  expect(text).toContain(
    "2026-09-01,115年第1季,7,2026-09-16,2026-10-08,0,none"
  );
  expect(text).toContain("2026-09-25,115年第2季,7.5,not set,not set,0,none");
  expect(text).toContain(
    "Cash of the last year's distributions as of 2026-09-29, each counted from its ex day until the next year's goes ex: 7 per share of today's."
  );
});

test("a stock dividend among the quarters is told, and the multiple stands on today's shares", async () => {
  const { run, filed } = setup();

  const wentEx = (stockExDate: string): Dividend => ({
    period: "114年",
    announced: "2026-06-10",
    cash: 0,
    stock: 10,
    cashExDate: null,
    cashPaidOn: null,
    stockExDate,
  });

  const read = async () =>
    (await run(AgentToolName.GetFundamentals, { symbol: TSMC })).text;

  // After the newest results: every quarter shown is on the same shares, the price is not.
  filed.dividends = [wentEx("2026-09-02")];

  const after = await read();

  expect(after).toContain("Price to earnings: 27.78, the close of 1000");
  expect(after).toContain("over trailing EPS 36 (");
  expect(after).not.toContain("came among these quarters");

  // Of the day after the newest close, which is still a price for one of the shares before it.
  filed.dividends = [wentEx("2026-09-30")];

  expect(await read()).toContain("Price to earnings: 13.89, the close of 1000");

  // Before the newest results, whose EPS counts it already.
  filed.dividends = [wentEx("2026-07-01")];
  filed.quarters = QUARTERS.map((each) =>
    each.periodEnd === "2026-06-30" ? { ...each, eps: 12 } : each
  );

  const between = await read();

  expect(between).toContain(
    "A stock dividend, a split or a capital reduction came among these quarters"
  );
  expect(between).toContain("2026-03-31 10.");
});

test("the cash of a year is told on the shares after the stock dividend that followed it", async () => {
  const { run, filed } = setup();

  const paid = {
    period: "114年",
    announced: "2026-06-04",
    cash: 12,
    stock: 0,
    cashExDate: "2026-06-22",
    cashPaidOn: null,
    stockExDate: null,
  };

  // One share became two.
  filed.dividends = [
    paid,
    {
      ...paid,
      cash: 0,
      stock: 10,
      cashExDate: null,
      stockExDate: "2026-09-02",
    },
  ];

  const { text } = await run(AgentToolName.GetFundamentals, { symbol: TSMC });

  expect(text).toContain(
    "Cash of the last year's distributions as of 2026-09-29, each counted from its ex day until the next year's goes ex: 6 per share of today's."
  );
});

test("a quarter filed without revenue is told from one that could not be read", async () => {
  const { run, filed } = setup();
  const told = "was filed without one, as Taiwan's insurers have since 2026";
  const read = () => run(AgentToolName.GetFundamentals, { symbol: TSMC });

  expect((await read()).text).not.toContain(told);

  filed.quarters = QUARTERS.map((each) => ({ ...each, revenue: null }));

  const { text } = await read();

  expect(text).toContain(told);
  expect(text).toContain("2026-06-30,n/a,n/a,n/a,n/a,n/a,n/a,");
});

test("a distribution keeps the tenths of a cent it pays a share", async () => {
  const { run, filed } = setup();

  filed.dividends = [
    {
      period: "Q3",
      announced: "2026-08-20",
      cash: 0.115,
      stock: 0,
      cashExDate: "2026-09-08",
      cashPaidOn: "2026-09-22",
      stockExDate: null,
    },
  ];

  const { text } = await run(AgentToolName.GetFundamentals, { symbol: TSMC });

  expect(text).toContain("2026-08-20,Q3,0.115,2026-09-08,2026-09-22,0,none");
  expect(text).toContain(
    "Cash of the last year's distributions as of 2026-09-29, each counted from its ex day until the next year's goes ex: 0.115 per share of today's."
  );
});

test("the multiple and the cash paid stand on the shares after a split", async () => {
  const { run, filed } = setup();

  const read = async () =>
    (await run(AgentToolName.GetFundamentals, { symbol: TSMC })).text;

  // Restated onto the shares of the day it was read, one into ten since the newest close.
  filed.quarters = QUARTERS.map((each) => ({
    ...each,
    sharesOn: "2026-09-30",
  }));
  filed.splits = [{ exDate: "2026-09-30", ratio: 10 }];

  const restated = await read();

  expect(restated).toContain("Price to earnings: 1.39, the close of 1000");
  expect(restated).toContain(
    "low 1.39 in the week of 2026-09-29, median 1.39, high 1.39"
  );

  filed.splits = [{ exDate: "2026-09-21", ratio: 10 }];

  expect(await read()).toContain(
    "Cash of the last year's distributions as of 2026-09-29, each counted from its ex day until the next year's goes ex: 0.7 per share of today's."
  );

  filed.splits = new Error("over the limit");

  const unread = await read();

  expect(unread).toContain(
    "The splits could not be read, so eps yoy, trailing eps and the multiples may be off by the ratio of one: over the limit"
  );
  expect(unread).toContain(
    ": 7 per share of today's, but for any split, since"
  );
});

test("a missing multiple tells a loss from a quarter that is not on file", async () => {
  const { run, filed } = setup();

  const read = async () =>
    (await run(AgentToolName.GetFundamentals, { symbol: TSMC })).text;

  filed.quarters = QUARTERS.map((each) => ({ ...each, eps: -1 }));

  expect(await read()).toContain("add up to -4, which is no profit");

  filed.quarters = QUARTERS.map((each) =>
    each.periodEnd === "2026-03-31" ? { ...each, eps: null } : each
  );

  expect(await read()).toContain(
    "the EPS of the last four quarters are not all on file"
  );
});

test("the quarters whose operating income had unusual charges taken off are told", async () => {
  const { run, filed } = setup();

  const read = async () =>
    (await run(AgentToolName.GetFundamentals, { symbol: TSMC })).text;

  filed.quarters = QUARTERS.map((each) => ({ ...each, unusualCharges: 0 }));

  expect(await read()).not.toContain("unusual items apart");

  filed.quarters = QUARTERS.map((each) =>
    each.periodEnd === "2026-03-31"
      ? { ...each, unusualCharges: 4_070_000_000 }
      : each
  );

  expect(await read()).toContain(
    "as most companies file it: 2026-03-31 4070, a gain where negative"
  );
  expect(await read()).toContain("the gross margin may leave out any that");
});

test("a fund's distributions read without statements or revenue, which it files none of", async () => {
  const { run, filed } = setup();

  filed.quarters = [];
  filed.sheets = [];
  filed.flows = [];
  filed.months = [];
  filed.dividends = [
    {
      period: "115",
      announced: null,
      cash: 1,
      stock: 0,
      cashExDate: "2026-07-21",
      cashPaidOn: "2026-08-10",
      stockExDate: null,
    },
  ];

  const { text } = await run(AgentToolName.GetFundamentals, { symbol: TSMC });

  expect(text).toContain("No quarterly statements on file with fake.");
  expect(text).toContain("No monthly revenue on file with fake.");
  expect(text).toContain("it reads as a fund such as an ETF");
  expect(text).toContain("not given,115,1,2026-07-21,2026-08-10,0,none");
  expect(text).not.toContain("Price to earnings");
});

test("a fund its exchange lists opens with what it is, and is told from a listing with nothing filed", async () => {
  const { run, filed } = setup();

  filed.quarters = [];
  filed.sheets = [];
  filed.flows = [];
  filed.months = [];
  filed.dividends = [];
  filed.fund = {
    name: "範例台灣50單日正向2倍基金",
    category: "槓桿/反向指數股票型基金",
    index: "臺灣50指數",
    benchmark: null,
    foreignHoldings: false,
    manager: null,
    listedOn: "2014-10-31",
    units: 6_759_348_000,
    asOf: "2026-09-28",
  };

  const { text } = await run(AgentToolName.GetFundamentals, { symbol: TSMC });

  expect(text).toContain(
    [
      "A fund, as its exchange lists it, as_of 2026-09-28: 範例台灣50單日正向2倍基金",
      "  kind: 槓桿/反向指數股票型基金",
      "  tracks: 臺灣50指數",
      "  may hold securities listed abroad: no",
      "  listed: 2014-10-31",
      "  units outstanding: 6759348000",
      "No quarterly statements on file with fake.",
    ].join("\n")
  );
  expect(text).toContain("A fund files neither statements nor revenue.");
  expect(text).not.toContain("or a code fake does not know");
});

const FUND_COSTS: FundCosts = {
  month: "2026-08",
  management: 0.00564,
  custody: 0.00222,
  guarantee: 0,
  commission: 0.00055,
  tax: 0.00144,
  other: 0.00396,
  total: 0.01382,
};

test("a fund its issuer reports on gives its net asset value, its close that session against it, and what it paid over a month", async () => {
  const { run, filed } = setup();

  filed.quarters = [];
  filed.sheets = [];
  filed.flows = [];
  filed.months = [];
  filed.dividends = [];
  // A fund the Taipei Exchange lists, which publishes no list of its funds.
  filed.nav = { date: "2026-09-29", value: 990 };
  filed.costs = FUND_COSTS;

  const { text } = await run(AgentToolName.GetFundamentals, { symbol: TSMC });

  expect(text).toContain(
    [
      "TW 2330 fundamentals as filed, from fake, as_of 2026-09-29; amounts in TWD millions",
      "Net asset value as its issuer struck it for 2026-09-29: 990 TWD a unit. Its close that session, 1000, stood at a premium of 1.01% to it.",
      "What it paid out of its assets, in percent of its net assets:",
      "period,management,custody,guarantee,commission,tax,other,total",
      "2026-08,0.00564,0.00222,0,0.00055,0.00144,0.00396,0.01382",
      "a year at that pace,0.068,0.027,0,0.007,0.017,0.048,0.166",
    ].join("\n")
  );
  expect(text).toContain("A fund files neither statements nor revenue.");
});

test("a fund's value below its close is a discount, and one of a session with no bar stands alone", async () => {
  const { run, filed, bars } = setup();

  filed.nav = { date: "2026-09-29", value: 1010 };

  expect(
    (await run(AgentToolName.GetFundamentals, { symbol: TSMC })).text
  ).toContain(
    "Its close that session, 1000, stood at a discount of 0.99% to it."
  );

  bars.daily = [];

  expect(
    (await run(AgentToolName.GetFundamentals, { symbol: TSMC })).text
  ).toContain(
    "Net asset value as its issuer struck it for 2026-09-29: 1010 TWD a unit. No close of that session to set it against."
  );
});

test("what funds report failing to read is said, and the filed figures stay", async () => {
  const { run, filed } = setup();

  filed.reportsFailure = "SITCA answered 503";

  const { text } = await run(AgentToolName.GetFundamentals, { symbol: TSMC });

  expect(text).toContain(
    "Its net asset value could not be read: SITCA answered 503"
  );
  expect(text).toContain(
    "What it paid out of its assets could not be read: SITCA answered 503"
  );
  expect(text).toContain("Quarters, each for the quarter alone");
});

test("an actively managed fund tracks no index and names what it measures itself against", async () => {
  const { run, filed } = setup();

  filed.fund = {
    name: "範例台股增長主動式ETF基金",
    category: "國內成分證券主動式交易所交易基金(股票)",
    index: null,
    benchmark: "臺灣證券交易所發行量加權股價指數",
    foreignHoldings: null,
    manager: "王小明",
    listedOn: null,
    units: null,
    asOf: "2026-09-28",
  };

  const { text } = await run(AgentToolName.GetFundamentals, { symbol: TSMC });

  expect(text).toContain(
    [
      "  tracks: no index",
      "  measures itself against: 臺灣證券交易所發行量加權股價指數",
      "  manager: 王小明",
      "Quarters, each for the quarter alone, by its last day:",
    ].join("\n")
  );
});

test("the exchange's funds failing to read is said, and the filed figures stay", async () => {
  const { run, filed } = setup();

  filed.fundFailure = "TWSE answered 503";

  const { text } = await run(AgentToolName.GetFundamentals, { symbol: TSMC });

  expect(text).toContain(
    "Whether its exchange lists it as a fund could not be read: TWSE answered 503"
  );
  expect(text).toContain("Quarters, each for the quarter alone");
});

test("the exchange's multiples read beside the app's own, one it works none out for as n/a", async () => {
  const { run, filed } = setup();

  filed.multiples = {
    asOf: "2026-09-28",
    priceToEarnings: null,
    dividendYield: 1.5,
    priceToBook: 10.28,
  };

  const { text } = await run(AgentToolName.GetFundamentals, { symbol: TSMC });

  expect(text).toContain(
    [
      "TW 2330 fundamentals as filed, from fake, as_of 2026-09-29; amounts in TWD millions",
      "Multiples as its exchange works them out from the close of 2026-09-28: price to earnings n/a, dividend yield 1.5%, price to book 10.28.",
      "Quarters, each for the quarter alone, by its last day:",
    ].join("\n")
  );
  expect(text).toContain("Price to earnings: 13.89, the close of 1000");
});

test("the exchange's multiples read against the industry's, each among the listings that have it", async () => {
  const { run, filed } = setup();

  filed.multiples = {
    asOf: "2026-09-28",
    priceToEarnings: null,
    dividendYield: 1.5,
    priceToBook: 10.28,
  };
  filed.peers = {
    industry: { code: "24", name: "半導體業" },
    listings: 193,
    asOf: "2026-09-28",
    // The exchange works no price to earnings out for it, so that one has nowhere to stand.
    priceToEarnings: { value: null, peers: 150, median: 24.1, above: null },
    dividendYield: { value: 1.5, peers: 180, median: 2.126, above: 0.2 },
    priceToBook: { value: 10.28, peers: 192, median: 3.4, above: 0.953 },
  };

  const { text } = await run(AgentToolName.GetFundamentals, { symbol: TSMC });

  expect(text).toContain(
    [
      "Multiples as its exchange works them out from the close of 2026-09-28: price to earnings n/a, dividend yield 1.5%, price to book 10.28.",
      "Among the 193 listings its exchanges class as 半導體業, itself aside: price to earnings n/a; dividend yield 1.5% against a median of 2.13%, above 20% of the 180 with one; price to book 10.28 against a median of 3.4, above 95% of the 192 with one.",
      "Quarters, each for the quarter alone, by its last day:",
    ].join("\n")
  );
});

test("a company's shares read with what they were worth and how many traded at the last close", async () => {
  const { run, filed } = setup();

  filed.company = {
    industry: { code: "24", name: "半導體業" },
    shares: 25_932_370_067,
  };

  const { text } = await run(AgentToolName.GetFundamentals, { symbol: TSMC });

  expect(text).toContain(
    "Shares issued, as its exchange lists them: 25932370067. At the close of 2026-09-29, 1000, they were worth 25932370 million TWD, and that session traded 0.00% of them."
  );
});

test("what is set against the price reads on its own while bars cannot be read", async () => {
  const { run, filed, bars } = setup();

  filed.nav = { date: "2026-09-29", value: 990 };
  filed.company = {
    industry: { code: "24", name: "半導體業" },
    shares: 25_932_370_067,
  };
  bars.failure = "Fugle answered 429";

  const { text } = await run(AgentToolName.GetFundamentals, { symbol: TSMC });

  expect(text).toContain(
    "990 TWD a unit. No close of that session to set it against."
  );
  expect(text).toMatch(
    /^Shares issued, as its exchange lists them: 25932370067\.$/m
  );
  expect(text).toContain(
    "Price to earnings: no bars to price trailing EPS 72 against."
  );
});

test("a company's pledges and what its exchanges keep on record of how it is run read newest first", async () => {
  const { run, filed } = setup();

  filed.governance = [
    {
      kind: GovernanceKind.Sanction,
      date: "2026-10-12",
      note: "未依規定期限公告申報財務報告",
      pledged: null,
    },
    {
      kind: GovernanceKind.DirectorPledge,
      date: "2026-08-19",
      note: null,
      pledged: 62.5,
    },
    {
      kind: GovernanceKind.ControlChange,
      date: "2026-06-29",
      note: "董事席次累積變動過半",
      pledged: null,
    },
  ];

  const { text } = await run(AgentToolName.GetFundamentals, { symbol: TSMC });

  expect(text).toContain(
    [
      "Its directors and supervisors had pledged 62.5% of their own shares as of 2026-08-19, as its exchange lists them each month.",
      "What its exchanges and the regulator keep on record of how it is run:",
      "- 2026-10-12, sanctioned by the Financial Supervisory Commission: 未依規定期限公告申報財務報告",
      "- 2026-06-29, control changed hands: 董事席次累積變動過半",
    ].join("\n")
  );
});

test("a session still under way is no close, so the shares are valued at the one before", async () => {
  const { run, filed, clock, bars } = setup();

  filed.company = {
    industry: { code: "24", name: "半導體業" },
    shares: 1_000_000,
  };
  bars.daily = [ANCHOR_BAR, ...LATER_BARS];
  // 10:00 on 2026-10-01, whose bar is still forming.
  clock.now = Date.parse("2026-10-01T10:00:00+08:00");

  const { text } = await run(AgentToolName.GetFundamentals, { symbol: TSMC });

  expect(text).toContain("At the close of 2026-09-30, 1010,");
});

test("a session that closed early is a close from then on", async () => {
  const { run, filed, clock, bars } = setup();

  filed.coversUs = true;
  filed.company = {
    industry: { code: "24", name: "半導體業" },
    shares: 1_000_000,
  };
  bars.daily = ["2026-11-25", "2026-11-27"].map((date, day) => ({
    ...ANCHOR_BAR,
    time: Date.parse(`${date}T00:00:00-05:00`) / 1000,
    close: 100 + day,
  }));
  clock.now = Date.parse("2026-11-27T13:05:00-05:00");

  const { text } = await run(AgentToolName.GetFundamentals, {
    symbol: { market: Market.US, symbol: "AAPL" },
  });

  expect(text).toContain("At the close of 2026-11-27, 101,");
});

test("a depositary receipt's shares are not counted, since its exchange lists its issuer's", async () => {
  const { run, filed } = setup();

  filed.company = { industry: { code: "91", name: "存託憑證" }, shares: null };

  const { text } = await run(AgentToolName.GetFundamentals, { symbol: TSMC });

  expect(text).toContain(
    "Its exchange lists no count of the shares its listing trades as."
  );
});

test("the exchange's multiples failing to read is said, and the filed figures stay", async () => {
  const { run, filed } = setup();

  filed.multiplesFailure = "TPEx answered 503";

  const { text } = await run(AgentToolName.GetFundamentals, { symbol: TSMC });

  expect(text).toContain(
    "The multiples its exchange works out could not be read: TPEx answered 503"
  );
  expect(text).toContain("Quarters, each for the quarter alone");
});

test("a listing with nothing on file says so of each part", async () => {
  const { run, filed } = setup();

  filed.quarters = [];
  filed.sheets = [];
  filed.flows = [];
  filed.months = [];
  filed.dividends = [];

  const { text } = await run(AgentToolName.GetFundamentals, { symbol: TSMC });

  expect(text).toContain("No quarterly statements on file with fake.");
  expect(text).toContain("No distributions on file with fake.");
  expect(text).toContain("or a code fake does not know");
});

test("a market no source covers is told from a listing with nothing on file", async () => {
  const { run } = setup();

  expect(
    (
      await run(AgentToolName.GetFundamentals, {
        symbol: { market: Market.US, symbol: "AAPL" },
      })
    ).text
  ).toBe(
    "No source covers US fundamentals yet, so US AAPL has none to read. That says nothing of what it files."
  );
});

test("a part that cannot be read says why and leaves the others to read", async () => {
  const { run, filed } = setup();

  filed.monthsFailure = "FinMind answered 402: Requests reach the upper limit.";

  const { text } = await run(AgentToolName.GetFundamentals, { symbol: TSMC });

  expect(text).toContain(
    "Monthly revenue could not be read: FinMind answered 402: Requests reach the upper limit."
  );
  expect(text).toContain("Quarters, each for the quarter alone");
  expect(text).toContain(
    "Cash of the last year's distributions as of 2026-09-29, each counted from its ex day until the next year's goes ex"
  );
});

test("a report older than the newest quarter is flagged and refuses a forecast", async () => {
  const { run, filed } = setup();

  await run(AgentToolName.ReviseReport, REPORT);
  filed.quarters = [...QUARTERS, quarter("2026-09-30", 1500, 28)];

  expect(
    (await run(AgentToolName.GetResearch, { symbol: TSMC })).text
  ).toContain(
    "The report was revised before the quarter ending 2026-09-30 was out."
  );
  await expect(run(AgentToolName.SubmitForecast, FORECAST)).rejects.toThrow(
    "Read it with get_fundamentals, revise the report with revise_report, then submit again."
  );
});

const votes = (...cast: (MagiVote | null)[]) =>
  resolveCouncil(
    Object.values(MagiUnit).map((unit, index) => ({
      unit,
      vote: cast[index],
      reason: `${unit} has its reason.`,
      model: "faux",
    }))
  );

test("under the MAGI each scenario is put to the vote, and the forecast is kept with the counts, which the model is told", async () => {
  const councils = [
    votes(MagiVote.Reject, MagiVote.Approve, MagiVote.Reject),
    votes(MagiVote.Approve, MagiVote.Reject, MagiVote.Approve),
  ];

  const { run, store, motions, bars } = setup(councils);

  await run(AgentToolName.ReviseReport, REPORT);
  bars.daily = HISTORY;

  const { text, details } = await run(AgentToolName.SubmitForecast, FORECAST);
  const [kept] = store.forecasts();

  expect(kept.motions).toEqual(councils);
  expect(details).toEqual({ symbol: TSMC, forecastId: kept.id });
  expect(text).toContain("- Down (history 52%): rejected, 1 to 2");
  expect(text).toContain("- Up (history 48%): carried, 2 to 1");
  expect(text).toContain("  - BALTHASAR-2 reject: balthasar has its reason.");
  expect(text).toContain("The forecast is kept however they voted.");
  expect(text).toContain("the MAGI carried as more likely than history: Up");
  expect(motions[0]).toContain("1. Down (below 1000): history 52%");
  // What the author gave each scenario is not put before the units.
  expect(motions[0]).not.toContain("60%");
});

test("under the MAGI a forecast is kept though no scenario carries, and a unit that gave no vote is named", async () => {
  const { run, store, bars } = setup([
    votes(MagiVote.Reject, null, MagiVote.Reject),
    votes(MagiVote.Approve, null, MagiVote.Reject),
  ]);

  await run(AgentToolName.ReviseReport, REPORT);
  bars.daily = HISTORY;

  const { text } = await run(AgentToolName.SubmitForecast, FORECAST);

  expect(store.forecasts()).toHaveLength(1);
  expect(text).toContain("- Down (history 52%): rejected, 0 to 2");
  expect(text).toContain("- Up (history 48%): could not decide, 1 to 1");
  expect(text).toContain(
    "  - BALTHASAR-2 gave no vote: balthasar has its reason."
  );
  expect(text).toContain("the MAGI carried as more likely than history: none");
});

test("under the MAGI a listing with too little history for base rates is kept without a vote, and the model is told why", async () => {
  const { run, store, motions } = setup([]);

  await run(AgentToolName.ReviseReport, REPORT);

  const { text } = await run(AgentToolName.SubmitForecast, FORECAST);

  expect(store.forecasts()).toMatchObject([{ motions: null }]);
  expect(text).toContain("The MAGI held no vote");
  expect(motions).toEqual([]);
});

test("no vote is held on a forecast the checks refuse", async () => {
  const { run, motions, bars } = setup([
    votes(MagiVote.Approve, MagiVote.Approve, MagiVote.Approve),
  ]);

  bars.daily = HISTORY;

  await expect(run(AgentToolName.SubmitForecast, FORECAST)).rejects.toThrow(
    "The listing has no report."
  );
  expect(motions).toEqual([]);
});

test("a forecast's facts and the record of the side they read towards are worded for the model", async () => {
  const { run, store, bars, clock } = setup();

  await run(AgentToolName.ReviseReport, REPORT);
  bars.daily = HISTORY;
  await run(AgentToolName.SubmitForecast, FORECAST);

  const [kept] = store.forecasts();

  // As a decisions model would have read the facts of one made the session before.
  store.addForecast({
    ...kept,
    id: "read",
    anchor: { ...kept.anchor, date: "2026-09-28" },
    evidence: {
      model: "jev-1.13.0",
      facts: 2,
      stance: {
        [Stance.Negative]: 0,
        [Stance.LeanNegative]: 0.1,
        [Stance.Neutral]: 0.2,
        [Stance.LeanPositive]: 0.3,
        [Stance.Positive]: 0.4,
      },
    },
  });

  bars.daily = [...HISTORY, ...LATER_BARS];
  clock.now = AFTER_HORIZON;

  const { text } = await run(AgentToolName.GetResearch, { symbol: TSMC });

  expect(text).toContain(
    "its facts: A decisions model (jev-1.13.0) read each of the 2 facts alone for how it bears on the share price: good news 70%, mixed or neutral 20%, bad news 10%."
  );
  expect(text).toContain(
    "the side a decisions model read the facts towards: the close landed there in 1 of 1, where history alone expects 0.5"
  );
});
