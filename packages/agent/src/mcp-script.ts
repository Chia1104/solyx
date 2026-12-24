import type { AppExtension } from "@chia1104/motoko-pi";
import { defineExtension } from "@earendil-works/pi-durable";
import { createCodemodeExtension } from "@earendil-works/pi-durable/codemode";

import { ToolTier } from "./approval.ts";
import type { McpExtensions } from "./mcp.ts";
import type { ScriptRunner } from "./script-runner.ts";

const NAME = "mcp-script";

/**
 * `codemode`: pi-durable's code mode, whose scripts call the tools that name scripts among their
 * callers, which are the MCP tools alone, each call under its tool's policy as a direct call is.
 * A script gets no models, and no environment, so what it prints is never written to a file. With
 * no server's tools to call, the agent goes without it.
 */
export function mcpScriptExtension(
  { tools }: Pick<McpExtensions, "tools">,
  scripts: Pick<ScriptRunner, "sandbox">
): AppExtension {
  if (!tools.extension.tools?.length) {
    return { extension: defineExtension({ name: NAME }) };
  }

  const codemode = createCodemodeExtension({
    sandbox: scripts.sandbox(),
    models: false,
  });

  return {
    tier: () => ToolTier.Read,
    extension: {
      ...codemode,
      name: NAME,
      tools: codemode.tools?.map((tool) => ({
        ...tool,
        execute: (args, api, context) =>
          tool.execute(args, { ...api, env: undefined }, context),
      })),
    },
  };
}
