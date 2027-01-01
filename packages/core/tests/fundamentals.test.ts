import { expect, test } from "vite-plus/test";

import type { Candle } from "../src/candles.ts";
import {
  IncomeItem,
  IncomeLine,
  balanceSheetMetrics,
  cashFlowMetrics,
  distributionRecord,
  earningsValuation,
  incomePath,
  premium,
  priceToEarnings,
  quarterOf,
  revenueTrend,
  shareChanges,
  statementMetrics,
  trailingCash,
} from "../src/fundamentals.ts";
import type {
  BalanceSheet,
  CashFlow,
  Dividend,
  QuarterStatement,
  Split,
} from "../src/fundamentals.ts";
import { Market } from "../src/market.ts";
import { twFilingDeadline } from "../src/rules/tw.ts";

function quarter(
  periodEnd: string,
  revenue: number,
  eps: number | null,
  patch: Partial<QuarterStatement> = {}
): QuarterStatement {
  return {
    periodEnd,
    knownFrom: twFilingDeadline(periodEnd),
    revenue,
    grossProfit: revenue * 0.5,
    operatingIncome: revenue * 0.4,
    netIncome: revenue * 0.3,
    eps,
    ...patch,
  };
}

const QUARTERS = [
  quarter("2025-03-31", 800, 10),
  quarter("2025-06-30", 900, 12),
  quarter("2025-09-30", 1000, 14),
  quarter("2025-12-31", 1100, 16),
  quarter("2026-03-31", 1200, 20),
  quarter("2026-06-30", 1350, 24),
];

function bar(date: string, close: number): Candle {
  return {
    time: Date.parse(`${date}T00:00:00+08:00`) / 1000,
    open: close,
    high: close,
    low: close,
    close,
    volume: 1000,
  };
}

test("a filing deadline follows its quarter, the fourth into the next year", () => {
  expect(
    ["2025-03-31", "2025-06-30", "2025-09-30", "2025-12-31"].map(
      twFilingDeadline
    )
  ).toEqual(["2025-05-15", "2025-08-14", "2025-11-14", "2026-03-31"]);
});

test("statementMetrics compares each quarter with the one before and the year before", () => {
  const metrics = statementMetrics(QUARTERS, []);

  expect(metrics[0]).toMatchObject({
    revenueYoY: null,
    revenueQoQ: null,
    epsYoY: null,
    trailingEps: null,
    grossMargin: 0.5,
    operatingMargin: 0.4,
    netMargin: 0.3,
  });
  expect(metrics[5].revenueYoY).toBeCloseTo(0.5);
  expect(metrics[5].revenueQoQ).toBeCloseTo(0.125);
  expect(metrics[5].epsYoY).toBeCloseTo(1);
  expect(metrics[3].trailingEps).toBe(52);
  expect(metrics[5].trailingEps).toBe(74);
});

test("statementMetrics leaves out what a missing quarter or figure would need", () => {
  const [first, , third, fourth] = QUARTERS;

  const metrics = statementMetrics(
    [
      first,
      third,
      fourth,
      quarter("2026-03-31", 1200, null, { grossProfit: null }),
    ],
    []
  );

  // The second quarter of 2025 is missing, so the third has no quarter before it.
  expect(metrics[1].revenueQoQ).toBe(null);
  expect(metrics[2].trailingEps).toBe(null);
  expect(metrics[3]).toMatchObject({
    grossMargin: null,
    epsYoY: null,
    trailingEps: null,
  });
  expect(metrics[3].revenueYoY).toBeCloseTo(1200 / 800 - 1);
});

test("growth from a loss is measured against the loss's size", () => {
  const [metrics] = statementMetrics(
    [quarter("2025-03-31", 800, -2), quarter("2026-03-31", 800, 1)],
    []
  ).slice(1);

  expect(metrics.epsYoY).toBeCloseTo(1.5);
});

function sheet(patch: Partial<BalanceSheet>): BalanceSheet {
  return {
    periodEnd: "2026-06-30",
    totalAssets: 1500,
    totalLiabilities: 1200,
    equity: 300,
    cash: 120,
    receivables: 570,
    inventories: 530,
    currentAssets: 1380,
    currentLiabilities: 1150,
    shortTermBorrowings: 425,
    longTermBorrowings: 58,
    bondsPayable: 48,
    ...patch,
  };
}

