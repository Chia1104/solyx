import { takeRight } from "es-toolkit";

import type { ListingDistributions } from "@solyx/api/fundamentals";
import { Interval, candleDate } from "@solyx/core/candles";
import {
  balanceSheetMetrics,
  cashFlowMetrics,
  distributionRecord,
  shareChanges,
  trailingCash,
} from "@solyx/core/fundamentals";
import type { Fundamentals } from "@solyx/core/fundamentals";
import { exchangeDate } from "@solyx/core/market";
import type { SymbolRef } from "@solyx/core/market";
import type { MarketData } from "@solyx/core/market-data";
import { finishedBars } from "@solyx/core/session";

import type { MarketDays } from "../market/trading-calendar.ts";

import { QUARTERS } from "./financial-trends.ts";

// The module keeps ten years of distributions back from today, so the tenth year back is cut short.
const DISTRIBUTION_YEARS = 10;

export const listingBalanceSheets = async (
  fundamentals: Pick<Fundamentals, "balanceSheets">,
  symbol: SymbolRef
) =>
  takeRight(
    balanceSheetMetrics(await fundamentals.balanceSheets(symbol)),
    QUARTERS
  );

export const listingCashFlows = async (
  fundamentals: Pick<Fundamentals, "cashFlows">,
  symbol: SymbolRef
) => takeRight(cashFlowMetrics(await fundamentals.cashFlows(symbol)), QUARTERS);

/** A listing's distributions on today's shares, which still read while the close they are set against cannot be. */
export async function listingDistributions(
  {
    fundamentals,
    marketData,
    marketDays,
  }: {
    fundamentals: Pick<Fundamentals, "dividends" | "splits">;
    marketData: Pick<MarketData, "candles">;
    marketDays: MarketDays;
  },
  symbol: SymbolRef,
  now: Date = new Date()
): Promise<ListingDistributions> {
  const [dividends, splits, daily, trades] = await Promise.all([
    fundamentals.dividends(symbol),
    fundamentals.splits(symbol),
    marketData.candles(symbol, Interval.OneDay).catch(() => []),
    marketDays(symbol.market),
  ]);

  const changes = shareChanges(dividends, splits);
  const bar = finishedBars(symbol.market, daily, now, trades).at(-1);
  const asOf = bar && candleDate(symbol.market, bar.time);

  return {
    ...distributionRecord(
      dividends,
      changes,
      exchangeDate(symbol.market, now),
      DISTRIBUTION_YEARS
    ),
    // The close is a price for one of its own session's shares, which may not be today's.
    yield: asOf
      ? {
          share: trailingCash(dividends, changes, asOf) / bar.close,
          close: bar.close,
          asOf,
        }
      : null,
  };
}
