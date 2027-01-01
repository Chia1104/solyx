import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { RUN_COST_LIMIT_TEXT, defineTool } from "@chia1104/motoko-core";
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  getCurrentTools,
} from "@earendil-works/pi-ai";
import type {
  AssistantMessage,
  Context,
  FauxResponseFactory,
} from "@earendil-works/pi-ai";
import { defineExtension, section } from "@earendil-works/pi-durable";
import type { ToolRegistration } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { DEFAULT_IMAGE_LIMITS } from "@earendil-works/pi-durable/tools";
import type { ImageProcessor } from "@earendil-works/pi-durable/tools";
import { expect, onTestFinished, test, vi } from "vite-plus/test";
import * as z from "zod";

import { ToolTier } from "../src/approval.ts";
import type { AutoCheck } from "../src/approval.ts";
import { AttachmentImageType, AttachmentKind } from "../src/attachment.ts";
import { AgentThinking } from "../src/providers.ts";
import { ApprovalMode } from "../src/wire.ts";

import { agentFixture, memoryHost } from "./fixtures/agent.ts";

/** A tool that answers with `text`, counting its calls. */
function tool(name: string, text = `${name} done`) {
  const execute = vi.fn(async () => ({
    output: [{ type: "text" as const, text }],
    details: { name },
  }));

  const registration: ToolRegistration = {
    name,
    description: name,
    parameters: {
      type: "object",
      properties: { key: { type: "string" } },
    },
    replay: "safe",
    execute,
  };

  return { registration, execute };
}

/** An extension with that one tool, whose calls pass the gate as `tier` says. */
const extensionOf = (
  { registration }: ReturnType<typeof tool>,
  tier: ToolTier
) => ({
  extension: defineExtension({ name: "test", tools: [registration] }),
  tier: () => tier,
});

/** A reply that calls `name`, then one that answers. */
const callThen = (
  name: string,
  args: Record<string, string> = {}
): AssistantMessage[] => [
  fauxAssistantMessage(fauxToolCall(name, args), { stopReason: "toolUse" }),
  fauxAssistantMessage("Done."),
];

/** Keeps the context of every request the model is sent. */
function recording() {
  const requests: Context[] = [];

  const respond =
    (message: AssistantMessage): FauxResponseFactory =>
    (context) => {
      requests.push(context);

      return message;
    };

  return { requests, respond };
}

test("a run answers through the host's tools, and its message keeps the app's context from the thread", async () => {
  const watchlist = tool("get_watchlist", "TW 2330");
  const { requests, respond } = recording();

  const { runtime, faux, view, ended } = agentFixture({
    extensions: async () => [extensionOf(watchlist, ToolTier.Read)],
  });

  const { id } = await runtime.create();

  faux.setResponses(callThen("get_watchlist").map(respond));

  await runtime.send(id, { text: "What do I watch?", context: "time: now" });
  await ended();

  expect(watchlist.execute).toHaveBeenCalledOnce();
  expect(view(id).items).toMatchObject([
    { kind: "user", text: "What do I watch?" },
    { kind: "assistant" },
    { kind: "tool", toolName: "get_watchlist", status: "ok", tier: "read" },
    { kind: "assistant", text: "Done." },
  ]);

  // The model reads the context after what the user typed, in the message itself.
  expect(JSON.stringify(requests[0]?.messages.at(-1))).toContain(
    "<app_context>\\ntime: now\\n</app_context>"
  );
  expect((await runtime.sessions())[0]).toMatchObject({
    id,
    title: "What do I watch?",
    approvalMode: ApprovalMode.Ask,
  });

  await runtime.close();
});

test("a run goes without the tools withheld as it starts, and one that starts later has them again", async () => {
  const search = defineTool({
    name: "search",
    tier: ToolTier.Read,
    description: "search",
    parameters: z.object({}),
    execute: async () => ({ text: "Nothing found." }),
  });

  const { requests, respond } = recording();
  let withheld = ["search"];

  const { runtime, faux, ended } = agentFixture({
    tools: [search],
    withheld: async () => withheld,
  });

  const { id } = await runtime.create();

  faux.setResponses([
    respond(fauxAssistantMessage("Without.")),
    respond(fauxAssistantMessage("With.")),
    respond(fauxAssistantMessage("Without again.")),
  ]);

  await runtime.send(id, { text: "Search", context: "" });
  await ended();

  withheld = [];
  await runtime.send(id, { text: "Again", context: "" });
  await ended(2);

  withheld = ["search"];
  await runtime.send(id, { text: "Once more", context: "" });
  await ended(3);

  expect(
    requests.map(({ messages }) =>
      getCurrentTools(messages).map(({ name }) => name)
    )
  ).toEqual([[], ["search"], []]);

  await runtime.close();
});