test("balanceSheetMetrics sets current assets and all liabilities against what they are measured by", () => {
  const [whole, bank] = balanceSheetMetrics([
    sheet({}),
    // A bank reports no current lines.
    sheet({ currentAssets: null, currentLiabilities: null }),
  ]);

  expect(whole.currentRatio).toBeCloseTo(1.2);
  expect(whole.liabilitiesToAssets).toBeCloseTo(0.8);
  expect(bank.currentRatio).toBe(null);
  expect(bank.liabilitiesToAssets).toBeCloseTo(0.8);
});

function flow(
  periodEnd: string,
  operating: number,
  capitalExpenditure: number | null
): CashFlow {
  return {
    periodEnd,
    operating,
    capitalExpenditure,
    investing: null,
    financing: null,
  };
}

/** Quarters of a fiscal year counted in weeks, one of them of fourteen, each earning a tenth more. */
const IN_WEEKS = [
  "2025-08-28",
  "2025-11-27",
  "2026-02-26",
  "2026-05-28",
  "2026-09-03",
  "2026-12-03",
].map((periodEnd, index) =>
  quarter(periodEnd, 1000 * 1.1 ** index, 10 + index)
);

test("quarters that end on shifting days are set against the ones they follow", () => {
  const metrics = statementMetrics(IN_WEEKS, []);

  // No quarter ended in June or, a year before, in September.
  expect(metrics[4].trailingEps).toBe(14 + 13 + 12 + 11);
  expect(metrics[4].revenueQoQ).toBeCloseTo(0.1);
  expect(metrics[4].revenueYoY).toBeCloseTo(1.1 ** 4 - 1);
  expect(metrics[5].trailingEps).toBe(15 + 14 + 13 + 12);
  expect(metrics[5].epsYoY).toBeCloseTo(4 / 11);

  // A year of quarters of twelve weeks and one of sixteen.
  const uneven = ["2025-11-23", "2026-02-15", "2026-05-10", "2026-08-30"];

  expect(
    statementMetrics(
      uneven.map((periodEnd) => quarter(periodEnd, 1000, 5)),
      []
    ).at(-1)?.trailingEps
  ).toBe(20);
});

test("a quarter that is missing is not made up by the one next to it", () => {
  const gapped = IN_WEEKS.filter(({ periodEnd }) => periodEnd !== "2026-05-28");

  expect(statementMetrics(gapped, []).at(-2)).toMatchObject({
    statement: { periodEnd: "2026-09-03" },
    revenueQoQ: null,
    trailingEps: null,
  });
});

test("cashFlowMetrics takes capital expenditure from operating cash flow and adds up the four quarters each closes", () => {
  const metrics = cashFlowMetrics([
    flow("2025-06-30", 500, 300),
    flow("2025-09-30", 400, 280),
    flow("2025-12-31", 700, 350),
    flow("2026-03-31", -140, 90),
    flow("2026-06-30", 600, null),
  ]);

  expect(metrics[3]).toMatchObject({
    freeCashFlow: -230,
    trailingOperating: 1460,
    trailingFreeCashFlow: 440,
  });
  // No capital expenditure is reported, so what the quarter leaves cannot be told.
  expect(metrics[4]).toMatchObject({
    freeCashFlow: null,
    trailingOperating: 1560,
    trailingFreeCashFlow: null,
  });
  // The quarters before the first are missing.
  expect(metrics[2].trailingOperating).toBe(null);
});

test("revenueTrend compares each month with the one before and the year before", () => {
  const trend = revenueTrend([
    { month: "2025-08", revenue: 300 },
    { month: "2026-07", revenue: 400 },
    { month: "2026-08", revenue: 450 },
  ]);

  expect(trend[0]).toMatchObject({ yoy: null, mom: null });
  expect(trend[2].yoy).toBeCloseTo(0.5);
  expect(trend[2].mom).toBeCloseTo(0.125);
});

/** One share became three on `stockExDate`. */
const tripled = (stockExDate: string | null, splits: Split[] = []): Split[] =>
  shareChanges(
    [
      {
        period: "114年",
        announced: "2026-06-10",
        cash: 0,
        stock: 20,
        cashExDate: null,
        cashPaidOn: null,
        stockExDate,
      },
    ],
    splits
  );

test("an EPS is carried over a stock dividend onto the shares of the quarter it is set against", () => {
  // The second quarter was due on 08-14, before the ex-date, and the third after it.
  const metrics = statementMetrics(
    [...QUARTERS, quarter("2026-09-30", 1500, 9)],
    tripled("2026-09-02")
  );

  // Fourteen a share a year before is 14 / 3 on three times the shares.
  expect(metrics[6].epsYoY).toBeCloseTo(9 / (14 / 3) - 1);
  expect(metrics[6].trailingEps).toBeCloseTo(9 + (16 + 20 + 24) / 3);
  // The quarter before stands on the shares it was filed on.
  expect(metrics[5].trailingEps).toBe(74);
  expect(metrics[5].statement.eps).toBe(24);
  expect(metrics[5].comparableEps).toBeCloseTo(8);
  expect(metrics[6].comparableEps).toBe(9);
});

