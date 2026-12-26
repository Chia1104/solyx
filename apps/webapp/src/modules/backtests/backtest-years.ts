import {
  HISTORY_YEARS,
  INTRADAY_HISTORY_YEARS,
  isIntraday,
  yearsBefore,
} from "@solyx/core/candles";
import type { Interval } from "@solyx/core/candles";
import type { Market } from "@solyx/core/market";
import { dateEpochDay } from "@solyx/utils/date";

const INTRADAY_YEARS = Array.from(
  { length: INTRADAY_HISTORY_YEARS },
  (_, index) => index + 1
);

const DAILY_YEARS = [1, 3, 5, HISTORY_YEARS];

/** The years a run may read back, as far as its interval's history reaches. */
export const yearChoices = (interval: Interval) =>
  isIntraday(interval) ? INTRADAY_YEARS : DAILY_YEARS;

/** Past the longest holidays, and the month a monthly bar takes in. */
const LATE_START_DAYS = 31;

/**
 * Whether a run over `years` began, on `from`, well after the day they reach back to: the listing
 * has no earlier bars, as a young one or a source of the latest bars alone, so more years would
 * read the same run.
 */
export const readsAllBars = (
  market: Market,
  years: number,
  from: string,
  now = new Date()
) =>
  dateEpochDay(from) - dateEpochDay(yearsBefore(market, years, now)) >
  LATE_START_DAYS;