/** A conversation whose one tool must ask, unless `auto` lets its call run in one set to auto. */
function guarded({
  auto,
  ...options
}: Parameters<typeof agentFixture>[0] & { auto?: AutoCheck } = {}) {
  const remove = tool("remove");

  const fixture = agentFixture({
    ...options,
    ...(auto && { autoChecks: { remove: auto } }),
    extensions: async () => [extensionOf(remove, ToolTier.Guarded)],
  });

  return { ...fixture, remove };
}

test("a guarded call waits for the user in a conversation that asks, and runs once allowed", async () => {
  const { runtime, faux, view, ended, asked, remove } = guarded();
  const { id } = await runtime.create();

  faux.setResponses(callThen("remove"));
  await runtime.send(id, { text: "Remove it", context: "" });

  const call = await asked(id);

  expect(remove.execute).not.toHaveBeenCalled();
  expect(view(id).status).toBe("awaiting_approval");

  await runtime.approve(id, call, true);
  await ended();

  expect(remove.execute).toHaveBeenCalledOnce();
  expect(view(id).items).toContainEqual(
    expect.objectContaining({
      kind: "tool",
      status: "ok",
      tier: "guarded",
      approval: { approved: true },
    })
  );

  await runtime.close();
});

test("a call the user declines does not run, and the model reads why", async () => {
  const { runtime, faux, view, ended, asked, remove } = guarded();
  const { id } = await runtime.create();

  faux.setResponses(callThen("remove"));
  await runtime.send(id, { text: "Remove it", context: "" });
  await runtime.approve(id, await asked(id), false);
  await ended();

  expect(remove.execute).not.toHaveBeenCalled();
  expect(view(id).items).toContainEqual(
    expect.objectContaining({ kind: "tool", status: "error" })
  );

  await runtime.close();
});

test("a conversation set to bypass runs guarded calls unasked, but a message that asks every call asks", async () => {
  const { runtime, faux, view, ended, asked, remove } = guarded();

  const { id } = await runtime.create({
    model: null,
    thinking: null,
    approvalMode: ApprovalMode.Bypass,
  });

  faux.setResponses([...callThen("remove"), ...callThen("remove")]);

  await runtime.send(id, { text: "Remove it", context: "" });
  await ended();

  expect(remove.execute).toHaveBeenCalledOnce();
  expect(view(id).pendingApprovals).toEqual([]);

  // A paired device's message asks, whatever the mode.
  await runtime.send(id, { text: "Again", context: "", asksEveryCall: true });
  await runtime.approve(id, await asked(id), true);
  await ended(2);

  expect(remove.execute).toHaveBeenCalledTimes(2);

  await runtime.close();
});

test("in a conversation set to auto, a call runs unasked once its tool's check says so", async () => {
  const harmless = vi.fn<AutoCheck>(
    async ({ args }) => z.object({ key: z.string() }).parse(args).key === "safe"
  );

  const { runtime, faux, view, ended, asked, remove } = guarded({
    auto: harmless,
  });

  const { id } = await runtime.create({
    model: null,
    thinking: null,
    approvalMode: ApprovalMode.Auto,
  });

  faux.setResponses([
    ...callThen("remove", { key: "safe" }),
    ...callThen("remove", { key: "risky" }),
  ]);

  await runtime.send(id, { text: "Remove the safe one", context: "" });
  await ended();

  expect(remove.execute).toHaveBeenCalledOnce();
  expect(view(id).items).toContainEqual(
    expect.objectContaining({
      kind: "tool",
      status: "ok",
      approval: { approved: true, auto: true },
    })
  );

  // One the check does not let through asks the user.
  await runtime.send(id, { text: "Remove the risky one", context: "" });

  const call = await asked(id);

  expect(remove.execute).toHaveBeenCalledOnce();

  await runtime.approve(id, call, true);
  await ended(2);

  expect(remove.execute).toHaveBeenCalledTimes(2);

  // A conversation that asks never runs the check.
  harmless.mockClear();
  await runtime.setApprovalMode(id, ApprovalMode.Ask);
  faux.setResponses(callThen("remove", { key: "safe" }));
  await runtime.send(id, { text: "Once more", context: "" });
  await runtime.approve(id, await asked(id), true);
  await ended(3);

  expect(harmless).not.toHaveBeenCalled();

  await runtime.close();
});

