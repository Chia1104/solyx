import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import type {
  AssistantMessage,
  FauxResponseFactory,
} from "@earendil-works/pi-ai";
import { getCurrentTools } from "@earendil-works/pi-ai/utils/transcript";
import {
  MemoryStorage,
  createSession,
  defineDoc,
  defineExtension,
  section,
} from "@earendil-works/pi-durable";
import type {
  Extension,
  HarnessOptions,
  HarnessSettings,
  ToolRegistration,
} from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { DEFAULT_IMAGE_LIMITS } from "@earendil-works/pi-durable/tools";
import type { ImageProcessor } from "@earendil-works/pi-durable/tools";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { ToolGuards, UnaskedGuard } from "../src/approval.ts";
import { AttachmentImageType, AttachmentKind } from "../src/attachment.ts";
import { AgentThinking } from "../src/providers.ts";
import { createAgentRuntime } from "../src/runtime.ts";
import type {
  AgentAttachment,
  AgentConversationStore,
  AgentRuntimeOptions,
} from "../src/runtime.ts";
import {
  AgentEventType,
  AgentItemKind,
  ApprovalMode,
  CompactionOutcome,
  RunEndReason,
  ToolCallStatus,
  foldEvents,
} from "../src/wire.ts";
import type { AgentWireEvent } from "../src/wire.ts";

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "solyx-runtime-"));
});

afterEach(() => rm(directory, { recursive: true, force: true }));

const NO_TOOLS = defineExtension({ name: "app" });

/** A host whose only tools are one extension's, offered in every request. */
const only = (extension: Extension) => async () => ({
  offered: [extension],
  deferred: [],
});

function memoryStore(): AgentConversationStore {
  return {
    storage: new MemoryStorage(),
    deleteConversation: vi.fn(async () => undefined),
  };
}

function setup({
  store = memoryStore(),
  faux = fauxProvider(),
  settings,
  onReport,
  images,
  names,
  model,
  prompt,
}: {
  store?: AgentConversationStore;
  faux?: ReturnType<typeof fauxProvider>;
  settings?: HarnessSettings;
  onReport?: HarnessOptions["onReport"];
  images?: ImageProcessor;
  names?: AgentRuntimeOptions["names"];
  model?: AgentRuntimeOptions["model"];
  prompt?: string;
} = {}) {
  const models = createModels();

  models.setProvider(faux.provider);

  const events: AgentWireEvent[] = [];
  const watchlist = vi.fn(() => "TW 2330");

  const runtime = createAgentRuntime({
    store: Promise.resolve(store),
    models,
    model:
      model ??
      (async () => ({
        model: faux.getModel(),
        thinking: AgentThinking.Off,
      })),
    tools: only(
      defineExtension({
        name: "test",
        sections: [section("prompt", () => prompt)],
        tools: [
          {
            name: "get_watchlist",
            description: "The watchlist",
            parameters: { type: "object", properties: {} },
            replay: "safe",
            execute: async () => ({
              output: [{ type: "text", text: watchlist() }],
              details: { count: 1 },
            }),
          },
        ],
      })
    ),
    onEvent: (_sessionId, event) => events.push(event),
    settings,
    onReport,
    images,
    names,
  });

  /** Resolves once `count` runs have ended. */
  const ended = (count = 1) =>
    vi.waitFor(() =>
      expect(
        events.filter((event) => event.type === AgentEventType.RunEnd)
      ).toHaveLength(count)
    );

  return { faux, store, events, runtime, watchlist, ended };
}

test("a run stores every message and streams the same conversation it replays", async () => {
  const { faux, events, runtime, watchlist, ended } = setup();
  const { id } = await runtime.create();

  faux.setResponses([
    fauxAssistantMessage(fauxToolCall("get_watchlist", {}), {
      stopReason: "toolUse",
    }),
    fauxAssistantMessage("You watch 2330."),
  ]);

  await runtime.send(id, { text: "What do I watch?", context: "time: now" });
  await ended();

  expect(watchlist).toHaveBeenCalledOnce();
  expect((await runtime.sessions())[0]).toMatchObject({
    id,
    title: "What do I watch?",
  });

  const live = foldEvents(events);

  // The call shows as the reply writes it, before it runs.
  const draft = events.findIndex(
    (event) =>
      event.type === AgentEventType.ToolDraft &&
      event.toolName === "get_watchlist"
  );

  expect(draft).toBeGreaterThan(-1);
  expect(
    events.findIndex((event) => event.type === AgentEventType.ToolStart)
  ).toBeGreaterThan(draft);

  expect(live.running).toBe(false);
  expect(live.items).toMatchObject([
    { kind: "user", text: "What do I watch?" },
    { kind: "assistant", text: "" },
    { kind: "tool", toolName: "get_watchlist", status: ToolCallStatus.Ok },
    { kind: "assistant", text: "You watch 2330." },
  ]);
  expect(foldEvents(await runtime.transcript(id)).items).toEqual(live.items);

  // What the conversation read is the user's message and the tool's answer, not the replies.
  const read = await runtime.read(id);

  expect(read).toHaveLength(2);
  expect(read[0]).toContain("What do I watch?");
  expect(read.join("\n")).not.toContain("You watch 2330.");
  expect(events.at(-1)).toEqual({
    type: AgentEventType.RunEnd,
    reason: RunEndReason.Done,
  });

  await runtime.close();
});

test("an MCP tool is offered once a search loads it, and stays loaded", async () => {
  const faux = fauxProvider();
  const models = createModels();
  const events: AgentWireEvent[] = [];
  const quote = vi.fn(() => "2330 at 1000");

  models.setProvider(faux.provider);

  const tool = (
    name: string,
    run: () => ReturnType<ToolRegistration["execute"]>
  ): ToolRegistration => ({
    name,
    description: name,
    parameters: { type: "object", properties: {} },
    replay: "safe",
    execute: run,
  });

  const runtime = createAgentRuntime({
    store: Promise.resolve(memoryStore()),
    models,
    model: async () => ({
      model: faux.getModel(),
      thinking: AgentThinking.Off,
    }),
    tools: async () => ({
      offered: [
        NO_TOOLS,
        defineExtension({
          name: "search",
          tools: [
            tool("tool_search", async () => ({
              output: [{ type: "text", text: "Loaded quote" }],
              control: { addTools: ["quote"] },
            })),
          ],
        }),
      ],
      deferred: [
        defineExtension({
          name: "quotes",
          tools: [
            tool("quote", async () => ({
              output: [{ type: "text", text: quote() }],
            })),
          ],
        }),
      ],
    }),
    onEvent: (_sessionId, event) => events.push(event),
  });

  const offered: string[][] = [];

  // Answers with `message`, noting which tools the request offered.
  const answer =
    (message: AssistantMessage): FauxResponseFactory =>
    (context) => {
      offered.push(getCurrentTools(context.messages).map((each) => each.name));

      return message;
    };

  faux.setResponses([
    answer(
      fauxAssistantMessage(fauxToolCall("tool_search", {}), {
        stopReason: "toolUse",
      })
    ),
    answer(
      fauxAssistantMessage(fauxToolCall("quote", {}), { stopReason: "toolUse" })
    ),
    answer(fauxAssistantMessage("2330 is at 1000.")),
    answer(fauxAssistantMessage("Still 1000.")),
  ]);

  const ended = (count: number) =>
    vi.waitFor(() =>
      expect(
        events.filter((event) => event.type === AgentEventType.RunEnd)
      ).toHaveLength(count)
    );

  const { id } = await runtime.create();

  await runtime.send(id, { text: "Quote 2330", context: "" });
  await ended(1);
  await runtime.send(id, { text: "And now?", context: "" });
  await ended(2);

  expect(quote).toHaveBeenCalledOnce();
  expect(offered).toEqual([
    ["tool_search"],
    ["tool_search", "quote"],
    ["tool_search", "quote"],
    ["tool_search", "quote"],
  ]);

  await runtime.close();
});

