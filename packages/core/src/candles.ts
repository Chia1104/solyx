import { groupBy, sumBy } from "es-toolkit";
import * as z from "zod";

import { DAY_MS, shiftDate } from "@solyx/utils/date";

import {
  exchangeClock,
  exchangeDate,
  exchangeMidnight,
  exchangeTime,
} from "./market.ts";
import type { Market } from "./market.ts";

export const Interval = {
  OneMinute: "1m",
  FiveMinutes: "5m",
  FifteenMinutes: "15m",
  ThirtyMinutes: "30m",
  OneHour: "1h",
  OneDay: "1d",
  OneWeek: "1w",
  OneMonth: "1mo",
} as const;

export type Interval = (typeof Interval)[keyof typeof Interval];

export const intervalSchema = z.enum(Interval);

/**
 * Calendar days of history to read per interval: enough bars for the slowest indicator to warm up,
 * within Fugle's free-tier rate limit, except on monthly bars, whose longest averages take decades.
 */
const LOOKBACK_DAYS: Record<Interval, number> = {
  [Interval.OneMinute]: 5,
  [Interval.FiveMinutes]: 30,
  [Interval.FifteenMinutes]: 60,
  [Interval.ThirtyMinutes]: 120,
  [Interval.OneHour]: 180,
  [Interval.OneDay]: 2 * 365,
  [Interval.OneWeek]: 7 * 365,
  [Interval.OneMonth]: 10 * 365,
};

/** The exchange-local dates, `YYYY-MM-DD`, of the history charts and the agent read for `interval`. */
export function lookbackRange(market: Market, interval: Interval, at: Date) {
  const to = exchangeDate(market, at);

  return { from: shiftDate(to, -LOOKBACK_DAYS[interval]), to };
}

// Longer than any market's closure, such as Taiwan's Lunar New Year, so an empty page of older
// bars means the source has none.
const OLDER_PAGE_MIN_DAYS = 21;

/**
 * The exchange-local dates of the page of history that ends the day before the session of the
 * bar at `before`, as long as `interval`'s lookback but never shorter than any closure.
 */
export function olderRange(
  market: Market,
  interval: Interval,
  before: Candle["time"]
) {
  const to = shiftDate(candleDate(market, before), -1);
  const days = Math.max(LOOKBACK_DAYS[interval], OLDER_PAGE_MIN_DAYS);

  return { from: shiftDate(to, -days), to };
}

/** Bars shorter than a day. */
export type IntradayInterval = Exclude<
  Interval,
  typeof Interval.OneDay | CalendarInterval
>;

export function isIntraday(interval: Interval): interval is IntradayInterval {
  return interval !== Interval.OneDay && !isCalendarInterval(interval);
}

/** How many years back past its lookback the app reads a listing's daily and longer bars. */
export const HISTORY_YEARS = 10;

/** How many years back it reads shorter bars, of which each year costs a source a request too. */
export const INTRADAY_HISTORY_YEARS = 3;

/** The most years back the app reads a listing's `interval` bars. */
export const historyYears = (interval: Interval) =>
  isIntraday(interval) ? INTRADAY_HISTORY_YEARS : HISTORY_YEARS;

/** The exchange-local day `years` before the one `at` falls on, `YYYY-MM-DD`. */
export const yearsBefore = (market: Market, years: number, at: Date) =>
  Temporal.PlainDate.from(exchangeDate(market, at))
    .subtract({ years })
    .toString();

export interface Candle {
  /** Bar open time in UTC seconds; daily and longer bars open at midnight exchange time. */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  /** Shares traded. */
  volume: number;
  /**
   * The price its session's move counts from, as the exchange set it: the close before, lowered
   * by what the shares went ex of that day, or divided as they split. Only on a daily bar whose
   * source gives it, and those merged from such.
   */
  reference?: number;
}

/** The exchange-local date, `YYYY-MM-DD`, of the session a bar opening at `time` belongs to. */
export function candleDate(market: Market, time: Candle["time"]): string {
  return exchangeDate(market, new Date(time * 1000));
}

/**
 * The session of each bar as `candleDate` reads it, as days counted from 1970-01-01, reading the
 * exchange's offset from UTC again only once a bar passes the change after the one read last.
 */
export function candleDays(
  market: Market,
  bars: readonly Candle[]
): Int32Array {
  const days = new Int32Array(bars.length);

  let offset = 0;
  let from = Infinity;
  let until = -Infinity;

  for (let index = 0; index < bars.length; index++) {
    const at = bars[index].time * 1000;

    if (at < from || at >= until) {
      const clock = exchangeClock(market, new Date(at));

      offset = clock.offsetNanoseconds / 1e6;
      from = at;
      until =
        clock.getTimeZoneTransition("next")?.epochMilliseconds ?? Infinity;
    }

    days[index] = Math.floor((at + offset) / DAY_MS);
  }

  return days;
}

