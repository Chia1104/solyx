import { useQuery } from "@tanstack/react-query";

import { isDecisionsReady, isWebSearchReady } from "@solyx/api/settings";
import { Market } from "@solyx/core/market";

import {
  agentSettingsQuery,
  decisionsSettingsQuery,
  secretsQuery,
  useMarketSources,
  webSearchSettingsQuery,
} from "./settings-query.ts";

/** Whether each part of the app that takes a key or a sign-in can run; `undefined` until it is known. */
export function useSetupState() {
  const { data: markets } = useMarketSources();
  const { data: agent } = useQuery(agentSettingsQuery());
  const { data: webSearch } = useQuery(webSearchSettingsQuery());
  const { data: decisions } = useQuery(decisionsSettingsQuery());
  const { data: secrets } = useQuery(secretsQuery());

  return {
    marketData: markets?.[Market.TW].ready,
    agent: agent?.ready,
    webSearch: webSearch && isWebSearchReady(webSearch),
    decisions: decisions && secrets && isDecisionsReady(decisions, secrets),
  };
}
