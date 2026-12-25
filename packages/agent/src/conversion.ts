import type { HistoryEntry, Spent } from "@chia1104/motoko-core";
import { imageSchema, titleOf } from "@chia1104/motoko-wire";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { contentText } from "@earendil-works/pi-ai";
import type {
  AssistantMessage,
  ToolCall,
  ToolResultMessage,
  UserMessage,
} from "@earendil-works/pi-ai";
import {
  AgentDoc,
  AssistantEntry,
  CompactionEntry,
  LiveDoc,
  ToolResultEntry,
  UserEntry,
  createSession,
  defineDoc,
} from "@earendil-works/pi-durable";
import type {
  CompactionReason,
  ConversationId,
  Cursor,
  EntryRecord,
  Page,
  RunFailure,
  Session,
} from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { unescape } from "es-toolkit";
import * as z from "zod";

import { truncate } from "@solyx/utils/text";

import { ToolTier } from "./approval.ts";
import type { AttachmentView } from "./attachment.ts";
import { agentModelRefSchema, agentThinkingSchema } from "./providers.ts";
import type { AgentModelRef, AgentThinking } from "./providers.ts";
import type { ImportedConversation } from "./runtime.ts";
import { ApprovalMode, approvalModeSchema } from "./wire.ts";

const PAGE = 200;

const storedSessionSchema = z.object({
  title: z.string(),
  createdAt: z.number(),
  updatedAt: z.number(),
  model: agentModelRefSchema.nullable().default(null),
  thinking: agentThinkingSchema.nullable().default(null),
});

// The documents the app kept beside each conversation before it ran on Motoko, as it defined
// them, so pi-durable reads each one as it was written.
const SessionDoc = defineDoc<{
  title: string;
  /** The model named it; until then `title` is its first message's first line. */
  named: boolean;
  createdAt: number;
  updatedAt: number;
  model: AgentModelRef | null;
  thinking: AgentThinking | null;
}>({
  kind: "solyx.session",
  version: 3,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({
    title: "",
    named: false,
    createdAt: 0,
    updatedAt: 0,
    model: null,
    thinking: null,
  }),
  checkpointWhen: () => true,
  migrate: (value) => ({ ...storedSessionSchema.parse(value), named: true }),
});

const answersSchema = z.record(z.string(), z.boolean().nullable());

interface Approvals {
  mode: ApprovalMode;
  /** What the user answered: `null` while the question was open or withdrawn with its run. */
  answers: Record<string, boolean | null>;
  /** Calls their tool's own check let run unasked. */
  auto: string[];
}

const ApprovalDoc = defineDoc<{
  mode: ApprovalMode;
  answers: Record<string, boolean | null>;
  auto: string[];
}>({
  kind: "solyx.approvals",
  version: 3,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ mode: ApprovalMode.Ask, answers: {}, auto: [] }),
  checkpointWhen: (_value, _ops, { deltasSinceBase }) => deltasSinceBase >= 64,
  migrate: (value) => ({
    mode: approvalModeSchema.catch(ApprovalMode.Ask).parse(value.mode),
    answers: answersSchema.parse(value.answers),
    auto: [],
  }),
});

const OriginDoc = defineDoc<{
  schedule: { id: string; name: string } | null;
}>({
  kind: "solyx.origin",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ schedule: null }),
  checkpointWhen: () => true,
});

async function readAll<Item>(
  page: (cursor: Cursor | undefined) => Promise<Page<Item, Cursor>>
): Promise<Item[]> {
  const items: Item[] = [];
  let cursor: Cursor | undefined;

  do {
    const next = await page(cursor);

    items.push(...next.items);
    cursor = next.next;
  } while (cursor !== undefined);

  return items;
}

const CONTEXT_OPEN = "<app_context>";

const ATTACHMENT_OPEN = "<attachment ";

const ATTRIBUTE = / ([a-z]+)="([^"]*)"/g;

/** A file as its tag named it; the tag's opening ends at its first `>`, since a value holds one only escaped. */
function attachmentOf(tag: string): AttachmentView {
  const opening = tag.slice(0, tag.indexOf(">") + 1);

  const attributes = new Map(
    [...opening.matchAll(ATTRIBUTE)].map(([, key = "", value = ""]) => [
      key,
      unescape(value),
    ])
  );

  const path = attributes.get("path");

  return {
    name: attributes.get("name") ?? "",
    ...(path !== undefined && { path }),
    mimeType: attributes.get("type") ?? "",
    size: Number(attributes.get("size") ?? 0),
  };
}

