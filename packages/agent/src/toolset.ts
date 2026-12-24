import type { Extension } from "@earendil-works/pi-durable";

/** The extensions a host gives the agent at one moment. */
export interface Toolset {
  /** Extensions whose tools and prompt sections ride every request. */
  offered: readonly Extension[];
  /** Extensions whose tools wait until the agent loads them into its conversation. */
  deferred: readonly Extension[];
  /**
   * Extensions the sub-agents of the agent's delegates run with, which take none of the others. They
   * hold hooks alone, since a sub-agent has only its own tools.
   */
  delegated?: readonly Extension[];
}

/**
 * An extension as the agent installs it. A tool that does not name its callers is the model's
 * alone, so a script reaches only the tools that name scripts; a deferred extension's tools are
 * kept from the model until it loads them.
 */
export function installable(
  extension: Extension,
  deferred: boolean
): Extension {
  return {
    ...extension,
    ...(extension.tools && {
      tools: extension.tools.map((tool) => ({
        ...tool,
        callers: tool.callers ?? ["model"],
        ...(deferred && { deferred: true as const }),
      })),
    }),
  };
}
