import { Market } from "./market.ts";

/** A line of a quarter's results that analysts estimate. */
export const EstimatedLine = {
  Revenue: "revenue",
  /** Before interest and tax, by the estimates' own standard, which is no filed operating income. */
  Ebit: "ebit",
  NetIncome: "net-income",
  /** As reported, one-off items among it. */
  Eps: "eps",
  /** Without one-off items, so it stands beside its own estimate and never beside `Eps`. */
  AdjustedEps: "adjusted-eps",
} as const;

export type EstimatedLine = (typeof EstimatedLine)[keyof typeof EstimatedLine];

export interface LineEstimate {
  /** The analysts' consensus; `null` where none gave one. */
  estimate: number | null;
  /** By the estimate's own standard; `null` until the results are out. */
  actual: number | null;
}

/** A quarter by the company's own fiscal year, which its calendar quarter may not share. */
export interface FiscalQuarter {
  fiscalYear: number;
  /** 1 to 4. */
  fiscalQuarter: number;
}

/** A day a company's coming results are expected out. */
export interface ExpectedRelease {
  /** `YYYY-MM-DD` on the exchange's calendar. */
  date: string;
  /** The quarter they report; `null` where the source names none. */
  quarter: FiscalQuarter | null;
}

/** A quarter as analysts saw it coming. */
export interface QuarterEstimates extends FiscalQuarter {
  /** Whether its results are out. */
  released: boolean;
  lines: Record<EstimatedLine, LineEstimate>;
}

/** Analysts' estimates of a listing's results. */
export interface Estimates {
  /** What its amounts and EPS are in, as an ISO 4217 code. */
  currency: string;
  /** Oldest first, those to come among them. */
  quarters: QuarterEstimates[];
}

/** How many analysts rated a listing each way on a day. */
export interface RatingCounts {
  /** `YYYY-MM-DD` on the exchange's calendar. */
  date: string;
  strongBuy: number;
  buy: number;
  hold: number;
  underperform: number;
  sell: number;
}

/** What analysts said a share would be worth, beside what it cost that day, all on today's shares. */
export interface PriceTargets {
  /** `YYYY-MM-DD` on the exchange's calendar. */
  date: string;
  price: number;
  mean: number;
  low: number;
  high: number;
}

/** Analysts' ratings and price targets of a listing, each a snapshot a week or so, oldest first. */
export interface AnalystOpinion {
  ratings: RatingCounts[];
  targets: PriceTargets[];
}

/** The markets whose listings some source has analysts' estimates of. */
export const ESTIMATED_MARKETS: ReadonlySet<Market> = new Set([Market.US]);

/** `figure` from `base` as a share of its size; `null` where either is missing or the base is zero. */
const against = (figure: number | null, base: number | null) =>
  figure === null || base === null || base === 0
    ? null
    : (figure - base) / Math.abs(base);

/** How far a line came out from its estimate, as a share of the estimate's size; `null` until it is out. */
export const surprise = ({ estimate, actual }: LineEstimate): number | null =>
  against(actual, estimate);

const sameQuarter = (a: FiscalQuarter, b: FiscalQuarter) =>
  a.fiscalYear === b.fiscalYear && a.fiscalQuarter === b.fiscalQuarter;

/** The quarters still to come. One left unreleased before a later one that is out is a gap in the source, so it is none of them. */
export const quartersAhead = (
  quarters: readonly QuarterEstimates[]
): QuarterEstimates[] =>
  quarters.slice(quarters.findLastIndex(({ released }) => released) + 1);

/** The day `quarter`'s results are expected out; `null` where no release names it, since another quarter's day would mislead. */
export const expectedOn = (
  quarter: FiscalQuarter,
  releases: readonly ExpectedRelease[]
): string | null =>
  releases.find(
    (release) => release.quarter && sameQuarter(release.quarter, quarter)
  )?.date ?? null;

/** The first quarter still to come, with how each line's estimate compares with the same quarter a year before. */
export interface NextEstimates {
  quarter: QuarterEstimates;
  onYear: Record<EstimatedLine, number | null>;
}

export function nextEstimates(
  quarters: readonly QuarterEstimates[]
): NextEstimates | null {
  const quarter = quartersAhead(quarters).at(0);

  if (!quarter) return null;

  const before = quarters.find((each) =>
    sameQuarter(each, { ...quarter, fiscalYear: quarter.fiscalYear - 1 })
  );

  const onYear = (line: EstimatedLine) =>
    against(quarter.lines[line].estimate, before?.lines[line].actual ?? null);

  return {
    quarter,
    onYear: {
      [EstimatedLine.Revenue]: onYear(EstimatedLine.Revenue),
      [EstimatedLine.Ebit]: onYear(EstimatedLine.Ebit),
      [EstimatedLine.NetIncome]: onYear(EstimatedLine.NetIncome),
      [EstimatedLine.Eps]: onYear(EstimatedLine.Eps),
      [EstimatedLine.AdjustedEps]: onYear(EstimatedLine.AdjustedEps),
    },
  };
}

/** How many analysts a snapshot counts. */
export const analystsIn = ({
  strongBuy,
  buy,
  hold,
  underperform,
  sell,
}: RatingCounts) => strongBuy + buy + hold + underperform + sell;

/** The newest snapshot taken by a year before the newest of all; `undefined` where the snapshots reach back no year. */
export function aYearBefore<Snapshot extends { date: string }>(
  snapshots: readonly Snapshot[]
): Snapshot | undefined {
  const newest = snapshots.at(-1);

  if (!newest) return undefined;

  const day = Temporal.PlainDate.from(newest.date)
    .subtract({ years: 1 })
    .toString();

  return snapshots.findLast(({ date }) => date <= day);
}
