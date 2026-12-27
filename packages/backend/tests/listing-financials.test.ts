import { expect, test, vi } from "vite-plus/test";

import type { Candle } from "@solyx/core/candles";
import type {
  BalanceSheet,
  Dividend,
  Fundamentals,
} from "@solyx/core/fundamentals";
import { Market } from "@solyx/core/market";
import type { MarketData } from "@solyx/core/market-data";
import { weekdays } from "@solyx/core/session";

import {
  listingBalanceSheets,
  listingDistributions,
} from "../src/modules/fundamentals/listing-financials.ts";

const TSMC = { market: Market.TW, symbol: "2330" };

const bar = (date: string, close: number): Candle => ({
  // Midnight in Taipei.
  time: Date.parse(`${date}T00:00:00+08:00`) / 1000,
  open: close,
  high: close,
  low: close,
  close,
  volume: 1000,
});

const DIVIDEND: Dividend = {
  period: "114年",
  announced: "2026-06-10",
  cash: 6,
  stock: 0,
  cashExDate: "2026-08-27",
  cashPaidOn: "2026-09-24",
  stockExDate: null,
};

function setup() {
  const fundamentals = {
    dividends: vi.fn<Fundamentals["dividends"]>(async () => [DIVIDEND]),
    splits: vi.fn<Fundamentals["splits"]>(async () => []),
  };

  const candles = vi.fn<MarketData["candles"]>(async () => [
    bar("2026-08-27", 100),
    bar("2026-08-28", 120),
  ]);

  return {
    fundamentals,
    candles,
    read: (at = "2026-08-28T13:30:00+08:00") =>
      listingDistributions(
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

test("a yield is the last year's cash over the last finished session's close", async () => {
  const { read } = setup();

  expect((await read()).yield).toEqual({
    share: 6 / 120,
    close: 120,
    asOf: "2026-08-28",
  });
  // The session of the 28th is still under way.
  expect((await read("2026-08-28T10:00:00+08:00")).yield).toEqual({
    share: 6 / 100,
    close: 100,
    asOf: "2026-08-27",
  });
});

test("a close from before a split is set against cash on the shares it is a price for", async () => {
  const { fundamentals, read } = setup();

  // One into two on a day whose session is still under way.
  fundamentals.splits.mockResolvedValue([{ exDate: "2026-08-28", ratio: 2 }]);

  const answered = await read("2026-08-28T10:00:00+08:00");

  expect(answered.trailingCash).toBe(3);
  expect(answered.yield?.share).toBe(6 / 100);
});

test("distributions read without a yield while bars cannot be read, and fail while the splits cannot be", async () => {
  const { fundamentals, candles, read } = setup();

  candles.mockRejectedValue(new Error("over the limit"));

  expect(await read()).toMatchObject({ trailingCash: 6, yield: null });

  fundamentals.splits.mockRejectedValue(new Error("over the limit"));

  await expect(read()).rejects.toThrow("over the limit");
});

test("the newest eight quarters' balance sheets come with their ratios", async () => {
  const sheets = Array.from({ length: 10 }, (_, index): BalanceSheet => ({
    periodEnd: `20${16 + index}-12-31`,
    totalAssets: 200,
    totalLiabilities: 50,
    equity: 150,
    cash: null,
    receivables: null,
    inventories: null,
    currentAssets: 90,
    currentLiabilities: 60,
    shortTermBorrowings: null,
    longTermBorrowings: null,
    bondsPayable: null,
  }));

  const read = await listingBalanceSheets(
    { balanceSheets: async () => sheets },
    TSMC
  );

  expect(read.map(({ sheet }) => sheet.periodEnd)).toEqual(
    sheets.slice(2).map(({ periodEnd }) => periodEnd)
  );
  expect(read[0]).toMatchObject({
    currentRatio: 1.5,
    liabilitiesToAssets: 0.25,
  });
});
