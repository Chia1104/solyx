import type {
  ChildSession,
  CompactionItem,
  MessageItem,
  RunNoticeItem,
  SessionViewItem,
  ToolItem,
  ToolStatus,
} from "@chia1104/motoko-wire";

import {
  AgentToolName,
  getSectorsDetailsSchema,
  proposeOrderDetailsSchema,
  runAnalysisDetailsSchema,
  submitForecastDetailsSchema,
} from "@solyx/agent/wire";
import { forecastDraftSchema } from "@solyx/core/forecast";

/** A vote the MAGI are holding on what a call would propose or keep. */
export interface HeldVote {
  /** The sessions the units answer in, each keyed by its unit. */
  units: readonly ChildSession[];
  /** What a forecast's scenarios are called, each a motion of its own; none for an order, which is one. */
  scenarios?: string[];
}

const scenariosSchema = forecastDraftSchema.pick({ scenarios: true });

/** The vote a running call waits on, once its units are asked; its result holds the vote after that. */
function heldVote(tool: ToolItem): HeldVote | undefined {
  if (tool.status !== "running" || !tool.children?.length) return undefined;

  if (tool.toolName === AgentToolName.ProposeOrder) {
    return { units: tool.children };
  }

  const asked =
    tool.toolName === AgentToolName.SubmitForecast
      ? scenariosSchema.safeParse(tool.args).data
      : undefined;

  return (
    asked && {
      units: tool.children,
      scenarios: asked.scenarios.map(({ label }) => label),
    }
  );
}

/** What a call holds for the user to act on or read: its proposal, vote, forecast, map or backtests. */
export function callCards(tool: ToolItem) {
  const vote = heldVote(tool);
  const ok = tool.status === "ok";

  const proposal =
    ok &&
    (tool.toolName === AgentToolName.ProposeOrder ||
      tool.toolName === AgentToolName.ProposeExit)
      ? proposeOrderDetailsSchema.safeParse(tool.details).data
      : undefined;

  const forecast =
    ok && tool.toolName === AgentToolName.SubmitForecast
      ? submitForecastDetailsSchema.safeParse(tool.details).data
      : undefined;

  // The sectors as the call read them, not as they trade now, so the map agrees with the reply.
  const sectors =
    ok && tool.toolName === AgentToolName.GetSectors
      ? getSectorsDetailsSchema.safeParse(tool.details).data
      : undefined;

  const backtests =
    tool.toolName === AgentToolName.RunAnalysis
      ? runAnalysisDetailsSchema.safeParse(tool.details).data?.backtests
      : undefined;

  return { vote, proposal, forecast, sectors, backtests };
}

/** Whether the call, or a call its script made, waits for the user to allow it. */
export const waitsOnUser = (tool: ToolItem) =>
  tool.status === "awaiting_approval" ||
  (tool.nestedApprovals ?? []).some(
    (question) => question.approval === undefined
  );

/** Whether a call waits on the user or holds something for them, so it stays in view. */
function holdsCard(tool: ToolItem) {
  if (waitsOnUser(tool)) return true;

  const { vote, proposal, forecast, sectors, backtests } = callCards(tool);

  return Boolean(
    vote ||
    proposal?.proposalId ||
    proposal?.council ||
    forecast?.forecastId ||
    sectors ||
    backtests?.length
  );
}

export const WorkKind = {
  Thinking: "thinking",
  /** What the agent said between its calls, which a later call made part of the work. */
  Text: "text",
  Tool: "tool",
} as const;

export type WorkKind = (typeof WorkKind)[keyof typeof WorkKind];

export type WorkItem =
  | {
      kind: typeof WorkKind.Thinking | typeof WorkKind.Text;
      message: MessageItem;
      /** Where the reply stands among the turn's items, which a streamed reply keeps as it is stored under another id. */
      at: number;
    }
  | { kind: typeof WorkKind.Tool; tool: ToolItem };

/** One exchange: the user's message and everything the agent did to answer it. */
export interface Turn {
  /** The user's message's id, or `start` for what came before the first. */
  key: string;
  user?: MessageItem;
  /** What followed the user's message, in order. */
  items: readonly SessionViewItem[];
  /** What the agent worked through, which folds away under one heading. */
  work: WorkItem[];
  /** Calls that wait on the user or hold something for them, which stay in view. */
  cards: ToolItem[];
  /** The last reply, once no call has followed it; while it streams, it may still become work. */
  answer?: MessageItem;
  /** How the run ended where it did not simply finish, and where a summary took over. */
  after: (RunNoticeItem | CompactionItem)[];
}

