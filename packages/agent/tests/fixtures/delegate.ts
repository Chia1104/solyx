import {
  finishDelegate,
  startDelegate,
  validated,
} from "@chia1104/motoko-core";
import type {
  DelegateAnswer,
  DelegateDefinition,
  StartedTask,
} from "@chia1104/motoko-core";
import type { ToolHookCall } from "@earendil-works/pi-durable";

/** What a sub-agent answered its task, or why its run ended without an answer. */
export type Answered = Pick<DelegateAnswer, "data"> | { failed: string };

/** Runs a delegate's call as a runtime does, with `answer` in the place of its sub-agents. */
export async function runDelegate(
  tool: DelegateDefinition,
  params: ToolHookCall["arguments"],
  answer: (task: StartedTask) => Answered,
  callId = "call-1"
) {
  const args = validated(tool.parameters, params);

  if (!args.success) throw new Error(args.error);

  const context = async () => ({
    ports: {},
    signal: new AbortController().signal,
    scope: { kind: "solyx", name: "test" },
    sessionId: "7",
    toolCallId: callId,
    requestId: `delegate:${callId}`,
  });

  const started = await startDelegate(tool, args.data, context);

  if ("result" in started) return started.result;

  const answers = started.tasks.map((task): DelegateAnswer => {
    const answered = answer(task);
    const named = { key: task.key, agent: task.agent, sessionId: task.key };

    return "failed" in answered
      ? { ...named, text: answered.failed, isError: true }
      : {
          ...named,
          text: JSON.stringify(answered.data),
          isError: false,
          data: answered.data,
        };
  });

  // What a call started is kept as JSON while its sub-agents work.
  const { state } = JSON.parse(JSON.stringify(started));

  return finishDelegate(tool, args.data, { answers, state }, context);
}
