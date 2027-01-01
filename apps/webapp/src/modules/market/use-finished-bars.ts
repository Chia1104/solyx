import { useEffect, useMemo, useState } from "react";

import { useQuery } from "@tanstack/react-query";

import { candleDate } from "@solyx/core/candles";
import type { Candle } from "@solyx/core/candles";
import type { Market } from "@solyx/core/market";
import { regularHours } from "@solyx/core/session";

import { sessionHoursQuery } from "./market-sessions-query.ts";

/**
 * The daily bars whose session is over, renewed as the newest one's closes, since the last price
 * of one still under way is no close.
 */
export function useFinishedBars(
  market: Market,
  daily: Candle[],
  enabled: boolean
): Candle[] {
  const last = daily.at(-1);
  const date = last && candleDate(market, last.time);

  const { data: hours } = useQuery({
    ...sessionHoursQuery(market, date ?? ""),
    enabled: enabled && date !== undefined,
  });

  // A full day's until the exchange's own hours are read.
  const close =
    date === undefined ? 0 : (hours ?? regularHours(market, date)).close * 1000;

  const [now, setNow] = useState(Date.now);
  const over = now >= close;

  useEffect(() => {
    if (!enabled || over) return;

    const timer = setTimeout(
      () => setNow(Math.max(Date.now(), close)),
      close - Date.now()
    );

    return () => clearTimeout(timer);
  }, [enabled, over, close]);

  return useMemo(() => (over ? daily : daily.slice(0, -1)), [over, daily]);
}
