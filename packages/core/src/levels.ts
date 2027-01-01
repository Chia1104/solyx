import { maxBy, meanBy, sumBy } from "es-toolkit";

import { shiftDate } from "@solyx/utils/date";

import { barSeconds, candleDate } from "./candles.ts";
import type { Candle, IntradayInterval } from "./candles.ts";
import { MOVING_AVERAGE_PERIODS, sma } from "./indicators.ts";
import type { IndicatorLine } from "./indicators.ts";
import { exchangeMidnight } from "./market.ts";
import type { Market } from "./market.ts";
import { regularHours } from "./session.ts";

const [QUARTER_LINE, HALF_YEAR_LINE] = MOVING_AVERAGE_PERIODS.long;

// Shares of a line's value a zone reaches either side of it.
const QUARTER_LINE_REACH = 0.02;

const HALF_YEAR_LINE_REACH = 0.03;

/** Sessions a volume profile reads, about half a year. */
export const PROFILE_SESSIONS = 120;

const PROFILE_BINS = 30;

// A slice beside the densest one joins its zone while it holds this share of the densest's volume.
const DENSE_SHARE = 0.6;

const OPENING_RANGE_SECONDS = 30 * 60;

export interface PriceRange {
  low: number;
  high: number;
}

const rangeOf = (bars: readonly Candle[]): PriceRange => ({
  low: Math.min(...bars.map((bar) => bar.low)),
  high: Math.max(...bars.map((bar) => bar.high)),
});

/** What a zone is drawn from. */
export const ZoneKind = {
  QuarterLine: "quarter-line",
  HalfYearLine: "half-year-line",
  Volume: "volume",
} as const;

export type ZoneKind = (typeof ZoneKind)[keyof typeof ZoneKind];

/** What a zone is to the last close. */
export const ZoneRole = {
  /** Under the close, where a fall tends to find buyers. */
  Support: "support",
  /** Over the close, where a rise tends to meet sellers. */
  Resistance: "resistance",
  /** The close is inside it. */
  Tested: "tested",
} as const;

export type ZoneRole = (typeof ZoneRole)[keyof typeof ZoneRole];

export interface Zone extends PriceRange {
  kind: ZoneKind;
  role: ZoneRole;
}

export interface VolumeSlice extends PriceRange {
  /** Shares traded within the slice's prices. */
  volume: number;
}

const YEAR_DAYS = 52 * 7;

/** The highest high and lowest low of the 52 weeks to the newest daily bar, by the calendar; `null` without bars. */
export function yearRange(
  market: Market,
  daily: readonly Candle[]
): PriceRange | null {
  const last = daily.at(-1);

  if (!last) return null;

  const from = exchangeMidnight(
    market,
    shiftDate(candleDate(market, last.time), -YEAR_DAYS)
  );

  return rangeOf(daily.filter((bar) => bar.time >= from));
}

/**
 * Shares traded at each price over the last `PROFILE_SESSIONS` daily bars, in equal slices from
 * their lowest low to their highest high, lowest first. Each bar's volume is spread over its
 * range in proportion to how much of it each slice covers, and a bar that traded at one price
 * puts it all in the slice holding that price.
 */
export function volumeProfile(daily: readonly Candle[]): VolumeSlice[] {
  const bars = daily.slice(-PROFILE_SESSIONS);

  if (bars.length === 0) return [];

  const { low, high } = rangeOf(bars);

  if (high === low) {
    return [{ low, high, volume: sumBy(bars, (bar) => bar.volume) }];
  }

  const size = (high - low) / PROFILE_BINS;
  const volumes: number[] = Array.from({ length: PROFILE_BINS }, () => 0);

  const sliceOf = (price: number) =>
    Math.min(PROFILE_BINS - 1, Math.floor((price - low) / size));

  for (const bar of bars) {
    if (bar.high === bar.low) {
      volumes[sliceOf(bar.low)] += bar.volume;
      continue;
    }

    for (let i = sliceOf(bar.low); i <= sliceOf(bar.high); i++) {
      const covered =
        Math.min(bar.high, low + (i + 1) * size) -
        Math.max(bar.low, low + i * size);

      volumes[i] += (bar.volume * Math.max(covered, 0)) / (bar.high - bar.low);
    }
  }

  return volumes.map((volume, i) => ({
    low: low + i * size,
    high: i === PROFILE_BINS - 1 ? high : low + (i + 1) * size,
    volume,
  }));
}

/** The slice where the most shares traded, the profile's point of control. */
export function pointOfControl(
  profile: readonly VolumeSlice[]
): VolumeSlice | undefined {
  return maxBy(profile, (slice) => slice.volume);
}

/**
 * The run of `slices`, one side of the close, around the densest of them while each holds at least
 * `DENSE_SHARE` of its volume; `null` where even that one traded less than the profile's `usual`
 * slice, as the few just under a high do.
 */
function denseRange(
  slices: readonly VolumeSlice[],
  usual: number
): PriceRange | null {
  const densest = pointOfControl(slices);

  if (!densest || densest.volume === 0 || densest.volume < usual) return null;

  const floor = densest.volume * DENSE_SHARE;
  let first = slices.indexOf(densest);
  let last = first;

  while (first > 0 && slices[first - 1].volume >= floor) first--;

  while (last < slices.length - 1 && slices[last + 1].volume >= floor) last++;

  return { low: slices[first].low, high: slices[last].high };
}

