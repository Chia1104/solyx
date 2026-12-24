import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import type {
  AssistantMessage,
  Context,
  FauxResponseFactory,
  ToolCall,
  ToolResultMessage,
  UserMessage,
} from "@earendil-works/pi-ai";
import {
  AssistantEntry,
  CompactionEntry,
  ToolResultEntry,
  UserEntry,
  configure,
  createSession,
  defineDoc,
} from "@earendil-works/pi-durable";
import type { ConversationId, Tx } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";

import { readOldConversations } from "../src/conversion.ts";
import { ApprovalMode } from "../src/wire.ts";

import { agentFixture } from "./fixtures/agent.ts";

// The documents the app kept beside a conversation before it ran on Motoko, as it wrote them.
const SessionDoc = defineDoc<{
  title: string;
  named: boolean;
  createdAt: number;
  updatedAt: number;
  model: { provider: string; id: string } | null;
  thinking: string | null;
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
});

const ApprovalDoc = defineDoc<{
  mode: string;
  answers: Record<string, boolean | null>;
  auto: string[];
}>({
  kind: "solyx.approvals",
  version: 3,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ mode: "ask", answers: {}, auto: [] }),
  checkpointWhen: () => true,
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

const PNG = {
  type: "image" as const,
  mimeType: "image/png",
  data: "iVBORw0KGgo=",
};

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "solyx-conversion-"));
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

/** A file of conversations as the app wrote it before it ran on Motoko. */
async function oldFile(write: (tx: Tx) => Promise<void>) {
  const path = join(directory, "agent.sqlite");
  const session = createSession(await openNodeSqliteStorage(path));

  await session.commit(write, BACKGROUND_CONTEXT);
  await session.close(BACKGROUND_CONTEXT);

  return path;
}

/** A user message as the app sent it: its context, then a file's tag and image, then the text. */
const userMessage = (text: string, timestamp: number): UserMessage => ({
  role: "user",
  content: [
    { type: "text", text: "<app_context>\nnow: 09:00\n</app_context>" },
    {
      type: "text",
      text: '<attachment name="chart.png" type="image/png" size="2048"/>',
    },
    PNG,
    { type: "text", text },
  ],
  timestamp,
});

const call = (id: string, name: string): ToolCall => ({
  type: "toolCall",
  id,
  name,
  arguments: { key: id },
});

const calling = (calls: ToolCall[], timestamp: number): AssistantMessage => ({
  ...fauxAssistantMessage(calls, { stopReason: "toolUse" }),
  timestamp,
});

const replying = (
  text: string,
  timestamp: number,
  options: Parameters<typeof fauxAssistantMessage>[1] = {}
): AssistantMessage => ({
  ...fauxAssistantMessage(text, options),
  timestamp,
});

const result = (
  toolCallId: string,
  toolName: string,
  text: string,
  isError = false
): ToolResultMessage => ({
  role: "toolResult",
  toolCallId,
  toolName,
  content: [{ type: "text", text }],
  details: { seen: toolCallId },
  isError,
  timestamp: 0,
});

async function conversation(tx: Tx) {
  const { id } = await tx.createConversation({
    ownership: { kind: "ownerless" },
  });

  return id;
}

const appendResult = (tx: Tx, id: ConversationId, message: ToolResultMessage) =>
  tx.appendEntry(ToolResultEntry, id, {
    data: { diagnostics: [] },
    model: [message],
  });

/**
 * A named conversation a scheduled task started in auto: a message with a file, three calls (one
 * the user allowed, one they refused, one its check let run), an answer, a summary, and a second
 * message whose reply failed.
 */
async function scheduledConversation(tx: Tx) {
  const id = await conversation(tx);

  Object.assign(await tx.doc(SessionDoc, id), {
    title: "Morning check",
    named: true,
    createdAt: 1000,
    updatedAt: 9000,
    model: { provider: "anthropic", id: "claude-opus-5-5" },
    thinking: "high",
  });
  Object.assign(await tx.doc(ApprovalDoc, id), {
    mode: "auto",
    answers: { allowed: true, refused: false },
    auto: ["checked"],
  });
  (await tx.doc(OriginDoc, id)).schedule = { id: "task-1", name: "Morning" };
  await configure(tx, id, { maxTurns: 7 });

  await tx.appendEntry(UserEntry, id, {
    model: [userMessage("Look at 2330", 2000)],
  });
  await tx.appendEntry(AssistantEntry, id, {
    model: [
      calling(
        [
          call("allowed", "save_task"),
          call("refused", "remember"),
          call("checked", "read_page"),
        ],
        2100
      ),
    ],
  });
  await appendResult(tx, id, result("allowed", "save_task", "Saved"));
  await appendResult(
    tx,
    id,
    result("refused", "remember", "The user declined this call.", true)
  );
  await appendResult(tx, id, result("checked", "read_page", "A page"));
  await tx.appendEntry(AssistantEntry, id, {
    model: [replying("TSMC looks steady.", 2200)],
  });

  const second = await tx.appendEntry(UserEntry, id, {
    model: [
      {
        role: "user",
        content: [{ type: "text", text: "And tomorrow?" }],
        timestamp: 3000,
      },
    ],
  });

  await tx.appendEntry(CompactionEntry, id, {
    data: { reason: "manual" },
    head: second.id,
    model: [
      {
        role: "user",
        content: [
          {
            type: "text",
            text: "The conversation so far:\n<summary>\nThey asked about 2330.\n</summary>",
          },
        ],
        timestamp: 3050,
      },
    ],
  });
  await tx.appendEntry(AssistantEntry, id, {
    model: [
      replying("", 3100, {
        stopReason: "error",
        errorMessage: "Overloaded",
      }),
    ],
  });

  return id;
}

