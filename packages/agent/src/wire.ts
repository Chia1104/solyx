/**
 * What the agent's conversations, tools and messages are made of, as the backend and a renderer
 * both read them: approval modes, what a message names, and each tool's arguments and details.
 * It imports nothing from pi, so the renderer can use it.
 */

import type { RunStatus } from "@chia1104/motoko-wire";
import { uniq } from "es-toolkit";
import * as z from "zod";

import { ruleStrategySchema, tradeCostsSchema } from "@solyx/core/backtest";
import { intervalSchema } from "@solyx/core/candles";
import { EVERY_CHANGE, changeScopeSchema } from "@solyx/core/changes";
import { councilSchema } from "@solyx/core/council";
import { marketSchema, symbolRefSchema } from "@solyx/core/market";
import {
  memoryBodySchema,
  memoryDescriptionSchema,
  memoryKindSchema,
} from "@solyx/core/memory";
import {
  DEFAULT_SCHEDULE_CALLS,
  MAX_SCHEDULE_CALLS,
  MIN_INTERVAL_MINUTES,
  ScheduleApproval,
  ScheduleKind,
  scheduledTaskDraftSchema,
} from "@solyx/core/schedule";
import { sectorQuoteSchema } from "@solyx/core/sectors";
import { strategyChangeSchema, strategyNameSchema } from "@solyx/core/strategy";
import { themeDraftSchema } from "@solyx/core/theme";
import { isEnumValue } from "@solyx/utils/is";

import type { AttachmentView } from "./attachment.ts";
import { agentModelPickSchema } from "./providers.ts";
import type { AgentModelRef, AgentThinking } from "./providers.ts";

/** How a conversation's calls that must ask get past the approval gate. */
export const ApprovalMode = {
  /** Each call waits for the user to allow it. */
  Ask: "ask",
  /** A call runs unasked where its tool's own auto check passes it; every other call asks. */
  Auto: "auto",
  /** Calls run without asking, shell commands included. */
  Bypass: "bypass",
} as const;

export type ApprovalMode = (typeof ApprovalMode)[keyof typeof ApprovalMode];

export const approvalModeSchema = z.enum(ApprovalMode);

/** The scheduled task that started a conversation, as it was named then. */
export interface SessionSchedule {
  id: string;
  name: string;
}

/** One conversation with the agent. */
export interface AgentSession {
  id: string;
  /** Empty until the first message names it. */
  title: string;
  /** What it was doing as it was read: a run, a call that waits for the user, or nothing. */
  status: RunStatus;
  createdAt: number;
  updatedAt: number;
  approvalMode: ApprovalMode;
  /** The model the user picked for it; `null` follows the default model. */
  model: AgentModelRef | null;
  /** How long its model thinks; `null` follows the default. */
  thinking: AgentThinking | null;
  /** The scheduled task that started it while nobody watched; `null` for one the user started. */
  schedule: SessionSchedule | null;
}

/** A message taken back before the agent read it, for its user to change and send again. */
export interface TakenBackMessage {
  /** What `send` answered it with. */
  submissionId: string;
  text: string;
  /** The files it carried. */
  attachments: AttachmentView[];
}

/** What a new conversation starts on, picked before its first message. */
export const agentSessionSetupSchema = agentModelPickSchema.extend({
  approvalMode: approvalModeSchema,
});

export type AgentSessionSetup = z.infer<typeof agentSessionSetupSchema>;

