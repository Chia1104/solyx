import { contractOS } from "../../rpc/context.ts";

import { financialTrends } from "./financial-trends.ts";
import {
  listingBalanceSheets,
  listingCashFlows,
  listingDistributions,
} from "./listing-financials.ts";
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
  valuation: contractOS.fundamentals.valuation.handler(({ context, input }) =>
    listingValuation(context, input)
  ),
  peers: contractOS.fundamentals.peers.handler(({ context, input }) =>
    context.fundamentals.peers(input)
  ),
  sectorMovers: contractOS.fundamentals.sectorMovers.handler(
    ({ context, input }) => context.fundamentals.sectorMovers(input)
  ),
});
