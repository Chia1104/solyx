import * as z from "zod";

import { Interval, isIntraday } from "@solyx/core/candles";
import { Market } from "@solyx/core/market";

export const ChartIndicator = {
  MovingAverage: "ma",
  LongMovingAverage: "ma-long",
  Bollinger: "boll",
  Vwap: "vwap",
  Macd: "macd",
  Rsi: "rsi",
  Kd: "kd",
  RelativeStrength: "rs",
  YearRange: "year-range",
  Zones: "zones",
  VolumeProfile: "volume-profile",
  SessionLevels: "session-levels",
  ForeignFlow: "foreign-flow",
  TrustFlow: "trust-flow",
  DealerFlow: "dealer-flow",
  Margin: "margin",
  Short: "short",
  ForeignHolding: "foreign-holding",
} as const;

export type ChartIndicator =
  (typeof ChartIndicator)[keyof typeof ChartIndicator];

export const chartIndicatorSchema = z.enum(ChartIndicator);

/** Drawn from who traded a listing, which only Taiwan's exchanges report. */
export const FLOW_INDICATORS = [
  ChartIndicator.ForeignFlow,
  ChartIndicator.TrustFlow,
  ChartIndicator.DealerFlow,
  ChartIndicator.Margin,
  ChartIndicator.Short,
  ChartIndicator.ForeignHolding,
] satisfies ChartIndicator[];

/** Drawn from sessions, which only daily bars count one by one. */
export const DAILY_INDICATORS: readonly ChartIndicator[] = [
  ChartIndicator.RelativeStrength,
  ChartIndicator.YearRange,
  ChartIndicator.Zones,
  ChartIndicator.VolumeProfile,
];

/** Drawn session by session, which needs bars shorter than one. */
export const INTRADAY_INDICATORS: readonly ChartIndicator[] = [
  ChartIndicator.Vwap,
  ChartIndicator.SessionLevels,
];

/** What the indicators fall into where the user picks them, in order. */
export const IndicatorGroup = {
  Averages: "averages",
  Session: "session",
  Levels: "levels",
  Panes: "panes",
  Flows: "flows",
} as const;

export type IndicatorGroup =
  (typeof IndicatorGroup)[keyof typeof IndicatorGroup];

export const INDICATOR_GROUPS: Record<
  IndicatorGroup,
  readonly ChartIndicator[]
> = {
  [IndicatorGroup.Averages]: [
    ChartIndicator.MovingAverage,
    ChartIndicator.LongMovingAverage,
    ChartIndicator.Bollinger,
  ],
  [IndicatorGroup.Session]: INTRADAY_INDICATORS,
  [IndicatorGroup.Levels]: [
    ChartIndicator.YearRange,
    ChartIndicator.Zones,
    ChartIndicator.VolumeProfile,
  ],
  [IndicatorGroup.Panes]: [
    ChartIndicator.Macd,
    ChartIndicator.Rsi,
    ChartIndicator.Kd,
    ChartIndicator.RelativeStrength,
  ],
  [IndicatorGroup.Flows]: FLOW_INDICATORS,
};

/** The indicators a chart of `market` on bars of `interval` can draw. */
export function offeredIndicators(
  market: Market,
  interval: Interval
): ChartIndicator[] {
  return Object.values(ChartIndicator).filter(
    (indicator) =>
      (market === Market.TW ||
        !FLOW_INDICATORS.some((flow) => flow === indicator)) &&
      (interval === Interval.OneDay || !DAILY_INDICATORS.includes(indicator)) &&
      (isIntraday(interval) || !INTRADAY_INDICATORS.includes(indicator))
  );
}
