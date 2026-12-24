import { isBusy } from "@chia1104/motoko-wire";
import type { MotokoSessionView } from "@chia1104/motoko-wire";
import { isEqual } from "es-toolkit";

/** The calls waiting for the user to allow them, by conversation, as the runs' views tell of them. */
export function createWaitingCalls() {
  const waiting = new Map<string, readonly string[]>();
  const running = new Set<string>();

  return {
    /**
     * Takes a conversation's view as its latest event folds it, and says whether a run started or
     * ended or a call began or stopped waiting.
     */
    follow(sessionId: string, view: MotokoSessionView): boolean {
      const asked = view.pendingApprovals;
      const busy = isBusy(view);

      const changed =
        !isEqual(waiting.get(sessionId) ?? [], asked) ||
        busy !== running.has(sessionId);

      if (asked.length > 0) waiting.set(sessionId, asked);
      else waiting.delete(sessionId);

      if (busy) running.add(sessionId);
      else running.delete(sessionId);

      return changed;
    },

    /** Drops what a conversation since deleted was asked. */
    forget(sessionId: string) {
      waiting.delete(sessionId);
      running.delete(sessionId);
    },

    /** The conversations with a call waiting. */
    sessions: (): string[] => [...waiting.keys()],
  };
}
