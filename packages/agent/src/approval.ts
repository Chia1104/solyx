import type { ApprovalCall, AutoApprove } from "@chia1104/motoko-core";
import * as z from "zod";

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

/** Whether a guarded call may run unasked in a conversation set to auto. */
export type AutoCheck = (call: ApprovalCall) => Promise<boolean>;

/**
 * Whether every risk a decisions model scored, each from 0 to 1, lies under `threshold`; `false`
 * where it scored none, since that judges nothing.
 */
export function unlikely(
  risks: Readonly<Record<string, number>> | undefined,
  threshold: number
) {
  const scored = Object.values(risks ?? {});

  return scored.length > 0 && scored.every((risk) => risk < threshold);
}

/** The auto check of each guarded tool that has one, by the tool's name. */
export type AutoChecks = Readonly<Record<string, AutoCheck>>;

/** What the runtime keeps in a session's metadata. */
const metadataSchema = z.object({ approvalMode: z.enum(ApprovalMode) });

/**
 * Lets a guarded call run unasked in a conversation set to auto once its tool's check says so. A
 * tool without a check always asks there, and a check that fails or cannot answer means the user
 * is asked.
 */
export const autoApproveBy =
  (checks: AutoChecks): AutoApprove =>
  async (call) => {
    const { toolName, metadata } = call;
    const check = Object.hasOwn(checks, toolName) && checks[toolName];
    const mode = metadataSchema.safeParse(metadata).data?.approvalMode;

    if (!check || mode !== ApprovalMode.Auto) return false;

    try {
      return await check(call);
    } catch {
      // A judgement that fails is no judgement, so the user is asked.
      return false;
    }
  };
