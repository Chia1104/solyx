import { useMemo } from "react";

import { HistogramSeries, LineSeries } from "lightweight-charts";
import type { UTCTimestamp, WhitespaceData } from "lightweight-charts";
import { useTranslation } from "react-i18next";

import type { Candle } from "@solyx/core/candles";
import { sma, volumeRatio } from "@solyx/core/indicators";
import { Market } from "@solyx/core/market";
import { twLots } from "@solyx/core/rules/tw";
import { Series } from "@solyx/trading-chart/series";

import { LINE_COLORS } from "./chart-palette.ts";
import {
  LOWER_PANE_SCALE,
  LOWER_PANE_STRETCH,
  lineOptions,
  toLine,
} from "./chart-series.ts";
import { numberFormats } from "./number-formats.ts";
import { PaneLegend } from "./pane-legend.tsx";
import type { DirectionColors } from "./price-colors.ts";

const AVERAGE_PERIOD = 20;

// A session of half again its usual volume stands out.
const SURGE = 1.5;

const AVERAGE_OPTIONS = lineOptions(LINE_COLORS.average);

const NO_BARS: WhitespaceData<UTCTimestamp>[] = [];

/** How a market's traders count volume: in lots for a Taiwan listing, and in shares for a US one. */
const counted = (market: Market, shares: number) =>
  market === Market.TW ? twLots(shares) : shares;

/** A chart's volume in pane 1. */
export function VolumePane({
  market,
  candles,
  times,
  direction,
  rest = NO_BARS,
  averaged = false,
}: {
  market: Market;
  candles: Candle[];
  times: UTCTimestamp[];
  direction: DirectionColors;
  /** Empty bars after `candles` that hold the time axis open. */
  rest?: WhitespaceData<UTCTimestamp>[];
  /** Whether its 20-bar average is drawn over it, with the ratio to it. */
  averaged?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const format = numberFormats(i18n.language);

  const { values, bars } = useMemo(() => {
    const volumes = candles.map(({ volume }) => counted(market, volume));

    return {
      values: volumes,
      bars: [
        ...candles.map(({ open, close }, i) => ({
          time: times[i],
          value: volumes[i],
          color: close >= open ? direction.rise.faded : direction.fall.faded,
        })),
        ...rest,
      ],
    };
  }, [market, candles, times, direction, rest]);

  const average = useMemo(() => {
    if (!averaged) return null;

    const line = sma(values, AVERAGE_PERIOD);

    return {
      values: line,
      data: toLine(times, line),
      // Of shares, as the agent reads it, since lots round a thin session's off.
      ratio: volumeRatio(
        candles.map(({ volume }) => volume),
        AVERAGE_PERIOD
      ),
    };
  }, [averaged, candles, values, times]);

  const options = useMemo(
    () => ({
      priceFormat: {
        type: "custom" as const,
        formatter: (value: number) =>
          numberFormats(i18n.language).volume.format(value),
        minMove: 1,
      },
      priceLineVisible: false,
      lastValueVisible: false,
    }),
    [i18n.language]
  );

  return (
    <>
      <Series
        definition={HistogramSeries}
        data={bars}
        options={options}
        pane={1}
        paneStretch={LOWER_PANE_STRETCH}
        priceScale={LOWER_PANE_SCALE}
      />
      {average ? (
        <Series
          definition={LineSeries}
          data={average.data}
          options={AVERAGE_OPTIONS}
          pane={1}
        />
      ) : null}
      <PaneLegend
        pane={1}
        candles={candles}
        title={t(`chart.volume.title.${market}`)}
        lines={[
          { values, format: format.volumeCount },
          ...(average
            ? [
                {
                  label: t("chart.volume.average"),
                  color: LINE_COLORS.average,
                  values: average.values,
                  format: format.volumeCount,
                },
                {
                  label: t("chart.volume.ratio"),
                  values: average.ratio,
                  format: format.indicator,
                  colorOf: (value: number) =>
                    value >= SURGE ? LINE_COLORS.surge : undefined,
                },
              ]
            : []),
        ]}
      />
    </>
  );
}
