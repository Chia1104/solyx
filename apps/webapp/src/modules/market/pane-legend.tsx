import type { Candle } from "@solyx/core/candles";
import type { IndicatorLine } from "@solyx/core/indicators";
import { PaneOverlay } from "@solyx/trading-chart/pane-overlay";

import { LegendEntry } from "./legend-entry.tsx";
import { useLegendBar } from "./use-legend-bar.ts";

interface PaneLegendLine {
  /** What tells the line from the pane's others; a pane's only line goes by its title. */
  label?: string;
  color?: string;
  /** A colour for a value that stands out, over the line's. */
  colorOf?: (value: number) => string | undefined;
  values: IndicatorLine;
  format: Intl.NumberFormat;
}

/** What a pane under the price shows, and its values for the bar under the crosshair, or the latest bar. */
export function PaneLegend({
  pane,
  title,
  lines,
  candles,
}: {
  pane: number;
  title: string;
  lines: PaneLegendLine[];
  candles: Candle[];
}) {
  const index = useLegendBar(candles);

  return (
    <PaneOverlay pane={pane}>
      {/* Clear of the price scale, as the chart's own legend is. */}
      <div className="flex flex-wrap gap-x-3 pt-1 pr-16 pl-2 text-xs tabular-nums">
        <span>{title}</span>
        {lines.map(({ label, color, colorOf, values, format }) => {
          const value = values[index];

          return (
            <LegendEntry
              key={label ?? title}
              label={label}
              color={(value === null ? undefined : colorOf?.(value)) ?? color}
              value={value === null ? "—" : format.format(value)}
            />
          );
        })}
      </div>
    </PaneOverlay>
  );
}
