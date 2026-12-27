import { industryStanding } from "@solyx/core/company";
import type { IndustryStanding } from "@solyx/core/company";
import type { Fundamentals } from "@solyx/core/fundamentals";
import type { SymbolRef } from "@solyx/core/market";

import type { MarketDataModule } from "../market/market-data.ts";

/**
 * Where a listing stands in its industry, its companies' sessions those its exchanges list, or
 * else as its market's source quotes them now; `null` for a listing classed in none.
 */
export async function listingIndustry(
  {
    fundamentals,
    marketData,
  }: {
    fundamentals: Pick<Fundamentals, "industry">;
    marketData: Pick<MarketDataModule, "sessions">;
  },
  { market, symbol }: SymbolRef
): Promise<IndustryStanding | null> {
  const industry = await fundamentals.industry({ market, symbol });

  if (!industry) return null;

  if (industry.members.some(({ session }) => session !== null)) {
    return industryStanding(symbol, industry);
  }

  const sessions = await marketData.sessions(
    market,
    industry.members.map((member) => member.symbol)
  );

  return industryStanding(symbol, {
    ...industry,
    members: industry.members.map((member) => ({
      ...member,
      session: sessions.get(member.symbol) ?? null,
    })),
  });
}