test("in a conversation set to auto, a call whose check fails asks the user, and the host hears why", async () => {
  const down = new Error("The decisions provider is down");
  const onReport = vi.fn();

  const { runtime, faux, ended, asked, remove } = guarded({
    auto: async () => {
      throw down;
    },
    onReport,
  });

  const { id } = await runtime.create({
    model: null,
    thinking: null,
    approvalMode: ApprovalMode.Auto,
  });

  faux.setResponses(callThen("remove"));
  await runtime.send(id, { text: "Remove it", context: "" });

  const call = await asked(id);

  expect(remove.execute).not.toHaveBeenCalled();
  expect(onReport).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ kind: "auto_approve_failed", error: down })
  );

  await runtime.approve(id, call, true);
  await ended();

  expect(remove.execute).toHaveBeenCalledOnce();

  await runtime.close();
});

test("in a conversation set to auto, a message that asks every call asks whatever the check says", async () => {
  const harmless = vi.fn(async () => true);

  const { runtime, faux, view, ended, asked, remove } = guarded({
    auto: harmless,
  });

  const { id } = await runtime.create({
    model: null,
    thinking: null,
    approvalMode: ApprovalMode.Auto,
  });

  faux.setResponses(callThen("remove"));
  await runtime.send(id, {
    text: "Remove it",
    context: "",
    asksEveryCall: true,
  });

  const call = await asked(id);

  // The user is asked whatever it would say, so it is not run.
  expect(harmless).not.toHaveBeenCalled();
  expect(remove.execute).not.toHaveBeenCalled();

  await runtime.approve(id, call, true);
  await ended();

  expect(remove.execute).toHaveBeenCalledOnce();
  expect(view(id).items).toContainEqual(
    expect.objectContaining({ kind: "tool", approval: { approved: true } })
  );

  await runtime.close();
});

test("a tool the user lets run unasked asks only in a run that asks every call", async () => {
  const quote = tool("quote");

  const { runtime, faux, ended, asked } = agentFixture({
    extensions: async () => [extensionOf(quote, ToolTier.Unasked)],
  });

  const { id } = await runtime.create();

  faux.setResponses([...callThen("quote"), ...callThen("quote")]);

  await runtime.send(id, { text: "Quote it", context: "" });
  await ended();

  expect(quote.execute).toHaveBeenCalledOnce();

  await runtime.send(id, { text: "Again", context: "", asksEveryCall: true });
  await runtime.approve(id, await asked(id), true);
  await ended(2);

  expect(quote.execute).toHaveBeenCalledTimes(2);

  await runtime.close();
});

test("a tool the user lets run unasked while a run that asks every call goes on still asks in it", async () => {
  const quote = tool("quote");
  let asks = true;

  const { runtime, faux, view, ended, asked } = agentFixture({
    extensions: async () => [
      extensionOf(quote, asks ? ToolTier.Guarded : ToolTier.Unasked),
    ],
  });

  const { id } = await runtime.create();

  faux.setResponses([
    fauxAssistantMessage(fauxToolCall("quote", {}), { stopReason: "toolUse" }),
    ...callThen("quote"),
  ]);

  await runtime.send(id, { text: "Twice", context: "", asksEveryCall: true });

  const first = await asked(id);

  // Another conversation's run would build the tools again just so.
  asks = false;
  await runtime.refreshTools();
  await runtime.approve(id, first, true);

  await vi.waitFor(() =>
    expect(view(id).items.filter((item) => item.kind === "tool")).toHaveLength(
      2
    )
  );
  await vi.waitFor(() =>
    expect(view(id).pendingApprovals.filter((call) => call !== first)).toEqual([
      expect.any(String),
    ])
  );

  expect(quote.execute).toHaveBeenCalledOnce();

  await runtime.approve(id, await asked(id), true);
  await ended();

  expect(quote.execute).toHaveBeenCalledTimes(2);

  await runtime.close();
});

test("continue carries on a run that ended in an error", async () => {
  const { runtime, faux, view, ended } = agentFixture();
  const { id } = await runtime.create();

  faux.setResponses([
    fauxAssistantMessage([], {
      stopReason: "error",
      errorMessage: "400 bad request",
    }),
    fauxAssistantMessage("Answered."),
  ]);

  await runtime.send(id, { text: "Hello", context: "" });
  await ended();

  expect(view(id).items.at(-1)).toMatchObject({
    kind: "notice",
    reason: "error",
  });

  await runtime.continue(id, false);
  await ended(2);

  expect(view(id).items.at(-1)).toMatchObject({
    kind: "assistant",
    text: "Answered.",
  });

  await runtime.close();
});

