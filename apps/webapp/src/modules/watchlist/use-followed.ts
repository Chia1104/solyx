import { useQuery } from "@tanstack/react-query";

import { symbolKey } from "@solyx/core/market";
import type { Market } from "@solyx/core/market";
import { heldThenWatched } from "@solyx/core/order";

import { orpc } from "../../app/rpc.ts";

import { watchlistQuery } from "./watchlist-query.ts";

/**
 * What the user holds and watches in `market`, every market where it is `null`, held first and
 * each once, with the keys of those held. An account that fails to read leaves the watchlist.
 */
export function useFollowed(market: Market | null) {
  const account = useQuery(orpc.account.summary.queryOptions());
  const watchlist = useQuery(watchlistQuery());

  const positions = account.data?.positions ?? [];

  const symbols = heldThenWatched(positions, watchlist.data ?? []).filter(
    (symbol) => market === null || symbol.market === market
  );

  return {
    symbols,
    held: new Set(positions.map(({ instrument }) => symbolKey(instrument))),
    pending: account.isPending || watchlist.isPending,
  };
}
