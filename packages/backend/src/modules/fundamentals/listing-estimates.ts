import type { ListingEstimates } from "@solyx/api/fundamentals";
import { expectedOn, nextEstimates } from "@solyx/core/estimates";
import type { Fundamentals } from "@solyx/core/fundamentals";
import type { SymbolRef } from "@solyx/core/market";

/** A listing's estimates with the day its next results are expected, which they still read without. */
export async function listingEstimates(
  fundamentals: Pick<Fundamentals, "estimates" | "expectedReleases">,
  symbol: SymbolRef
): Promise<ListingEstimates | null> {
  const [estimates, releases] = await Promise.all([
    fundamentals.estimates(symbol),
    fundamentals.expectedReleases(symbol).catch(() => []),
  ]);

  if (!estimates) return null;

  const next = nextEstimates(estimates.quarters);

  return {
    ...estimates,
    next,
    expectedOn: next && expectedOn(next.quarter, releases),
  };
}
