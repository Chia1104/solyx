import { Interval } from "@solyx/core/candles";
import { earningsValuation, shareChanges } from "@solyx/core/fundamentals";
import type { EarningsValuation, Fundamentals } from "@solyx/core/fundamentals";
import type { SymbolRef } from "@solyx/core/market";
import type { MarketData } from "@solyx/core/market-data";

/**
 * A listing's multiple as the agent's `get_fundamentals` works it out, so the two agree. It fails
 * where any part of it cannot be read, since a multiple that misses a split is wrong rather than
 * incomplete. A listing that files nothing has its bars left unread.
 */
export async function listingValuation(
  {
    fundamentals,
    marketData,
  }: {
    fundamentals: Pick<Fundamentals, "statements" | "dividends" | "splits">;
    marketData: Pick<MarketData, "candles">;
  },
  symbol: SymbolRef
): Promise<EarningsValuation | null> {
  const statements = await fundamentals.statements(symbol);

  if (statements.length === 0) return null;

  const [dividends, splits, weekly, daily] = await Promise.all([
    fundamentals.dividends(symbol),
    fundamentals.splits(symbol),
    marketData.candles(symbol, Interval.OneWeek),
    marketData.candles(symbol, Interval.OneDay),
  ]);

  return earningsValuation(symbol.market, {
    weekly,
    daily,
    statements,
    changes: shareChanges(dividends, splits),
  });
}
