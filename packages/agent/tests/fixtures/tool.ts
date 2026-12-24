import { validated } from "@chia1104/motoko-core";
import type { ToolContext, ToolDefinition } from "@chia1104/motoko-core";
import type { ToolHookCall } from "@earendil-works/pi-durable";

/** A call's arguments, as a model writes them. */
export type ToolArguments = ToolHookCall["arguments"];

/** What a tool's `execute` gets of the call `requestId`, whose conversation keeps no state. */
export const callContext = (requestId = "call-1"): ToolContext => ({
  ports: {},
  signal: new AbortController().signal,
  scope: { kind: "solyx", name: "test" },
  sessionId: "7",
  toolCallId: requestId,
  requestId,
  state: {
    get: () => Promise.reject(new Error("No state here")),
    update() {
      throw new Error("No state here");
    },
  },
  output: () => undefined,
  update: async () => undefined,
});

/** Runs a call of the tool `name` as a runtime does once it passed its gate. */
export async function callTool(
  tools: readonly ToolDefinition[],
  name: string,
  params: ToolArguments,
  context = callContext()
) {
  const tool = tools.find((candidate) => candidate.name === name);

  if (tool?.kind !== "app") throw new Error(`No tool ${name}`);

  const args = validated(tool.parameters, params);

  if (!args.success) throw new Error(args.error);

  return tool.execute(args.data, context);
}
