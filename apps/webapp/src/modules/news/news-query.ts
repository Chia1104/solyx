import type { QueryClient } from "@tanstack/react-query";

import type { SymbolRef } from "@solyx/core/market";

import { client, forEachEvent, orpc } from "../../app/rpc.ts";

/** The window the symbol page shows. */
export const NEWS_DAYS = 7;

/** The window the overview's headlines are drawn from. */
export const HEADLINE_DAYS = 7;

const HEADLINE_COUNT = 8;

/**
 * The listing's stories, gauge and daily stance over the symbol page's window. Never stale: the
 * backend says when what is stored about the listing changes.
 */
export const newsReadingQuery = (symbol: SymbolRef) =>
  orpc.news.reading.queryOptions({
    input: { symbol: symbol, days: NEWS_DAYS },
    staleTime: Infinity,
  });

/** Goes stale on its own too, since saving or deleting a key changes which sources cover a market. */
export const newsCoverageQuery = (symbol: SymbolRef) =>
  orpc.news.coverage.queryOptions({ input: symbol });

/** Never stale: the backend says when what is stored about any listing changes. */
export const newsHeadlinesQuery = (symbols: SymbolRef[]) =>
  orpc.news.headlines.queryOptions({
    input: {
      symbols: symbols,
      days: HEADLINE_DAYS,
      limit: HEADLINE_COUNT,
    },
    staleTime: Infinity,
  });

/**
 * Refetches a listing's news whenever the backend collects or scores some, or every listing's once
 * it is cleared, and each time every listing's coverage and the headlines, since sources are
 * shared and headlines span listings.
 */
export function followNewsChanges(queryClient: QueryClient) {
  void forEachEvent(client.news.changes(), ({ symbol }) => {
    void queryClient.invalidateQueries({
      queryKey: orpc.news.reading.key(symbol ? { input: { symbol } } : {}),
    });
    void queryClient.invalidateQueries({ queryKey: orpc.news.coverage.key() });
    void queryClient.invalidateQueries({ queryKey: orpc.news.headlines.key() });
  });
}