/**
 * A conversation whose one tool is guarded, on a provider of two models: `steady`, the default,
 * and `strong`, which `pickStrong` picks for it. `used` lists the model of every request.
 */
function twoModels() {
  const faux = fauxProvider({ models: [{ id: "steady" }, { id: "strong" }] });
  const used: string[] = [];

  const answer =
    (message: AssistantMessage): FauxResponseFactory =>
    (_context, _options, _state, model) => {
      used.push(model.id);

      return message;
    };

  const modelOf = (id = "steady") =>
    faux.models.find((model) => model.id === id) ?? faux.getModel();

  const fixture = guarded({
    faux,
    model: async (pick) => ({
      model: modelOf(pick.model?.id),
      thinking: AgentThinking.Off,
    }),
  });

  const pickStrong = (sessionId: string) =>
    fixture.runtime.setModel(sessionId, {
      model: { provider: modelOf("strong").provider, id: "strong" },
      thinking: null,
    });

  return { ...fixture, used, answer, pickStrong };
}

test("a message sent while a run goes on joins it on its own model, and the next run takes the one picked", async () => {
  const { runtime, faux, view, ended, asked, used, answer, pickStrong } =
    twoModels();

  const { id } = await runtime.create();

  faux.setResponses(
    [...callThen("remove"), fauxAssistantMessage("Thought harder.")].map(answer)
  );

  await runtime.send(id, { text: "Remove it", context: "" });

  const call = await asked(id);

  await pickStrong(id);
  await runtime.send(id, { text: "Leave the last one", context: "" });
  await runtime.approve(id, call, true);
  await ended();

  expect(view(id).items.map(({ kind }) => kind)).toEqual([
    "user",
    "assistant",
    "tool",
    "user",
    "assistant",
  ]);

  await runtime.send(id, { text: "Then think harder", context: "" });
  await ended(2);

  expect(used).toEqual(["steady", "steady", "strong"]);

  await runtime.close();
});

test("a message sent as the last answer is written starts the next run on the model picked", async () => {
  const { runtime, faux, ended, used, answer, pickStrong } = twoModels();
  const { id } = await runtime.create();
  let finish = (_message: AssistantMessage): void => undefined;

  faux.setResponses([
    (_context, _options, _state, model) => {
      used.push(model.id);

      return new Promise((resolve) => (finish = resolve));
    },
    answer(fauxAssistantMessage("Thought harder.")),
  ]);

  await runtime.send(id, { text: "Hello", context: "" });
  await vi.waitFor(() => expect(used).toEqual(["steady"]));

  await pickStrong(id);
  await runtime.send(id, { text: "Think harder", context: "" });
  finish(fauxAssistantMessage("Hi."));
  await ended(2);

  expect(used).toEqual(["steady", "strong"]);

  await runtime.close();
});

test("a message whose run ended while its image was scaled starts the next run on the model picked", async () => {
  const faux = fauxProvider({
    models: [
      { id: "steady", input: ["text", "image"] },
      { id: "strong", input: ["text", "image"] },
    ],
  });

  const used: string[] = [];
  let finish = (_message: AssistantMessage): void => undefined;
  let picked = faux.getModel();

  const { runtime, ended } = agentFixture({
    faux,
    model: async () => ({ model: picked, thinking: AgentThinking.Off }),
    images: {
      async prepare(data, mimeType) {
        finish(fauxAssistantMessage("Hi."));
        await ended();

        return { data: Buffer.from(data).toString("base64"), mimeType };
      },
    },
  });

  const { id } = await runtime.create();

  faux.setResponses([
    () => new Promise((resolve) => (finish = resolve)),
    (_context, _options, _state, model) => {
      used.push(model.id);

      return fauxAssistantMessage("A chart.");
    },
  ]);

  await runtime.send(id, { text: "Hello", context: "" });
  await vi.waitFor(() => expect(faux.getPendingResponseCount()).toBe(1));

  picked = faux.models.find(({ id }) => id === "strong") ?? picked;
  await runtime.send(id, {
    text: "What is this?",
    context: "",
    attachments: [
      {
        kind: AttachmentKind.Image,
        name: "chart.png",
        mimeType: AttachmentImageType.Png,
        size: 3,
        data: new Uint8Array([1, 2, 3]),
      },
    ],
  });
  await ended(2);

  expect(used).toEqual(["strong"]);

  await runtime.close();
});

