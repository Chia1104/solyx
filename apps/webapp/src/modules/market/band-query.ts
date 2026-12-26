import type { SymbolRef } from "@solyx/core/market";

import { orpc } from "../../app/rpc.ts";

/**
 * The prices `symbol` may trade between in the session an order placed now goes to. Never stale on
 * its own, since `followQuotes` refreshes it.
 */
export const bandQuery = (symbol: SymbolRef) =>
  orpc.market.band.queryOptions({ input: symbol, staleTime: Infinity });