function roleOf({ low, high }: PriceRange, close: number): ZoneRole {
  if (high < close) return ZoneRole.Support;

  return low > close ? ZoneRole.Resistance : ZoneRole.Tested;
}

/**
 * Where a price tends to turn, highest first, from daily bars: within 2% of the quarter line and
 * 3% of the half-year line, and the densest trading of the volume profile under the last close
 * and
 * over it, each only where more than usual traded.
 */
export function priceZones(daily: readonly Candle[]): Zone[] {
  const last = daily.at(-1);

  if (!last) return [];

  const closes = daily.map((candle) => candle.close);
  const zones: Zone[] = [];

  const around = (kind: ZoneKind, period: number, reach: number) => {
    const line = sma(closes, period).at(-1);

    if (line === null || line === undefined) return;

    const zone = { low: line * (1 - reach), high: line * (1 + reach) };

    zones.push({ kind, role: roleOf(zone, last.close), ...zone });
  };

  around(ZoneKind.QuarterLine, QUARTER_LINE, QUARTER_LINE_REACH);
  around(ZoneKind.HalfYearLine, HALF_YEAR_LINE, HALF_YEAR_LINE_REACH);

  const profile = volumeProfile(daily);
  const usual = meanBy(profile, ({ volume }) => volume);

  const under = denseRange(
    profile.filter(({ high }) => high <= last.close),
    usual
  );

  const over = denseRange(
    profile.filter(({ low }) => low >= last.close),
    usual
  );

  if (under) {
    zones.push({ kind: ZoneKind.Volume, role: ZoneRole.Support, ...under });
  }

  if (over) {
    zones.push({ kind: ZoneKind.Volume, role: ZoneRole.Resistance, ...over });
  }

  return zones.toSorted((a, b) => b.high - a.high);
}

/** Which side of a line a close is on; one on the line counts as above it. */
export const LineSide = {
  Above: "above",
  Below: "below",
} as const;

export type LineSide = (typeof LineSide)[keyof typeof LineSide];

/** Closes in a row past a line before they count as having crossed it, as Taiwan's traders wait three sessions. */
export const HELD_CLOSES = 3;

export interface LineCross {
  /** The bar whose close crossed, known to have only once the closes after it held. */
  index: number;
  side: LineSide;
}

export interface LineReading {
  crosses: LineCross[];
  /** The closes in a row on one side that the last one ends; `null` before the line starts. */
  run: {
    side: LineSide;
    closes: number;
    /** Whether that side has held, rather than being a cross that still may not. */
    held: boolean;
  } | null;
}

/**
 * Where `closes` crossed `line` and stayed past it for `HELD_CLOSES`, so a price moving about a
 * line crosses it once rather than on every close, and where the last close stands.
 */
export function readLine(
  closes: readonly number[],
  line: IndicatorLine
): LineReading {
  const crosses: LineCross[] = [];
  let held: LineSide | null = null;
  let last: LineSide | null = null;
  let run = 0;

  for (let index = 0; index < closes.length; index++) {
    const value = line[index];

    if (value === null) continue;

    const side = closes[index] >= value ? LineSide.Above : LineSide.Below;

    run = side === last ? run + 1 : 1;
    last = side;

    // The side the line starts on was crossed to from nowhere.
    held ??= side;

    if (side !== held && run === HELD_CLOSES) {
      crosses.push({ index: index - HELD_CLOSES + 1, side });
      held = side;
    }
  }

  return {
    crosses,
    run: last && { side: last, closes: run, held: last === held },
  };
}

export interface SessionRange extends PriceRange {
  close: number;
}

/** The index of the first of `bars` in the session of the bar at `index`. */
function sessionStart(
  market: Market,
  bars: readonly Candle[],
  index: number
): number {
  const date = candleDate(market, bars[index].time);
  let start = index;

  while (start > 0 && candleDate(market, bars[start - 1].time) === date) {
    start--;
  }

  return start;
}

/**
 * The high, low and close of the session before the newest in intraday bars; `null` when the
 * bars hold only one session.
 */
export function previousSession(
  market: Market,
  bars: readonly Candle[]
): SessionRange | null {
  if (bars.length === 0) return null;

  const end = sessionStart(market, bars, bars.length - 1) - 1;

  if (end < 0) return null;

  const session = bars.slice(sessionStart(market, bars, end), end + 1);

  return { ...rangeOf(session), close: bars[end].close };
}

/**
 * The high and low of the newest session's first half hour of regular trading, from bars of
 * `interval`; `null` on bars longer than that half hour, and until the session trades past it.
 */
export function openingRange(
  market: Market,
  interval: IntradayInterval,
  bars: readonly Candle[]
): PriceRange | null {
  const last = bars.at(-1);

  if (!last || barSeconds(interval) > OPENING_RANGE_SECONDS) return null;

  const { open } = regularHours(market, candleDate(market, last.time));
  const end = open + OPENING_RANGE_SECONDS;

  if (last.time < end) return null;

  const opening = bars.filter((bar) => bar.time >= open && bar.time < end);

  return opening.length === 0 ? null : rangeOf(opening);
}
