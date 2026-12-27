import type { RevenueTrend, StatementMetrics } from "@solyx/core/fundamentals";

/** A listing's newest filed figures, each against the periods around it, oldest first. */
export interface FinancialTrends {
  /** Its quarters' income statements. */
  quarters: StatementMetrics[];
  /** Whether their EPS could be compared, which takes the listing's distributions and splits. */
  epsCompared: boolean;
  /** Its months of revenue, which are unaudited. */
  months: RevenueTrend[];
}
