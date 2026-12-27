import { expect, test, vi } from "vite-plus/test";

import { Interval } from "@solyx/core/candles";
import type { Candle } from "@solyx/core/candles";
import type { Fundamentals, QuarterStatement } from "@solyx/core/fundamentals";
import { Market } from "@solyx/core/market";
import type { MarketData } from "@solyx/core/market-data";
import { weekdays } from "@solyx/core/session";

import { listingValuation } from "../src/modules/fundamentals/listing-valuation.ts";

const TSMC = { market: Market.TW, symbol: "2330" };

const quarter = (periodEnd: string, knownFrom: string): QuarterStatement => ({
  periodEnd,
  knownFrom,
  revenue: 1000,
  grossProfit: null,
  operatingIncome: null,
  netIncome: null,
  eps: 10,
});

const STATEMENTS = [
  quarter("2025-09-30", "2025-11-14"),
  quarter("2025-12-31", "2026-03-31"),
  quarter("2026-03-31", "2026-05-15"),
  quarter("2026-06-30", "2026-08-14"),
];

const bar = (date: string, close: number): Candle => ({
  // Midnight in Taipei.
  time: Date.parse(`${date}T00:00:00+08:00`) / 1000,
  open: close,
  high: close,
  low: close,
  close,
  volume: 1000,
});

function setup() {
  const fundamentals = {
    statements: vi.fn<Fundamentals["statements"]>(async () => STATEMENTS),
    dividends: vi.fn<Fundamentals["dividends"]>(async () => []),
    splits: vi.fn<Fundamentals["splits"]>(async () => []),
  };

  const candles = vi.fn<MarketData["candles"]>(async (_, interval) =>
    interval === Interval.OneWeek
      ? [bar("2026-08-17", 800), bar("2026-08-24", 200)]
      : [bar("2026-08-27", 180), bar("2026-08-28", 200)]
  );

  return {
    fundamentals,
    candles,
    read: (at = "2026-08-28T13:30:00+08:00") =>
      listingValuation(
        {
          fundamentals,
          marketData: { candles },
          marketDays: async () => weekdays,
        },
        TSMC,
        new Date(at)
      ),
  };
}

test("a listing's multiple carries its EPS over the splits its source tells", async () => {
  const { fundamentals, read } = setup();

  fundamentals.splits.mockResolvedValue([{ exDate: "2026-08-24", ratio: 4 }]);

  expect(await read()).toMatchObject({
    asOf: "2026-08-28",
    close: 200,
    trailingEps: 10,
    priceToEarnings: 20,
    weeks: [
      { date: "2026-08-17", pe: 20 },
      { date: "2026-08-24", pe: 20 },
    ],
  });
});

test("a session still under way is no close, so the multiple stands on the one before", async () => {
  const { read } = setup();

  expect(await read("2026-08-28T10:00:00+08:00")).toMatchObject({
    asOf: "2026-08-27",
    close: 180,
    priceToEarnings: 4.5,
  });
});

test("a listing that files nothing reads no bars", async () => {
  const { fundamentals, candles, read } = setup();

  fundamentals.statements.mockResolvedValue([]);

  expect(await read()).toBeNull();
  expect(candles).not.toHaveBeenCalled();
});

test("a multiple is refused rather than worked out while the splits cannot be read", async () => {
  const { fundamentals, read } = setup();

  fundamentals.splits.mockRejectedValue(new Error("over the limit"));

  await expect(read()).rejects.toThrow("over the limit");
});
