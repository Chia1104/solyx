import type { ApprovalCall } from "@chia1104/motoko-core";
import { approvedBy } from "@chia1104/motoko-pi";
import type { AppExtension, CallApi, PiAutoApprove } from "@chia1104/motoko-pi";
import type { Context } from "@earendil-works/chord/context";
import type {
  Extension,
  ToolExecutionApi,
  ToolExecutionResult,
  ToolRegistration,
} from "@earendil-works/pi-durable";
import * as z from "zod";

import { StrategyApprover } from "@solyx/core/strategy";

import { ApprovalMode } from "./wire.ts";

/**
 * How a tool's calls pass the approval gate. `read` never asks; `guarded` asks as its
 * conversation's mode says; `unasked` is a tool the user lets run unasked, which asks only in a run
 * that asks every call.
 */
export const ToolTier = {
  Read: "read",
  Guarded: "guarded",
  Unasked: "unasked",
} as const;

export type ToolTier = (typeof ToolTier)[keyof typeof ToolTier];

/** The tiers the agent's policy asks about, unless the conversation bypasses it. */
export const GUARDED_TIERS: readonly string[] = [ToolTier.Guarded];

/** The tiers a run that asks every call adds to its own rule: every one that asks. */
export const ASKING_TIERS: readonly string[] = [
  ToolTier.Guarded,
  ToolTier.Unasked,
];

/** What a check reads of the call's conversation. */
export type CheckApi = Pick<CallApi, "conversationId" | "snapshot">;

/** A tool call's arguments, as pi-durable hands them to the tool. */
type ToolArguments = Parameters<ToolRegistration["execute"]>[0];

/**
 * Whether a call may run unasked in a conversation set to auto. A tool guarded without one always
 * asks there.
 */
export type AutoCheck = (
  call: ApprovalCall,
  api: CheckApi,
  context: Context
) => Promise<boolean>;

/**
 * Checks a call before the user is asked, so they are never asked about one that cannot run or
 * does nothing: it throws to refuse the call, returns the result to answer it unasked, or returns
 * nothing to leave the call to the gate. It runs once a call and the user may answer long after,
 * so the tool checks again, as it runs, whatever may have changed meanwhile.
 */
export type FirstCheck = (
  args: ToolArguments,
  api: CheckApi,
  context: Context
) => Promise<ToolExecutionResult | undefined>;

/** What a guarded tool's calls are checked with before the gate. */
export interface GuardChecks {
  auto?: AutoCheck;
  first?: FirstCheck;
}

/** Makes every call of a tool wait for the user to allow it, unless its conversation's mode lets it run. */
export type ToolGuard = (
  tool: ToolRegistration,
  checks?: GuardChecks
) => ToolRegistration;

/** Lets every call of a tool the user lets run unasked do so, except in a run that asks every call. */
export type UnaskedGuard = (tool: ToolRegistration) => ToolRegistration;

/** How the host's tools pass the approval gate. */
export interface ToolGuards {
  guard: ToolGuard;
  unasked: UnaskedGuard;
}

/**
 * Who let a guarded call through, as Motoko stored the decision of the call's own task: the user,
 * its tool's check, or else the conversation's mode, which asked no one.
 */
export async function approverOf(
  api: Pick<
    ToolExecutionApi,
    "conversationId" | "taskId" | "callId" | "snapshot"
  >,
  context: Context
): Promise<StrategyApprover> {
  switch (await approvedBy(api, context)) {
    case "operator":
      return StrategyApprover.User;
    case "auto":
      return StrategyApprover.Check;
    default:
      return StrategyApprover.Mode;
  }
}

/** Parses a call's arguments, then runs `check`, which throws to refuse the call. */
export function checkFirst<Schema extends z.ZodType>(
  schema: Schema,
  check: (args: z.infer<Schema>, api: CheckApi) => void | Promise<void>
): FirstCheck {
  return async (args, api) => {
    const parsed = schema.safeParse(args);

    if (!parsed.success) throw new Error(z.prettifyError(parsed.error));

    await check(parsed.data, api);

    return undefined;
  };
}

interface GuardedTool extends GuardChecks {
  tier: ToolTier;
}

/** What the runtime keeps in a session's metadata. */
const metadataSchema = z.object({ approvalMode: z.enum(ApprovalMode) });

/** The tools of one toolset, with the tier and checks of each that must ask. */
export interface GuardedToolset {
  guards: ToolGuards;
  /** An extension of the toolset's as Motoko's gate judges it: its tools' tiers, and their first checks where one has any. */
  gated(extension: Extension): AppExtension;
}

/**
 * The approval gate's side that is the app's: the tiers and first checks the toolset's tools carry,
 * and `autoApprove`, which lets a call run unasked in a conversation set to auto once its tool's
 * check says so. A check that fails or cannot answer means the user is asked.
 */
export function createToolGate() {
  let tools = new Map<string, GuardedTool>();

  const autoApprove: PiAutoApprove = async (call, api, context) => {
    const auto = tools.get(call.toolName)?.auto;
    const mode = metadataSchema.safeParse(call.metadata).data?.approvalMode;

    if (!auto || mode !== ApprovalMode.Auto) return false;

    try {
      return await auto(call, api, context);
    } catch {
      // A judgement that fails is no judgement, so the user is asked.
      return false;
    }
  };

  return {
    autoApprove,

    /** A toolset's guards, whose auto checks hold once `use` puts them in place. */
    toolset(): GuardedToolset & { use(): void } {
      const named = new Map<string, GuardedTool>();

      return {
        guards: {
          guard(tool, checks) {
            named.set(tool.name, { tier: ToolTier.Guarded, ...checks });

            return tool;
          },
          unasked(tool) {
            named.set(tool.name, { tier: ToolTier.Unasked });

            return tool;
          },
        },
        gated: (extension) => ({
          extension,
          tier: (toolName) => named.get(toolName)?.tier ?? ToolTier.Read,
          // Motoko keeps what a check said with every call of the extension's, so one without any has none.
          ...(extension.tools?.some(({ name }) => named.get(name)?.first) && {
            check: (call, api, context) =>
              named.get(call.name)?.first?.(call.arguments, api, context),
          }),
        }),
        use() {
          tools = named;
        },
      };
    },
  };
}
