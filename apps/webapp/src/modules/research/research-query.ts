import type { QueryClient } from "@tanstack/react-query";

import type { SymbolRef } from "@solyx/core/market";

import { client, forEachEvent, orpc } from "../../app/rpc.ts";

/**
 * Never stale: the backend says when research changes, and as a market's regular session
 * closes, after which reading a listing's coverage settles the forecasts whose horizon ended.
 */
export const researchCoverageQuery = (symbol: SymbolRef) =>
  orpc.research.coverage.queryOptions({
    input: symbol,
    staleTime: Infinity,
  });

/** Every listing's report in force, never stale for the same reason. */
export const researchEntriesQuery = () =>
  orpc.research.entries.queryOptions({ staleTime: Infinity });

/** How a listing's stance has done since it was taken, never stale for the same reason. */
export const researchStandingQuery = (symbol: SymbolRef) =>
  orpc.research.standing.queryOptions({ input: symbol, staleTime: Infinity });

/** Every revision of a listing's report, never stale for the same reason. */
export const researchRevisionsQuery = (symbol: SymbolRef) =>
  orpc.research.revisions.queryOptions({ input: symbol, staleTime: Infinity });

/** A listing's report as `revision` kept it, which only clearing the research changes. */
export const researchRevisionQuery = (symbol: SymbolRef, revision: number) =>
  orpc.research.revision.queryOptions({
    input: { symbol, revision },
    staleTime: Infinity,
  });

/**
 * Refetches research whenever the agent revises a report, its falsifiers are read against the
 * news, a forecast is made or settled, an exchange's day turns or its session opens or closes, or
 * it is cleared, and the calendar's dates reports hold with it; and research alone whenever a setting changes, since its coverage tells what
 * settings keep the falsifiers from being read.
 */
export function followResearchChanges(queryClient: QueryClient) {
  void forEachEvent(client.settings.changes(), () => {
    void queryClient.invalidateQueries({ queryKey: orpc.research.key() });
  });

  void forEachEvent(client.research.changes(), () => {
    void queryClient.invalidateQueries({ queryKey: orpc.research.key() });
    void queryClient.invalidateQueries({
      queryKey: orpc.calendar.research.key(),
    });
  });
}