test("the app's context reaches the model but not the thread", async () => {
  const { faux, runtime, ended } = setup();
  const { id } = await runtime.create();
  let seen = "";

  faux.setResponses([
    (context) => {
      seen = JSON.stringify(context.messages);

      return fauxAssistantMessage("ok");
    },
  ]);

  await runtime.send(id, { text: "hi", context: "viewing: TW 2330" });
  await ended();

  expect(seen).toContain("viewing: TW 2330");
  expect(foldEvents(await runtime.transcript(id)).items[0]).toMatchObject({
    kind: "user",
    text: "hi",
  });

  await runtime.close();
});

const CHART = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const chart: AgentAttachment = {
  kind: AttachmentKind.Image,
  name: "chart.png",
  size: CHART.byteLength,
  mimeType: AttachmentImageType.Png,
  data: CHART,
};

test("a message's files reach the model, and the thread lists them without what they hold", async () => {
  const prepare = vi.fn<ImageProcessor["prepare"]>(async () => ({
    data: "c2NhbGVk",
    mimeType: "image/jpeg",
  }));

  const { faux, runtime, ended } = setup({ images: { prepare } });
  const { id } = await runtime.create();
  let seen = "";

  faux.setResponses([
    (context) => {
      seen = JSON.stringify(
        context.messages.findLast((message) => message.role === "user")
      );

      return fauxAssistantMessage("ok");
    },
  ]);

  await runtime.send(id, {
    text: "What is this?",
    context: "",
    attachments: [
      chart,
      {
        kind: AttachmentKind.Text,
        name: "fills.csv",
        path: "attachments/1/fills.csv",
        size: 7,
        mimeType: "text/csv",
        text: "a,b\n1,2",
      },
    ],
  });
  await ended();

  expect(prepare).toHaveBeenCalledWith(
    CHART,
    "image/png",
    DEFAULT_IMAGE_LIMITS
  );
  expect(seen).toContain(
    '{"type":"image","data":"c2NhbGVk","mimeType":"image/jpeg"}'
  );
  expect(seen).toContain("a,b\\n1,2");
  const [message] = foldEvents(await runtime.transcript(id)).items;

  expect(message).toEqual({
    kind: "user",
    messageId: expect.any(String),
    text: "What is this?",
    attachments: [
      { name: "chart.png", path: undefined, mimeType: "image/png", size: 8 },
      {
        name: "fills.csv",
        path: "attachments/1/fills.csv",
        mimeType: "text/csv",
        size: 7,
      },
    ],
    at: expect.any(Number),
    streaming: false,
  });

  // Each file's one copy is what its message keeps, the image as scaled, which the thread reads.
  const messageId = message?.kind === "user" ? message.messageId : "";

  expect(await runtime.carriedFile(id, messageId, 0)).toEqual({
    name: "chart.png",
    image: { type: "image", data: "c2NhbGVk", mimeType: "image/jpeg" },
  });
  expect(await runtime.carriedFile(id, messageId, 1)).toEqual({
    name: "fills.csv",
    text: "a,b\n1,2",
  });
  expect(await runtime.carriedFile(id, messageId, 2)).toBeUndefined();

  await runtime.close();
});

test("text too long to carry reaches the model as its length, for read_attachment", async () => {
  const { faux, runtime, ended } = setup();
  const { id } = await runtime.create();
  let seen = "";

  faux.setResponses([
    (context) => {
      seen = JSON.stringify(
        context.messages.findLast((message) => message.role === "user")
      );

      return fauxAssistantMessage("ok");
    },
  ]);

  const text = "date,close\n".repeat(20_000);

  await runtime.send(id, {
    text: "Summarize it",
    context: "",
    attachments: [
      {
        kind: AttachmentKind.Text,
        name: "fills.csv",
        path: "attachments/1/fills.csv",
        size: text.length,
        mimeType: "text/csv",
        text,
      },
    ],
  });
  await ended();

  expect(seen).toContain(
    `size=\\"${text.length}\\" characters=\\"${text.length}\\"/>`
  );
  expect(seen).not.toContain("date,close");

  await runtime.close();
});

test("an image is refused for a model that reads none, and nothing of the message is kept", async () => {
  const prepare = vi.fn<ImageProcessor["prepare"]>();

  const { runtime } = setup({
    faux: fauxProvider({
      models: [{ id: "words", name: "Words", input: ["text"] }],
    }),
    images: { prepare },
  });

  const { id } = await runtime.create();

  await expect(
    runtime.send(id, {
      text: "What is this?",
      context: "",
      attachments: [chart],
    })
  ).rejects.toThrow("Words cannot read images");

  expect(prepare).not.toHaveBeenCalled();
  expect(foldEvents(await runtime.transcript(id)).items).toEqual([]);

  await runtime.close();
});

test("a request the provider fails for a moment is said to wait, then is sent again and answered", async () => {
  const { faux, events, runtime, ended } = setup({
    settings: { retry: { baseDelayMs: 1 } },
  });

  const { id } = await runtime.create();

  faux.setResponses([
    fauxAssistantMessage("", {
      stopReason: "error",
      errorMessage: "529 overloaded",
    }),
    fauxAssistantMessage("Back."),
  ]);

  await runtime.send(id, { text: "hi", context: "" });
  await ended();

  const wait = events.findIndex(
    (event) => event.type === AgentEventType.RetryWait
  );

  const over = events.findIndex(
    (event) => event.type === AgentEventType.RetryEnd
  );

  expect(events[wait]).toEqual({
    type: AgentEventType.RetryWait,
    error: "529 overloaded",
  });
  expect(foldEvents(events.slice(0, wait + 1)).retrying).toBe("529 overloaded");
  expect(over).toBeGreaterThan(wait);
  expect(foldEvents(events)).toMatchObject({
    running: false,
    retrying: undefined,
  });
  expect(foldEvents(events).items.at(-1)).toMatchObject({
    kind: AgentItemKind.Assistant,
    text: "Back.",
  });

  await runtime.close();
});

