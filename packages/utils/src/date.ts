export const MINUTE_MS = 60 * 1000;

export const HOUR_MS = 60 * MINUTE_MS;

export const DAY_MS = 24 * HOUR_MS;

/**
 * A time kept earlier, or `null` where it is more than a day ahead of `now`: a clock since set back
 * wrote it, and whatever counts from it would wait until then. A shorter lead is a clock corrected,
 * which is waited out, so nothing done just before is done twice.
 */
export const unlessAhead = (at: number, now: number) =>
  at - now > DAY_MS ? null : at;

export const HOUR_MINUTES = 60;

export const DAY_MINUTES = 24 * HOUR_MINUTES;

/** `YYYY-MM-DD HH:mm` on the clock of `timeZone`, an IANA name. */
export const wallTime = (timeZone: string, at: Date) =>
  Temporal.Instant.fromEpochMilliseconds(at.getTime())
    .toZonedDateTimeISO(timeZone)
    .toPlainDateTime()
    .toString({ smallestUnit: "minute" })
    .replace("T", " ");

/** Moves a `YYYY-MM-DD` calendar date by whole days. */
export const shiftDate = (date: string, days: number) =>
  Temporal.PlainDate.from(date).add({ days }).toString();

/** The `YYYY-MM-DD` calendar date of a day counted from 1970-01-01. */
export const epochDayDate = (day: number) =>
  new Date(day * DAY_MS).toISOString().slice(0, 10);

/** The day counted from 1970-01-01 of a `YYYY-MM-DD` calendar date. */
export const dateEpochDay = (date: string) => Date.parse(date) / DAY_MS;

/** Moves a `YYYY-MM` month by whole months. */
export const shiftMonth = (month: string, months: number) =>
  Temporal.PlainYearMonth.from(month).add({ months }).toString();