/** A conversation the user never named, cut off while a call waited for them. */
async function cutOffConversation(tx: Tx) {
  const id = await conversation(tx);

  Object.assign(await tx.doc(SessionDoc, id), {
    title: "Should I sell?",
    createdAt: 5000,
    updatedAt: 6000,
  });
  (await tx.doc(ApprovalDoc, id)).answers = { waiting: null };

  await tx.appendEntry(UserEntry, id, {
    model: [
      {
        role: "user",
        content: [
          { type: "text", text: "<app_context>\nnow: 10:00\n</app_context>" },
          { type: "text", text: "Should I sell?\nI hold 2 lots." },
        ],
        timestamp: 5500,
      },
    ],
  });
  await tx.appendEntry(AssistantEntry, id, {
    model: [calling([call("waiting", "propose_order")], 5600)],
  });

  return id;
}

/** The text of every user message of each request the model was sent. */
function recording(reply: AssistantMessage) {
  const requests: Context[] = [];

  const respond: FauxResponseFactory = (context) => {
    requests.push(context);

    return reply;
  };

  return { requests, respond };
}

test("old conversations become sessions that show and carry on as they did", async () => {
  const path = await oldFile(async (tx) => {
    await scheduledConversation(tx);
    await cutOffConversation(tx);
  });

  const conversations = await readOldConversations(path);
  const { runtime, faux, view } = agentFixture();

  const ids = await runtime.importConversations(conversations);
  const [scheduled = "", cutOff = ""] = conversations.map(({ id }) => ids[id]);

  // An import of the same conversations again gives the same sessions.
  expect(await runtime.importConversations(conversations)).toEqual(ids);

  expect(await runtime.sessions()).toMatchObject([
    {
      id: scheduled,
      title: "Morning check",
      createdAt: 1000,
      updatedAt: 9000,
      approvalMode: ApprovalMode.Auto,
      model: { provider: "anthropic", id: "claude-opus-5-5" },
      thinking: "high",
      schedule: { id: "task-1", name: "Morning" },
    },
    {
      id: cutOff,
      title: "Should I sell? I hold 2 lots.",
      approvalMode: ApprovalMode.Ask,
      model: null,
      schedule: null,
    },
  ]);

  await runtime.resume();

  const thread = await runtime.view(scheduled);

  expect(thread.status).toBe("idle");
  expect(thread.pendingApprovals).toEqual([]);
  expect(thread.items).toMatchObject([
    {
      kind: "user",
      text: "Look at 2330",
      details: {
        attachments: [{ name: "chart.png", mimeType: "image/png", size: 2048 }],
      },
      images: [expect.anything()],
    },
    { kind: "assistant" },
    {
      kind: "tool",
      toolCallId: "allowed",
      status: "ok",
      details: { seen: "allowed" },
      approval: { approved: true },
    },
    {
      kind: "tool",
      toolCallId: "refused",
      status: "error",
      approval: { approved: false },
    },
    {
      kind: "tool",
      toolCallId: "checked",
      status: "ok",
      approval: { approved: true, auto: true },
    },
    { kind: "assistant", text: "TSMC looks steady." },
    { kind: "user", text: "And tomorrow?" },
    { kind: "compaction", summary: "They asked about 2330." },
    { kind: "assistant", error: "Overloaded" },
    { kind: "notice", reason: "error", error: "Overloaded" },
  ]);

  // A run the app's exit cut off ends so, and its question with it.
  const stopped = await runtime.view(cutOff);

  expect(stopped.items.at(-1)).toMatchObject({
    kind: "notice",
    reason: "interrupted",
  });
  expect(stopped.pendingApprovals).toEqual([]);
  expect(stopped.items).toContainEqual(
    expect.objectContaining({
      kind: "tool",
      toolCallId: "waiting",
      status: "aborted",
    })
  );

  // The model reads the summary and what it kept, the context and files after each message.
  const { requests, respond } = recording(
    fauxAssistantMessage("Tomorrow, too.")
  );

  faux.setResponses([respond]);
  await runtime.send(scheduled, { text: "Thanks", context: "now: 11:00" });
  await expect
    .poll(() => view(scheduled).items.at(-1))
    .toMatchObject({
      kind: "assistant",
      text: "Tomorrow, too.",
    });

  const [request] = requests;

  const said = (request?.messages ?? []).flatMap((message) =>
    message.role === "user" ? [JSON.stringify(message.content)] : []
  );

  // The summary stands for what came before it; the reply that failed is not read again.
  expect(said).toEqual([
    expect.stringContaining("They asked about 2330."),
    expect.stringContaining("And tomorrow?"),
    expect.stringMatching(/Thanks.*<app_context>\\nnow: 11:00/),
  ]);
});

test("a file without conversations converts to none", async () => {
  const path = await oldFile(async () => undefined);

  expect(await readOldConversations(path)).toEqual([]);
});
