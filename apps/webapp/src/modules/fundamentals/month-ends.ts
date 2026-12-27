import { groupBy, takeRight } from "es-toolkit";

/** The last snapshot of each of the newest `count` months that have one, oldest first as given. */
export function monthEnds<Snapshot extends { date: string }>(
  snapshots: readonly Snapshot[],
  count: number
): Snapshot[] {
  const months = groupBy(snapshots, ({ date }) =>
    date.slice(0, "YYYY-MM".length)
  );

  return takeRight(
    Object.values(months).flatMap((month) => month.slice(-1)),
    count
  );
}
