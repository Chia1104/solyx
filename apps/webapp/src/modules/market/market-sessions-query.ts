import type { QueryClient } from "@tanstack/react-query";

import type { Market } from "@solyx/core/market";

import { client, forEachEvent, orpc } from "../../app/rpc.ts";

/** Never stale on its own, since `followQuotes` polls it for every reader. */
export const marketSessionsQuery = () =>
  orpc.market.sessions.queryOptions({ staleTime: Infinity });

/** The hours of `date`'s regular session, which change only with the market's source. */
export const sessionHoursQuery = (market: Market, date: string) =>
  orpc.market.sessionHours.queryOptions({
    input: { market, date },
    staleTime: Infinity,
  });

/** Loads bars, names and the sources' state again whenever the backend says the sources changed. */
export function followMarketDataChanges(queryClient: QueryClient) {
  void forEachEvent(client.market.sourceChanges(), () => {
    void queryClient.invalidateQueries({ queryKey: orpc.market.key() });
    void queryClient.invalidateQueries({
      queryKey: orpc.settings.marketData.key(),
    });
  });
}
