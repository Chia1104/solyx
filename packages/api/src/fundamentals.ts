import type { Estimates, NextEstimates } from "@solyx/core/estimates";
import type {
  DistributionRecord,
  RevenueTrend,
  StatementMetrics,
} from "@solyx/core/fundamentals";

/** A listing's newest filed figures, each against the periods around it, oldest first. */
export interface FinancialTrends {
  /** Its quarters' income statements. */
  quarters: StatementMetrics[];
  /** Whether their EPS could be compared, which takes the listing's distributions and splits. */
  epsCompared: boolean;
  /** Its months of revenue, which are unaudited. */
  months: RevenueTrend[];
}

/** What a listing distributes, against its newest close. */
export interface ListingDistributions extends DistributionRecord {
  /** Its `trailingCash` as of `asOf`, its last finished session, as a share of that close; `null` while its bars cannot be read. */
  yield: { share: number; close: number; asOf: string } | null;
}

/** Analysts' estimates of a listing's results. */
export interface ListingEstimates extends Estimates {
  /** The first quarter still to come; `null` where the estimates reach none. */
  next: NextEstimates | null;
  /** The day `next`'s results are expected, `YYYY-MM-DD`; `null` where the source gives none for that quarter or could not be read. */
  expectedOn: string | null;
}
