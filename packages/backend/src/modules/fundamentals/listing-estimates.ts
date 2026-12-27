import type { ListingEstimates } from "@solyx/api/fundamentals";
import { nextEstimates } from "@solyx/core/estimates";
import type { Fundamentals } from "@solyx/core/fundamentals";
import { exchangeDate } from "@solyx/core/market";
import type { SymbolRef } from "@solyx/core/market";

/** A listing's estimates with the day its next results are expected, which they still read without. */
export async function listingEstimates(
  fundamentals: Pick<Fundamentals, "estimates" | "reportDates">,
  symbol: SymbolRef,
  now: Date = new Date()
): Promise<ListingEstimates | null> {
  const [estimates, reportDates] = await Promise.all([
    fundamentals.estimates(symbol),
    fundamentals.reportDates(symbol).catch(() => []),
  ]);

  if (!estimates) return null;

  const today = exchangeDate(symbol.market, now);

  return {
    ...estimates,
    next: nextEstimates(estimates.quarters),
    expectedOn: reportDates.find((date) => date >= today) ?? null,
  };
}