test("a message that joins a run asks every call from then on where it says so", async () => {
  const quote = tool("quote");
  const remove = tool("remove");

  const { runtime, faux, ended, asked } = agentFixture({
    extensions: async () => [
      extensionOf(remove, ToolTier.Guarded),
      {
        extension: defineExtension({
          name: "quotes",
          tools: [quote.registration],
        }),
        tier: () => ToolTier.Unasked,
      },
    ],
  });

  const { id } = await runtime.create();

  faux.setResponses([
    fauxAssistantMessage(fauxToolCall("remove", {}), { stopReason: "toolUse" }),
    ...callThen("quote"),
  ]);

  await runtime.send(id, { text: "Remove it", context: "" });

  const first = await asked(id);

  await runtime.send(id, {
    text: "Quote it",
    context: "",
    asksEveryCall: true,
  });
  await runtime.approve(id, first, true);
  await vi.waitFor(async () => expect(await asked(id)).not.toBe(first));

  expect(quote.execute).not.toHaveBeenCalled();

  await runtime.approve(id, await asked(id), true);
  await ended();

  expect(quote.execute).toHaveBeenCalledOnce();

  await runtime.close();
});

test("messages the agent has not read are taken back, one alone or all as the run stops", async () => {
  const { runtime, faux, view, asked, ended } = guarded();
  const { id } = await runtime.create();

  faux.setResponses(callThen("remove"));

  await runtime.send(id, { text: "Remove it", context: "" });
  await asked(id);

  const one = await runtime.send(id, { text: "One", context: "secret" });

  const two = await runtime.send(id, {
    text: "Two",
    context: "secret",
    attachments: [
      {
        kind: AttachmentKind.Text,
        name: "fills.csv",
        path: "attachments/1/fills.csv",
        mimeType: "text/csv",
        size: 3,
        text: "a,b",
      },
    ],
  });

  const three = await runtime.send(id, { text: "Three", context: "" });

  expect(await runtime.withdraw(id, one)).toEqual({
    submissionId: one,
    text: "One",
    attachments: [],
  });
  expect(await runtime.withdraw(id, one)).toBeNull();

  expect(await runtime.abort(id)).toEqual([
    {
      submissionId: two,
      text: "Two",
      attachments: [
        {
          name: "fills.csv",
          path: "attachments/1/fills.csv",
          mimeType: "text/csv",
          size: 3,
        },
      ],
    },
    { submissionId: three, text: "Three", attachments: [] },
  ]);
  await ended();

  expect(view(id).queued).toBeUndefined();
  expect(view(id).items.filter((item) => item.kind === "user")).toHaveLength(1);

  await runtime.close();
});

test("the model reads why the user declined a call", async () => {
  const { requests, respond } = recording();
  const { runtime, faux, ended, asked } = guarded();
  const { id } = await runtime.create();

  faux.setResponses(callThen("remove").map(respond));

  await runtime.send(id, { text: "Remove it", context: "" });
  await runtime.approve(id, await asked(id), false, "Keep the newest one");
  await ended();

  expect(JSON.stringify(requests.at(-1)?.messages.at(-1))).toContain(
    "This call was declined: Keep the newest one"
  );

  await runtime.close();
});

test("a run that used up its tool calls answers with what it has, and one that calls on is ended", async () => {
  const quote = tool("quote");

  const { runtime, faux, view, ended } = agentFixture({
    extensions: async () => [extensionOf(quote, ToolTier.Read)],
  });

  const { id } = await runtime.create(undefined, null, { maxToolCalls: 2 });
  const calling = () => callThen("quote")[0];

  faux.setResponses([
    calling(),
    calling(),
    calling(),
    fauxAssistantMessage("Two of the three."),
    ...Array.from({ length: 5 }, calling),
  ]);

  await runtime.send(id, { text: "Quote three", context: "" });
  await ended();

  expect(quote.execute).toHaveBeenCalledTimes(2);
  expect(view(id).items.at(-1)).toMatchObject({ text: "Two of the three." });

  await runtime.send(id, { text: "Go on", context: "" });
  await ended(2);

  expect(quote.execute).toHaveBeenCalledTimes(4);
  expect(view(id).items.at(-1)).toMatchObject({
    kind: "notice",
    code: "turn_limit",
  });

  await runtime.close();
});

/** A tool each of whose calls costs a dollar. */
function dollarTool() {
  const quote = tool("quote");

  quote.execute.mockImplementation(async () => ({
    output: [{ type: "text", text: "TW 2330" }],
    details: { name: "quote" },
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 1, cacheRead: 0, cacheWrite: 0, total: 1 },
    },
  }));

  return quote;
}