// `@` opens a code where no letter or digit precedes it, so an address is not read as one, and a
// trailing full stop is not part of it. A Chinese input method writes the full-width forms.
const MENTION = /(?<![0-9A-Za-z])[@＠]([0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)/g;

// Names as the Agent Skills format allows them.
const COMMAND = /^(\s*)([/／]([a-z0-9]+(?:-[a-z0-9]+)*))(?=\s|$)/;

/** What a leading `/name` asks the app itself to do, so no skill of that name can be asked for. */
export const AgentCommand = {
  /** Summarize the conversation's older messages; what follows the name guides the summary. */
  Compact: "compact",
} as const;

export type AgentCommand = (typeof AgentCommand)[keyof typeof AgentCommand];

/** What the grammar reads a stretch of a message as. */
export const MessagePartKind = {
  Text: "text",
  /** A leading `/name`, asking for a skill. */
  Skill: "skill",
  /** A leading `/name` that is an `AgentCommand`. */
  Command: "command",
  /** `@` and a code, naming a listing. */
  Listing: "listing",
} as const;

export type MessagePartKind =
  (typeof MessagePartKind)[keyof typeof MessagePartKind];

export type MessagePart =
  | { kind: typeof MessagePartKind.Text; text: string }
  | { kind: typeof MessagePartKind.Skill; text: string; name: string }
  | { kind: typeof MessagePartKind.Command; text: string; name: AgentCommand }
  | { kind: typeof MessagePartKind.Listing; text: string; code: string };

/**
 * A message cut, in order, into its text and what it names: the skill or command a leading
 * `/name` asks for and each code `@` marks, upper-cased. Whether they name a skill or a listing the app knows is
 * for whoever reads them to resolve.
 */
export function messageParts(text: string): MessagePart[] {
  const parts: MessagePart[] = [];
  const command = COMMAND.exec(text);

  let at = 0;

  const plain = (end: number) => {
    if (end > at)
      parts.push({ kind: MessagePartKind.Text, text: text.slice(at, end) });
  };

  if (command) {
    const [, space, token, name] = command;

    parts.push(
      { kind: MessagePartKind.Text, text: space },
      isEnumValue(AgentCommand, name)
        ? { kind: MessagePartKind.Command, text: token, name }
        : { kind: MessagePartKind.Skill, text: token, name }
    );
    at = command[0].length;
  }

  // A `/name` holds no `@`, so every mention lies past it.
  for (const mention of text.matchAll(MENTION)) {
    plain(mention.index);
    parts.push({
      kind: MessagePartKind.Listing,
      text: mention[0],
      code: mention[1].toUpperCase(),
    });
    at = mention.index + mention[0].length;
  }

  plain(text.length);

  return parts.filter((part) => part.text !== "");
}

/** The skill a message asks for and the codes it names, each once. */
export function messageTokens(text: string) {
  const parts = messageParts(text);

  return {
    skill: parts.flatMap((part) =>
      part.kind === MessagePartKind.Skill ? [part.name] : []
    )[0],
    codes: uniq(
      parts.flatMap((part) =>
        part.kind === MessagePartKind.Listing ? [part.code] : []
      )
    ),
  };
}

/** The command a message starts with, and what follows its name. */
export function messageCommand(text: string) {
  const command = COMMAND.exec(text);

  if (!command) return undefined;

  const [whole, , , name] = command;

  return isEnumValue(AgentCommand, name)
    ? { command: name, rest: text.slice(whole.length).trim() }
    : undefined;
}

/** The agent's tools, which the renderer labels and whose `details` it narrows by name. */
export const AgentToolName = {
  GetMarketStatus: "get_market_status",
  GetCandles: "get_candles",
  GetIndicators: "get_indicators",
  GetNews: "get_news",
  GetHeadlines: "get_headlines",
  GetWatchlist: "get_watchlist",
  SearchListings: "search_listings",
  GetCalendar: "get_calendar",
  GetAccount: "get_account",
  GetQuotes: "get_quotes",
  ListProposals: "list_proposals",
  CheckOrder: "check_order",
  ProposeOrder: "propose_order",
  ProposeExit: "propose_exit",
  ReadSkill: "read_skill",
  ToolSearch: "tool_search",
  RunAnalysis: "run_analysis",
  Codemode: "codemode",
  WebSearch: "web_search",
  ReadPage: "read_page",
  Recall: "recall",
  Remember: "remember",
  Forget: "forget",
  GetResearch: "get_research",
  GetFundamentals: "get_fundamentals",
  GetEstimates: "get_estimates",
  GetCompany: "get_company",
  GetBaseRates: "get_base_rates",
  GetFlows: "get_flows",
  GetMacro: "get_macro",
  GetSectors: "get_sectors",
  GetSectorMovers: "get_sector_movers",
  GetRotation: "get_rotation",
  ReviseReport: "revise_report",
  SubmitForecast: "submit_forecast",
  SearchHistory: "search_history",
  GetThemes: "get_themes",
  SaveTheme: "save_theme",
  SearchTheme: "search_theme",
  GetTasks: "get_tasks",
  GetTaskRuns: "get_task_runs",
  SaveTask: "save_task",
  RunTask: "run_task",
  ChangeWatchlist: "change_watchlist",
  GetSetup: "get_setup",
  ChangeSetting: "change_setting",
  GetStrategy: "get_strategy",
  AllowStrategy: "allow_strategy",
  SaveStrategy: "save_strategy",
  GetRuntimes: "get_runtimes",
  ReadAttachment: "read_attachment",
  /** pi-durable's name for the shell tool, whatever shell runs it. */
  Bash: "bash",
} as const;

export type AgentToolName = (typeof AgentToolName)[keyof typeof AgentToolName];

export const getStrategyArgumentsSchema = z.object({
  name: z
    .string()
    .describe("The strategy's name, as its folder and the prompt give it"),
});

export const allowStrategyArgumentsSchema = getStrategyArgumentsSchema.extend({
  version: z
    .string()
    .describe("The version get_strategy gave, which the files must still be"),
});

export const saveStrategyArgumentsSchema = strategyChangeSchema.extend({
  name: strategyNameSchema.describe(
    "The strategy's name, its folder's: lowercase letters, digits and single hyphens"
  ),
  version: z
    .string()
    .optional()
    .describe(
      "The version get_strategy gave, to change a strategy the files must still be; left out for a new one"
    ),
  files: strategyChangeSchema.shape.files.describe(
    "Each file to write whole, by its path from the strategy's folder: STRATEGY.md and the code for a new one, only those that change for another"
  ),
  remove: strategyChangeSchema.shape.remove.describe(
    "Files to remove, by their paths from the strategy's folder"
  ),
});

export type SaveStrategyArguments = z.infer<typeof saveStrategyArgumentsSchema>;

/** What a proposal's call left: the proposal, unless a vote rejected it, and the vote where one was held. */
export const proposeOrderDetailsSchema = z.object({
  proposalId: z.string().optional(),
  council: councilSchema.optional(),
});

export type ProposeOrderDetails = z.infer<typeof proposeOrderDetailsSchema>;

/** What a forecast's call left: the forecast, unless the call was refused. */
export const submitForecastDetailsSchema = z.object({
  symbol: symbolRefSchema,
  forecastId: z.string().optional(),
});

export type SubmitForecastDetails = z.infer<typeof submitForecastDetailsSchema>;

/** The sectors a call read and their market, so its thread maps them as the agent saw them. */
export const getSectorsDetailsSchema = z.object({
  market: marketSchema,
  sectors: z.array(sectorQuoteSchema),
});

export type GetSectorsDetails = z.infer<typeof getSectorsDetailsSchema>;

/** The arguments of the tools that run a script the agent wrote. */
export const scriptArgumentsSchema = z.object({
  code: z.string().min(1).describe("The body of an async function"),
});

/** The most single backtests a script's call keeps, so the thread can open each in the backtest panel. */
export const MAX_RAN_BACKTESTS = 20;

/** A single backtest a script ran with `backtest.rules`, as it asked for it. */
export const ranBacktestSchema = z.object({
  symbol: symbolRefSchema,
  interval: intervalSchema,
  since: z.string().optional(),
  strategy: ruleStrategySchema,
  capital: z.number().optional(),
  costs: tradeCostsSchema.partial().optional(),
  split: z
    .union([z.object({ day: z.string() }), z.object({ share: z.number() })])
    .optional(),
});

export type RanBacktest = z.infer<typeof ranBacktestSchema>;

export const runAnalysisDetailsSchema = z.object({
  /** What the script printed and returned, or how it failed. */
  output: z.string(),
  /** The different single backtests it ran, in the order it ran them. */
  backtests: z.array(ranBacktestSchema).max(MAX_RAN_BACKTESTS).optional(),
});

export type RunAnalysisDetails = z.infer<typeof runAnalysisDetailsSchema>;

export const bashArgumentsSchema = z.object({ command: z.string() });

export const readPageArgumentsSchema = z.object({
  url: z.url({ protocol: /^https?$/ }).describe("The page's full address"),
  find: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe(
      "Words that stand on the page as written, such as part of a headline: only the text around each place they stand comes back"
    ),
});

/** A theme the agent writes, or writes again whole under its id, once the user allows it. */
export const saveThemeArgumentsSchema = themeDraftSchema.extend({
  id: z
    .string()
    .optional()
    .describe(
      "A theme's id from get_themes, to write it again whole; left out, a new theme is kept"
    ),
  title: themeDraftSchema.shape.title.describe(
    "What is being watched, in a few words"
  ),
  thesis: themeDraftSchema.shape.thesis.describe(
    "Why it may come to matter to what the user holds, in a few sentences, in their language"
  ),
  queries: themeDraftSchema.shape.queries.describe(
    "What the app's news search asks for: a few words each, one per language the topic's news is written in"
  ),
  signposts: themeDraftSchema.shape.signposts.describe(
    "What would show it coming closer, each one thing that happens and that a headline could state, such as a port suspending operations"
  ),
  listings: themeDraftSchema.shape.listings.describe(
    "The listings it could reach, each with how; leave empty when none is clear yet"
  ),
});

/**
 * A scheduled task the agent writes, or writes again whole under its id, once the user allows it.
 * How it recurs is flat here, since models fill one object more surely than a choice of shapes;
 * `taskSchedule` reads it as the schedule it names.
 */
export const saveTaskArgumentsSchema = z.object({
  id: z
    .string()
    .optional()
    .describe(
      "A task's id from get_tasks, to write it again whole; left out, a new task is kept"
    ),
  name: scheduledTaskDraftSchema.shape.name.describe(
    "What the task is for, in a few words, in the user's language"
  ),
  prompt: scheduledTaskDraftSchema.shape.prompt.describe(
    "The message each run is sent, written as the user would send it and whole without this conversation, which a run never reads; a leading /name asks for a skill"
  ),
  when: z
    .enum(ScheduleKind)
    .describe(
      "interval: again every so many minutes. fixed-time: at one time of day. on-change: once something the app watches changed, of the kinds, listings and themes changeKinds, listings and themes name"
    ),
  everyMinutes: z
    .number()
    .int()
    .optional()
    .describe(
      `For interval, the span between runs; for on-change, the shortest span between two runs. From ${MIN_INTERVAL_MINUTES} minutes to a week`
    ),
  time: z
    .string()
    .optional()
    .describe(
      "For fixed-time, the time of day as HH:MM on the user's own clock, which the context gives"
    ),
  tradingDaysOf: marketSchema
    .nullable()
    .default(null)
    .describe(
      "For fixed-time, the market whose trading days it keeps to, read on the exchange's calendar; null runs every day"
    ),
  changeKinds: changeScopeSchema.shape.kinds
    .default([...EVERY_CHANGE.kinds])
    .describe(
      "For on-change, the kinds of change it runs for. falsifier-met: news may state one of a report's falsifiers. event-passed: the day of a report's event went by. signpost-met: news may state one of a theme's signposts"
    ),
  listings: changeScopeSchema.shape.listings
    .default(null)
    .describe(
      "For on-change, the listings whose reports it watches, each with its market; null for every listing the user holds and watches as each run finds them"
    ),
  themes: changeScopeSchema.shape.themes
    .default(null)
    .describe(
      "For on-change, the ids of the themes from get_themes whose signposts it watches; null for every theme"
    ),
  approval: z
    .enum(ScheduleApproval)
    .default(ScheduleApproval.Auto)
    .describe(
      "How a run nobody watches gets past a call that must ask. auto: a page its own searches found is read, a shell command or a strategy's code judged harmless runs, a new note is saved, and the rest waits for the user. ask: every such call waits, so the run rests at the first"
    ),
  maxToolCalls: scheduledTaskDraftSchema.shape.maxToolCalls
    .default(DEFAULT_SCHEDULE_CALLS)
    .describe(
      `The tool calls one run makes at most, from 1 to ${MAX_SCHEDULE_CALLS}; a run that reaches it answers with what it has. Fewer suits a task that needs a few calls, or a model that repeats its calls`
    ),
  maxRunCost: scheduledTaskDraftSchema.shape.maxRunCost
    .optional()
    .describe(
      "What one run may cost in US dollars before it has to answer with what it has; null for no limit. Left out, a task written again keeps its own and a new one has none. Set it only as the user asks"
    ),
  enabled: z
    .boolean()
    .default(true)
    .describe("False keeps the task without running it"),
});

export type SaveTaskArguments = z.infer<typeof saveTaskArgumentsSchema>;

/** The schedule a task's arguments name, for `scheduleSchema` to check: a part its kind needs may still be missing. */
export function taskSchedule({
  when,
  everyMinutes,
  time,
  tradingDaysOf,
  changeKinds,
  listings,
  themes,
}: SaveTaskArguments) {
  switch (when) {
    case ScheduleKind.Interval:
      return { kind: when, everyMinutes };
    case ScheduleKind.OnChange:
      return {
        kind: when,
        atMostEveryMinutes: everyMinutes,
        scope: { kinds: changeKinds, listings, themes },
      };
    case ScheduleKind.FixedTime:
      return { kind: when, time, tradingDaysOf };
  }
}

// As many as a reply would reasonably name; more is a list to write by hand.
const WATCHLIST_CHANGES = 20;

/** Listings the agent adds to the user's watchlist and takes off it, once the user allows it. */
export const changeWatchlistArgumentsSchema = z.object({
  add: z
    .array(symbolRefSchema)
    .max(WATCHLIST_CHANGES)
    .default([])
    .describe("Listings to start watching, each with its market"),
  remove: z
    .array(symbolRefSchema)
    .max(WATCHLIST_CHANGES)
    .default([])
    .describe("Watched listings to stop watching"),
});

/** A memory the agent saves, or rewrites whole under its id. */
export const rememberArgumentsSchema = z.object({
  id: z
    .string()
    .optional()
    .describe(
      "A memory's id from the list, to rewrite it whole; left out, a new memory is saved"
    ),
  kind: memoryKindSchema.describe(
    "profile: who the user is, their goals and limits, and how they trade; feedback: how they want you to work; note: a thesis or fact worth keeping"
  ),
  listing: symbolRefSchema
    .optional()
    .describe("The listing it is about, if one"),
  description: memoryDescriptionSchema.describe(
    "The one line the memory list shows: what it holds and when it matters. For profile and feedback, the rule itself"
  ),
  body: memoryBodySchema
    .default("")
    .describe("The details recall reads; may be empty"),
  distinct: z
    .boolean()
    .default(false)
    .describe(
      "True to save a new memory the app read as one already kept, once you checked that it holds something that one does not"
    ),
});

export const runTaskArgumentsSchema = z.object({
  id: z.string().describe("A task's id from get_tasks"),
});

export const forgetArgumentsSchema = z.object({
  id: z.string().describe("A memory's id from the list"),
});

/** A setting the agent changes once the user allows it, as the user reads it before they do. */
export const changeSettingArgumentsSchema = z.object({
  setting: z
    .string()
    .describe(
      "The setting's name as get_setup gives it, such as agent.thinking"
    ),
  value: z.string().describe("A value get_setup says the setting takes"),
});

export type SettingChange = z.infer<typeof changeSettingArgumentsSchema>;
