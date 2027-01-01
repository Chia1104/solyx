import { useEffect, useMemo, useState } from "react";

import { isUTCTimestamp } from "lightweight-charts";
import type { MouseEventParams } from "lightweight-charts";

import type { Candle } from "@solyx/core/candles";
import { useChart } from "@solyx/trading-chart/chart";

/** The index of the bar a chart's legends read: the one under the crosshair, or else the latest. */
export function useLegendBar(candles: Candle[]): number {
  const chart = useChart();
  const [hoveredTime, setHoveredTime] = useState<number | null>(null);

  useEffect(() => {
    const onMove = ({ time }: MouseEventParams) =>
      setHoveredTime(time !== undefined && isUTCTimestamp(time) ? time : null);

    chart.subscribeCrosshairMove(onMove);

    return () => chart.unsubscribeCrosshairMove(onMove);
  }, [chart]);

  const indexByTime = useMemo(
    () => new Map(candles.map((candle, index) => [candle.time, index])),
    [candles]
  );

  return (
    (hoveredTime === null ? undefined : indexByTime.get(hoveredTime)) ??
    candles.length - 1
  );
}