test("a run that calls on past its cost limit is ended a few rounds later, and the next has all its rounds", async () => {
  const quote = dollarTool();

  const { runtime, faux, view, ended } = agentFixture({
    extensions: async () => [extensionOf(quote, ToolTier.Read)],
  });

  const { id } = await runtime.create(undefined, null, {
    maxToolCalls: 20,
    maxRunCost: 2,
  });

  const calling = () => callThen("quote")[0];

  faux.setResponses(Array.from({ length: 20 }, calling));

  await runtime.send(id, { text: "Quote them", context: "" });
  await ended();

  // Two calls within the limit, then three refused.
  expect(faux.getPendingResponseCount()).toBe(15);
  expect(quote.execute).toHaveBeenCalledTimes(2);
  expect(view(id).items.at(-1)).toMatchObject({
    kind: "notice",
    code: "turn_limit",
  });

  quote.execute.mockImplementation(async () => ({
    output: [{ type: "text", text: "TW 2330" }],
    details: { name: "quote" },
  }));
  faux.setResponses([
    ...Array.from({ length: 10 }, calling),
    fauxAssistantMessage("All ten."),
  ]);

  await runtime.send(id, { text: "Go on", context: "" });
  await ended(2);

  expect(view(id).items.at(-1)).toMatchObject({ text: "All ten." });

  await runtime.close();
});

test.each([
  ["with a cost limit, its output", { maxRunCost: 5 }, false],
  ["without one, its error", {}, true],
])(
  "a tool that says what a cost limit's refusal says ends no run: %s",
  async (_case, bounds, fails) => {
    const page = tool("page", RUN_COST_LIMIT_TEXT);

    if (fails) page.execute.mockRejectedValue(new Error(RUN_COST_LIMIT_TEXT));

    const { runtime, faux, view, ended } = agentFixture({
      extensions: async () => [extensionOf(page, ToolTier.Read)],
    });

    const { id } = await runtime.create(undefined, null, bounds);

    faux.setResponses([
      ...Array.from({ length: 6 }, () => callThen("page")[0]),
      fauxAssistantMessage("Read all six."),
    ]);

    await runtime.send(id, { text: "Read them", context: "" });
    await ended();

    expect(page.execute).toHaveBeenCalledTimes(6);
    expect(view(id).items.at(-1)).toMatchObject({ text: "Read all six." });

    await runtime.close();
  }
);

test("a run that cost what it may answers with what it has", async () => {
  const quote = dollarTool();

  const { requests, respond } = recording();

  const { runtime, faux, view, ended } = agentFixture({
    extensions: async () => [extensionOf(quote, ToolTier.Read)],
  });

  const { id } = await runtime.create(undefined, null, { maxRunCost: 2 });
  const calling = () => callThen("quote")[0];

  faux.setResponses(
    [
      calling(),
      calling(),
      calling(),
      fauxAssistantMessage("Two of the three."),
    ].map(respond)
  );

  await runtime.send(id, { text: "Quote three", context: "" });
  await ended();

  expect(quote.execute).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(requests.at(-1)?.messages.at(-1))).toContain(
    "reached its cost limit"
  );
  expect(view(id).items.at(-1)).toMatchObject({ text: "Two of the three." });

  await runtime.close();
});

test("one conversation reads as the list shows it, and one that is gone is refused", async () => {
  const { runtime } = agentFixture();

  const { id } = await runtime.create(
    { model: null, thinking: null, approvalMode: ApprovalMode.Auto },
    { id: "brief", name: "Morning brief" }
  );

  const [listed] = await runtime.sessions();

  expect(await runtime.session(id)).toEqual(listed);

  await runtime.delete(id);
  await expect(runtime.session(id)).rejects.toThrow(id);

  await runtime.close();
});

test("compacting while a run goes on leaves that run on its own model", async () => {
  const { runtime, faux, ended, asked, used, answer, pickStrong } = twoModels();

  const { id } = await runtime.create();

  faux.setResponses(callThen("remove").map(answer));

  await runtime.send(id, { text: "Remove it", context: "" });

  const call = await asked(id);

  await pickStrong(id);
  await runtime.compact(id);
  await runtime.approve(id, call, true);
  await ended();

  expect(used).toEqual(["steady", "steady"]);

  await runtime.close();
});

test("a message lists every model once, however often pi-durable reads its settings", async () => {
  const faux = fauxProvider();
  const models = createModels();

  models.setProvider(faux.provider);

  const getModels = vi.spyOn(models, "getModels");
  const { start, ended } = agentFixture({ faux, models });

  await start(ApprovalMode.Ask);
  await ended();

  // Each request also looks its own model up, by its provider.
  expect(
    getModels.mock.calls.filter(([provider]) => provider === undefined)
  ).toHaveLength(1);
});

