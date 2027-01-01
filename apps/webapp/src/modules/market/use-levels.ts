import { useMemo } from "react";

import { LineStyle } from "lightweight-charts";
import type {
  CreatePriceLineOptions,
  SeriesMarker,
  UTCTimestamp,
} from "lightweight-charts";
import { useTranslation } from "react-i18next";

import { ChartIndicator } from "@solyx/api/chart-indicator";
import { Interval, isIntraday } from "@solyx/core/candles";
import type { Candle } from "@solyx/core/candles";
import { MOVING_AVERAGE_PERIODS, sma } from "@solyx/core/indicators";
import {
  LineSide,
  ZoneKind,
  openingRange,
  pointOfControl,
  previousSession,
  priceZones,
  readLine,
  volumeProfile,
  yearRange,
} from "@solyx/core/levels";
import type { Market } from "@solyx/core/market";
import type { PriceBand } from "@solyx/trading-chart/price-bands";

import { usePaletteColors } from "../../app/theme.ts";

import { LINE_COLORS, MOVING_AVERAGE_COLORS, faded } from "./chart-palette.ts";
import { useIndicatorStore } from "./indicator-store.ts";
import { numberFormats } from "./number-formats.ts";
import { useFinishedBars } from "./use-finished-bars.ts";

const [QUARTER_LINE, , YEAR_LINE] = MOVING_AVERAGE_PERIODS.long;

const [QUARTER_COLOR, HALF_YEAR_COLOR, YEAR_COLOR] = MOVING_AVERAGE_COLORS.long;

// The lines whose crosses a daily chart marks.
const CROSSED_LINES = [
  { id: "quarter-line", period: QUARTER_LINE, color: QUARTER_COLOR },
  { id: "year-line", period: YEAR_LINE, color: YEAR_COLOR },
] as const;

// A zone takes the colour of the line it rings; the densest trading takes the profile's.
const ZONE_COLORS: Record<ZoneKind, string> = {
  [ZoneKind.QuarterLine]: QUARTER_COLOR,
  [ZoneKind.HalfYearLine]: HALF_YEAR_COLOR,
  [ZoneKind.Volume]: LINE_COLORS.control,
};

const ZONE_OPACITY = 0.15;

// A zone is where it is now, so it is shaded over the newer half of the bars alone.
const ZONE_WIDTH = 0.5;

// The busiest slice of the profile reaches this share of the pane in from its right edge.
const PROFILE_WIDTH = 0.2;

/**
 * What a chart marks on its bars as the user switched it on. Daily bars mark where closes crossed
 * the quarter and year lines and held, which comes with the long moving averages, the 52-week
 * range, the zones a price tends to turn in and the volume profile; intraday bars mark the session
 * before's high, low and close and the opening range. Every part is `undefined` while it is off,
 * and `notes` are what the legend says of them: a cross that has yet to hold, and each zone's prices.
 */