test("a stock dividend with no ex-date yet, or one the results already count, moves no EPS", () => {
  const plain = statementMetrics(QUARTERS, []);

  expect(statementMetrics(QUARTERS, tripled(null))).toEqual(plain);
  expect(statementMetrics(QUARTERS, tripled("2024-09-02"))).toEqual(plain);
  // Gone ex after the newest results were filed.
  expect(statementMetrics(QUARTERS, tripled("2026-09-02"))).toEqual(plain);
});

/** `QUARTERS` with the profit their EPS makes of `shares`, the newest one's its own. */
const filedOver = (shares: number, newest: { eps: number; shares: number }) =>
  QUARTERS.map((each, index) => {
    const last = index === QUARTERS.length - 1;
    const eps = last ? newest.eps : (each.eps ?? 0);

    return { ...each, eps, netIncome: eps * (last ? newest.shares : shares) };
  });

test("a stock dividend between a filing and its deadline is carried as the shares its EPS counts tell", () => {
  // The second quarter is due on 08-14, and one share became three on 08-10.
  const changes = tripled("2026-08-10");

  const newest = (statements: QuarterStatement[]) =>
    statementMetrics(statements, changes).at(-1);

  // Filed on 08-05, on the shares of then, as the year before was.
  const ahead = filedOver(100, { eps: 24, shares: 101 });

  expect(newest(ahead)).toMatchObject({
    sharesOn: "2026-08-09",
    epsYoY: 1,
    trailingEps: 74,
  });
  // The close of 08-10 is a price for one of three.
  expect(
    priceToEarnings(Market.TW, [bar("2026-08-14", 480)], {
      statements: ahead,
      changes,
      through: "2026-08-14",
    })
  ).toEqual([{ date: "2026-08-14", pe: (480 * 3) / 74 }]);

  // Filed after it, on three times the shares.
  const after = newest(filedOver(100, { eps: 8, shares: 301 }));

  expect(after?.sharesOn).toBe("2026-08-14");
  expect(after?.epsYoY).toBeCloseTo(1);
  expect(after?.trailingEps).toBeCloseTo(8 + (20 + 16 + 14) / 3);
});

test("a stock dividend after a change of par value counts at the new one", () => {
  const split = { exDate: "2026-03-09", ratio: 4 };
  const later = { exDate: "2026-10-05", ratio: 2 };

  // At a par value of 2.5, twenty dollars of stock are eight shares.
  expect(tripled("2026-09-02", [split, later])).toEqual([
    split,
    later,
    { exDate: "2026-09-02", ratio: 9 },
  ]);
  expect(tripled("2026-03-02", [split])).toContainEqual({
    exDate: "2026-03-02",
    ratio: 3,
  });
});

test("results that count a capital reduction before its shares trade are not carried over it again", () => {
  const changes: Split[] = [
    { exDate: "2026-09-28", ratio: 0.5, reduction: true },
  ];

  const newest = (statements: QuarterStatement[]) =>
    statementMetrics(statements, changes).at(-1);

  // Filed by 08-14 on half the shares, weeks before the reduced shares trade.
  const counted = newest(filedOver(100, { eps: 48, shares: 50 }));

  expect(counted?.sharesOn).toBe("2026-09-28");
  expect(counted?.epsYoY).toBeCloseTo(48 / (12 * 2) - 1);
  expect(counted?.trailingEps).toBeCloseTo(48 + (20 + 16 + 14) * 2);

  // Filed on the shares there were.
  const uncounted = newest(filedOver(100, { eps: 24, shares: 101 }));

  expect(uncounted).toMatchObject({
    sharesOn: "2026-08-14",
    epsYoY: 1,
    trailingEps: 74,
  });
});

test("a multiple from before a capital reduction trades stands on the shares its close is a price for", () => {
  const changes: Split[] = [
    { exDate: "2026-09-28", ratio: 0.5, reduction: true },
  ];

  const read = (statements: QuarterStatement[]) =>
    priceToEarnings(
      Market.TW,
      [bar("2026-09-14", 1480), bar("2026-09-28", 2960)],
      { statements, changes, through: "2026-10-02" }
    ).map(({ pe }) => pe);

  expect(read(filedOver(100, { eps: 24, shares: 100 }))).toEqual([20, 20]);
  expect(read(filedOver(100, { eps: 48, shares: 50 }))).toEqual([20, 20]);
});

