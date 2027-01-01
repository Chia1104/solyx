import { useMemo } from "react";

import { HistogramSeries, LineSeries } from "lightweight-charts";
import type {
  HistogramSeriesPartialOptions,
  LineSeriesPartialOptions,
  UTCTimestamp,
} from "lightweight-charts";
import { useTranslation } from "react-i18next";

import type { Candle } from "@solyx/core/candles";
import { bollinger, kd, macd, rsi } from "@solyx/core/indicators";
import { Series } from "@solyx/trading-chart/series";

import { LINE_COLORS } from "./chart-palette.ts";
import {
  LOWER_PANE_SCALE,
  LOWER_PANE_STRETCH,
  level,
  lineOptions,
  toHistogram,
  toLine,
} from "./chart-series.ts";
import { numberFormats } from "./number-formats.ts";
import { PaneLegend } from "./pane-legend.tsx";
import type { DirectionColors } from "./price-colors.ts";

const BOLLINGER_OPTIONS = lineOptions(LINE_COLORS.bollinger);

const FAST_OPTIONS = lineOptions(LINE_COLORS.fast);

const SLOW_OPTIONS = lineOptions(LINE_COLORS.slow);

// As Taiwan's platforms name them, each with the periods it is worked out over.
const MACD_TITLE = "MACD 12 26 9";

const RSI_TITLE = "RSI 14";

const KD_TITLE = "KD 9 3 3";

const HISTOGRAM_OPTIONS: HistogramSeriesPartialOptions = {
  priceLineVisible: false,
  lastValueVisible: false,
};

// RSI and KD are bounded, so their panes show exactly 0 to 100.
function boundedLineOptions(color: string): LineSeriesPartialOptions {
  return {
    ...lineOptions(color),
    autoscaleInfoProvider: () => ({
      priceRange: { minValue: 0, maxValue: 100 },
    }),
  };
}

const RSI_OPTIONS = boundedLineOptions(LINE_COLORS.oscillator);

const K_OPTIONS = boundedLineOptions(LINE_COLORS.fast);

const D_OPTIONS = boundedLineOptions(LINE_COLORS.slow);

const RSI_LEVELS = [level(30), level(70)];

const KD_LEVELS = [level(20), level(80)];

export function BollingerBands({
  times,
  closes,
}: {
  times: UTCTimestamp[];
  closes: number[];
}) {
  const bands = useMemo(() => {
    const { upper, middle, lower } = bollinger(closes);

    return {
      upper: toLine(times, upper),
      middle: toLine(times, middle),
      lower: toLine(times, lower),
    };
  }, [times, closes]);

  return Object.entries(bands).map(([band, data]) => (
    <Series
      key={band}
      definition={LineSeries}
      data={data}
      options={BOLLINGER_OPTIONS}
    />
  ));
}

export function MacdPane({
  times,
  candles,
  closes,
  direction,
  pane,
}: {
  times: UTCTimestamp[];
  candles: Candle[];
  closes: number[];
  direction: DirectionColors;
  pane: number;
}) {
  const format = numberFormats(useTranslation().i18n.language).indicator;

  const lines = useMemo(() => {
    const result = macd(closes);

    return {
      values: result,
      histogram: toHistogram(
        times,
        result.histogram,
        direction.rise.faded,
        direction.fall.faded
      ),
      macd: toLine(times, result.macd),
      signal: toLine(times, result.signal),
    };
  }, [times, closes, direction]);

  return (
    <>
      <Series
        definition={HistogramSeries}
        data={lines.histogram}
        options={HISTOGRAM_OPTIONS}
        pane={pane}
        paneStretch={LOWER_PANE_STRETCH}
        priceScale={LOWER_PANE_SCALE}
      />
      <Series
        definition={LineSeries}
        data={lines.macd}
        options={FAST_OPTIONS}
        pane={pane}
      />
      <Series
        definition={LineSeries}
        data={lines.signal}
        options={SLOW_OPTIONS}
        pane={pane}
      />
      <PaneLegend
        pane={pane}
        candles={candles}
        title={MACD_TITLE}
        lines={[
          {
            label: "DIF",
            color: LINE_COLORS.fast,
            values: lines.values.macd,
            format,
          },
          {
            label: "MACD",
            color: LINE_COLORS.slow,
            values: lines.values.signal,
            format,
          },
          { label: "OSC", values: lines.values.histogram, format },
        ]}
      />
    </>
  );
}

export function RsiPane({
  times,
  candles,
  closes,
  pane,
}: {
  times: UTCTimestamp[];
  candles: Candle[];
  closes: number[];
  pane: number;
}) {
  const format = numberFormats(useTranslation().i18n.language).indicator;

  const { values, data } = useMemo(() => {
    const line = rsi(closes);

    return { values: line, data: toLine(times, line) };
  }, [times, closes]);

  return (
    <>
      <Series
        definition={LineSeries}
        data={data}
        options={RSI_OPTIONS}
        priceLines={RSI_LEVELS}
        pane={pane}
        paneStretch={LOWER_PANE_STRETCH}
        priceScale={LOWER_PANE_SCALE}
      />
      <PaneLegend
        pane={pane}
        candles={candles}
        title={RSI_TITLE}
        lines={[{ color: LINE_COLORS.oscillator, values, format }]}
      />
    </>
  );
}

export function KdPane({
  times,
  candles,
  pane,
}: {
  times: UTCTimestamp[];
  candles: Candle[];
  pane: number;
}) {
  const format = numberFormats(useTranslation().i18n.language).indicator;

  const lines = useMemo(() => {
    const values = kd(candles);

    return {
      values,
      k: toLine(times, values.k),
      d: toLine(times, values.d),
    };
  }, [times, candles]);

  return (
    <>
      <Series
        definition={LineSeries}
        data={lines.k}
        options={K_OPTIONS}
        priceLines={KD_LEVELS}
        pane={pane}
        paneStretch={LOWER_PANE_STRETCH}
        priceScale={LOWER_PANE_SCALE}
      />
      <Series
        definition={LineSeries}
        data={lines.d}
        options={D_OPTIONS}
        pane={pane}
      />
      <PaneLegend
        pane={pane}
        candles={candles}
        title={KD_TITLE}
        lines={[
          {
            label: "K",
            color: LINE_COLORS.fast,
            values: lines.values.k,
            format,
          },
          {
            label: "D",
            color: LINE_COLORS.slow,
            values: lines.values.d,
            format,
          },
        ]}
      />
    </>
  );
}
