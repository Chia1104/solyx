import { useMemo } from "react";

import type { LineWidth, UTCTimestamp } from "lightweight-charts";
import { useTranslation } from "react-i18next";

import { ChartIndicator } from "@solyx/api/chart-indicator";
import { candleDate, isIntraday } from "@solyx/core/candles";
import type { Candle, Interval } from "@solyx/core/candles";
import {
  MOVING_AVERAGE_PERIODS,
  bollinger,
  sma,
  vwap,
} from "@solyx/core/indicators";
import type { Market } from "@solyx/core/market";

import { LINE_COLORS, MOVING_AVERAGE_COLORS } from "./chart-palette.ts";
import { VWAP_OPTIONS, lineOptions, toLine } from "./chart-series.ts";
import { useIndicatorStore } from "./indicator-store.ts";

const averages = (
  periods: readonly number[],
  colors: readonly string[],
  lineWidth: LineWidth
) =>
  periods.map((period, index) => ({
    period,
    color: colors[index],
    options: { ...lineOptions(colors[index]), lineWidth },
  }));

// The long lines are drawn heavier, since they carry the trend the short ones move about.
const MOVING_AVERAGES = {
  short: averages(MOVING_AVERAGE_PERIODS.short, MOVING_AVERAGE_COLORS.short, 1),
  long: averages(MOVING_AVERAGE_PERIODS.long, MOVING_AVERAGE_COLORS.long, 2),
};

const BOLLINGER_OPTIONS = lineOptions(LINE_COLORS.bollinger);

/** Each session's average price so far, with the jump from one session's to the next's undrawn. */
function vwapLine(market: Market, candles: Candle[], times: UTCTimestamp[]) {
  const values = vwap(market, candles);
  const dates = candles.map((candle) => candleDate(market, candle.time));

  // A point's colour paints the segment after it.
  const data = toLine(times, values).map((point, i) =>
    "value" in point && i < dates.length - 1 && dates[i + 1] !== dates[i]
      ? { ...point, color: "transparent" }
      : point
  );

  return {
    id: "vwap",
    label: "VWAP",
    color: LINE_COLORS.vwap,
    options: VWAP_OPTIONS,
    values,
    data,
  };
}

/**
 * The lines drawn over a chart's candles as the user switched them on, each with its values for
 * the legend: the moving averages, the session's average price and the Bollinger Bands. The bands'
 * middle has no `label`, and is left out beside the 20-bar average, which is the same line.
 */
export function useOverlayLines({
  candles,
  times,
  closes,
  market,
  interval,
}: {
  candles: Candle[];
  times: UTCTimestamp[];
  closes: number[];
  market: Market;
  interval: Interval;
}) {
  const { t } = useTranslation();
  const enabled = useIndicatorStore((state) => state.enabled);

  const showShort = enabled.includes(ChartIndicator.MovingAverage);
  const showLong = enabled.includes(ChartIndicator.LongMovingAverage);
  const showBands = enabled.includes(ChartIndicator.Bollinger);

  const showVwap =
    isIntraday(interval) && enabled.includes(ChartIndicator.Vwap);

  const movingAverages = useMemo(
    () =>
      [
        ...(showShort ? MOVING_AVERAGES.short : []),
        ...(showLong ? MOVING_AVERAGES.long : []),
      ].flatMap(({ period, color, options }) => {
        const values = sma(closes, period);
        const label = `MA${period}`;

        // Too few bars for the line, as a young listing's or a US one's weeks are for the longest.
        return values.at(-1) === null
          ? []
          : [
              {
                id: label,
                label,
                color,
                options,
                values,
                data: toLine(times, values),
              },
            ];
      }),
    [showShort, showLong, closes, times]
  );

  const average = useMemo(
    () => (showVwap ? [vwapLine(market, candles, times)] : []),
    [showVwap, market, candles, times]
  );

  const bands = useMemo(() => {
    if (!showBands) return [];

    const { upper, middle, lower } = bollinger(closes);

    return [
      { id: "upper", label: t("chart.legend.band-upper"), values: upper },
      ...(showShort ? [] : [{ id: "middle", label: null, values: middle }]),
      { id: "lower", label: t("chart.legend.band-lower"), values: lower },
    ].map((band) => ({
      ...band,
      color: LINE_COLORS.bollinger,
      options: BOLLINGER_OPTIONS,
      data: toLine(times, band.values),
    }));
  }, [showBands, showShort, closes, times, t]);

  return [...movingAverages, ...average, ...bands];
}
