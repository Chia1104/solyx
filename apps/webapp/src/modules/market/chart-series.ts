import { ColorType, CrosshairMode, LineStyle } from "lightweight-charts";
import type {
  ChartOptions,
  CreatePriceLineOptions,
  DeepPartial,
  HistogramData,
  LineData,
  LineSeriesPartialOptions,
  PriceScaleOptions,
  UTCTimestamp,
  WhitespaceData,
} from "lightweight-charts";

import type { PaletteColors } from "@solyx/api/palette";
import type { IndicatorLine } from "@solyx/core/indicators";

import { LINE_COLORS } from "./chart-palette.ts";

export const PRICE_PANE_STRETCH = 3;

export const LOWER_PANE_STRETCH = 1;

/** Leaves a lower pane's top clear for its legend. */
export const LOWER_PANE_SCALE: DeepPartial<PriceScaleOptions> = {
  scaleMargins: { top: 0.25, bottom: 0.05 },
};

/** Thin lines without price labels, so overlays do not crowd the price scale. */
export function lineOptions(color: string): LineSeriesPartialOptions {
  return {
    color,
    lineWidth: 1,
    priceLineVisible: false,
    lastValueVisible: false,
    crosshairMarkerVisible: false,
  };
}

// Drawn as heavy as the long averages: it is the session's trend, as they are the market's.
export const VWAP_OPTIONS = {
  ...lineOptions(LINE_COLORS.vwap),
  lineWidth: 2 as const,
};

/** The palette's ground, grid and labels, which every chart lays its series on. */
export const chartTheme = (colors: PaletteColors) =>
  ({
    layout: {
      background: { type: ColorType.Solid, color: "transparent" },
      textColor: colors.muted,
      panes: { separatorColor: colors.separator },
    },
    grid: {
      vertLines: { color: colors.separator },
      horzLines: { color: colors.separator },
    },
    crosshair: { mode: CrosshairMode.Normal },
    rightPriceScale: { borderVisible: false },
  }) satisfies DeepPartial<ChartOptions>;

/** A dashed reference level, such as RSI's 70. */
export function level(price: number): CreatePriceLineOptions {
  return {
    price,
    color: LINE_COLORS.level,
    lineWidth: 1,
    lineStyle: LineStyle.Dashed,
    axisLabelVisible: false,
  };
}

/** Warm-up values become whitespace, so every line keeps the candles' time axis. */
export function toLine(
  times: UTCTimestamp[],
  line: IndicatorLine
): (LineData | WhitespaceData)[] {
  return times.map((time, i) => {
    const value = line[i];

    return value === null ? { time } : { time, value };
  });
}

export function toHistogram(
  times: UTCTimestamp[],
  line: IndicatorLine,
  rise: string,
  fall: string
): (HistogramData | WhitespaceData)[] {
  return times.map((time, i) => {
    const value = line[i];

    return value === null
      ? { time }
      : { time, value, color: value >= 0 ? rise : fall };
  });
}