test("a run that ended on an error carries on without a new message", async () => {
  const { faux, events, runtime, ended } = setup({
    settings: { retry: { maxRetries: 0 } },
  });

  const { id } = await runtime.create();

  faux.setResponses([
    fauxAssistantMessage("", {
      stopReason: "error",
      errorMessage: "invalid x-api-key",
    }),
    fauxAssistantMessage("Recovered."),
  ]);

  await runtime.send(id, { text: "hi", context: "" });
  await ended(1);
  await runtime.continue(id);
  await ended(2);

  expect(events.at(-1)).toEqual({
    type: AgentEventType.RunEnd,
    reason: RunEndReason.Done,
  });
  expect(
    events.filter((event) => event.type === AgentEventType.User)
  ).toHaveLength(1);
  expect(foldEvents(events).items.at(-1)).toMatchObject({
    kind: AgentItemKind.Assistant,
    text: "Recovered.",
  });

  await runtime.close();
});

test("a run the user stopped carries on from where it stopped", async () => {
  const { faux, events, runtime, ended } = setup();
  const { id } = await runtime.create();

  faux.setResponses([
    (_context, options) =>
      new Promise((_resolve, reject) => {
        options?.signal?.addEventListener("abort", () =>
          reject(options.signal?.reason)
        );
      }),
    fauxAssistantMessage("Here it is."),
  ]);

  await runtime.send(id, { text: "hi", context: "" });
  await vi.waitFor(() => expect(faux.state.callCount).toBe(1));
  await runtime.abort(id);
  await ended(1);
  await runtime.continue(id);
  await ended(2);

  expect(foldEvents(events).items).toMatchObject([
    { kind: AgentItemKind.User, text: "hi" },
    { kind: AgentItemKind.Notice, reason: RunEndReason.Aborted },
    { kind: AgentItemKind.Assistant, text: "Here it is." },
  ]);

  await runtime.close();
});

test("a conversation that answered has nothing to carry on from, and one still answering refuses", async () => {
  const { faux, events, runtime, ended } = setup();
  const { id } = await runtime.create();

  faux.setResponses([
    async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));

      return fauxAssistantMessage("Done.");
    },
  ]);

  await runtime.send(id, { text: "hi", context: "" });
  await vi.waitFor(() => expect(faux.state.callCount).toBe(1));

  await expect(runtime.continue(id)).rejects.toThrow("still answering");
  await ended(1);
  await runtime.continue(id);
  await ended(2);

  // No request went out: the model was asked once, for the message.
  expect(faux.state.callCount).toBe(1);
  expect(events.at(-1)).toEqual({
    type: AgentEventType.RunEnd,
    reason: RunEndReason.Error,
    error: "nothing_to_answer",
  });

  await runtime.close();
});

test("a provider error ends the run with its message", async () => {
  const { faux, events, runtime, ended } = setup();
  const { id } = await runtime.create();

  faux.setResponses([
    fauxAssistantMessage("", {
      stopReason: "error",
      errorMessage: "invalid x-api-key",
    }),
  ]);

  await runtime.send(id, { text: "hi", context: "" });
  await ended();

  expect(events.at(-1)).toEqual({
    type: AgentEventType.RunEnd,
    reason: RunEndReason.Error,
    error: "invalid x-api-key",
  });
  expect(foldEvents(await runtime.transcript(id)).items.at(-1)).toEqual({
    kind: "notice",
    reason: RunEndReason.Error,
    error: "invalid x-api-key",
  });

  await runtime.close();
});

test("a conversation a scheduled task started says so, and is busy only while its run goes", async () => {
  const { faux, runtime, ended } = setup();

  const mine = await runtime.create();

  const scheduled = await runtime.create(
    { model: null, thinking: null, approvalMode: ApprovalMode.Auto },
    { id: "brief", name: "Morning brief" }
  );

  expect(scheduled.schedule).toEqual({ id: "brief", name: "Morning brief" });
  expect(
    (await runtime.sessions()).map(({ id, schedule, approvalMode }) => [
      id,
      schedule,
      approvalMode,
    ])
  ).toEqual(
    expect.arrayContaining([
      [mine.id, null, ApprovalMode.Ask],
      [scheduled.id, { id: "brief", name: "Morning brief" }, ApprovalMode.Auto],
    ])
  );

  faux.setResponses([
    async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));

      return fauxAssistantMessage("done");
    },
  ]);

  expect(await runtime.busy(scheduled.id)).toBe(false);

  await runtime.send(scheduled.id, { text: "go", context: "" });

  expect(await runtime.busy(scheduled.id)).toBe(true);

  await ended();

  expect(await runtime.busy(scheduled.id)).toBe(false);
  expect(await runtime.busy("999")).toBe(false);

  await runtime.close();
});

test("a run stops at the tool rounds its conversation was made with, and carries on when asked", async () => {
  const { faux, events, runtime, watchlist, ended } = setup();

  const { id } = await runtime.create(
    undefined,
    { id: "daily", name: "Daily check" },
    3
  );

  const again = () =>
    fauxAssistantMessage(fauxToolCall("get_watchlist", {}), {
      stopReason: "toolUse",
    });

  faux.setResponses([
    ...Array.from({ length: 4 }, again),
    fauxAssistantMessage("Nothing new."),
  ]);

  await runtime.send(id, { text: "Check the watchlist", context: "" });
  await ended(1);

  expect(watchlist).toHaveBeenCalledTimes(3);
  expect(events.at(-1)).toEqual({
    type: AgentEventType.RunEnd,
    reason: RunEndReason.TurnLimit,
  });

  await runtime.continue(id);
  await ended(2);

  expect(foldEvents(events).items.at(-1)).toMatchObject({
    kind: AgentItemKind.Assistant,
    text: "Nothing new.",
  });

  await runtime.close();
});

/** Resolves once the conversation's run and what followed its answer are both over. */
const named = (events: readonly AgentWireEvent[], count = 1) =>
  vi.waitFor(() =>
    expect(
      events.filter((event) => event.type === AgentEventType.Named)
    ).toHaveLength(count)
  );

