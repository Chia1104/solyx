import type { SymbolRef } from "@solyx/core/market";
import type { TwSector } from "@solyx/core/sectors";

import { orpc } from "../../app/rpc.ts";

/**
 * Goes stale on its own, since nothing pushes when a quarter or a month comes out. The backend
 * keeps each listing's answer for half a day, so reading it again asks the source nothing.
 */
export const financialTrendsQuery = (symbol: SymbolRef) =>
  orpc.fundamentals.trends.queryOptions({ input: symbol });

/** Goes stale on its own as `financialTrendsQuery` does. */
export const balanceSheetsQuery = (symbol: SymbolRef) =>
  orpc.fundamentals.balanceSheets.queryOptions({ input: symbol });

/** Goes stale on its own as `financialTrendsQuery` does. */
export const cashFlowsQuery = (symbol: SymbolRef) =>
  orpc.fundamentals.cashFlows.queryOptions({ input: symbol });

/** Goes stale on its own as the filings do; its close is as of the read. */
export const distributionsQuery = (symbol: SymbolRef) =>
  orpc.fundamentals.distributions.queryOptions({ input: symbol });

/** Goes stale on its own as `financialTrendsQuery` does. */
export const estimatesQuery = (symbol: SymbolRef) =>
  orpc.fundamentals.estimates.queryOptions({ input: symbol });

/** Goes stale on its own as `financialTrendsQuery` does. */
export const analystOpinionQuery = (symbol: SymbolRef) =>
  orpc.fundamentals.analystOpinion.queryOptions({ input: symbol });

/** Goes stale on its own as the filings do; its newest close is as of the read. */
export const valuationQuery = (symbol: SymbolRef) =>
  orpc.fundamentals.valuation.queryOptions({ input: symbol });

/** Goes stale on its own, as the exchange's lists do. */
export const peersQuery = (symbol: SymbolRef) =>
  orpc.fundamentals.peers.queryOptions({ input: symbol });

/** Goes stale on its own as `financialTrendsQuery` does. */
export const companyProfileQuery = (symbol: SymbolRef) =>
  orpc.fundamentals.profile.queryOptions({ input: symbol });

/** Goes stale on its own as `financialTrendsQuery` does. */
export const revenueMixQuery = (symbol: SymbolRef) =>
  orpc.fundamentals.revenueMix.queryOptions({ input: symbol });

/** Goes stale on its own; its companies' sessions are as of the read. */
export const industryQuery = (symbol: SymbolRef) =>
  orpc.fundamentals.industry.queryOptions({ input: symbol });

/** Goes stale on its own: the backend keeps the exchange's lists for an hour, and nothing pushes when it publishes a session. */
export const sectorMoversQuery = (sector: TwSector) =>
  orpc.fundamentals.sectorMovers.queryOptions({ input: sector });