const sameItems = (
  left: readonly SessionViewItem[],
  right: readonly SessionViewItem[]
) =>
  left.length === right.length && left.every((item, at) => item === right[at]);

/** The last reply, once no call has followed it. */
function answerOf(items: readonly SessionViewItem[]) {
  const last = items.findLast(
    (item) => item.kind === "assistant" || item.kind === "tool"
  );

  return last?.kind === "assistant" && last.text ? last : undefined;
}

/** Where an item of a turn shows: in its work, among its cards or after its answer. */
function place(turn: Turn, item: SessionViewItem, at: number) {
  switch (item.kind) {
    case "assistant":
      if (item.thinking) {
        turn.work.push({ kind: WorkKind.Thinking, message: item, at });
      }

      if (item.text && item !== turn.answer) {
        turn.work.push({ kind: WorkKind.Text, message: item, at });
      }

      return;
    case "tool":
      if (holdsCard(item)) turn.cards.push(item);
      else turn.work.push({ kind: WorkKind.Tool, tool: item });

      return;
    case "notice":
    case "compaction":
      turn.after.push(item);

      return;
    default:
      return;
  }
}

function turnOf(
  key: string,
  user: MessageItem | undefined,
  items: SessionViewItem[]
): Turn {
  const turn: Turn = {
    key,
    user,
    items,
    work: [],
    cards: [],
    answer: answerOf(items),
    after: [],
  };

  items.forEach((item, at) => place(turn, item, at));

  return turn;
}

/**
 * The thread as exchanges, each opened by a message of the user's. A turn whose items are the
 * ones `previous` held keeps its object, so only the turn that changed renders again.
 */
export function threadTurns(
  items: readonly SessionViewItem[],
  previous: readonly Turn[] = []
): Turn[] {
  const groups: { user?: MessageItem; items: SessionViewItem[] }[] = [];

  for (const item of items) {
    if (item.kind === "user") {
      groups.push({ user: item, items: [] });
    } else {
      if (groups.length === 0) groups.push({ items: [] });

      groups.at(-1)?.items.push(item);
    }
  }

  return groups.map(({ user, items: held }) => {
    const key = user?.messageId ?? "start";
    const kept = previous.find((turn) => turn.key === key);

    return kept && kept.user === user && sameItems(kept.items, held)
      ? kept
      : turnOf(key, user, held);
  });
}

export const StepKind = {
  /** A call being written, running or waiting on the user. */
  Tool: "tool",
  Thinking: "thinking",
  /** The answer streams under the work. */
  Answering: "answering",
  /** A request is out to the model, before anything of its reply has come. */
  Working: "working",
} as const;

export type StepKind = (typeof StepKind)[keyof typeof StepKind];

export type Step =
  | { kind: typeof StepKind.Tool; tool: ToolItem }
  | {
      kind:
        | typeof StepKind.Thinking
        | typeof StepKind.Answering
        | typeof StepKind.Working;
    };

const LIVE_STATUSES = new Set<ToolStatus>([
  "drafting",
  "running",
  "awaiting_reply",
]);

/**
 * What a running turn is on now: a call of the latest reply that waits on the user before one
 * still being written or run, else what the latest reply is streaming.
 */
export function currentStep(turn: Turn): Step {
  const { items } = turn;

  const reply = items.findLastIndex((item) => item.kind === "assistant");

  const calls = items.slice(reply + 1).filter((item) => item.kind === "tool");

  const call =
    calls.findLast(waitsOnUser) ??
    calls.findLast((tool) => LIVE_STATUSES.has(tool.status));

  if (call) return { kind: StepKind.Tool, tool: call };

  const message = items[reply];

  if (message?.kind === "assistant" && message.streaming) {
    if (message.text) return { kind: StepKind.Answering };

    if (message.thinking) return { kind: StepKind.Thinking };
  }

  return { kind: StepKind.Working };
}

/** How many calls the agent made itself; a script's own calls have no items. */
export const stepCount = (turn: Turn) =>
  turn.items.filter((item) => item.kind === "tool").length;

/** Whole seconds from the user's message to the agent's last reply, where both kept a time. */
export function turnSeconds(turn: Turn) {
  const sent = turn.user?.at;

  const replied = turn.items.findLast(
    (item) => item.kind === "assistant" && item.at !== undefined
  );

  if (sent === undefined || replied?.kind !== "assistant") {
    return undefined;
  }

  return replied.at === undefined
    ? undefined
    : Math.max(0, Math.round((replied.at - sent) / 1000));
}