const imageOf = ({ mimeType, data }: { mimeType: string; data: string }) =>
  imageSchema.safeParse({ mimeType, data }).data;

/**
 * A user message as Motoko keeps one: what the user typed, its images, and the app's context and
 * files' tags after it for the model. The app wrote the context and the tags before the text.
 */
function userOf(message: UserMessage): HistoryEntry {
  const parts = Array.isArray(message.content)
    ? message.content
    : [{ type: "text" as const, text: message.content }];

  const texts: string[] = [];
  const blocks: string[] = [];
  const tags: string[] = [];
  const images = [];

  for (const part of parts) {
    if (part.type === "image") {
      const image = imageOf(part);

      if (image) images.push(image);
    } else if (part.text.startsWith(CONTEXT_OPEN)) {
      blocks.push(part.text);
    } else if (part.text.startsWith(ATTACHMENT_OPEN)) {
      tags.push(part.text);
    } else {
      texts.push(part.text);
    }
  }

  if (tags.length > 0) {
    blocks.push(`<attachments>\n${tags.join("\n")}\n</attachments>`);
  }

  return {
    type: "user",
    text: texts.join("\n"),
    ...(images.length > 0 && { images }),
    at: message.timestamp,
    ...(tags.length > 0 && {
      details: { attachments: tags.map(attachmentOf) },
    }),
    ...(blocks.length > 0 && { context: blocks }),
  };
}

type RunEnd = Omit<Extract<HistoryEntry, { type: "end" }>, "type" | "at">;

const INTERRUPTED: RunEnd = { reason: "interrupted", code: "interrupted" };

// pi-ai keeps no code on a failed reply, and this text alone says no credential was found.
const modelErrorCode = (error: string | undefined) =>
  error?.startsWith("Provider is not configured: ")
    ? "no_credentials"
    : "model_error";

/** How a reply ends its run, as Motoko tells it; `undefined` while the run goes on to its tools. */
function replyEnd(message: AssistantMessage): RunEnd | undefined {
  switch (message.stopReason) {
    case "toolUse":
    case "pending":
    case "deferred":
      return undefined;
    case "error":
      return {
        reason: "error",
        code: modelErrorCode(message.errorMessage),
        ...(message.errorMessage !== undefined && {
          error: truncate(message.errorMessage, 500),
        }),
      };
    case "aborted":
      return { reason: "aborted", code: "aborted" };
    default:
      return { reason: "done" };
  }
}

/** How a run that ended without an answer ended, as Motoko tells it. */
function failureEnd({ reason, detail }: RunFailure): RunEnd {
  const error = detail === undefined ? {} : { error: truncate(detail, 500) };

  switch (reason) {
    case "aborted":
    case "reset":
      return { reason: "aborted", code: reason, ...error };
    case "interrupted":
    case "restart_limit":
      return { reason: "interrupted", code: reason, ...error };
    case "model_error":
      return { reason: "error", code: modelErrorCode(detail), ...error };
    default:
      return { reason: "error", code: reason, ...error };
  }
}

const UNFINISHED = new Set(["aborted", "interrupted"]);

/** How a stored result says its call ended: one stopped with its run, or cut off, never finished. */
function resultStatus(entry: EntryRecord, result: ToolResultMessage) {
  const unfinished =
    ToolResultEntry.is(entry) &&
    entry.data.diagnostics.some((diagnostic) =>
      UNFINISHED.has(diagnostic.code ?? "")
    );

  if (unfinished) return "aborted";

  return result.isError ? "error" : "ok";
}

const partOf = (part: ToolResultMessage["content"][number]) => {
  if (part.type === "text") return { type: "text" as const, text: part.text };

  const image = imageOf(part);

  return image
    ? { type: "image" as const, ...image }
    : { type: "text" as const, text: "" };
};

/**
 * A call's details as JSON holds them: pi-ai's JSON lets a key hold `undefined`, which JSON
 * leaves out.
 */
const detailsOf = ({ details }: ToolResultMessage) =>
  details === undefined
    ? undefined
    : z.json().safeParse(JSON.parse(JSON.stringify(details))).data;

