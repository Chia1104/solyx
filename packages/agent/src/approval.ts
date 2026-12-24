import type { AutoApprove } from "@chia1104/motoko-core";
import { approvedBy } from "@chia1104/motoko-pi";
import type { AppExtension } from "@chia1104/motoko-pi";
import type { Context } from "@earendil-works/chord/context";
import type { JsonValue } from "@earendil-works/chord/json";
import { defineExtension, hook, ToolTask } from "@earendil-works/pi-durable";
import type {
  Extension,
  HookApi,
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

/**
 * Motoko refuses a rule naming a tier no tool has, and a run keeps the rule it started with while the
 * user may switch a tool to another tier. So each asking tier always has a tool, which neither the
 * model nor a script may call.
 */
const PLACEHOLDERS = new Map(
  ASKING_TIERS.map((tier) => [`solyx_tier_${tier}`, tier])
);

/** What a check reads of the call's conversation. */
export type CheckApi = Pick<HookApi, "conversationId" | "snapshot">;

/** A tool call's arguments, as pi-durable hands them to the tool. */
type ToolArguments = Parameters<ToolRegistration["execute"]>[0];

/**
 * Whether a call may run unasked in a conversation set to auto. A tool guarded without one always
 * asks there.
 */
export type AutoCheck = (
  args: ToolArguments,
  api: CheckApi,
  context: Context
) => Promise<boolean>;

/**
 * Checks a call before the user is asked, so they are never asked about one that cannot run or
 * does nothing: it throws to refuse the call, returns the result to answer it unasked, or returns
 * nothing to leave the call to the gate.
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

// A call a first check answered is blocked before the gate, and its answer stands in for the block.
const ANSWERED = "solyx: answered before the gate";

const ANSWER_MEMO = "solyx.answer";

const AUTO_MEMO = "solyx.auto";

/** The tools of one toolset, with the tier and checks of each that must ask. */
export interface GuardedToolset {
  guards: ToolGuards;
  /** A tool's tier; one no guard named never asks. */
  tierOf(toolName: string): ToolTier;
}

/**
 * The approval gate's side that is the app's: the tiers the toolset's tools carry, the checks that
 * run before the gate, and `autoApprove`, which lets a call run unasked in a conversation set to
 * auto once its tool's check says so. A check that fails or cannot answer means the user is asked.
 */
export function createToolGate(modeOf: (sessionId: string) => ApprovalMode) {
  let tools = new Map<string, GuardedTool>();

  // What each call's auto check said, by session and call, from the hook to `autoApprove`, which
  // the gate asks right after the app's hooks.
  const verdicts = new Map<string, boolean>();

  const verdictKey = (sessionId: string, callId: string) =>
    `${sessionId}\n${callId}`;

  async function judge(
    check: AutoCheck,
    args: ToolArguments,
    api: HookApi,
    context: Context
  ) {
    const kept = await api.memo<boolean>(AUTO_MEMO, context);

    if (kept !== undefined) return kept;

    let harmless = false;

    try {
      harmless = await check(args, api, context);
    } catch {
      // A judgement that fails is no judgement, so the user is asked.
    }

    return api.memo(AUTO_MEMO, harmless, context);
  }

  const checks: Extension = defineExtension({
    name: "solyx-checks",
    tools: [...PLACEHOLDERS.keys()].map((name) => ({
      name,
      description: "Never offered.",
      parameters: { type: "object", properties: {} },
      callers: [],
      execute: () => Promise.reject(new Error("Nothing may call this")),
    })),
    hooks: [
      hook(ToolTask, {
        async beforeTool(call, api, context) {
          const tool = tools.get(call.name);

          if (!tool) return undefined;

          // A throw blocks the call with its message, before anyone is asked.
          const answer = await tool.first?.(call.arguments, api, context);

          if (answer) {
            // SAFETY: a tool result is JSON, as pi-durable stores it.
            await api.memo(ANSWER_MEMO, answer as JsonValue, context);

            return { block: ANSWERED };
          }

          const sessionId = String(api.conversationId);

          if (tool.auto && modeOf(sessionId) === ApprovalMode.Auto) {
            verdicts.set(
              verdictKey(sessionId, call.id),
              await judge(tool.auto, call.arguments, api, context)
            );
          }

          return undefined;
        },

        async afterTool(_call, result, api, context) {
          const answered = result.diagnostics?.some(
            (each) => each.code === "blocked" && each.message.endsWith(ANSWERED)
          );

          if (!answered) return undefined;

          // SAFETY: the memo holds the result the first check returned.
          return (await api.memo(ANSWER_MEMO, context)) as
            | ToolExecutionResult
            | undefined;
        },
      }),
    ],
  });

  const autoApprove: AutoApprove = ({ sessionId, toolCallId, metadata }) => {
    const key = verdictKey(sessionId, toolCallId);
    const verdict = verdicts.get(key);

    verdicts.delete(key);

    return (
      verdict === true &&
      metadataSchema.safeParse(metadata).data?.approvalMode ===
        ApprovalMode.Auto
    );
  };

  return {
    /** The hooks that run each tool's checks, and a tool of each tier that asks; offered with every toolset. */
    checks: {
      extension: checks,
      tier: (toolName) => PLACEHOLDERS.get(toolName),
    } satisfies AppExtension,
    autoApprove,

    /** A toolset's guards, whose tiers and checks hold once `use` puts them in place. */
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
        tierOf: (toolName) => tools.get(toolName)?.tier ?? ToolTier.Read,
        use() {
          tools = named;
        },
      };
    },
  };
}

/** What the runtime keeps in a session's metadata. */
const metadataSchema = z.object({ approvalMode: z.enum(ApprovalMode) });
