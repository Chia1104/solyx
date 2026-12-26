import {
  QueryObserver,
  focusManager,
  keepPreviousData,
} from "@tanstack/react-query";
import type { QueryClient, QueryKey } from "@tanstack/react-query";

import { Market } from "@solyx/core/market";
import type { SymbolRef } from "@solyx/core/market";
import { Session } from "@solyx/core/session";
import { MINUTE_MS } from "@solyx/utils/date";

import { orpc } from "../../app/rpc.ts";

import { marketSessionsQuery } from "./market-sessions-query.ts";

/** Every listing's quote costs a request of the plan's budget, so they refresh at this pace. */
const QUOTE_REFRESH_MS = 2 * MINUTE_MS;

/** The sectors cost a request per index or fund. */
const SECTORS_REFRESH_MS = 5 * MINUTE_MS;

/** The exchange sets the next session's limits once, some time after a close, and the backend keeps them. */
const BANDS_REFRESH_MS = 10 * MINUTE_MS;

/** Sessions change with the clock rather than with any write. */
const SESSIONS_REFRESH_MS = 5 * 1000;

/** A market's quotes, every listing's, which refresh together. */
const marketQuotes = (market: Market) =>
  orpc.market.quote.key({ input: { market } });

/** Never stale on its own: `followQuotes` refreshes it, so a listing shown twice costs one request. */
export const quoteQuery = (symbol: SymbolRef) =>
  orpc.market.quote.queryOptions({
    input: symbol,
    staleTime: Infinity,
  });

/** A market's sector indices or funds, which `followQuotes` refreshes only while something shows them. */
export const sectorsQuery = (market: Market) =>
  orpc.market.sectors.queryOptions({
    input: { market },
    staleTime: Infinity,
  });

/**
 * The sector indices' rotation, read from daily bars, so a session moves it little until it
 * closes: `followQuotes` refreshes it as the after-hours session opens. Each answer replaces the
 * last, so the newest year shows while the older years are read.
 */
export const rotationsQuery = (benchmark: SymbolRef | null) =>
  orpc.market.rotations.liveOptions({
    input: { benchmark: benchmark ?? undefined },
    staleTime: Infinity,
    // The graph stays up, dimmed, while another benchmark is read.
    placeholderData: keepPreviousData,
  });

/** One listing against its market's index and its sector's, refreshed as the listing rotations are. */
export const listingRotationQuery = (symbol: SymbolRef) =>
  orpc.market.listingRotation.queryOptions({
    input: symbol,
    staleTime: Infinity,
  });

/** The listings' rotation against their market's index, read and refreshed as the sectors' are. */
export const listingRotationsQuery = (symbols: SymbolRef[]) =>
  orpc.market.listingRotations.liveOptions({
    input: { symbols },
    staleTime: Infinity,
    placeholderData: keepPreviousData,
  });

/**
 * The one clock quotes and sectors refresh on, so each costs a request per refresh wherever it
 * shows: at their pace through their market's regular session, and once more as its after-hours
 * session opens, by when the last trades of the day have arrived. Price limits refresh here too,
 * at their own pace and as a session changes, since a close leaves them the next session's. What
 * is shown loads again, the rest as it is shown. The sessions it follows are polled here for every
 * reader.
 */
export function followQuotes(queryClient: QueryClient) {
  let sessions: Record<Market, Session> | undefined;

  // A hidden window spends nothing; what it shows loads as it shows again.
  const refresh = (queryKey: QueryKey) =>
    void queryClient.invalidateQueries({
      queryKey,
      refetchType: focusManager.isFocused() ? "active" : "none",
    });

  setInterval(() => {
    for (const market of Object.values(Market)) {
      if (sessions?.[market] === Session.Regular) {
        refresh(marketQuotes(market));
      }
    }
  }, QUOTE_REFRESH_MS);

  setInterval(() => {
    for (const market of Object.values(Market)) {
      if (sessions?.[market] === Session.Regular) {
        refresh(orpc.market.sectors.key({ input: { market } }));
      }
    }
  }, SECTORS_REFRESH_MS);

  setInterval(() => refresh(orpc.market.band.key()), BANDS_REFRESH_MS);

  new QueryObserver(queryClient, {
    ...marketSessionsQuery(),
    refetchInterval: SESSIONS_REFRESH_MS,
  }).subscribe(({ data }) => {
    if (!data || data === sessions) return;

    const previous = sessions;

    sessions = data;

    // Quotes first read during after-hours are already final, so only a session turning into it counts.
    if (!previous) return;

    for (const market of Object.values(Market)) {
      if (data[market] !== previous[market]) {
        refresh(orpc.market.band.key({ input: { market } }));
      }

      if (data[market] !== Session.Post || previous[market] === Session.Post) {
        continue;
      }

      refresh(marketQuotes(market));
      refresh(orpc.market.sectors.key({ input: { market } }));
      refresh(orpc.market.listingRotations.key());
      refresh(orpc.market.listingRotation.key());

      if (market === Market.TW) refresh(orpc.market.rotations.key());
    }
  });
}
