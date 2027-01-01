import { useMemo } from "react";
import type { ReactNode } from "react";

import { CandlestickSeries, LineSeries } from "lightweight-charts";
import type {
  CandlestickSeriesPartialOptions,
  ChartOptions,
  DeepPartial,
} from "lightweight-charts";
import { useTranslation } from "react-i18next";

import {
  ChartIndicator,
  DAILY_INDICATORS,
  INDICATOR_GROUPS,
  IndicatorGroup,
} from "@solyx/api/chart-indicator";
import { Interval, isIntraday } from "@solyx/core/candles";
import type { Candle } from "@solyx/core/candles";
import { MARKET_TIME_ZONE } from "@solyx/core/market";
import type { Market } from "@solyx/core/market";
import { Chart } from "@solyx/trading-chart/chart";
import { Series } from "@solyx/trading-chart/series";
import {
  exchangeTimeFormat,
  utcTimestamp,
} from "@solyx/trading-chart/time-format";

import { usePaletteColors } from "../../app/theme.ts";

import { ChartLegend } from "./chart-legend.tsx";
import { PRICE_PANE_STRETCH, chartTheme } from "./chart-series.ts";
import { KdPane, MacdPane, RsiPane } from "./indicator-panes.tsx";
import { useIndicatorStore } from "./indicator-store.ts";
import { useDirectionColors } from "./price-colors.ts";
import { RelativeStrengthPane } from "./relative-strength-pane.tsx";
import { useLevels } from "./use-levels.ts";
import { useOverlayLines } from "./use-overlay-lines.ts";
import { VolumePane } from "./volume-pane.tsx";

// Indicators drawn apart from price each get a pane below volume, in this order.
const PANE_INDICATORS = INDICATOR_GROUPS[IndicatorGroup.Panes];

// Older bars are asked for once this few are left to the left of the view.
const NEAR_OLDEST_BARS = 20;

/** A listing's candles and volume with the indicators the user switched on. */
export function PriceChart({
  candles,
  market,
  interval,
  onNearOldest,
  children,
  panes,
}: {
  candles: Candle[];
  market: Market;
  interval: Interval;
  /** Called as the view nears the oldest bar, to load older ones. */
  onNearOldest?: () => void;
  /** What else is drawn on the price pane, over the candles. */
  children?: ReactNode;
  /** Panes drawn below the indicators', from `firstPane` on without gaps. */
  panes?: (firstPane: number) => ReactNode;
}) {
  const { i18n } = useTranslation();
  const colors = usePaletteColors();
  const enabled = useIndicatorStore((state) => state.enabled);
  const direction = useDirectionColors(market);

  const options = useMemo<DeepPartial<ChartOptions>>(() => {
    const time = exchangeTimeFormat(
      MARKET_TIME_ZONE[market],
      i18n.language,
      isIntraday(interval)
    );

    return {
      ...chartTheme(colors),
      timeScale: {
        borderVisible: false,
        timeVisible: isIntraday(interval),
        tickMarkFormatter: time.tickMarkFormatter,
      },
      localization: {
        locale: i18n.language,
        timeFormatter: time.timeFormatter,
      },
    };
  }, [colors, market, interval, i18n.language]);

  const candleOptions = useMemo<CandlestickSeriesPartialOptions>(
    () => ({
      upColor: direction.rise.solid,
      downColor: direction.fall.solid,
      wickUpColor: direction.rise.solid,
      wickDownColor: direction.fall.solid,
      borderVisible: false,
    }),
    [direction]
  );

  const times = useMemo(
    () => candles.map((candle) => utcTimestamp(candle.time)),
    [candles]
  );

  const closes = useMemo(
    () => candles.map((candle) => candle.close),
    [candles]
  );

  const bars = useMemo(
    () =>
      candles.map(({ open, high, low, close }, i) => ({
        time: times[i],
        open,
        high,
        low,
        close,
      })),
    [candles, times]
  );

  const daily = interval === Interval.OneDay;

  const levels = useLevels({ candles, times, market, interval });

  const lines = useOverlayLines({ candles, times, closes, market, interval });

  // Volume takes pane 1; enabled pane indicators follow it without gaps.
  const oscillators = PANE_INDICATORS.filter(
    (indicator) =>
      enabled.includes(indicator) &&
      (daily || !DAILY_INDICATORS.includes(indicator))
  );

  const paneOf = (indicator: ChartIndicator) =>
    2 + oscillators.indexOf(indicator);

  return (
    <Chart
      options={options}
      className="size-full"
      onVisibleLogicalRangeChange={(range) => {
        if (range && range.from < NEAR_OLDEST_BARS) onNearOldest?.();
      }}>
      <Series
        definition={CandlestickSeries}
        data={bars}
        options={candleOptions}
        priceLines={levels.priceLines}
        markers={levels.markers}
        bands={levels.bands}
        paneStretch={PRICE_PANE_STRETCH}
      />
      {lines.map((line) => (
        <Series
          key={line.id}
          definition={LineSeries}
          data={line.data}
          options={line.options}
        />
      ))}
      {children}
      <VolumePane
        averaged
        market={market}
        candles={candles}
        times={times}
        direction={direction}
      />
      {oscillators.includes(ChartIndicator.Macd) ? (
        <MacdPane
          times={times}
          candles={candles}
          closes={closes}
          direction={direction}
          pane={paneOf(ChartIndicator.Macd)}
        />
      ) : null}
      {oscillators.includes(ChartIndicator.Rsi) ? (
        <RsiPane
          times={times}
          candles={candles}
          closes={closes}
          pane={paneOf(ChartIndicator.Rsi)}
        />
      ) : null}
      {oscillators.includes(ChartIndicator.Kd) ? (
        <KdPane
          times={times}
          candles={candles}
          pane={paneOf(ChartIndicator.Kd)}
        />
      ) : null}
      {oscillators.includes(ChartIndicator.RelativeStrength) ? (
        <RelativeStrengthPane
          market={market}
          candles={candles}
          times={times}
          pane={paneOf(ChartIndicator.RelativeStrength)}
        />
      ) : null}
      {panes?.(2 + oscillators.length)}
      <ChartLegend
        candles={candles}
        notes={levels.notes}
        lines={lines.flatMap(({ label, color, values }) =>
          label === null ? [] : [{ label, color, values }]
        )}
      />
    </Chart>
  );
}
