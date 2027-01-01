import { useEffect, useMemo, useState } from "react";

import { isUTCTimestamp } from "lightweight-charts";
import type { MouseEventParams } from "lightweight-charts";
import { useTranslation } from "react-i18next";

import type { Candle } from "@solyx/core/candles";
import { useChart } from "@solyx/trading-chart/chart";

import { numberFormats } from "./number-formats.ts";

interface LegendLine {
  label: string;
  color: string;
  values: (number | null)[];
}

interface LegendNote {
  id: string;
  color: string;
  text: string;
}

/** OHLCV and overlay values for the bar under the crosshair, or the latest bar, over `notes` on the latest. */
export function ChartLegend({
  candles,
  lines,
  notes = [],
}: {
  candles: Candle[];
  lines: LegendLine[];
  notes?: LegendNote[];
}) {
  const { t, i18n } = useTranslation();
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

  const index =
    (hoveredTime === null ? undefined : indexByTime.get(hoveredTime)) ??
    candles.length - 1;

  const candle = candles[index];
  const previousClose = candles[index - 1]?.close;

  const format = numberFormats(i18n.language);

  const change =
    previousClose === undefined
      ? null
      : format.percentChange.format(
          (candle.close - previousClose) / previousClose
        );

  return (
    // Clear of the price scale, wrapping when the chart is narrow.
    <div className="pointer-events-none absolute top-1 right-16 left-2 z-10 flex flex-col gap-0.5 text-xs tabular-nums">
      <div className="flex flex-wrap gap-x-3">
        <span>
          {t("chart.legend.open")} {format.price.format(candle.open)}
        </span>
        <span>
          {t("chart.legend.high")} {format.price.format(candle.high)}
        </span>
        <span>
          {t("chart.legend.low")} {format.price.format(candle.low)}
        </span>
        <span>
          {t("chart.legend.close")} {format.price.format(candle.close)}
          {change && ` (${change})`}
        </span>
        <span>
          {t("chart.legend.volume")} {format.volume.format(candle.volume)}
        </span>
      </div>
      {lines.length > 0 && (
        <div className="flex flex-wrap gap-x-3">
          {lines.map((line) => {
            const value = line.values[index];

            return (
              <span key={line.label} style={{ color: line.color }}>
                {line.label}{" "}
                {value === null ? "—" : format.indicator.format(value)}
              </span>
            );
          })}
        </div>
      )}
      {notes.length > 0 && (
        <div className="flex flex-wrap gap-x-3">
          {notes.map((note) => (
            <span key={note.id} style={{ color: note.color }}>
              {note.text}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