test("a capital reduction leaves the par value a stock dividend counts at", () => {
  const reduction: Split = {
    exDate: "2026-03-09",
    ratio: 0.5,
    reduction: true,
  };

  expect(tripled("2026-09-02", [reduction])).toContainEqual({
    exDate: "2026-09-02",
    ratio: 3,
  });
});

test("EPS as filed is carried over a split onto the shares of the quarter it is set against", () => {
  const splits = [{ exDate: "2026-08-25", ratio: 4 }];

  const metrics = statementMetrics(
    [...QUARTERS, quarter("2026-09-30", 1500, 7)],
    splits
  );

  expect(metrics[6].epsYoY).toBeCloseTo(7 / (14 / 4) - 1);
  expect(metrics[6].trailingEps).toBeCloseTo(7 + (16 + 20 + 24) / 4);
  expect(metrics[5].trailingEps).toBe(74);
  expect(
    priceToEarnings(
      Market.TW,
      [bar("2026-08-17", 1480), bar("2026-08-24", 370)],
      { statements: QUARTERS, changes: splits, through: "2026-08-28" }
    ).map(({ pe }) => pe)
  ).toEqual([20, 20]);
});

test("no EPS is set against another while the distributions could not be read", () => {
  const newest = statementMetrics(QUARTERS, null).at(-1);

  expect(newest).toMatchObject({
    epsYoY: null,
    trailingEps: null,
    comparableEps: null,
  });
  expect(newest?.revenueYoY).toBeCloseTo(0.5);
});

test("priceToEarnings sets a close after a stock dividend against EPS on the shares it is a price for", () => {
  const read = (through: string) =>
    priceToEarnings(
      Market.TW,
      // Weekly bars, dated by their Mondays; the shares went ex on a Wednesday.
      [bar("2026-08-24", 1480), bar("2026-08-31", 480), bar("2026-09-07", 500)],
      {
        statements: QUARTERS,
        changes: tripled("2026-09-02"),
        through,
      }
    ).map(({ pe }) => pe);

  expect(read("2026-09-11")).toEqual([20, (480 * 3) / 74, (500 * 3) / 74]);
});

test("a stock dividend yet to go ex leaves the newest close's multiple alone", () => {
  expect(
    priceToEarnings(Market.TW, [bar("2026-08-31", 1480)], {
      statements: QUARTERS,
      changes: tripled("2026-09-02"),
      through: "2026-09-01",
    })
  ).toEqual([{ date: "2026-08-31", pe: 20 }]);
});

/** `QUARTERS` as a provider gives them on `sharesOn`, every EPS restated onto that day's shares. */
const restatedOn = (sharesOn: string) =>
  QUARTERS.map((each) => ({ ...each, sharesOn }));

/** The multiples of three weeks' closes around a split of one share into ten on a Monday. */
const aroundSplit = (statements: QuarterStatement[], through: string) =>
  priceToEarnings(
    Market.TW,
    [
      bar("2026-08-17", 14_800),
      bar("2026-08-24", 1480),
      bar("2026-08-31", 740),
    ],
    {
      statements,
      changes: [{ exDate: "2026-08-24", ratio: 10 }],
      through,
    }
  ).map(({ pe }) => pe);

test("a close from before a split is set against EPS taken back to the shares it is a price for", () => {
  // The 74 of four quarters counts the shares after the split, so before it one earned 740.
  expect(aroundSplit(restatedOn("2026-09-30"), "2026-09-04")).toEqual([
    20, 20, 10,
  ]);
});

test("EPS read before a split stands on the shares after it once the bars are split", () => {
  // Kept from the day before, when the 74 still counted the shares of then.
  expect(aroundSplit(restatedOn("2026-08-23"), "2026-09-04")).toEqual([
    200, 200, 100,
  ]);
});

test("a reverse split carries EPS the other way", () => {
  expect(
    priceToEarnings(Market.TW, [bar("2026-08-17", 148)], {
      statements: restatedOn("2026-09-30"),
      changes: [{ exDate: "2026-08-24", ratio: 0.1 }],
      through: "2026-08-21",
    })
  ).toEqual([{ date: "2026-08-17", pe: 20 }]);
});