test("the model names a conversation once its first run has answered, and only once", async () => {
  const { faux, events, runtime, ended } = setup({ names: () => null });
  const { id } = await runtime.create();

  let shown = "";

  faux.setResponses([
    fauxAssistantMessage("TSMC closed at 1,000."),
    (context) => {
      shown = JSON.stringify(context.messages);

      return fauxAssistantMessage("「台積電收盤價」。");
    },
    fauxAssistantMessage("It rose 1%."),
  ]);

  await runtime.send(id, {
    text: "台積電今天收在哪？\n順便看一下漲跌",
    context: "now: 2026-11-13",
  });
  await ended(1);

  // The run is over for the thread as it answers, whatever follows the answer.
  expect(foldEvents(events).running).toBe(false);
  expect(await runtime.busy(id)).toBe(false);

  await named(events);

  // The model is shown the question as the user wrote it and the answer, not the app's context.
  expect(shown).toContain("台積電今天收在哪？");
  expect(shown).toContain("TSMC closed at 1,000.");
  expect(shown).not.toContain("2026-11-13");
  expect(await runtime.sessions()).toMatchObject([
    { id, title: "台積電收盤價" },
  ]);
  expect(await runtime.sessions()).not.toHaveProperty("0.named");

  await runtime.send(id, { text: "And the change?", context: "" });
  await ended(2);

  // Named already, so its second answer asks the model for nothing more.
  expect(faux.state.callCount).toBe(3);
  expect(await runtime.sessions()).toMatchObject([
    { id, title: "台積電收盤價" },
  ]);
  expect(
    events.filter((event) => event.type === AgentEventType.RunStart)
  ).toHaveLength(2);

  await runtime.close();
});

test("a message sent while a conversation is being named is taken at once, and the next answer names it", async () => {
  const { faux, events, runtime, ended } = setup({ names: () => null });
  const { id } = await runtime.create();

  faux.setResponses([
    fauxAssistantMessage("First answer."),
    (_context, options) =>
      new Promise((_resolve, reject) => {
        options?.signal?.addEventListener("abort", () =>
          reject(options.signal?.reason)
        );
      }),
    fauxAssistantMessage("Second answer."),
    fauxAssistantMessage("Two questions"),
  ]);

  await runtime.send(id, { text: "First question", context: "" });
  await ended(1);
  await vi.waitFor(() => expect(faux.state.callCount).toBe(2));

  await runtime.send(id, { text: "Second question", context: "" });
  await ended(2);
  await named(events, 2);

  expect(await runtime.sessions()).toMatchObject([
    { id, title: "Two questions" },
  ]);
  expect(foldEvents(events).items).toMatchObject([
    { kind: AgentItemKind.User, text: "First question" },
    { kind: AgentItemKind.Assistant, text: "First answer." },
    { kind: AgentItemKind.User, text: "Second question" },
    { kind: AgentItemKind.Assistant, text: "Second answer." },
  ]);

  await runtime.close();
});

test("a conversation is named by the model the user picked for names, and by none where that one cannot run", async () => {
  const faux = fauxProvider();
  const cheap = { provider: "cheap", id: "small" };
  const usable = { value: false };

  const model = vi.fn<AgentRuntimeOptions["model"]>(async (pick) => {
    if (pick.model?.id === cheap.id && !usable.value) {
      throw new Error("cheap needs a key");
    }

    return { model: faux.getModel(), thinking: AgentThinking.Off };
  });

  const { events, runtime, ended } = setup({
    faux,
    model,
    names: () => cheap,
  });

  faux.setResponses([
    fauxAssistantMessage("First answer."),
    fauxAssistantMessage("Second answer."),
    fauxAssistantMessage("A cheap name"),
  ]);

  const { id } = await runtime.create();

  // While the model picked for names cannot run, nothing is asked in its place.
  await runtime.send(id, { text: "First question", context: "" });
  await ended(1);
  await named(events);

  expect(faux.state.callCount).toBe(1);
  expect(await runtime.sessions()).toMatchObject([
    { id, title: "First question" },
  ]);

  usable.value = true;
  await runtime.send(id, { text: "Second question", context: "" });
  await ended(2);
  await named(events, 2);

  expect(model).toHaveBeenCalledWith({ model: cheap, thinking: null });
  expect(await runtime.sessions()).toMatchObject([
    { id, title: "A cheap name" },
  ]);

  await runtime.close();
});

test("a provider that fails to name a conversation leaves it its first line", async () => {
  const { faux, events, runtime, ended } = setup({ names: () => null });
  const { id } = await runtime.create();

  faux.setResponses([
    fauxAssistantMessage("Answer."),
    fauxAssistantMessage("", {
      stopReason: "error",
      errorMessage: "invalid x-api-key",
    }),
  ]);

  await runtime.send(id, { text: "A question", context: "" });
  await ended(1);
  await named(events);

  expect(await runtime.sessions()).toMatchObject([{ id, title: "A question" }]);
  expect(await runtime.busy(id)).toBe(false);

  await runtime.close();
});

test("a conversation from before the model named them keeps its name", async () => {
  const path = join(directory, "agent.sqlite");

  // The conversation's document as the app stored it before it kept who named one.
  const StoredSessionDoc = defineDoc<{
    title: string;
    createdAt: number;
    updatedAt: number;
    model: null;
    thinking: null;
  }>({
    kind: "solyx.session",
    version: 2,
    scope: "conversation",
    history: "latest",
    fork: "initial",
    initial: () => ({
      title: "",
      createdAt: 0,
      updatedAt: 0,
      model: null,
      thinking: null,
    }),
    checkpointWhen: () => true,
  });

  const session = createSession(await openNodeSqliteStorage(path));

  const id = await session.commit(async (tx) => {
    const conversation = await tx.createConversation({
      ownership: { kind: "ownerless" },
    });

    (await tx.doc(StoredSessionDoc, conversation.id)).title = "Dividend plan";

    return String(conversation.id);
  }, BACKGROUND_CONTEXT);

  await session.close(BACKGROUND_CONTEXT);

  const { faux, runtime, ended } = setup({
    names: () => null,
    store: {
      storage: await openNodeSqliteStorage(path),
      deleteConversation: vi.fn(async () => undefined),
    },
  });

  faux.setResponses([fauxAssistantMessage("Here is the plan again.")]);
  await runtime.send(id, { text: "Show it again", context: "" });
  await ended(1);
  await runtime.close();

  expect(faux.state.callCount).toBe(1);

  const reopened = setup({
    store: {
      storage: await openNodeSqliteStorage(path),
      deleteConversation: vi.fn(async () => undefined),
    },
  });

  expect(await reopened.runtime.sessions()).toMatchObject([
    { id, title: "Dividend plan" },
  ]);

  await reopened.runtime.close();
});

test("one run per conversation at a time", async () => {
  const { faux, runtime, ended } = setup();
  const { id } = await runtime.create();

  faux.setResponses([
    async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));

      return fauxAssistantMessage("slow");
    },
  ]);

  await runtime.send(id, { text: "first", context: "" });
  await vi.waitFor(() => expect(faux.state.callCount).toBe(1));

  await expect(
    runtime.send(id, { text: "second", context: "" })
  ).rejects.toThrow("still answering");
  await ended();
  await runtime.close();
});

test("stopping a run keeps what streamed and ends it as aborted", async () => {
  const { faux, events, runtime, ended } = setup({
    faux: fauxProvider({ tokensPerSecond: 40 }),
  });

  const { id } = await runtime.create();

  faux.setResponses([fauxAssistantMessage("a long answer ".repeat(40))]);

  await runtime.send(id, { text: "hi", context: "" });
  await vi.waitFor(() =>
    expect(
      events.some((event) => event.type === AgentEventType.AssistantDelta)
    ).toBe(true)
  );
  await runtime.abort(id);
  await ended();

  expect(events.at(-1)).toEqual({
    type: AgentEventType.RunEnd,
    reason: RunEndReason.Aborted,
  });
  expect(foldEvents(await runtime.transcript(id)).items).toMatchObject([
    { kind: "user" },
    { kind: "assistant", text: expect.stringContaining("a long") },
    { kind: "notice", reason: RunEndReason.Aborted },
  ]);

  await runtime.close();
});