/** When a bar opening at `time` traded, on its exchange's clock: to the minute for a bar shorter than a day, else its session's date. */
export const barTime = (
  market: Market,
  interval: Interval,
  time: Candle["time"]
) =>
  isIntraday(interval)
    ? exchangeTime(market, new Date(time * 1000))
    : candleDate(market, time);

/** Weekly and monthly bars, which cover whole calendar periods of sessions. */
export type CalendarInterval =
  | typeof Interval.OneWeek
  | typeof Interval.OneMonth;

export function isCalendarInterval(
  interval: Interval
): interval is CalendarInterval {
  return interval === Interval.OneWeek || interval === Interval.OneMonth;
}

/** Bars of one session or shorter, the ones providers serve. */
export type BarInterval = Exclude<Interval, CalendarInterval>;

/** The `YYYY-MM-DD` date that opens the week (Monday) or month containing `date`. */
export function periodStart(date: string, interval: CalendarInterval): string {
  const day = Temporal.PlainDate.from(date);

  const start =
    interval === Interval.OneMonth
      ? day.with({ day: 1 })
      : day.subtract({ days: day.dayOfWeek - 1 });

  return start.toString();
}

/**
 * Combines consecutive bars, oldest first, into one bar that opens with the first, on the last
 * one's terms, since one price cannot stand on both sides of a split between them. Where any has a
 * reference, the merged one's makes its close's move theirs compounded, a session without one
 * counting from the close before it, which `before` gives for the first.
 */
export function mergeCandles(
  candles: readonly Candle[],
  before?: number
): Candle {
  const close = candles[candles.length - 1].close;
  const carried = carriedCandles(candles);

  const merged = {
    time: candles[0].time,
    open: carried[0].open,
    high: Math.max(...carried.map((candle) => candle.high)),
    low: Math.min(...carried.map((candle) => candle.low)),
    close,
    volume: sumBy(carried, (candle) => candle.volume),
  };

  if (candles.every(({ reference }) => reference === undefined)) return merged;

  let moved = 1;
  let previous = before;

  for (const { close: each, reference = previous } of candles) {
    if (reference === undefined) return merged;

    moved *= each / reference;
    previous = each;
  }

  return { ...merged, reference: close / moved };
}

/** Each bar's reference as a share of the close before it: 1 where nothing split or went ex, or no reference tells. */
const movesOf = (candles: readonly Candle[]) =>
  candles.map(({ reference }, index) =>
    index === 0 || reference === undefined
      ? 1
      : reference / candles[index - 1].close
  );

function compounded(ratios: readonly number[]): number[] {
  let product = 1;

  return ratios.map((ratio) => (product *= ratio));
}

/**
 * How far each bar's prices stand below the first bar's terms: every reference up to it over the
 * close before it, compounded, so a bar's factor reads only it and the bars before. A bar without
 * a reference moved none.
 */
export const adjustmentFactors = (candles: readonly Candle[]): number[] =>
  compounded(movesOf(candles));

/**
 * Intraday bars with each split or what went ex their daily bars tell of, on the first bar of its
 * session: that bar's reference stands to the close before it as the daily reference stands to the
 * daily close before it, so the bars adjust as daily ones do whatever their own last close was.
 */
export function withSessionMoves(
  market: Market,
  intraday: readonly Candle[],
  daily: readonly Candle[]
): Candle[] {
  const dailyDays = candleDays(market, daily);
  const moves = new Map<number, number>();

  for (let index = 1; index < daily.length; index++) {
    const { reference } = daily[index];

    const move =
      reference === undefined ? 1 : reference / daily[index - 1].close;

    // A reference a rounding away from the close before moved nothing.
    if (Math.abs(move - 1) > 1e-9) moves.set(dailyDays[index], move);
  }

  const days = candleDays(market, intraday);

  return intraday.map((bar, index) => {
    const move =
      index > 0 && days[index] !== days[index - 1]
        ? moves.get(days[index])
        : undefined;

    return move === undefined
      ? bar
      : { ...bar, reference: intraday[index - 1].close * move };
  });
}

/** Each bar's prices divided by its factor and its volume multiplied by its own. */
const divided = (
  candles: readonly Candle[],
  factors: readonly number[],
  volumeFactors: readonly number[]
) =>
  candles.map((candle, index): Candle => {
    const factor = factors[index];

    const adjusted = {
      time: candle.time,
      open: candle.open / factor,
      high: candle.high / factor,
      low: candle.low / factor,
      close: candle.close / factor,
      volume: candle.volume * volumeFactors[index],
    };

    return candle.reference === undefined
      ? adjusted
      : { ...adjusted, reference: candle.reference / factor };
  });

