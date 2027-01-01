import { useTranslation } from "react-i18next";

import type { Candle } from "@solyx/core/candles";

import { LegendEntry } from "./legend-entry.tsx";
import { numberFormats } from "./number-formats.ts";
import { useLegendBar } from "./use-legend-bar.ts";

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

/** Prices and overlay values for the bar under the crosshair, or the latest bar, over `notes` on the latest. */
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
  const index = useLegendBar(candles);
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
      </div>
      {lines.length > 0 && (
        <div className="flex flex-wrap gap-x-3">
          {lines.map((line) => {
            const value = line.values[index];

            return (
              <LegendEntry
                key={line.label}
                label={line.label}
                color={line.color}
                value={value === null ? "—" : format.indicator.format(value)}
              />
            );
          })}
        </div>
      )}
      {notes.length > 0 && (
        <div className="flex flex-wrap gap-x-3">
          {notes.map((note) => (
            <LegendEntry key={note.id} color={note.color} value={note.text} />
          ))}
        </div>
      )}
    </div>
  );
}
