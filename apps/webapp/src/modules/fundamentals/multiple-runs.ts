import type { WeeklyMultiple } from "@solyx/core/fundamentals";

/** A point of a run, or a week outside it, which holds only its place on the time axis. */
export type RunPoint = { time: string } | { time: string; value: number };

/**
 * The stretches of weeks that have a multiple, each over every week's place, since a line drawn
 * through weeks without one would read as multiples the listing never had.
 */
export function multipleRuns(weeks: readonly WeeklyMultiple[]): RunPoint[][] {
  const runs: RunPoint[][] = [];

  for (const [index, { date, pe }] of weeks.entries()) {
    if (pe === null) continue;

    if (index === 0 || weeks[index - 1].pe === null) {
      runs.push(weeks.map((week) => ({ time: week.date })));
    }

    runs[runs.length - 1][index] = { time: date, value: pe };
  }

  return runs;
}