// pi-durable wraps a summary in a note for the model; the thread shows what is inside.
const SUMMARY = /<summary>\n([\s\S]*)\n<\/summary>/;

const STOPPED = "The call was stopped with its run.";

/** What the user answered about a call, or that its check let it run, in Motoko's terms. */
function decisionsOf(call: ToolCall, approvals: Approvals): HistoryEntry[] {
  if (approvals.auto.includes(call.id)) {
    return [
      { type: "decision", toolCallId: call.id, approved: true, auto: true },
    ];
  }

  const answer = approvals.answers[call.id];

  if (answer === undefined) return [];

  const asked: HistoryEntry = {
    type: "approval",
    toolCallId: call.id,
    toolName: call.name,
    tier: ToolTier.Guarded,
    args: call.arguments,
  };

  return answer === null
    ? [asked]
    : [asked, { type: "decision", toolCallId: call.id, approved: answer }];
}

/**
 * Builds a conversation's history entry by entry, bounding its runs as the app's thread showed
 * them: a run starts at each message and ends at a reply that answered, else where the next
 * message starts or the conversation stops, as its last reply or stopped call says. A reply after
 * its run ended came from carrying the conversation on. Calls whose results never came end stopped
 * with their run.
 */
function historyBuilder(approvals: Approvals) {
  const history: HistoryEntry[] = [];
  // The entry behind each history entry, by which a compaction finds the first entry it kept.
  const sources: number[] = [];
  const open = new Map<string, string>();
  let source = 0;
  let at = 0;
  let inRun = false;
  let pending: RunEnd | undefined;

  const keep = (entry: HistoryEntry) => {
    history.push(entry);
    sources.push(source);
  };

  const closeOpen = () => {
    for (const [toolCallId, toolName] of open) {
      keep({
        type: "result",
        toolCallId,
        toolName,
        status: "aborted",
        content: [{ type: "text", text: STOPPED }],
        at,
      });
    }

    open.clear();
  };

  /** Ends the run under way, as its last reply or stopped call says, else as `otherwise`. */
  const end = (otherwise: RunEnd) => {
    if (!inRun) return;

    closeOpen();
    keep({ type: "end", ...(pending ?? otherwise), at });
    inRun = false;
    pending = undefined;
  };

  return {
    history,
    end,

    /** Has what follows come from the stored entry `id`. */
    from(id: number) {
      source = id;
    },

    user(message: UserMessage) {
      end(INTERRUPTED);
      inRun = true;
      at = message.timestamp;
      keep(userOf(message));
    },

    reply(message: AssistantMessage) {
      at = message.timestamp;

      if (!inRun) {
        keep({ type: "continue", at });
        inRun = true;
      }

      closeOpen();
      keep({ type: "assistant", message });
      pending = replyEnd(message);

      for (const part of message.content) {
        if (part.type !== "toolCall") continue;

        open.set(part.id, part.name);
        decisionsOf(part, approvals).forEach(keep);
      }

      if (pending?.reason === "done") end(INTERRUPTED);
    },

    result(entry: EntryRecord, message: ToolResultMessage) {
      const status = resultStatus(entry, message);
      const details = detailsOf(message);

      at = message.timestamp;
      open.delete(message.toolCallId);
      keep({
        type: "result",
        toolCallId: message.toolCallId,
        toolName: message.toolName,
        status,
        content: message.content.map(partOf),
        ...(details !== undefined && { details }),
        at,
      });

      if (status === "aborted")
        pending = { reason: "aborted", code: "aborted" };
    },

    compaction(head: number, reason: CompactionReason, message: UserMessage) {
      const firstKept = sources.findIndex((id) => id >= head);
      const text = contentText(message.content);

      at = message.timestamp;
      keep({
        type: "compaction",
        summary: SUMMARY.exec(text)?.[1] ?? text,
        firstKept: firstKept === -1 ? history.length : firstKept,
        reason,
        at,
      });
    },
  };
}

/**
 * A conversation's history as Motoko keeps one, from the entries pi-durable stored, oldest first;
 * its newest run, where it stops short, ends as `failure` says, or else cut off. A script's own
 * calls and their questions are left out.
 */