test("a model that is not set up rejects before anything is stored", async () => {
  const runtime = createAgentRuntime({
    store: Promise.resolve(memoryStore()),
    models: createModels(),
    model: async () => {
      throw new Error("Save an API key first");
    },
    tools: only(NO_TOOLS),
    onEvent: vi.fn(),
  });

  const { id } = await runtime.create();

  await expect(runtime.send(id, { text: "hi", context: "" })).rejects.toThrow(
    "Save an API key first"
  );
  expect(await runtime.transcript(id)).toEqual([]);

  await runtime.close();
});

test("deleting a conversation stops its run before erasing it", async () => {
  const { faux, store, events, runtime } = setup({
    faux: fauxProvider({ tokensPerSecond: 40 }),
  });

  const { id } = await runtime.create();

  faux.setResponses([fauxAssistantMessage("a long answer ".repeat(40))]);

  await runtime.send(id, { text: "hi", context: "" });
  await runtime.delete(id);

  expect(events.slice(-2)).toEqual([
    { type: AgentEventType.RunEnd, reason: RunEndReason.Aborted },
    { type: AgentEventType.Changed },
  ]);
  expect(store.deleteConversation).toHaveBeenCalledWith(Number(id));

  await runtime.close();
});

test("a run the app's exit cut off continues when the app starts again", async () => {
  const path = join(directory, "agent.sqlite");

  const fileStore = async (): Promise<AgentConversationStore> => ({
    storage: await openNodeSqliteStorage(path),
    deleteConversation: vi.fn(async () => undefined),
  });

  const first = setup({ store: await fileStore() });
  const { id } = await first.runtime.create();

  first.faux.setResponses([
    fauxAssistantMessage(fauxToolCall("get_watchlist", {}), {
      stopReason: "toolUse",
    }),
    // Still answering when the app quits, which cancels the request.
    (_context, options) =>
      new Promise((_resolve, reject) => {
        options?.signal?.addEventListener("abort", () =>
          reject(options.signal?.reason)
        );
      }),
  ]);

  await first.runtime.send(id, { text: "What do I watch?", context: "" });
  await vi.waitFor(() => expect(first.faux.state.callCount).toBe(2));
  await first.runtime.close();

  const second = setup({ store: await fileStore() });

  second.faux.setResponses([fauxAssistantMessage("You watch 2330.")]);

  await second.runtime.resume();
  await second.ended();

  expect(foldEvents(await second.runtime.transcript(id)).items).toMatchObject([
    { kind: "user", text: "What do I watch?" },
    { kind: "assistant" },
    { kind: "tool", toolName: "get_watchlist", status: ToolCallStatus.Ok },
    { kind: "assistant", text: "You watch 2330." },
  ]);

  await second.runtime.close();
});

/**
 * A conversation whose run the app was cut off in, as a crash leaves its file, opened again on a
 * limit of one restart, so pi-durable ends the run rather than run it again.
 */
async function cutOffRun() {
  const path = join(directory, "agent.sqlite");
  const crashed = join(directory, "crashed.sqlite");

  const fileStore = async (file: string): Promise<AgentConversationStore> => ({
    storage: await openNodeSqliteStorage(file),
    deleteConversation: vi.fn(async () => undefined),
  });

  const first = setup({ store: await fileStore(path) });
  const { id } = await first.runtime.create();

  first.faux.setResponses([
    (_context, options) =>
      new Promise((_resolve, reject) => {
        options?.signal?.addEventListener("abort", () =>
          reject(options.signal?.reason)
        );
      }),
  ]);

  await first.runtime.send(id, { text: "What do I watch?", context: "" });
  await vi.waitFor(() => expect(first.faux.state.callCount).toBe(1));

  // The file as it stood when the process died, its run still going.
  const database = new DatabaseSync(path);

  database.exec(`VACUUM INTO '${crashed}'`);
  database.close();
  await first.runtime.close();

  const reported = vi.fn();

  const second = setup({
    store: await fileStore(crashed),
    settings: { restartLimit: 1, retry: { maxRetries: 0 } },
    onReport: reported,
  });

  await second.runtime.resume();

  return { id, second, reported };
}

test("a run the app keeps being cut off in ends as interrupted, and the conversation takes a message again", async () => {
  const { id, second, reported } = await cutOffRun();

  await second.ended();

  expect(reported).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ kind: "task_interrupted" })
  );
  expect(second.events.at(-1)).toEqual({
    type: AgentEventType.RunEnd,
    reason: RunEndReason.Interrupted,
  });
  expect(await second.runtime.busy(id)).toBe(false);
  expect(second.faux.state.callCount).toBe(0);

  second.faux.setResponses([fauxAssistantMessage("You watch 2330.")]);

  await second.runtime.send(id, { text: "Go on.", context: "" });
  await second.ended(2);

  expect(foldEvents(await second.runtime.transcript(id))).toMatchObject({
    running: false,
    items: [
      { kind: AgentItemKind.User, text: "What do I watch?" },
      { kind: AgentItemKind.Notice, reason: RunEndReason.Interrupted },
      { kind: AgentItemKind.User, text: "Go on." },
      { kind: AgentItemKind.Assistant, text: "You watch 2330." },
    ],
  });

  await second.runtime.close();
});

test("a store that fails ends the runs under way and tells the host once", async () => {
  /** A store whose writes fail once it is broken, as a full disk would have it. */
  class FailingStorage extends MemoryStorage {
    broken = false;

    override async commit(...args: Parameters<MemoryStorage["commit"]>) {
      if (this.broken) throw new Error("disk full");

      return super.commit(...args);
    }
  }

  const storage = new FailingStorage();
  const failed = vi.fn();
  const faux = fauxProvider();
  const models = createModels();
  const events: AgentWireEvent[] = [];

  models.setProvider(faux.provider);

  const runtime = createAgentRuntime({
    store: Promise.resolve({
      storage,
      deleteConversation: vi.fn(async () => undefined),
    }),
    models,
    model: async () => ({
      model: faux.getModel(),
      thinking: AgentThinking.Off,
    }),
    tools: only(NO_TOOLS),
    onEvent: (_sessionId, event) => events.push(event),
    onStoreFailure: failed,
  });

  const { id } = await runtime.create();

  // Still answering when the store fails.
  faux.setResponses([
    (_context, options) =>
      new Promise((_resolve, reject) => {
        options?.signal?.addEventListener("abort", () =>
          reject(options.signal?.reason)
        );
      }),
  ]);

  await runtime.send(id, { text: "hi", context: "" });
  await vi.waitFor(() => expect(faux.state.callCount).toBe(1));

  storage.broken = true;

  await expect(runtime.create()).rejects.toThrow("disk full");
  await vi.waitFor(() => expect(failed).toHaveBeenCalledOnce());

  expect(failed).toHaveBeenCalledWith(
    expect.objectContaining({ message: "disk full" })
  );
  expect(events.at(-1)).toEqual({
    type: AgentEventType.RunEnd,
    reason: RunEndReason.StoreFailed,
  });
  // Nothing runs until the app starts again.
  await expect(
    runtime.send(id, { text: "again", context: "" })
  ).rejects.toThrow();

  await runtime.close();
});

