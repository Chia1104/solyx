import { RUN_COST_LIMIT_TEXT } from "@chia1104/motoko-core";
import { contentText } from "@earendil-works/pi-ai";
import { GenerationTask, LiveDoc, hook } from "@earendil-works/pi-durable";
import type { EntryId, HookApi } from "@earendil-works/pi-durable";

type HookContext = Parameters<HookApi["agent"]>[0];

export interface RunHooksOptions {
  /** The tool rounds a run has to answer in, counting the first that had a call refused. */
  answeringTurns: number;
  /** Puts what its next run goes on onto a conversation whose run asks its model no more. */
  prepareNext(sessionId: string): Promise<void>;
  /** Ends the run of a conversation held to a cost limit at its tool round `turns` at the latest. */
  endBy(sessionId: string, turns: number): Promise<void>;
}

/**
 * Whether one of a round's calls reads as refused by the run's cost limit. Motoko marks such a
 * result only as an error with these words alone, so output that quotes them, as a page may, is not
 * one; a tool that fails with them can at most end a run that has a limit early.
 */
async function refusedForCost(
  results: readonly EntryId[],
  api: HookApi,
  context: HookContext
) {
  const entries = await Promise.all(
    results.map((id) => api.entry(id, context))
  );

  return entries
    .flatMap((entry) => entry?.model ?? [])
    .some(
      (message) =>
        message.role === "toolResult" &&
        message.isError &&
        contentText(message.content) === RUN_COST_LIMIT_TEXT
    );
}

/**
 * What a conversation does as its run ends. A message sent to join the run that found no tool round
 * left starts the next one, and Motoko takes no change with such a message, so what that run goes on
 * is put on the conversation before the run ends. A run past its cost limit only has its calls
 * refused, each at the price of another request, so its rounds are bounded from the first refusal.
 */
export const runHooks = ({
  answeringTurns,
  prepareNext,
  endBy,
}: RunHooksOptions) =>
  hook(GenerationTask, {
    async onYield(_answer, api) {
      await prepareNext(String(api.conversationId));

      return undefined;
    },
    async afterTools(_assistant, results, api, context) {
      const sessionId = String(api.conversationId);
      const live = await api.snapshot(LiveDoc, api.conversationId, context);
      const turns = live?.run?.turns ?? 0;
      const { maxTurns = Infinity } = await api.agent(context);

      // The round read its bound as it began, so what changes here is for the rounds after it.
      if (turns >= maxTurns) {
        await prepareNext(sessionId);
      } else if (await refusedForCost(results, api, context)) {
        const last = turns + answeringTurns - 1;

        if (last < maxTurns) await endBy(sessionId, last);
      }

      return undefined;
    },
  });
