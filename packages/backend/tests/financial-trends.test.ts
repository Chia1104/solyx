import { expect, test, vi } from "vite-plus/test";

import type {
  Fundamentals,
  MonthlyRevenue,
  QuarterStatement,
} from "@solyx/core/fundamentals";
import { Market } from "@solyx/core/market";

import { financialTrends } from "../src/modules/fundamentals/financial-trends.ts";

const TSMC = { market: Market.TW, symbol: "2330" };

const quarter = (periodEnd: string, revenue: number): QuarterStatement => ({
  periodEnd,
  knownFrom: periodEnd,
  revenue,
  grossProfit: null,
  operatingIncome: null,
  netIncome: null,
  eps: revenue / 100,
});

// Twelve quarters, each a tenth larger than the one before.
const STATEMENTS = Array.from({ length: 12 }, (_, index) => {
  const end = Temporal.PlainYearMonth.from("2023-09")
    .add({ months: index * 3 })
    .toPlainDate({ day: 1 })
    .with({ day: 31 });

  return quarter(end.toString(), 1000 * 1.1 ** index);
});

// Twenty-six months of the same revenue but the newest, which doubles.
const MONTHLY: MonthlyRevenue[] = Array.from({ length: 26 }, (_, index) => ({
  month: Temporal.PlainYearMonth.from("2024-08")
    .add({ months: index })
    .toString(),
  revenue: index === 25 ? 200 : 100,
}));

function setup(source: string | undefined) {
  const fundamentals = {
    source: vi.fn<Fundamentals["source"]>(() => source),
    statements: vi.fn<Fundamentals["statements"]>(async () => STATEMENTS),
    monthlyRevenue: vi.fn<Fundamentals["monthlyRevenue"]>(async () => MONTHLY),
    dividends: vi.fn<Fundamentals["dividends"]>(async () => []),
    splits: vi.fn<Fundamentals["splits"]>(async () => []),
  };

  return { fundamentals, read: () => financialTrends(fundamentals, TSMC) };
}

test("a listing's newest quarters and months come with growth measured over all that is kept", async () => {
  const { read } = setup("fake");
  const trends = await read();

  expect(trends?.quarters).toHaveLength(8);
  expect(trends?.quarters.at(0)?.statement.periodEnd).toBe(
    STATEMENTS.at(4)?.periodEnd
  );
  // The oldest quarter shown still has the quarter a year before it, which is not shown.
  expect(trends?.quarters.at(0)?.revenueYoY).toBeCloseTo(1.1 ** 4 - 1);
  expect(trends?.quarters.at(-1)?.epsYoY).toBeCloseTo(1.1 ** 4 - 1);

  expect(trends?.months).toHaveLength(12);
  expect(trends?.months.at(0)).toMatchObject({ month: "2025-10", yoy: 0 });
  expect(trends?.months.at(-1)).toMatchObject({ month: "2026-09", yoy: 1 });
});

test("a market no source covers answers null and reads nothing", async () => {
  const { fundamentals, read } = setup(undefined);

  expect(await read()).toBeNull();
  expect(fundamentals.statements).not.toHaveBeenCalled();
  expect(fundamentals.monthlyRevenue).not.toHaveBeenCalled();
  expect(fundamentals.dividends).not.toHaveBeenCalled();
});

test("a listing that files nothing answers with none of either", async () => {
  const { fundamentals, read } = setup("fake");

  fundamentals.statements.mockResolvedValue([]);
  fundamentals.monthlyRevenue.mockResolvedValue([]);

  expect(await read()).toEqual({
    quarters: [],
    epsCompared: true,
    months: [],
  });
});

test("quarters on either side of a split are compared on one count of shares", async () => {
  const { fundamentals, read } = setup("fake");

  // Before the newest quarter's results alone, whose EPS then counts four times the shares.
  fundamentals.splits.mockResolvedValue([{ exDate: "2026-06-15", ratio: 4 }]);

  const newest = (await read())?.quarters.at(-1);

  expect(newest?.epsYoY).toBeCloseTo(4 * 1.1 ** 4 - 1);
});

test.each(["dividends", "splits"] as const)(
  "a failed read of the %s costs only what compares EPS",
  async (part) => {
    const { fundamentals, read } = setup("fake");

    fundamentals[part].mockRejectedValue(new Error("over the limit"));

    const trends = await read();
    const newest = trends?.quarters.at(-1);

    expect(trends?.epsCompared).toBe(false);
    expect(trends?.months).toHaveLength(12);
    expect(newest?.revenueYoY).toBeCloseTo(1.1 ** 4 - 1);
    expect(newest?.epsYoY).toBeNull();
  }
);
