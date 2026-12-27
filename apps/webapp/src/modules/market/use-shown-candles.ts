import { useEffect, useMemo } from "react";

import { useInfiniteQuery } from "@tanstack/react-query";

import type { CandleSet } from "@solyx/api/market";
import {
  Interval,
  carriedCandles,
  isIntraday,
  withSessionMoves,
} from "@solyx/core/candles";
import type { Candle } from "@solyx/core/candles";
import type { SymbolRef } from "@solyx/core/market";

import { candlesQuery } from "./candles-query.ts";

/** A listing's daily bars back to the bar at `oldest`, once they load; read only while `enabled`. */
export function useDailyBackTo(
  symbol: SymbolRef,
  oldest: Candle["time"] | undefined,
  enabled = true
): Candle[] | undefined {
  const {
    data,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    fetchNextPage,
  } = useInfiniteQuery({
    ...candlesQuery(symbol, Interval.OneDay),
    enabled,
  });

  const reached = data?.candles[0]?.time;

  useEffect(() => {
    if (
      enabled &&
      oldest !== undefined &&
      reached !== undefined &&
      oldest < reached &&
      hasNextPage &&
      !isFetchingNextPage &&
      !isFetchNextPageError
    ) {
      void fetchNextPage();
    }
  }, [
    enabled,
    oldest,
    reached,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    fetchNextPage,
  ]);

  return data?.candles;
}

/** A chart's bars as it draws them, and the same bars as traded. */
export interface ShownCandles extends CandleSet {
  traded: Candle[];
}

/**
 * The bars a chart draws: `set`'s on the newest one's terms while `adjusted`, so a split or what
 * went ex reads as no move. Bars shorter than a day take what went ex from the daily ones, and
 * read as traded until those load.
 */
export function useShownCandles(
  symbol: SymbolRef,
  set: CandleSet | undefined,
  adjusted: boolean
): ShownCandles | undefined {
  const intraday = set !== undefined && isIntraday(set.interval);

  const daily = useDailyBackTo(
    symbol,
    set?.candles[0]?.time,
    adjusted && intraday
  );

  return useMemo(() => {
    if (!set) return undefined;

    const traded = set.candles;

    if (!adjusted) return { ...set, traded };

    const marked = intraday
      ? withSessionMoves(set.symbol.market, traded, daily ?? [])
      : traded;

    return { ...set, candles: carriedCandles(marked), traded };
  }, [set, adjusted, intraday, daily]);
}