test("a window the agent's prompt fills by half still holds several messages between two summaries", async () => {
  const faux = fauxProvider({
    models: [{ id: "faux-1", contextWindow: 65_536 }],
  });

  // As long as the agent's own prompt and tools, by the faux model's four characters a token.
  const prompt = "rule ".repeat(20_800);
  const watchlist = tool("get_watchlist");

  const { runtime, events, ended } = agentFixture({
    faux,
    extensions: async () => [
      extensionOf(watchlist, ToolTier.Read),
      {
        extension: defineExtension({
          name: "prompt",
          sections: [section("prompt", () => prompt)],
        }),
      },
    ],
  });

  const { id } = await runtime.create();

  const summaries = () =>
    events.filter((event) => event.type === "session:compacted").length;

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
        expect((await runtime.sessions())[0]?.status).toBe("idle")
      );
    }

    return sent - first;
  }

  await untilSummary();
  expect(await untilSummary()).toBeGreaterThan(3);

  await runtime.close();
});

test("at start, a call left waiting still waits, and what goes on from there is told", async () => {
  const directory = await mkdtemp(join(tmpdir(), "solyx-agent-"));

  onTestFinished(() => rm(directory, { recursive: true, force: true }));

  const path = join(directory, "agent.sqlite");

  const before = guarded({
    host: memoryHost(await openNodeSqliteStorage(path)),
  });

  const done = await before.runtime.create();
  const waiting = await before.runtime.create();

  before.faux.setResponses([
    fauxAssistantMessage("Hello."),
    fauxAssistantMessage(fauxToolCall("remove", {}), { stopReason: "toolUse" }),
  ]);

  await before.runtime.send(done.id, { text: "Hi", context: "" });
  await before.ended();
  await before.runtime.send(waiting.id, { text: "Remove it", context: "" });

  const call = await before.asked(waiting.id);

  await before.runtime.close();

  const after = guarded({
    host: memoryHost(await openNodeSqliteStorage(path)),
  });

  after.faux.setResponses([fauxAssistantMessage("Removed.")]);

  await after.runtime.resume();

  expect(await after.runtime.sessions()).toMatchObject([
    { id: waiting.id, status: "awaiting_approval" },
    { id: done.id, status: "idle" },
  ]);
  expect(after.events).toEqual([]);

  await after.runtime.approve(waiting.id, call, true);
  await after.ended();

  expect(after.remove.execute).toHaveBeenCalledOnce();

  await after.runtime.close();
});

test("a model the host refuses keeps the message out", async () => {
  const { runtime, view } = agentFixture({
    model: async () => {
      throw new Error("Anthropic needs a key");
    },
  });

  const { id } = await runtime.create();

  await expect(
    runtime.send(id, { text: "Hello", context: "" })
  ).rejects.toThrow("Anthropic needs a key");
  expect(view(id).items).toEqual([]);

  await runtime.close();
});

test("the conversation's model, mode and schedule are kept with it", async () => {
  const { runtime } = agentFixture();

  const { id } = await runtime.create(
    {
      model: { provider: "openai", id: "gpt-6.1-sol" },
      thinking: null,
      approvalMode: ApprovalMode.Auto,
    },
    { id: "task-1", name: "Morning" }
  );

  await runtime.setApprovalMode(id, ApprovalMode.Bypass);
  await runtime.setModel(id, { model: null, thinking: null });

  expect(await runtime.sessions()).toMatchObject([
    {
      id,
      approvalMode: ApprovalMode.Bypass,
      model: null,
      thinking: null,
      schedule: { id: "task-1", name: "Morning" },
    },
  ]);

  await runtime.delete(id);

  expect(await runtime.sessions()).toEqual([]);

  await runtime.close();
});

