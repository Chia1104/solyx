import { toolState, validated } from "@chia1104/motoko-core";
import type { ToolContext, ToolDefinition } from "@chia1104/motoko-core";
import type { ToolHookCall } from "@earendil-works/pi-durable";

import { ToolTier } from "../../src/approval.ts";

/** A call's arguments, as a model writes them. */
export type ToolArguments = ToolHookCall["arguments"];

/** What a tool's `execute` gets of the call `requestId`, in a conversation that keeps no state yet. */
export const callContext = (requestId = "call-1"): ToolContext => ({
  ports: {},
  signal: new AbortController().signal,
  scope: { kind: "solyx", name: "test" },
  sessionId: "7",
  toolCallId: requestId,
  requestId,
  state: toolState(() => undefined).state,
  output: () => undefined,
  update: async () => undefined,
});

/**
 * Runs a call of the tool `name` as a runtime does: its `check`, then the question a guarded tool
 * waits on, which `asked` hears and which is allowed, then the tool.
 */
export async function callTool(
  tools: readonly ToolDefinition[],
  name: string,
  params: ToolArguments,
  {
    call = callContext(),
    asked,
  }: { call?: ToolContext; asked?: (params: ToolArguments) => void } = {}
) {
  const tool = tools.find((candidate) => candidate.name === name);

  if (tool?.kind !== "app") throw new Error(`No tool ${name}`);

  const args = validated(tool.parameters, params);

  if (!args.success) throw new Error(args.error);

  const answer = await tool.check?.(args.data, call);

  if (answer) return answer;

  if (tool.tier === ToolTier.Guarded) asked?.(params);

  return tool.execute(args.data, call);
}