test("a compacted conversation still shows every message once", async () => {
  const path = join(directory, "agent.sqlite");

  const open = async () => {
    // A small window, so the third request compacts what came before the second run's answer.
    const faux = fauxProvider({
      models: [{ id: "faux-1", contextWindow: 24_000 }],
    });

    const models = createModels();
    const events: AgentWireEvent[] = [];

    models.setProvider(faux.provider);

    const runtime = createAgentRuntime({
      store: Promise.resolve({
        storage: await openNodeSqliteStorage(path),
        deleteConversation: vi.fn(async () => undefined),
      }),
      models,
      model: async () => ({
        model: faux.getModel(),
        thinking: AgentThinking.Off,
      }),
      tools: only(NO_TOOLS),
      onEvent: (_sessionId, event) => events.push(event),
      settings: { compaction: { reserveTokens: 1000 } },
    });

    const ended = (count: number) =>
      vi.waitFor(() =>
        expect(
          events.filter((event) => event.type === AgentEventType.RunEnd)
        ).toHaveLength(count)
      );

    return { faux, runtime, ended };
  };

  const first = await open();
  const { id } = await first.runtime.create();
  const long = "word ".repeat(10_000);

  first.faux.setResponses([
    fauxAssistantMessage(`one ${long}`),
    fauxAssistantMessage(`two ${long}`),
  ]);
  await first.runtime.send(id, { text: "first", context: "" });
  await first.ended(1);
  await first.runtime.send(id, { text: "second", context: "" });
  await first.ended(2);
  await first.runtime.close();

  const second = await open();

  second.faux.setResponses([
    fauxAssistantMessage("The user asked twice."),
    fauxAssistantMessage("three"),
  ]);
  await second.runtime.send(id, { text: "third", context: "" });
  await second.ended(1);

  // The summary came first, then the answer.
  expect(second.faux.state.callCount).toBe(2);

  await second.runtime.close();

  // The next session finds the summary heading what the model sees.
  const third = await open();

  third.faux.setResponses([fauxAssistantMessage("four")]);
  await third.runtime.send(id, { text: "fourth", context: "" });
  await third.ended(1);

  const users = foldEvents(await third.runtime.transcript(id)).items.flatMap(
    (item) => (item.kind === "user" ? [item.text] : [])
  );

  expect(users).toEqual(["first", "second", "third", "fourth"]);

  await third.runtime.close();
});

/**
 * A run that loads an MCP tool, as `tool_search` would, and calls it: one the user must allow,
 * unless `wrap` passes it the gate another way.
 */
function approvalSetup(
  store = memoryStore(),
  wrap: (guards: ToolGuards) => UnaskedGuard = ({ guard }) => guard
) {
  const faux = fauxProvider();
  const models = createModels();
  const events: AgentWireEvent[] = [];
  const placed = vi.fn(() => "Placed");

  models.setProvider(faux.provider);

  const runtime = createAgentRuntime({
    store: Promise.resolve(store),
    models,
    model: async () => ({
      model: faux.getModel(),
      thinking: AgentThinking.Off,
    }),
    tools: async (guards) => ({
      offered: [
        NO_TOOLS,
        defineExtension({
          name: "search",
          tools: [
            {
              name: "tool_search",
              description: "Finds tools",
              parameters: { type: "object", properties: {} },
              replay: "safe",
              execute: async () => ({
                output: [{ type: "text", text: "Loaded place_order" }],
                control: { addTools: ["place_order"] },
              }),
            },
          ],
        }),
      ],
      deferred: [
        defineExtension({
          name: "broker",
          tools: [
            wrap(guards)({
              name: "place_order",
              description: "Places an order",
              parameters: { type: "object", properties: {} },
              replay: "unsafe",
              execute: async () => ({
                output: [{ type: "text", text: placed() }],
              }),
            }),
          ],
        }),
      ],
    }),
    onEvent: (_sessionId, event) => events.push(event),
  });

  faux.setResponses([
    fauxAssistantMessage(fauxToolCall("tool_search", {}), {
      stopReason: "toolUse",
    }),
    fauxAssistantMessage(fauxToolCall("place_order", {}), {
      stopReason: "toolUse",
    }),
    fauxAssistantMessage("Done."),
  ]);

  const order = () =>
    foldEvents(events).items.find(
      (item) =>
        item.kind === AgentItemKind.Tool && item.toolName === "place_order"
    );

  /** Starts the run and resolves the call's id once it waits for the user. */
  async function ask(mode: ApprovalMode = ApprovalMode.Ask) {
    const { id } = await runtime.create();

    await runtime.setApprovalMode(id, mode);

    await runtime.send(id, { text: "Buy 2330", context: "" });
    await vi.waitFor(() =>
      expect(order()).toMatchObject({
        status: ToolCallStatus.AwaitingApproval,
      })
    );

    const call = order();

    if (call?.kind !== AgentItemKind.Tool) throw new Error("No call");

    return { id, toolCallId: call.toolCallId };
  }

  const ended = () =>
    vi.waitFor(() =>
      expect(events.at(-1)).toMatchObject({ type: AgentEventType.RunEnd })
    );

  /** Has the model call the loaded tool again in the conversation's next run. */
  const again = () =>
    faux.setResponses([
      fauxAssistantMessage(fauxToolCall("place_order", {}), {
        stopReason: "toolUse",
      }),
      fauxAssistantMessage("Done again."),
    ]);

  const asked = () =>
    events.filter((event) => event.type === AgentEventType.ApprovalRequest)
      .length;

  return { faux, runtime, events, placed, order, ask, ended, again, asked };
}

test("a call the user must allow waits in its conversation, which a reload shows, until they do", async () => {
  const { runtime, events, placed, order, ask, ended } = approvalSetup();
  const { id, toolCallId } = await ask();

  // The question follows its call's start, so every fold finds the call it asks about.
  expect(
    events.findIndex(
      (event) =>
        event.type === AgentEventType.ApprovalRequest &&
        event.toolCallId === toolCallId
    )
  ).toBeGreaterThan(
    events.findIndex(
      (event) =>
        event.type === AgentEventType.ToolStart &&
        event.toolCallId === toolCallId
    )
  );
  expect(foldEvents(await runtime.transcript(id)).items).toEqual(
    foldEvents(events).items
  );
  expect(placed).not.toHaveBeenCalled();

  runtime.approve(id, toolCallId, true);
  await ended();

  expect(placed).toHaveBeenCalledOnce();
  expect(order()).toMatchObject({ status: ToolCallStatus.Ok });
  expect(() => runtime.approve(id, toolCallId, true)).toThrow(
    "no longer waiting"
  );

  await runtime.close();
});

