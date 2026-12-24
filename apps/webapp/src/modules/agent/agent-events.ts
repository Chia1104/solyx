import type { QueryClient } from "@tanstack/react-query";

import { AgentUpdateType } from "@solyx/api/agent";

import { client, forEachEvent, orpc } from "../../app/rpc.ts";

// A run reorders the conversations as it starts and ends, and a name changes one of them.
const LISTED = new Set<AgentUpdateType>([
  AgentUpdateType.RunStart,
  AgentUpdateType.RunEnd,
  AgentUpdateType.Named,
]);

// What is stored in a conversation, which its next request holds.
const CONTEXT = new Set<AgentUpdateType>([
  AgentUpdateType.Message,
  AgentUpdateType.Reply,
  AgentUpdateType.CallEnd,
  AgentUpdateType.Compacted,
]);

/**
 * Reads again what a conversation's events change elsewhere in the window: the conversations, the
 * scheduled tasks a run ending frees, a conversation's context, and whether the store failed once
 * it says so. Each thread follows its own conversation's events through `motoko`.
 */
export function followAgentEvents(queryClient: QueryClient) {
  void forEachEvent(client.agent.events(), ({ sessionId, type }) => {
    if (LISTED.has(type)) {
      void queryClient.invalidateQueries({
        queryKey: orpc.agent.sessions.key(),
      });
    }

    if (type === AgentUpdateType.RunEnd) {
      void queryClient.invalidateQueries({
        queryKey: orpc.schedules.list.key(),
      });
    }

    if (CONTEXT.has(type)) {
      void queryClient.invalidateQueries({
        queryKey: orpc.agent.contextTokens.key({ input: sessionId }),
      });
    }
  });

  void forEachEvent(
    client.agent.storeFailures(),
    () =>
      void queryClient.invalidateQueries({
        queryKey: orpc.agent.storeFailed.key(),
      })
  );
}
