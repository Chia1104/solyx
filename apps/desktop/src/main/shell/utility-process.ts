import { join } from "node:path";

import { MessageChannelMain, utilityProcess } from "electron";

import { UtilityKind } from "../../utility/host.contract.ts";

/**
 * Each kind's entry, bundled beside main's dist/main. Fubon's SDK runs apart from
 * the backend since its calls block until Fubon answers, its native code could crash, and it moves
 * its process to the folder it logs to. The kernel runs apart since its native code could crash and
 * is loaded from beside the asar whose hash the binary checks, so its process is handed no port but
 * the backend's and holds nothing of it. Claude Code's adapter runs apart since it is a program of its
 * own, which takes over its process's input and output and hands its environment to Claude Code.
 */
const UTILITIES = {
  [UtilityKind.Fubon]: { entry: "utility/fubon.mjs", serviceName: "Fubon SDK" },
  [UtilityKind.Kernel]: { entry: "utility/kernel.mjs", serviceName: "Kernel" },
  [UtilityKind.ClaudeCode]: {
    entry: "adapter/claude-code.mjs",
    serviceName: "Claude Code adapter",
  },
} satisfies Record<UtilityKind, { entry: string; serviceName: string }>;

/**
 * Starts a utility process of `kind`, which serves the backend on the other end of the returned
 * port, taken as it starts. One given a `place` works there with that environment alone, and what it
 * prints is dropped, since it may hold what a conversation says.
 */
export function forkUtility(
  kind: UtilityKind,
  place?: { cwd: string; env: Record<string, string> }
) {
  const { entry, serviceName } = UTILITIES[kind];

  const child = utilityProcess.fork(
    join(import.meta.dirname, "..", entry),
    [],
    { serviceName, ...(place && { ...place, stdio: "ignore" }) }
  );

  const { port1, port2 } = new MessageChannelMain();

  child.postMessage(null, [port2]);

  return { child, port: port1 };
}