test("a message's files: text rides after it, images as its images, and the thread lists them", async () => {
  const { requests, respond } = recording();

  const images: ImageProcessor = {
    prepare: vi.fn(async () => ({
      data: "c2NhbGVk",
      mimeType: AttachmentImageType.Jpeg,
      width: 1,
      height: 1,
    })),
  };

  const { runtime, faux, view, ended } = agentFixture({ images });
  const { id } = await runtime.create();

  faux.setResponses([respond(fauxAssistantMessage("A chart and fills."))]);

  await runtime.send(id, {
    text: "What is this?",
    context: "",
    attachments: [
      {
        kind: AttachmentKind.Image,
        name: "chart.png",
        mimeType: AttachmentImageType.Png,
        size: 8,
        data: new Uint8Array(8),
      },
      {
        kind: AttachmentKind.Text,
        name: "fills.csv",
        path: "attachments/1/fills.csv",
        mimeType: "text/csv",
        size: 7,
        text: "a,b\n1,2",
      },
    ],
  });
  await ended();

  expect(images.prepare).toHaveBeenCalledWith(
    expect.any(Uint8Array),
    AttachmentImageType.Png,
    DEFAULT_IMAGE_LIMITS
  );

  const seen = JSON.stringify(requests[0]?.messages.at(-1));

  expect(seen).toContain('"data":"c2NhbGVk"');
  expect(seen).toContain("a,b\\n1,2");

  const [message] = view(id).items;

  expect(message).toMatchObject({
    kind: "user",
    text: "What is this?",
    images: [{ mimeType: "image/jpeg", data: "c2NhbGVk" }],
    details: {
      attachments: [
        { name: "chart.png", mimeType: "image/png", size: 8 },
        {
          name: "fills.csv",
          path: "attachments/1/fills.csv",
          mimeType: "text/csv",
          size: 7,
        },
      ],
    },
  });

  await runtime.close();
});

test("a model names the conversation once a run has answered, while its next message already runs", async () => {
  const { requests, respond } = recording();
  const named = vi.fn();
  let name = (_message: AssistantMessage): void => undefined;

  const { runtime, faux, ended } = agentFixture({
    names: () => null,
    onNamed: named,
  });

  const { id } = await runtime.create();

  faux.setResponses([
    fauxAssistantMessage("TSMC closed at 1,000."),
    (context, ...rest) => {
      void respond(fauxAssistantMessage(""))(context, ...rest);

      return new Promise((resolve) => (name = resolve));
    },
    fauxAssistantMessage("It rose."),
  ]);

  await runtime.send(id, {
    text: "How did 2330 close?",
    context: "account: paper",
  });
  await vi.waitFor(() => expect(requests).toHaveLength(1));

  // The model is shown what was said and none of the app's context.
  expect(JSON.stringify(requests[0].messages)).toContain(
    "<user>\\nHow did 2330 close?\\n</user>\\n<agent>\\nTSMC closed at 1,000.\\n</agent>"
  );
  expect(JSON.stringify(requests[0].messages)).not.toContain("account: paper");

  await runtime.send(id, { text: "Did it rise?", context: "" });
  await ended(2);

  expect((await runtime.sessions())[0]?.title).toBe("How did 2330 close?");

  name(fauxAssistantMessage("「TSMC close」"));
  await vi.waitFor(() => expect(named).toHaveBeenCalledWith(id));

  expect((await runtime.sessions())[0]?.title).toBe("TSMC close");

  await runtime.close();
});

test("a conversation is named for the message that started its run, not one that joined it", async () => {
  const { requests, respond } = recording();
  const remove = tool("remove");

  const { runtime, faux, asked } = agentFixture({
    names: () => null,
    extensions: async () => [extensionOf(remove, ToolTier.Guarded)],
  });

  const { id } = await runtime.create();

  faux.setResponses([
    ...callThen("remove"),
    respond(fauxAssistantMessage("Margins")),
  ]);

  await runtime.send(id, { text: "Compare the margins", context: "" });

  const call = await asked(id);

  await runtime.send(id, { text: "Keep it short", context: "" });
  await runtime.approve(id, call, true);
  await vi.waitFor(() => expect(requests).toHaveLength(1));

  expect(JSON.stringify(requests[0].messages)).toContain(
    "<user>\\nCompare the margins\\n</user>"
  );

  await runtime.close();
});

test("a conversation the provider failed to name is named after its next answer, and once", async () => {
  const { runtime, faux, ended } = agentFixture({ names: () => null });
  const { id } = await runtime.create();

  faux.setResponses([
    fauxAssistantMessage("Hello."),
    fauxAssistantMessage("", { stopReason: "error", errorMessage: "503" }),
    fauxAssistantMessage("Still here."),
    fauxAssistantMessage("Greeting"),
    fauxAssistantMessage("Bye."),
  ]);

  const answered = async (text: string, runs: number, left: number) => {
    await runtime.send(id, { text, context: "" });
    await ended(runs);
    await vi.waitFor(() => expect(faux.getPendingResponseCount()).toBe(left));
  };

  await answered("Hi", 1, 3);
  expect((await runtime.sessions())[0]?.title).toBe("Hi");

  await answered("Are you there?", 2, 1);
  await vi.waitFor(async () =>
    expect((await runtime.sessions())[0]?.title).toBe("Greeting")
  );

  await answered("Bye", 3, 0);
  expect((await runtime.sessions())[0]?.title).toBe("Greeting");

  await runtime.close();
});