test("quarters restated on one day compare as they are, whatever split in between", () => {
  const newest = statementMetrics(restatedOn("2026-09-30"), []).at(-1);

  expect(newest).toMatchObject({
    sharesOn: "2026-09-30",
    epsYoY: 1,
    trailingEps: 74,
    comparableEps: 24,
  });
});

test("priceToEarnings sets each week's close against the results public by its last session", () => {
  const read = (through: string) =>
    priceToEarnings(
      Market.TW,
      [
        // Four quarters are public once the last of 2025 is, on Tuesday 03-31.
        bar("2026-03-23", 1040),
        bar("2026-03-30", 1040),
        bar("2026-05-04", 1040),
        // The first quarter of 2026 is public on Friday 05-15.
        bar("2026-05-11", 1240),
      ],
      { statements: QUARTERS, changes: [], through }
    );

  const before = [
    { date: "2026-03-23", pe: null },
    { date: "2026-03-30", pe: 20 },
    { date: "2026-05-04", pe: 20 },
  ];

  expect(read("2026-05-15")).toEqual([
    ...before,
    { date: "2026-05-11", pe: 20 },
  ]);
  // The newest week has not come to the day yet.
  expect(read("2026-05-14")).toEqual([
    ...before,
    { date: "2026-05-11", pe: 1240 / 52 },
  ]);
});

test("results public on a weekend, or while no week traded, count from the next close", () => {
  const read = (knownFrom: string) =>
    priceToEarnings(
      Market.TW,
      [bar("2026-05-11", 1240), bar("2026-05-25", 1240)],
      {
        statements: QUARTERS.map((each) =>
          each.periodEnd === "2026-03-31" ? { ...each, knownFrom } : each
        ),
        changes: [],
        through: "2026-05-29",
      }
    ).map(({ pe }) => pe);

  expect(read("2026-05-15")).toEqual([20, 20]);
  expect(read("2026-05-16")).toEqual([1240 / 52, 20]);
  expect(read("2026-05-20")).toEqual([1240 / 52, 20]);
});

test("priceToEarnings has no multiple while the trailing EPS is a loss", () => {
  const losses = QUARTERS.map((each) => ({ ...each, eps: -1 }));

  expect(
    priceToEarnings(Market.TW, [bar("2026-09-01", 100)], {
      statements: losses,
      changes: [],
      through: "2026-09-01",
    })
  ).toEqual([{ date: "2026-09-01", pe: null }]);
});

function dividend(cash: number, cashExDate: string | null): Dividend {
  return {
    period: "114年第2季",
    announced: "2025-11-26",
    cash,
    stock: 0,
    cashExDate,
    cashPaidOn: null,
    stockExDate: null,
  };
}

test("trailingCash adds the cash of a year's distributions gone ex by the day, and none set to come", () => {
  const dividends = [
    dividend(4.5, "2025-09-16"),
    dividend(5, "2025-12-11"),
    dividend(6, "2026-03-17"),
    dividend(6, "2026-06-11"),
    dividend(7, "2026-09-16"),
    // Set to go ex after the day, and not set yet.
    dividend(7, "2026-12-10"),
    dividend(7, null),
  ];

  expect(trailingCash(dividends, [], "2026-09-16")).toBe(24);
  expect(trailingCash(dividends, [], "2026-09-15")).toBe(21.5);
  expect(trailingCash([], [], "2026-09-16")).toBe(0);
});

test("an annual distribution counts once however its ex day moves from year to year", () => {
  const cashOn = (dividends: Dividend[], date: string) =>
    trailingCash(dividends, [], date);

  // The next one goes ex two days sooner in its year.
  const sooner = [dividend(74, "2025-06-24"), dividend(144, "2026-06-22")];

  expect(cashOn(sooner, "2026-06-21")).toBe(74);
  expect(cashOn(sooner, "2026-06-22")).toBe(144);

  // Twenty days later, for which the last one still stands.
  const later = [dividend(1, "2025-05-22"), dividend(2, "2026-06-11")];

  expect(cashOn(later, "2026-06-10")).toBe(1);
  expect(cashOn(later, "2026-06-11")).toBe(2);
  // One no other follows is dropped once the next is long overdue.
  expect(cashOn(later.slice(0, 1), "2026-07-21")).toBe(0);
});

