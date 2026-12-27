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
  /** Its cash over the year through `asOf`, its last finished session, as a share of that close; `null` while its bars cannot be read. */
  yield: { share: number; close: number; asOf: string } | null;
}
