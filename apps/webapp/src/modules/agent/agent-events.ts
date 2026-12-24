import type { MotokoEventType } from "@chia1104/motoko-wire";
import type { QueryClient } from "@tanstack/react-query";

import { client, forEachEvent, orpc } from "../../app/rpc.ts";

// A run reorders the conversations as it starts and ends, and its wrap-up may have named one.
const LISTED = new Set<MotokoEventType>(["run:start", "run:end", "wrapup:end"]);

// What is stored in a conversation, which its next request holds.
const CONTEXT = new Set<MotokoEventType>([
  "user",
  "assistant:end",
  "tool:end",
  "session:compacted",
]);

/**
 * Reads again what a conversation's events change elsewhere in the window: the conversations, the
 * scheduled tasks a run ending frees, a conversation's context, and whether the store failed once
 * it says so. Each thread follows its own conversation's events through `motoko`.
 */
export function followAgentEvents(queryClient: QueryClient) {
  void forEachEvent(client.agent.events(), ({ sessionId, event }) => {
    if (LISTED.has(event.type)) {
      void queryClient.invalidateQueries({
        queryKey: orpc.agent.sessions.key(),
      });
    }

    if (event.type === "run:end") {
      void queryClient.invalidateQueries({
        queryKey: orpc.schedules.list.key(),
      });
    }

    if (CONTEXT.has(event.type)) {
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