test("a year holds four quarterly distributions and twelve monthly ones on every day", () => {
  const quarterly = [
    "2025-12-11",
    "2026-03-17",
    "2026-06-11",
    "2026-09-16",
    "2026-12-10",
  ].map((date) => dividend(1, date));

  expect(trailingCash(quarterly, [], "2026-12-09")).toBe(4);
  expect(trailingCash(quarterly, [], "2026-12-10")).toBe(4);

  // Each on a day of its month's own, in both years.
  const monthly = Array.from({ length: 24 }, (_, index) =>
    dividend(
      1,
      Temporal.PlainDate.from("2025-01-16")
        .add({ months: index })
        .add({ days: (index * 5) % 7 })
        .toString()
    )
  );

  for (const date of ["2026-02-10", "2026-07-17", "2026-12-15", "2026-12-31"]) {
    expect(trailingCash(monthly, [], date)).toBe(12);
  }
});

test("a special distribution counts for its year alone, where a regular one waits for the next", () => {
  // A special one in December among quarterly ones, the next of which comes days late.
  const dividends = [
    dividend(1, "2022-11-02"),
    dividend(1, "2023-02-02"),
    dividend(1, "2023-05-04"),
    dividend(1, "2023-08-24"),
    dividend(1, "2023-11-02"),
    dividend(15, "2023-12-27"),
    dividend(1, "2024-02-01"),
    dividend(1, "2024-04-25"),
    dividend(1, "2024-07-26"),
    dividend(1, "2024-11-01"),
    dividend(1, "2025-02-07"),
  ];

  expect(trailingCash(dividends, [], "2024-12-26")).toBe(19);
  expect(trailingCash(dividends, [], "2024-12-27")).toBe(4);
  expect(trailingCash(dividends, [], "2025-02-06")).toBe(4);
  expect(trailingCash(dividends, [], "2025-02-07")).toBe(4);
});

test("two distributions that go ex on one day both give way to the next year's", () => {
  const dividends = [
    dividend(3, "2025-07-03"),
    dividend(1, "2025-07-03"),
    dividend(5, "2026-07-01"),
  ];

  expect(trailingCash(dividends, [], "2026-06-30")).toBe(4);
  expect(trailingCash(dividends, [], "2026-07-01")).toBe(5);
});

test("premium is the price over the net asset value less one, and a discount below it", () => {
  const nav = { date: "2026-10-16", value: 50 };

  expect(premium(51, nav)).toBeCloseTo(0.02);
  expect(premium(49.5, nav)).toBeCloseTo(-0.01);
  expect(premium(50, nav)).toBe(0);
});

test("trailingCash counts what was paid before a split on the shares after it", () => {
  const splits = [{ exDate: "2026-06-12", ratio: 10 }];

  expect(
    trailingCash(
      [dividend(2.3, "2026-05-18"), dividend(0.23, "2026-08-17")],
      splits,
      "2026-09-16"
    )
  ).toBeCloseTo(0.46);
});

test("a statement's last day names its calendar quarter", () => {
  expect(quarterOf("2026-03-31")).toEqual({ year: 2026, quarter: 1 });
  expect(quarterOf("2026-06-30")).toEqual({ year: 2026, quarter: 2 });
  expect(quarterOf("2025-12-31")).toEqual({ year: 2025, quarter: 4 });
  // Fiscal quarters counted in weeks, ended days into the next calendar quarter.
  expect(quarterOf("2025-10-03")).toEqual({ year: 2025, quarter: 3 });
  expect(quarterOf("2028-01-01")).toEqual({ year: 2027, quarter: 4 });
});

test("a week keeps its place without a multiple while the four quarters behind it are not all public or made no profit", () => {
  const statements = [
    ...QUARTERS.slice(0, 4),
    quarter("2026-03-31", 1200, -60),
    quarter("2026-06-30", 1350, 90),
  ];

  expect(
    priceToEarnings(
      Market.TW,
      [
        bar("2026-03-23", 1040),
        bar("2026-04-06", 1040),
        // Down 60 in the first quarter, public by 05-15: 18 lost in four.
        bar("2026-05-18", 1000),
        // Up 90 in the second, public by 08-14: 60 earned in four.
        bar("2026-08-17", 1200),
      ],
      { statements, changes: [], through: "2026-08-21" }
    )
  ).toEqual([
    { date: "2026-03-23", pe: null },
    { date: "2026-04-06", pe: 20 },
    { date: "2026-05-18", pe: null },
    { date: "2026-08-17", pe: 20 },
  ]);
});

/** Weeks priced at each of `closes` over the 52 of 2025, from the Monday after it was public. */
const valuedAt = (closes: readonly number[], newest: number | null = 16) => {
  const weekly = closes.map((close, index) =>
    bar(
      Temporal.PlainDate.from("2026-04-06").add({ weeks: index }).toString(),
      close
    )
  );

  return earningsValuation(Market.TW, {
    weekly,
    daily: weekly.slice(-1),
    statements: [...QUARTERS.slice(0, 3), quarter("2025-12-31", 1100, newest)],
    changes: [],
  });
};