export function historyOf(
  entries: readonly EntryRecord[],
  approvals: Approvals,
  failure?: RunFailure
): HistoryEntry[] {
  const builder = historyBuilder(approvals);

  for (const entry of entries) {
    const [stored] = entry.model ?? [];

    builder.from(entry.id);

    if (UserEntry.is(entry) && stored?.role === "user") {
      builder.user(stored);
    } else if (AssistantEntry.is(entry) && stored?.role === "assistant") {
      builder.reply(stored);
    } else if (ToolResultEntry.is(entry) && stored?.role === "toolResult") {
      builder.result(entry, stored);
    } else if (CompactionEntry.is(entry) && stored?.role === "user") {
      builder.compaction(entry.head ?? entry.id, entry.data.reason, stored);
    }
  }

  builder.end(failure ? failureEnd(failure) : INTERRUPTED);

  return builder.history;
}

const nothing = () => ({
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  cost: 0,
});

/** What the conversation's replies spent, in all and by `provider/modelId`. */
function spentOf(entries: readonly EntryRecord[]): Spent {
  const spent: Spent = { total: nothing(), models: {} };

  for (const entry of entries) {
    const [stored] = entry.model ?? [];

    if (!AssistantEntry.is(entry) || stored?.role !== "assistant") continue;

    const key = `${stored.provider}/${stored.model}`;
    const model = (spent.models[key] ??= nothing());

    for (const totals of [spent.total, model]) {
      totals.input += stored.usage.input;
      totals.output += stored.usage.output;
      totals.cacheRead += stored.usage.cacheRead;
      totals.cacheWrite += stored.usage.cacheWrite;
      totals.cost += stored.usage.cost.total;
    }
  }

  return spent;
}

async function conversationOf(
  session: Session,
  id: ConversationId
): Promise<ImportedConversation> {
  const [kept, approvals, origin, agent, live, entries] = await Promise.all([
    session.snapshot(SessionDoc, id, BACKGROUND_CONTEXT),
    session.snapshot(ApprovalDoc, id, BACKGROUND_CONTEXT),
    session.snapshot(OriginDoc, id, BACKGROUND_CONTEXT),
    session.snapshot(AgentDoc, id, BACKGROUND_CONTEXT),
    session.snapshot(LiveDoc, id, BACKGROUND_CONTEXT),
    session.commit(
      (tx) =>
        readAll((cursor) =>
          tx.scanEntries(
            { conversationId: id, order: "ascending" },
            PAGE,
            cursor
          )
        ),
      BACKGROUND_CONTEXT
    ),
  ]);

  const stored = kept ?? SessionDoc.definition.initial();
  const decided = approvals ?? ApprovalDoc.definition.initial();

  // A run still going when the app quit never failed; it ends cut off.
  const failure = live?.run === undefined ? live?.runFailure : undefined;

  const history = historyOf(entries, decided, failure);
  const first = history.find((entry) => entry.type === "user");
  const firstMessage = first && titleOf(first.text);
  const title = stored.named ? titleOf(stored.title) : undefined;

  return {
    id: String(id),
    createdAt: stored.createdAt,
    updatedAt: stored.updatedAt,
    ...(title !== undefined && { title }),
    ...(firstMessage !== undefined && { firstMessage }),
    setup: {
      model: stored.model,
      thinking: stored.thinking,
      approvalMode: decided.mode,
    },
    schedule: origin?.schedule ?? null,
    ...(agent?.maxTurns !== undefined && { maxTurns: agent.maxTurns }),
    history,
    ownUsage: spentOf(entries),
  };
}

/**
 * The conversations the app's file of them from before it ran on Motoko holds, oldest first. What
 * the app's tools kept beside a conversation, such as the addresses it found, does not carry over.
 */
export async function readOldConversations(
  path: string
): Promise<ImportedConversation[]> {
  const session = createSession(await openNodeSqliteStorage(path));

  try {
    const records = await session.commit(
      (tx) => readAll((cursor) => tx.scanConversations({}, PAGE, cursor)),
      BACKGROUND_CONTEXT
    );

    const conversations: ImportedConversation[] = [];

    // A conversation a task made, such as a subagent's, belongs to its owner.
    for (const record of records) {
      if (record.owner === undefined) {
        conversations.push(await conversationOf(session, record.id));
      }
    }

    return conversations;
  } finally {
    await session.close(BACKGROUND_CONTEXT);
  }
}
