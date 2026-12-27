import { takeRight } from "es-toolkit";

import type { FinancialTrends } from "@solyx/api/fundamentals";
import {
  revenueTrend,
  shareChanges,
  statementMetrics,
} from "@solyx/core/fundamentals";
import type { Fundamentals } from "@solyx/core/fundamentals";
import type { SymbolRef } from "@solyx/core/market";

// Two years of quarters and one of months, so each newest period shows beside the year before it.
export const QUARTERS = 8;

const MONTHS = 12;

/**
 * What a window draws of a listing's filings, worked out as the agent's `get_fundamentals` works
 * them out, so the two agree. Growth is measured over everything the module keeps before the
 * newest periods are taken, so the oldest one shown still has its year before.
 */
export async function financialTrends(
  fundamentals: Pick<
    Fundamentals,
    "source" | "statements" | "monthlyRevenue" | "dividends" | "splits"
  >,
  symbol: SymbolRef
): Promise<FinancialTrends | null> {
  if (fundamentals.source(symbol.market) === undefined) return null;

  const [statements, monthly, changes] = await Promise.all([
    fundamentals.statements(symbol),
    fundamentals.monthlyRevenue(symbol),
    // The rest still draws while what changed the number of shares is out of reach.
    Promise.all([
      fundamentals.dividends(symbol),
      fundamentals.splits(symbol),
    ]).then(
      ([dividends, splits]) => shareChanges(dividends, splits),
      () => null
    ),
  ]);

  return {
    quarters: takeRight(statementMetrics(statements, changes), QUARTERS),
    epsCompared: changes !== null,
    months: takeRight(revenueTrend(monthly), MONTHS),
  };
}