test("a multiple stands against the weeks it has had, their median and their middle half", () => {
  const valued = valuedAt([520, 1040, 1560, 2080, 1300]);

  expect(valued).toMatchObject({
    periodEnd: "2025-12-31",
    asOf: "2026-05-04",
    close: 1300,
    trailingEps: 52,
    priceToEarnings: 25,
  });
  expect(valued?.range).toEqual({
    weeks: 5,
    low: { date: "2026-04-06", pe: 10 },
    high: { date: "2026-04-27", pe: 40 },
    median: 25,
    middle: { from: 20, to: 30 },
    above: 2 / 5,
  });
});

test("a multiple stands against the last three years of weeks, however far back its bars reach", () => {
  const valued = earningsValuation(Market.TW, {
    weekly: ["2020-01-06", "2023-04-03", "2023-04-10", "2026-04-06"].map(
      (date) => bar(date, 1040)
    ),
    daily: [bar("2026-04-06", 1040)],
    statements: QUARTERS,
    changes: [],
  });

  expect(valued?.weeks.map(({ date }) => date)).toEqual([
    "2023-04-10",
    "2026-04-06",
  ]);
});

test("a loss and an EPS not on file both leave no multiple, told apart by the trailing EPS", () => {
  expect(valuedAt([1040], -60)).toMatchObject({
    trailingEps: -24,
    priceToEarnings: null,
    weeks: [{ date: "2026-04-06", pe: null }],
    range: null,
  });
  expect(valuedAt([1040], null)).toMatchObject({
    trailingEps: null,
    priceToEarnings: null,
  });
});

test("the newest week stands on a quarter already on file, as the multiple now does, and a past one only from its deadline", () => {
  // The second quarter of 2026 is due on 08-14.
  const valued = earningsValuation(Market.TW, {
    weekly: [bar("2026-07-27", 1240), bar("2026-08-03", 1480)],
    daily: [bar("2026-08-07", 1480)],
    statements: QUARTERS,
    changes: [],
  });

  expect(valued).toMatchObject({
    periodEnd: "2026-06-30",
    trailingEps: 74,
    priceToEarnings: 20,
    weeks: [
      { date: "2026-07-27", pe: 20 },
      { date: "2026-08-03", pe: 20 },
    ],
  });
});

test("a listing is valued at its last finished session, without the week or the price of one still under way", () => {
  const read = (newest: string) =>
    earningsValuation(Market.TW, {
      weekly: [bar("2026-08-17", 1480), bar("2026-08-24", 2960)],
      daily: [bar(newest, 1480)],
      statements: QUARTERS,
      changes: [],
    });

  // On a Tuesday the week's bar already moves with that day's price.
  expect(read("2026-08-24")).toMatchObject({
    asOf: "2026-08-24",
    close: 1480,
    weeks: [{ pe: 20 }, { date: "2026-08-24", pe: 20 }],
  });
  // On a Monday its first session is still under way.
  expect(read("2026-08-21")).toMatchObject({
    asOf: "2026-08-21",
    close: 1480,
    weeks: [{ date: "2026-08-17", pe: 20 }],
  });
});

test("nothing is valued without a statement or a bar", () => {
  const source = { statements: QUARTERS, changes: [], weekly: [], daily: [] };
  const bars = [bar("2026-04-06", 1040)];

  expect(earningsValuation(Market.TW, source)).toBeNull();
  expect(
    earningsValuation(Market.TW, {
      ...source,
      statements: [],
      weekly: bars,
      daily: bars,
    })
  ).toBeNull();
});

test("cash that goes ex together with stock is paid on the shares held before both", () => {
  const paid = {
    ...dividend(5, "2026-08-20"),
    stock: 10,
    stockExDate: "2026-08-20",
  };

  // One share became two, so each of today's had half of the five.
  expect(trailingCash([paid], shareChanges([paid], []), "2026-09-16")).toBe(
    2.5
  );
});

