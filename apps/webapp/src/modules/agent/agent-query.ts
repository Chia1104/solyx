import { skipToken } from "@tanstack/react-query";

import { orpc } from "../../app/rpc.ts";

/** Most recently active first. */
export const agentSessionsQuery = () => orpc.agent.sessions.queryOptions();

/**
 * How many tokens the conversation's next request holds. Its events say when that changes (see
 * `followAgentEvents`), so it never goes stale on its own. A new conversation (`null`) holds none.
 */
export const contextTokensQuery = (id: string | null) =>
  orpc.agent.contextTokens.queryOptions({
    input: id ?? skipToken,
    staleTime: Infinity,
  });

/**
 * Whether the conversations' store failed. The main process says when it does (see
 * `followAgentEvents`), and only a restart undoes it, so it never goes stale on its own.
 */
export const agentStoreFailedQuery = () =>
  orpc.agent.storeFailed.queryOptions({ staleTime: Infinity });
