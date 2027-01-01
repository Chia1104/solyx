import { ResearchScope } from "@solyx/api/research-scope";
import type { Market } from "@solyx/core/market";
import type { ReportEntry } from "@solyx/core/research";
import { DAY_MS } from "@solyx/utils/date";

/** How far back a view counts as taken lately. */
export const CHANGED_DAYS = 30;

/** Whether the report's next revision has something to take in. */
const isWaiting = ({ signals, passedEvents }: ReportEntry) =>
  signals.length + passedEvents.length > 0;

/** The `entries` in `market`, every one where it is `null`, that `scope` lists at `now`, in epoch ms. */
export const scopedEntries = (
  entries: readonly ReportEntry[],
  scope: ResearchScope,
  market: Market | null,
  now: number
) =>
  entries.filter((entry) => {
    if (market !== null && entry.report.symbol.market !== market) return false;

    switch (scope) {
      case ResearchScope.All:
        return true;
      case ResearchScope.Waiting:
        return isWaiting(entry);
      case ResearchScope.Changed:
        return entry.view.revisedAt >= now - CHANGED_DAYS * DAY_MS;
    }
  });