test("distributions gather by the year they went ex, on today's shares, from the first year with any", () => {
  const dividends = [
    { ...dividend(4, "2024-07-01"), announced: "2024-06-12" },
    { ...dividend(1, "2024-12-30"), announced: "2024-12-11" },
    { ...dividend(3, "2026-07-01"), cashPaidOn: "2026-07-30" },
    dividend(9, "2026-12-01"),
  ];

  const record = distributionRecord(
    dividends,
    [{ exDate: "2025-01-10", ratio: 2 }],
    "2026-09-16",
    10
  );

  expect(record.years).toEqual([
    { year: 2024, cash: 2.5, stock: 0 },
    { year: 2025, cash: 0, stock: 0 },
    { year: 2026, cash: 3, stock: 0 },
  ]);
  expect(record.trailingCash).toBe(3);
  expect(record.ahead).toEqual([dividends[3]]);
  expect(distributionRecord([], [], "2026-09-16", 10)).toEqual({
    trailingCash: 0,
    years: [],
    ahead: [],
  });
});

test("a distribution is ahead until it is paid, and one whose days were never set only for a year", () => {
  const unpaid = {
    ...dividend(3, "2026-09-10"),
    cashPaidOn: "2026-10-08",
  };

  const unset = { ...dividend(2, null), announced: "2026-08-12" };
  const forgotten = { ...dividend(1, null), announced: "2025-08-12" };

  const { ahead } = distributionRecord(
    [forgotten, unset, unpaid],
    [],
    "2026-09-16",
    10
  );

  expect(ahead).toEqual([unset, unpaid]);
});

test("a distribution gone ex stays ahead while its payment day or its stock's ex day is not set", () => {
  const announced = "2026-08-12";
  const unpaid = { ...dividend(3, "2026-09-10"), announced };

  const stockUnset = {
    ...unpaid,
    cashPaidOn: "2026-09-14",
    stock: 1,
  };

  const paid = { ...unpaid, cashPaidOn: "2026-09-14" };
  // Cash is all it pays, and it went ex too long ago for its payment day to be still to come.
  const gap = { ...dividend(3, "2025-09-10"), announced: "2025-08-12" };

  const { ahead } = distributionRecord(
    [gap, unpaid, stockUnset, paid],
    [],
    "2026-09-16",
    10
  );

  expect(ahead).toEqual([unpaid, stockUnset]);
});

test("a statement goes from revenue to net income by the lines it reports", () => {
  const filed = quarter("2026-06-30", 1000, 1, { netIncome: -100 });

  expect(incomePath(filed)).toEqual([
    { line: IncomeLine.Revenue, amount: 1000, changes: [] },
    {
      line: IncomeLine.GrossProfit,
      amount: 500,
      changes: [{ item: IncomeItem.Cost, amount: -500 }],
    },
    {
      line: IncomeLine.OperatingIncome,
      amount: 400,
      changes: [{ item: IncomeItem.AllOperating, amount: -100 }],
    },
    {
      line: IncomeLine.NetIncome,
      amount: -100,
      changes: [{ item: IncomeItem.BelowOperating, amount: -500 }],
    },
  ]);

  // As a bank files it.
  expect(
    incomePath({ ...filed, grossProfit: null, operatingIncome: null }).at(-1)
  ).toEqual({
    line: IncomeLine.NetIncome,
    amount: -100,
    changes: [{ item: IncomeItem.Everything, amount: -1100 }],
  });

  // As an insurer files it since 2026.
  expect(incomePath({ ...filed, revenue: null, grossProfit: null })).toEqual([
    { line: IncomeLine.OperatingIncome, amount: 400, changes: [] },
    {
      line: IncomeLine.NetIncome,
      amount: -100,
      changes: [{ item: IncomeItem.BelowOperating, amount: -500 }],
    },
  ]);
});

test("operating expenses stand as filed, apart from other operating gains and losses", () => {
  const operating = (operatingExpenses: number) =>
    incomePath(quarter("2026-06-30", 1000, 1, { operatingExpenses })).find(
      ({ line }) => line === IncomeLine.OperatingIncome
    )?.changes;

  // Gross profit of 500 down to an operating income of 400.
  expect(operating(130)).toEqual([
    { item: IncomeItem.OperatingExpenses, amount: -130 },
    { item: IncomeItem.OtherOperating, amount: 30 },
  ]);
  expect(operating(100)).toEqual([
    { item: IncomeItem.OperatingExpenses, amount: -100 },
  ]);
});

test("a quarter has no margins on revenue it did not file or that is not above zero", () => {
  const margins = { grossMargin: null, operatingMargin: null, netMargin: null };

  const metrics = statementMetrics(
    [
      quarter("2026-03-31", -357, 1, { netIncome: -3232 }),
      quarter("2026-06-30", 0, 1, { revenue: null, netIncome: 100 }),
    ],
    []
  );

  expect(metrics).toMatchObject([
    margins,
    { ...margins, revenueQoQ: null, revenueYoY: null },
  ]);
});
