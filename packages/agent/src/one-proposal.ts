import {
  LiveDoc,
  ToolResultEntry,
  ToolTask,
  hook,
} from "@earendil-works/pi-durable";
import type { EntryRecord } from "@earendil-works/pi-durable";
import * as z from "zod";

import { conversationEntries } from "./transcript.ts";
import { AgentToolName } from "./wire.ts";

const PROPOSING = new Set<string>([
  AgentToolName.ProposeOrder,
  AgentToolName.ProposeExit,
]);

// How pi-durable marks the result of a call that was refused before its tool ran.
const NEVER_RAN = new Set(["blocked", "invalid_arguments", "tool_unavailable"]);

const resultSchema = z.object({
  diagnostics: z.array(z.object({ code: z.string().optional() })),
});

/**
 * Whether a run's entries, whose last reply made the call `callId`, hold another call before it that
 * took the reply's one proposal. A call refused before its tool ran took none; one that failed or
 * was cut off may have proposed, so it did.
 */
function proposedBefore(
  entries: readonly EntryRecord[],
  callId: string
): boolean {
  let earlier = 0;
  let round: string[] = [];

  for (const entry of entries) {
    for (const message of entry.model ?? []) {
      if (message.role === "assistant") {
        earlier += round.length;
        round = message.content.flatMap((part) =>
          part.type === "toolCall" && PROPOSING.has(part.name) ? [part.id] : []
        );
      } else if (
        message.role === "toolResult" &&
        entry.kind === ToolResultEntry.kind &&
        resultSchema
          .safeParse(entry.data)
          .data?.diagnostics.some(({ code }) => NEVER_RAN.has(code ?? ""))
      ) {
        round = round.filter((id) => id !== message.toolCallId);
      }
    }
  }

  // Two of one id cannot be told apart, so neither passes.
  return (
    earlier > 0 ||
    round[0] !== callId ||
    round.filter((id) => id === callId).length > 1
  );
}

/**
 * Holds a reply to one proposal, whichever tool makes it, before the call runs: of calls the model
 * makes at once, the first in its reply is the one.
 */
export const oneProposal = hook(ToolTask, {
  async beforeTool(call, api, context) {
    if (!PROPOSING.has(call.name)) return undefined;

    const live = await api.snapshot(LiveDoc, api.conversationId, context);

    const entries = await conversationEntries(api, context, live?.run?.first);

    return proposedBefore(entries, call.id)
      ? {
          block:
            "Only one proposal per reply; ask the user before proposing another",
        }
      : undefined;
  },
});