/**
 * Bars on the first one's terms, so a split or what went ex reads as no move, and their volume
 * the other way, so the value traded stays as it traded. Each reads only it and the bars before,
 * as a backtest needs.
 */
export function adjustedCandles(candles: readonly Candle[]): Candle[] {
  const factors = adjustmentFactors(candles);

  return divided(candles, factors, factors);
}

const onNewest = (factors: readonly number[]) => {
  const newest = factors.at(-1) ?? 1;

  return factors.map((factor) => factor / newest);
};

// A reference does not say whether shares or cash moved it, but cash seldom takes this much of a price.
const SHARES_MOVED = 0.2;

/**
 * Bars on the newest one's terms, so a split or what went ex reads as no move and every earlier
 * price stands beside today's, as a chart and its levels need. The newest bars read as traded,
 * back to the last that split or went ex. Volume counts today's shares only over a move as large
 * as a split's, since cash paid out changes no number of shares.
 */
export function carriedCandles(candles: readonly Candle[]): Candle[] {
  const moves = movesOf(candles);

  const shareMoves = moves.map((move) =>
    Math.abs(move - 1) < SHARES_MOVED ? 1 : move
  );

  return divided(
    candles,
    onNewest(compounded(moves)),
    onNewest(compounded(shareMoves))
  );
}

// Merging sessions' moves into a week's leaves the reference a rounding away from the close before.
const MOVED = 1e-6;

/** The bars that split or went ex, each with its reference as a share of the close before it. */
export function referenceMoves(
  candles: readonly Candle[]
): { time: number; ratio: number }[] {
  return movesOf(candles).flatMap((ratio, index) =>
    Math.abs(ratio - 1) > MOVED ? [{ time: candles[index].time, ratio }] : []
  );
}

/** Merges daily bars into weekly or monthly bars of the market's calendar; each opens with its first session. */
export function resampleDaily(
  daily: readonly Candle[],
  interval: CalendarInterval,
  market: Market
): Candle[] {
  const periods = groupBy(daily, (candle) =>
    periodStart(candleDate(market, candle.time), interval)
  );

  return Object.values(periods).map((sessions, index, each) =>
    mergeCandles(sessions, each[index - 1]?.at(-1)?.close)
  );
}

const INTRADAY_SECONDS: Record<IntradayInterval, number> = {
  [Interval.OneMinute]: 60,
  [Interval.FiveMinutes]: 5 * 60,
  [Interval.FifteenMinutes]: 15 * 60,
  [Interval.ThirtyMinutes]: 30 * 60,
  [Interval.OneHour]: 60 * 60,
};

/** How long a bar of `interval` lasts, in seconds. */
export function barSeconds(interval: IntradayInterval): number {
  return INTRADAY_SECONDS[interval];
}

/**
 * The bar of `interval` holding the minute at `time`, merged from one session's minute bars in
 * time order. Longer bars take the session's reference from `daily`, the listing's daily bars
 * through that session, and weekly and monthly ones merge the period's earlier bars of it.
 * Intraday bars align to the clock, as providers align them for a session that opens on the hour.
 */
export function liveBar(
  minutes: readonly Candle[],
  time: number,
  interval: Interval,
  market: Market,
  daily: readonly Candle[] = []
): Candle | undefined {
  if (isIntraday(interval)) {
    const size = INTRADAY_SECONDS[interval];
    const start = time - (time % size);

    const bucket = minutes.filter(
      (minute) => minute.time >= start && minute.time < start + size
    );

    return bucket.length === 0
      ? undefined
      : { ...mergeCandles(bucket), time: start };
  }

  if (minutes.length === 0) return undefined;

  const opened = exchangeMidnight(market, candleDate(market, time));
  const served = daily.find((candle) => candle.time === opened);
  const session: Candle = { ...mergeCandles(minutes), time: opened };

  if (served?.reference !== undefined) session.reference = served.reference;

  if (interval === Interval.OneDay) return session;

  const earlier = daily.filter((candle) => candle.time < opened);

  return resampleDaily([...earlier, session], interval, market).at(-1);
}

/** `other`'s close at each of `bars`' times, `null` where it has no bar then. */
export function alignedCloses(
  bars: readonly Candle[],
  other: readonly Candle[]
): (number | null)[] {
  const closes = new Map(other.map((candle) => [candle.time, candle.close]));

  return bars.map((bar) => closes.get(bar.time) ?? null);
}

/** Replaces bars with the same time and inserts the rest in time order, returning a new array. */
export function upsertCandles(
  candles: readonly Candle[],
  updates: readonly Candle[]
): Candle[] {
  const next = [...candles];

  for (const candle of updates) {
    let index = next.length;

    while (index > 0 && next[index - 1].time > candle.time) index--;

    if (index > 0 && next[index - 1].time === candle.time) {
      next[index - 1] = candle;
    } else {
      next.splice(index, 0, candle);
    }
  }

  return next;
}
