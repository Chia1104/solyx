import type { MotokoEventType } from "@chia1104/motoko-wire";
import * as z from "zod";

import { intervalSchema } from "@solyx/core/candles";
import { marketSchema, symbolRefSchema } from "@solyx/core/market";
import { strategyNameSchema } from "@solyx/core/strategy";

import { accountTabSchema } from "./account-tab.ts";
import { backtestSetupSchema } from "./backtests.ts";
import { chartIndicatorSchema } from "./chart-indicator.ts";
import { listingTabSchema } from "./listing-tab.ts";
import { overviewTabSchema } from "./overview-tab.ts";
import { researchScopeSchema, researchTabSchema } from "./research-scope.ts";
import { settingsSectionSchema } from "./settings-section.ts";

export const ScreenKind = {
  Listing: "listing",
  Overview: "overview",
  Account: "account",
  Research: "research",
  Settings: "settings",
  Strategies: "strategies",
  Tasks: "tasks",
} as const;

export type ScreenKind = (typeof ScreenKind)[keyof typeof ScreenKind];

/** What the window shows while the user writes, which the agent is told about. */
export const agentScreenSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal(ScreenKind.Listing),
    symbol: symbolRefSchema,
    /** The exchange's name for it, as the renderer already shows it. */
    name: z.string().max(200).optional(),
    /** The view its page shows; the chart below is on screen only on the chart's. */
    tab: listingTabSchema,
    interval: intervalSchema,
    /** What its chart draws with its bars on that interval. */
    indicators: z.array(chartIndicatorSchema),
    /** Whether its bars make up for splits and what went ex, as the agent's indicators do, or stand as traded. */
    adjusted: z.boolean(),
    /** The single backtest the panel under its chart shows, as the panel ran it. */
    backtest: backtestSetupSchema.optional(),
  }),
  z.object({
    kind: z.literal(ScreenKind.Overview),
    tab: overviewTabSchema,
    /** The market the tab keeps to, as its address names it. */
    market: marketSchema.optional(),
  }),
  z.object({
    kind: z.literal(ScreenKind.Account),
    tab: accountTabSchema,
    /** The market the page keeps to, every one without it. */
    market: marketSchema.optional(),
  }),
  z.object({
    kind: z.literal(ScreenKind.Research),
    tab: researchTabSchema,
    /** Which reports its list keeps to. */
    scope: researchScopeSchema,
    /** The market the list keeps to, every one without it. */
    market: marketSchema.optional(),
  }),
  z.object({
    kind: z.literal(ScreenKind.Settings),
    section: settingsSectionSchema,
  }),
  z.object({
    kind: z.literal(ScreenKind.Strategies),
    /** The strategy whose page is open, where one is. */
    name: strategyNameSchema.optional(),
  }),
  z.object({ kind: z.literal(ScreenKind.Tasks) }),
]);

export type AgentScreen = z.infer<typeof agentScreenSchema>;

/** What happens in a conversation that changes what a window shows elsewhere, by Motoko's names for its events. */
export const AgentUpdateType = {
  RunStart: "run:start",
  RunEnd: "run:end",
  Message: "user",
  Reply: "assistant:end",
  CallEnd: "tool:end",
  Compacted: "session:compacted",
  /** A model named it, which is no event of Motoko's. */
  Named: "named",
  /** The user changed its model or approval mode, or deleted it, which are none either. */
  Changed: "changed",
} as const satisfies Record<string, MotokoEventType | "named" | "changed">;

export type AgentUpdateType =
  (typeof AgentUpdateType)[keyof typeof AgentUpdateType];

/** That this happened in a conversation, as every window hears it; what it holds, only a thread that follows the conversation reads. */
export interface AgentUpdate {
  sessionId: string;
  type: AgentUpdateType;
}

/** The longest reason the user may give the agent for declining a call. */
export const MAX_COMMENT_LENGTH = 500;

/** The most of a file's text a preview shows, since a file may hold far more than a page draws at once. */
export const PREVIEW_CHARACTERS = 100_000;

/** A file's text as a preview shows it: its first `PREVIEW_CHARACTERS`, and how many it holds. */
export interface FileText {
  text: string;
  characters: number;
}

export const previewText = (text: string): FileText => ({
  text: text.slice(0, PREVIEW_CHARACTERS),
  characters: text.length,
});