test("another conversation cannot answer a call, and stopping the run withdraws its question as refused", async () => {
  const { runtime, placed, ask, ended } = approvalSetup();
  const { id, toolCallId } = await ask();
  const other = await runtime.create();

  expect(() => runtime.approve(other.id, toolCallId, true)).toThrow(
    "no longer waiting"
  );

  await runtime.abort(id);
  await ended();

  expect(placed).not.toHaveBeenCalled();
  expect(() => runtime.approve(id, toolCallId, true)).toThrow(
    "no longer waiting"
  );

  await runtime.close();
});

test("a transcript read from storage still shows what the user answered", async () => {
  const path = join(directory, "agent.sqlite");

  const fileStore = async (): Promise<AgentConversationStore> => ({
    storage: await openNodeSqliteStorage(path),
    deleteConversation: vi.fn(async () => undefined),
  });

  const first = approvalSetup(await fileStore());
  const { id, toolCallId } = await first.ask();

  first.runtime.approve(id, toolCallId, true);
  await first.ended();
  await first.runtime.close();

  const second = approvalSetup(await fileStore());
  const replayed = await second.runtime.transcript(id);

  expect(
    replayed.filter(
      (event) => "toolCallId" in event && event.toolCallId === toolCallId
    )
  ).toMatchObject([
    { type: AgentEventType.ToolStart },
    { type: AgentEventType.ApprovalRequest },
    { type: AgentEventType.ApprovalResolved, approved: true },
    { type: AgentEventType.ToolEnd, status: ToolCallStatus.Ok },
  ]);

  await second.runtime.close();
});

test("a conversation the user set to bypass runs its guarded calls without asking", async () => {
  const { runtime, events, placed, ended } = approvalSetup();
  const { id } = await runtime.create();

  expect(await runtime.sessions()).toMatchObject([
    { id, approvalMode: ApprovalMode.Ask },
  ]);

  await runtime.setApprovalMode(id, ApprovalMode.Bypass);
  await runtime.send(id, { text: "Buy 2330", context: "" });
  await ended();

  expect(placed).toHaveBeenCalledOnce();
  expect(
    events.some((event) => event.type === AgentEventType.ApprovalRequest)
  ).toBe(false);
  expect(await runtime.sessions()).toMatchObject([
    { id, approvalMode: ApprovalMode.Bypass },
  ]);

  await runtime.close();
});

test("a message that asks every call has its run ask in a conversation set to bypass, and the next one runs as the mode says", async () => {
  const { runtime, placed, order, ended, again, asked } = approvalSetup();
  const { id } = await runtime.create();

  await runtime.setApprovalMode(id, ApprovalMode.Bypass);
  await runtime.send(id, {
    text: "Buy 2330",
    context: "",
    asksEveryCall: true,
  });
  await vi.waitFor(() =>
    expect(order()).toMatchObject({ status: ToolCallStatus.AwaitingApproval })
  );

  const call = order();

  if (call?.kind !== AgentItemKind.Tool) throw new Error("No call");

  expect(placed).not.toHaveBeenCalled();

  runtime.approve(id, call.toolCallId, true);
  await ended();
  again();
  await runtime.send(id, { text: "Buy more", context: "" });
  await vi.waitFor(() => expect(placed).toHaveBeenCalledTimes(2));

  expect(asked()).toBe(1);

  await runtime.close();
});

test("of two messages sent at once one is refused, and nothing of it is kept", async () => {
  const { runtime, events, placed, ended, asked } = approvalSetup();
  const { id } = await runtime.create();

  await runtime.setApprovalMode(id, ApprovalMode.Bypass);

  const [first, second] = await Promise.allSettled([
    runtime.send(id, { text: "Buy 2330", context: "" }),
    runtime.send(id, { text: "Buy more", context: "", asksEveryCall: true }),
  ]);

  expect(first.status).toBe("fulfilled");
  expect(second).toMatchObject({
    status: "rejected",
    reason: { message: "The agent is still answering in this conversation" },
  });

  await ended();

  // Were the refused message's mark kept, the run would have asked before placing the order.
  expect(placed).toHaveBeenCalledOnce();
  expect(asked()).toBe(0);
  expect(await runtime.sessions()).toMatchObject([{ id, title: "Buy 2330" }]);
  expect(
    events.filter((event) => event.type === AgentEventType.User)
  ).toMatchObject([{ text: "Buy 2330" }]);

  await runtime.close();
});

test("a run carried on for a message that asks every call asks in a conversation set to bypass", async () => {
  const { faux, runtime, placed, order, ended } = approvalSetup();
  const { id } = await runtime.create();

  await runtime.setApprovalMode(id, ApprovalMode.Bypass);
  faux.setResponses([
    fauxAssistantMessage("", {
      stopReason: "error",
      errorMessage: "invalid x-api-key",
    }),
    fauxAssistantMessage(fauxToolCall("tool_search", {}), {
      stopReason: "toolUse",
    }),
    fauxAssistantMessage(fauxToolCall("place_order", {}), {
      stopReason: "toolUse",
    }),
    fauxAssistantMessage("Done."),
  ]);

  await runtime.send(id, { text: "Buy 2330", context: "" });
  await ended();
  await runtime.continue(id, true);
  await vi.waitFor(() =>
    expect(order()).toMatchObject({ status: ToolCallStatus.AwaitingApproval })
  );

  expect(placed).not.toHaveBeenCalled();

  await runtime.close();
});

test("a tool the user lets run unasked asks only in a run that asks every call", async () => {
  const { runtime, placed, order, ended, again, asked } = approvalSetup(
    memoryStore(),
    ({ unasked }) => unasked
  );

  const { id } = await runtime.create();

  await runtime.send(id, {
    text: "Buy 2330",
    context: "",
    asksEveryCall: true,
  });
  await vi.waitFor(() =>
    expect(order()).toMatchObject({ status: ToolCallStatus.AwaitingApproval })
  );

  const call = order();

  if (call?.kind !== AgentItemKind.Tool) throw new Error("No call");

  runtime.approve(id, call.toolCallId, true);
  await ended();
  again();
  await runtime.send(id, { text: "Buy more", context: "" });
  await vi.waitFor(() => expect(placed).toHaveBeenCalledTimes(2));

  expect(asked()).toBe(1);

  await runtime.close();
});

test("in a conversation set to auto, a tool nothing can judge still asks", async () => {
  const { runtime, placed, ask, ended } = approvalSetup();
  const { id, toolCallId } = await ask(ApprovalMode.Auto);

  expect(placed).not.toHaveBeenCalled();

  runtime.approve(id, toolCallId, true);
  await ended();

  expect(placed).toHaveBeenCalledOnce();

  await runtime.close();
});

