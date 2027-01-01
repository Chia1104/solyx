import { useMemo } from "react";

import { LineSeries } from "lightweight-charts";
import type { UTCTimestamp } from "lightweight-charts";
import { useTranslation } from "react-i18next";

import { alignedCloses, carriedCandles } from "@solyx/core/candles";
import type { Candle } from "@solyx/core/candles";
import {
  RELATIVE_STRENGTH_PERIODS,
  relativeReturn,
} from "@solyx/core/indicators";
import { BENCHMARK } from "@solyx/core/market";
import type { Market } from "@solyx/core/market";
import { Series } from "@solyx/trading-chart/series";

import { MOVING_AVERAGE_COLORS } from "./chart-palette.ts";
import {
  LOWER_PANE_SCALE,
  LOWER_PANE_STRETCH,
  level,
  lineOptions,
  toLine,
} from "./chart-series.ts";
import { useIndicatorStore } from "./indicator-store.ts";
import { numberFormats } from "./number-formats.ts";
import { PaneLegend } from "./pane-legend.tsx";
import { useDailyBackTo } from "./use-shown-candles.ts";

// Each period takes the colour of the moving average as long: the month, quarter and half-year lines.
const COLORS = [
  MOVING_AVERAGE_COLORS.short[2],
  MOVING_AVERAGE_COLORS.long[0],
  MOVING_AVERAGE_COLORS.long[1],
];

const LINES = RELATIVE_STRENGTH_PERIODS.map((period, index) => ({
  period,
  color: COLORS[index],
  options: lineOptions(COLORS[index]),
}));

// Zero is where the listing kept pace with the index.
const EVEN = [level(0)];

/**
 * How many percentage points a daily listing outran its market's index over each of
 * `RELATIVE_STRENGTH_PERIODS`, in pane `pane`. The index reads back as far as the listing's
 * bars do; nothing is drawn until it loads.
 */
export function RelativeStrengthPane({
  market,
  candles,
  times,
  pane,
}: {
  market: Market;
  candles: Candle[];
  times: UTCTimestamp[];
  pane: number;
}) {
  const { t, i18n } = useTranslation();
  const format = numberFormats(i18n.language).signedIndicator;
  const adjusted = useIndicatorStore((state) => state.adjusted);
  const daily = useDailyBackTo(BENCHMARK[market].symbol, candles[0]?.time);

  const lines = useMemo(() => {
    if (!daily) return null;

    const closes = candles.map((candle) => candle.close);

    // The index stands on the terms the listing's bars do, since a fund standing for one goes ex too.
    const benchmark = alignedCloses(
      candles,
      adjusted ? carriedCandles(daily) : daily
    );

    return LINES.map((line) => {
      const values = relativeReturn(closes, benchmark, line.period);

      return { ...line, values, data: toLine(times, values) };
    });
  }, [daily, adjusted, candles, times]);

  if (!lines) return null;

  return (
    <>
      {lines.map((line, index) => (
        <Series
          key={line.period}
          definition={LineSeries}
          data={line.data}
          options={line.options}
          priceLines={index === 0 ? EVEN : undefined}
          pane={pane}
          paneStretch={index === 0 ? LOWER_PANE_STRETCH : undefined}
          priceScale={index === 0 ? LOWER_PANE_SCALE : undefined}
        />
      ))}
      <PaneLegend
        pane={pane}
        candles={candles}
        title={t("chart.indicators.rs")}
        lines={lines.map(({ period, color, values }) => ({
          label: `RS${period}`,
          color,
          values,
          format,
        }))}
      />
    </>
  );
}
