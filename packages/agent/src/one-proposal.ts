import { runInputs } from "@chia1104/motoko-pi";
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

/** The tools a message's one proposal is made with. */
export const PROPOSING: ReadonlySet<string> = new Set<string>([
  AgentToolName.ProposeOrder,
  AgentToolName.ProposeExit,
]);

/** What the model reads of a proposal past a message's first. */
export const PROPOSAL_TAKEN =
  "Only one proposal per reply; ask the user before proposing another";

// How pi-durable marks the result of a call that was refused before its tool ran.
const NEVER_RAN = new Set(["blocked", "invalid_arguments", "tool_unavailable"]);

const resultSchema = z.object({
  diagnostics: z.array(z.object({ code: z.string().optional() })),
});

/**
 * Whether entries of a run, whose last reply made the call `callId`, hold another call before it that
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
 * Holds the agent to one proposal for each message of the user's, whichever tool makes it, before
 * the call runs: of calls the model makes at once, the first in its reply is the one. A message that
 * joined the run asks anew, so what was proposed before it does not count.
 */
export const oneProposal = hook(ToolTask, {
  async beforeTool(call, api, context) {
    if (!PROPOSING.has(call.name)) return undefined;

    const live = await api.snapshot(LiveDoc, api.conversationId, context);
    const entries = await conversationEntries(api, context, live?.run?.first);
    const asked = (await runInputs(api, context)).at(-1)?.entryId ?? 0;

    return proposedBefore(
      entries.filter(({ id }) => id >= asked),
      call.id
    )
      ? { block: PROPOSAL_TAKEN }
      : undefined;
  },
});