export function useLevels({
  candles,
  times,
  market,
  interval,
}: {
  candles: Candle[];
  times: UTCTimestamp[];
  market: Market;
  interval: Interval;
}) {
  const { t, i18n } = useTranslation();
  const colors = usePaletteColors();
  const enabled = useIndicatorStore((state) => state.enabled);
  const daily = interval === Interval.OneDay;

  const shown = (indicator: ChartIndicator) =>
    daily && enabled.includes(indicator);

  const showCrosses = shown(ChartIndicator.LongMovingAverage);
  const showRange = shown(ChartIndicator.YearRange);
  const showZones = shown(ChartIndicator.Zones);
  const showProfile = shown(ChartIndicator.VolumeProfile);

  const finished = useFinishedBars(market, candles, showCrosses);

  const readings = useMemo(() => {
    if (!showCrosses) return undefined;

    const closes = finished.map((candle) => candle.close);

    return CROSSED_LINES.map((line) => ({
      ...line,
      ...readLine(closes, sma(closes, line.period)),
    }));
  }, [showCrosses, finished]);

  const markers = useMemo(
    () =>
      readings
        ?.flatMap(({ id, color, crosses }) =>
          crosses.map(({ index, side }): SeriesMarker<UTCTimestamp> => ({
            time: times[index],
            position: side === LineSide.Below ? "aboveBar" : "belowBar",
            // Lightweight Charts' own field; a computed key keeps it apart from the names we choose.
            ["shape"]: side === LineSide.Below ? "arrowDown" : "arrowUp",
            color,
            text: t(`chart.levels.crosses.${id}.${side}`),
          }))
        )
        .toSorted((a, b) => a.time - b.time),
    [readings, times, t]
  );

  const sessionInterval =
    isIntraday(interval) && enabled.includes(ChartIndicator.SessionLevels)
      ? interval
      : null;

  // Read apart from the price lines, which then change only when a price does.
  const prices = useMemo(
    () => ({
      year: showRange ? yearRange(market, candles) : null,
      previous: sessionInterval ? previousSession(market, candles) : null,
      opening: sessionInterval
        ? openingRange(market, sessionInterval, candles)
        : null,
    }),
    [showRange, sessionInterval, market, candles]
  );

  const yearHigh = prices.year?.high;
  const yearLow = prices.year?.low;
  const previousHigh = prices.previous?.high;
  const previousClose = prices.previous?.close;
  const previousLow = prices.previous?.low;
  const openingHigh = prices.opening?.high;
  const openingLow = prices.opening?.low;

  const priceLines = useMemo(() => {
    const lines: CreatePriceLineOptions[] = [];

    const add = (
      price: number | undefined,
      title: string,
      lineStyle: LineStyle
    ) => {
      if (price === undefined) return;

      lines.push({
        price,
        title,
        color: LINE_COLORS.level,
        lineWidth: 1,
        lineStyle,
        axisLabelVisible: true,
      });
    };

    add(yearHigh, t("chart.levels.year-high"), LineStyle.Dashed);
    add(yearLow, t("chart.levels.year-low"), LineStyle.Dashed);
    add(previousHigh, t("chart.levels.previous-high"), LineStyle.Dotted);
    add(previousClose, t("chart.levels.previous-close"), LineStyle.Dotted);
    add(previousLow, t("chart.levels.previous-low"), LineStyle.Dotted);
    add(openingHigh, t("chart.levels.opening-high"), LineStyle.LargeDashed);
    add(openingLow, t("chart.levels.opening-low"), LineStyle.LargeDashed);

    return lines.length === 0 ? undefined : lines;
  }, [
    yearHigh,
    yearLow,
    previousHigh,
    previousClose,
    previousLow,
    openingHigh,
    openingLow,
    t,
  ]);

  const ranges = useMemo(() => {
    if (!showZones && !showProfile) return undefined;

    const profile = showProfile ? volumeProfile(candles) : [];

    return {
      profile,
      control: pointOfControl(profile),
      zones: showZones ? priceZones(candles) : [],
    };
  }, [showZones, showProfile, candles]);

  const bands = useMemo(() => {
    if (!ranges) return undefined;

    const { profile, control, zones } = ranges;
    const busiest = control?.volume ?? 0;

    return [
      ...profile
        .filter((slice) => slice.volume > 0)
        .map((slice): PriceBand => ({
          low: slice.low,
          high: slice.high,
          width: (PROFILE_WIDTH * slice.volume) / busiest,
          color:
            slice === control
              ? faded(LINE_COLORS.control, 0.5)
              : faded(colors.muted, 0.25),
        })),
      ...zones.map((zone): PriceBand => ({
        low: zone.low,
        high: zone.high,
        width: ZONE_WIDTH,
        color: faded(ZONE_COLORS[zone.kind], ZONE_OPACITY),
      })),
    ];
  }, [ranges, colors.muted]);

  const format = numberFormats(i18n.language).indicator;

  // Told in the legend, since over the bars their names would run into the bars and each other.
  const notes = [
    ...(readings ?? []).flatMap(({ id, color, run }) =>
      run && !run.held
        ? [
            {
              id,
              color,
              text: t(`chart.levels.crossing.${id}.${run.side}`, {
                closes: run.closes,
              }),
            },
          ]
        : []
    ),
    ...(ranges?.zones ?? []).map(({ kind, role, low, high }) => ({
      id: `${kind}-${role}`,
      color: ZONE_COLORS[kind],
      text: t(`chart.levels.zones.${role}`, {
        zone: t(`chart.levels.zone-names.${kind}`),
        low: format.format(low),
        high: format.format(high),
      }),
    })),
    ...(ranges?.control
      ? [
          {
            id: "control",
            color: LINE_COLORS.control,
            text: t("chart.levels.control", {
              low: format.format(ranges.control.low),
              high: format.format(ranges.control.high),
            }),
          },
        ]
      : []),
  ];

  return { markers, notes, priceLines, bands };
}
