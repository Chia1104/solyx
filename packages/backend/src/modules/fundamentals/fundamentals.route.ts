import { contractOS } from "../../rpc/context.ts";

import { financialTrends } from "./financial-trends.ts";
import { listingValuation } from "./listing-valuation.ts";

export const fundamentalsRouter = contractOS.fundamentals.router({
  trends: contractOS.fundamentals.trends.handler(({ context, input }) =>
    financialTrends(context.fundamentals, input)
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