test("a conversation starts on the model and approval mode picked before its first message", async () => {
  const { runtime } = setup();

  const picked = {
    model: { provider: "openai", id: "gpt-6.1-sol" },
    thinking: AgentThinking.High,
    approvalMode: ApprovalMode.Bypass,
  };

  const created = await runtime.create(picked);

  expect(created).toMatchObject(picked);
  expect(await runtime.sessions()).toMatchObject([
    { id: created.id, ...picked },
  ]);

  await runtime.close();
});

test("a conversation's own model and thinking reach the run, and one without them follows the default", async () => {
  const faux = fauxProvider();
  const models = createModels();
  const events: AgentWireEvent[] = [];

  const model = vi.fn(async () => ({
    model: faux.getModel(),
    thinking: AgentThinking.Off,
  }));

  models.setProvider(faux.provider);

  const runtime = createAgentRuntime({
    store: Promise.resolve(memoryStore()),
    models,
    model,
    tools: only(NO_TOOLS),
    onEvent: (_sessionId, event) => events.push(event),
  });

  const ended = (count: number) =>
    vi.waitFor(() =>
      expect(
        events.filter((event) => event.type === AgentEventType.RunEnd)
      ).toHaveLength(count)
    );

  const { id } = await runtime.create();

  faux.setResponses([
    fauxAssistantMessage("One."),
    fauxAssistantMessage("Two."),
  ]);

  await runtime.send(id, { text: "First", context: "" });
  await ended(1);

  expect(model).toHaveBeenLastCalledWith({ model: null, thinking: null });

  const pick = {
    model: { provider: "openai", id: "gpt-6.1-sol" },
    thinking: AgentThinking.High,
  };

  await runtime.setModel(id, pick);
  await runtime.send(id, { text: "Second", context: "" });
  await ended(2);

  expect(model).toHaveBeenLastCalledWith(pick);
  expect(await runtime.sessions()).toMatchObject([{ id, ...pick }]);

  await runtime.close();
});

test("a window the agent's prompt fills by half still holds several messages between two summaries", async () => {
  const faux = fauxProvider({
    models: [{ id: "faux-1", contextWindow: 65_536 }],
  });

  // As long as the agent's own prompt and tools, by the faux model's four characters a token.
  const { runtime, events, ended } = setup({
    faux,
    prompt: "rule ".repeat(20_800),
  });

  const { id } = await runtime.create();

  const summaries = () =>
    events.filter((event) => event.type === AgentEventType.Compacted).length;

  // Every request is answered at length but a summary's, which has no tools.
  const answer: FauxResponseFactory = (context) =>
    fauxAssistantMessage(
      getCurrentTools(context.messages).length > 0
        ? "word ".repeat(2400)
        : "The user asked for words."
    );

  let sent = 0;

  /** Sends messages of 3K tokens each, with their answers, until a summary is placed. */
  async function untilSummary() {
    const before = summaries();
    const first = sent;

    while (summaries() === before && sent - first < 20) {
      faux.setResponses([answer, answer, answer]);
      await runtime.send(id, { text: "More", context: "" });
      sent += 1;
      await ended(sent);
      await vi.waitFor(async () =>
        expect(foldEvents(await runtime.transcript(id)).compactions).toEqual([])
      );
    }

    return sent - first;
  }

  await untilSummary();
  expect(await untilSummary()).toBeGreaterThan(3);

  await runtime.close();
});

test("a change to how a conversation is listed is told to every window", async () => {
  const { runtime, events } = setup();
  const { id } = await runtime.create();

  await runtime.setModel(id, { model: null, thinking: AgentThinking.High });
  expect(events).toEqual([{ type: AgentEventType.Changed }]);

  await runtime.setApprovalMode(id, ApprovalMode.Auto);
  expect(events).toHaveLength(2);

  await runtime.delete(id);
  expect(events).toHaveLength(3);
  expect(events.at(-1)).toEqual({ type: AgentEventType.Changed });

  await runtime.close();
});

test("compacting by hand places a summary the thread shows, and the context shrinks", async () => {
  const { faux, events, runtime, ended } = setup({
    settings: { compaction: { keepRecentTokens: 1 } },
  });

  const { id } = await runtime.create();
  const long = "word ".repeat(1500);

  faux.setResponses([
    fauxAssistantMessage(`one ${long}`),
    fauxAssistantMessage(`two ${long}`),
    fauxAssistantMessage("## Goal\nWatch 2330"),
  ]);
  await runtime.send(id, { text: "first", context: "" });
  await ended(1);
  await runtime.send(id, { text: "second", context: "" });
  await ended(2);

  const before = foldEvents(events).context ?? 0;

  expect(await runtime.compact(id, "Keep the watchlist")).toBe(
    CompactionOutcome.Summarized
  );
  await vi.waitFor(() =>
    expect(foldEvents(events).items.at(-1)).toMatchObject({
      kind: AgentItemKind.Compaction,
      summary: "## Goal\nWatch 2330",
    })
  );

  const after = foldEvents(events);

  expect(after.compactions).toEqual([]);
  expect(after.context).toBeLessThan(before);
  expect(foldEvents(await runtime.transcript(id))).toEqual(after);
});

test("a summary that fails ends with why, which whoever asked for it is told", async () => {
  const { faux, events, runtime, ended } = setup({
    settings: { compaction: { keepRecentTokens: 1 }, retry: { maxRetries: 0 } },
  });

  const { id } = await runtime.create();
  const long = "word ".repeat(1500);

  faux.setResponses([
    fauxAssistantMessage(`one ${long}`),
    fauxAssistantMessage(`two ${long}`),
    fauxAssistantMessage("", {
      stopReason: "error",
      errorMessage: "invalid x-api-key",
    }),
  ]);
  await runtime.send(id, { text: "first", context: "" });
  await ended(1);
  await runtime.send(id, { text: "second", context: "" });
  await ended(2);

  await expect(runtime.compact(id)).rejects.toThrow("invalid x-api-key");
  await vi.waitFor(() =>
    expect(events).toContainEqual({
      type: AgentEventType.CompactionEnd,
      id: expect.any(String),
      error: expect.stringContaining("invalid x-api-key"),
    })
  );

  // The user asked for this one, so the composer says it failed, not the thread.
  expect(
    foldEvents(events).items.some(
      (item) => item.kind === AgentItemKind.CompactionFailure
    )
  ).toBe(false);

  await runtime.close();
});

test("a conversation whose messages are all recent has nothing to compact", async () => {
  const { faux, runtime, ended } = setup();
  const { id } = await runtime.create();

  faux.setResponses([fauxAssistantMessage("hello")]);
  await runtime.send(id, { text: "hi", context: "" });
  await ended();

  expect(await runtime.compact(id)).toBe(CompactionOutcome.NothingOld);
});
