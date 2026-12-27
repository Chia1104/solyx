import { contractOS } from "../../rpc/context.ts";

import { financialTrends } from "./financial-trends.ts";
import { listingEstimates } from "./listing-estimates.ts";
import {
  listingBalanceSheets,
  listingCashFlows,
  listingDistributions,
} from "./listing-financials.ts";
import { listingIndustry } from "./listing-industry.ts";
import { listingValuation } from "./listing-valuation.ts";

export const fundamentalsRouter = contractOS.fundamentals.router({
  trends: contractOS.fundamentals.trends.handler(({ context, input }) =>
    financialTrends(context.fundamentals, input)
  ),
  balanceSheets: contractOS.fundamentals.balanceSheets.handler(
    ({ context, input }) => listingBalanceSheets(context.fundamentals, input)
  ),
  cashFlows: contractOS.fundamentals.cashFlows.handler(({ context, input }) =>
    listingCashFlows(context.fundamentals, input)
  ),
  distributions: contractOS.fundamentals.distributions.handler(
    ({ context, input }) => listingDistributions(context, input)
  ),
  estimates: contractOS.fundamentals.estimates.handler(({ context, input }) =>
    listingEstimates(context.fundamentals, input)
  ),
  analystOpinion: contractOS.fundamentals.analystOpinion.handler(
    ({ context, input }) => context.fundamentals.analystOpinion(input)
  ),
  valuation: contractOS.fundamentals.valuation.handler(({ context, input }) =>
    listingValuation(context, input)
  ),
  peers: contractOS.fundamentals.peers.handler(({ context, input }) =>
    context.fundamentals.peers(input)
  ),
  profile: contractOS.fundamentals.profile.handler(({ context, input }) =>
    context.fundamentals.profile(input)
  ),
  revenueMix: contractOS.fundamentals.revenueMix.handler(({ context, input }) =>
    context.fundamentals.revenueMix(input)
  ),
  industry: contractOS.fundamentals.industry.handler(({ context, input }) =>
    listingIndustry(context, input)
  ),
  sectorMovers: contractOS.fundamentals.sectorMovers.handler(
    ({ context, input }) => context.fundamentals.sectorMovers(input)
  ),
});
