import { useInfiniteQuery } from "@tanstack/react-query";

import type { Interval } from "@solyx/core/candles";
import type { SymbolRef } from "@solyx/core/market";

import { useMarketSources } from "../settings/settings-query.ts";

import { candlesQuery } from "./candles-query.ts";
import { useLiveCandles } from "./live-candles.ts";

/**
 * A listing's bars, kept in step with the live stream. Nothing loads while the market's source is
 * missing its settings; `source` says which one, so callers can ask for them.
 */
export function useCandles(symbol: SymbolRef, interval: Interval) {
  const settings = useMarketSources();
  const source = settings.data?.[symbol.market];

  const ready = source?.ready === true;
  const live = useLiveCandles(symbol, interval, ready);

  const candles = useInfiniteQuery({
    ...candlesQuery(symbol, interval, live),
    enabled: ready,
  });

  return { settings, source, candles };
}
