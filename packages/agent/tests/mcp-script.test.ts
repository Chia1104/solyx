import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { modelCallId } from "@chia1104/motoko-core";
import { emptySessionView, foldEvents } from "@chia1104/motoko-wire";
import type { ToolItem } from "@chia1104/motoko-wire";
import {
  contentText,
  fauxAssistantMessage,
  fauxToolCall,
  getCurrentTools,
} from "@earendil-works/pi-ai";
import type {
  AssistantMessage,
  FauxResponseFactory,
} from "@earendil-works/pi-ai";
import { MemoryStorage, defineExtension } from "@earendil-works/pi-durable";
import type { Storage } from "@earendil-works/pi-durable";
import { CODEMODE_TOOL_NAME } from "@earendil-works/pi-durable/codemode";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { TOOL_SEARCH_TOOL_NAME } from "@earendil-works/pi-durable/tool-search";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { ToolTier } from "../src/approval.ts";
import { McpToolPolicy, parseMcpFile } from "../src/mcp-config.ts";
import { mcpScriptExtension } from "../src/mcp-script.ts";
import { createMcpHub } from "../src/mcp.ts";
import { createScriptRunner } from "../src/script-runner.ts";
import { AgentToolName } from "../src/wire.ts";

import { agentFixture, memoryHost } from "./fixtures/agent.ts";

const SERVER = fileURLToPath(
  new URL("fixtures/mcp-server.mjs", import.meta.url)
);

const closers: (() => Promise<void>)[] = [];

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "solyx-mcp-script-"));
});

afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
  await rm(directory, { recursive: true, force: true });
});

/**
 * The agent on the fake server's tools under `policies`, beside one tool of the app's own, giving
 * `replies` in turn; `start` sends the message they answer. `offered` notes the tools each request
 * offered.
 */
async function setup(
  policies: Record<string, McpToolPolicy>,
  replies: AssistantMessage[],
  storage: Storage = new MemoryStorage()
) {
  const hub = createMcpHub({
    client: { name: "solyx-test", version: "0.0.0" },
    secret: async () => undefined,
    path: async () => undefined,
    signIns: { read: async () => undefined, write: async () => undefined },
  });

  hub.sync(
    parseMcpFile(
      JSON.stringify({
        mcpServers: { fake: { command: process.execPath, args: [SERVER] } },
      })
    )
  );
  await hub.settled(10_000);

  const offered: string[][] = [];
  /** What each tool call returned, as the model read it, by its id. */
  const results = new Map<string, string>();
  const scripts = createScriptRunner();

  const { runtime, faux, events } = agentFixture({
    host: memoryHost(storage),
    async extensions() {
      const mcp = hub.extensions({ policies });

      return [
        {
          tier: () => ToolTier.Read,
          extension: defineExtension({
            name: "own",
            tools: [
              {
                name: AgentToolName.GetWatchlist,
                description: "The watchlist",
                parameters: { type: "object", properties: {} },
                replay: "safe",
                execute: async () => ({
                  output: [{ type: "text", text: "TW 2330" }],
                }),
              },
            ],
          }),
        },
        mcp.search,
        mcp.tools,
        mcpScriptExtension(mcp, scripts),
      ];
    },
  });

  let closed = false;

  /** Closes the agent as the app quitting would. */
  async function close() {
    if (closed) return;

    closed = true;
    await runtime.close();
    await scripts.close();
    await hub.close();
  }

  closers.push(close);

  faux.setResponses(
    replies.map((reply): FauxResponseFactory => (context) => {
      offered.push(getCurrentTools(context.messages).map((tool) => tool.name));

      for (const message of context.messages) {
        if (message.role === "toolResult") {
          results.set(message.toolCallId, contentText(message.content));
        }
      }

      return reply;
    })
  );

  async function start() {
    const { id } = await runtime.create();

    await runtime.send(id, { text: "Look it up", context: "" });

    return id;
  }

  /** The agent's one conversation as it stands, what went on before a restart included. */
  async function conversation() {
    const [session] = await runtime.sessions();

    return session ? runtime.view(session.id) : emptySessionView();
  }

  /** The id of the script's call of `toolName` once it waits for the user. */
  async function waiting(toolName: string) {
    const asking = async () => {
      const view = await conversation();

      return view.items
        .flatMap((item) => (item.kind === "tool" && item.nestedApprovals) || [])
        .find(
          (nested) =>
            nested.toolName === toolName &&
            nested.approval === undefined &&
            view.pendingApprovals.includes(nested.toolCallId)
        );
    };

    await vi.waitFor(async () => expect(await asking()).toBeDefined());

    return (await asking())?.toolCallId ?? "";
  }

  /** Resolves once the run has ended, with what its script returned to the model. */
  const ended = async () => {
    await vi.waitFor(() =>
      expect(events.at(-1)).toMatchObject({ type: "run:end" })
    );

    const tools = (await conversation()).items.filter(
      (item): item is ToolItem => item.kind === "tool"
    );

    const [script] = tools;

    return {
      output: script && results.get(modelCallId(script.toolCallId)),
      tools,
    };
  };

  return { runtime, events, offered, start, waiting, ended, close };
}

const calling = (toolName: string, args: Parameters<typeof fauxToolCall>[1]) =>
  fauxAssistantMessage(fauxToolCall(toolName, args), { stopReason: "toolUse" });

/** The agent running `code` as its one script, in the conversation `id`. */
async function runScript(
  code: string,
  policies: Record<string, McpToolPolicy>
) {
  const agent = await setup(policies, [
    calling(AgentToolName.Codemode, { code }),
    fauxAssistantMessage("Done."),
  ]);

  const id = await agent.start();

  return { ...agent, id };
}

const ORDER_OR_WHY_NOT = `
  try {
    return await tools.mcp__fake__order({});
  } catch (error) {
    return "not placed: " + error.message;
  }
`;

test("the wire names pi-durable's own tools as pi-durable does", () => {
  expect(AgentToolName.Codemode).toBe(CODEMODE_TOOL_NAME);
  expect(AgentToolName.ToolSearch).toBe(TOOL_SEARCH_TOOL_NAME);
});

test("a script finds tools and calls those that run unasked at once, inside its own call", async () => {
  const { events, ended } = await runScript(
    `
    const [found] = await searchTools("latest price", { namespace: "fake" });
    const declared = await describeTool(found.name);
    const quotes = await Promise.all(
      ["2330", "2317"].map((symbol) => tools[found.name]({ symbol }))
    );
    text(declared.includes("symbol: string") ? "declared" : declared);
    return quotes.map((quote) => quote.split(" ")[1]);
    `,
    { "fake/quote": McpToolPolicy.Auto }
  );

  const { output, tools } = await ended();

  expect(output).toContain("Script completed");
  expect(output).toContain("declared");
  expect(output).toContain(
    '["{\\"symbol\\":\\"2330\\"}","{\\"symbol\\":\\"2317\\"}"]'
  );

  // The script's calls are its own, never calls of the conversation.
  expect(tools).toMatchObject([
    { toolName: AgentToolName.Codemode, status: "ok" },
  ]);
  expect(events.some((event) => event.type === "approval:request")).toBe(false);
});

test("each call the user's settings ask about waits for them under the script, and a refused one throws there", async () => {
  const { id, runtime, events, waiting, ended } = await runScript(
    `
    try {
      await tools.mcp__fake__order({});
    } catch (error) {
      text("refused: " + error.message);
    }
    return await tools.mcp__fake__quote({ symbol: "2330" });
    `,
    {}
  );

  await runtime.approve(id, await waiting("mcp__fake__order"), false);
  await runtime.approve(id, await waiting("mcp__fake__quote"), true);

  const { output, tools } = await ended();

  expect(output).toContain("refused: This call was declined.");
  expect(output).toContain('quote {"symbol":"2330"}');

  // Each question was asked under the script's call, and the user's answer told.
  const [script] = tools;

  expect(
    events.filter((event) => event.type === "approval:request")
  ).toMatchObject([
    { toolName: "mcp__fake__order", parentToolCallId: script?.toolCallId },
    { toolName: "mcp__fake__quote", parentToolCallId: script?.toolCallId },
  ]);
  expect(
    events.filter((event) => event.type === "approval:resolved")
  ).toMatchObject([{ approved: false }, { approved: true }]);
});

test("a script reaches the servers' tools and none of the app's own", async () => {
  const { ended } = await runScript(
    `return { all: ALL_TOOLS.map((tool) => tool.name), own: "get_watchlist" in tools };`,
    {}
  );

  const { output } = await ended();

  expect(output).toContain(
    '{"all":["mcp__fake__quote","mcp__fake__order"],"own":false}'
  );
});

test("a search loads the tools it finds for the next request, which may then call them", async () => {
  const { offered, start, ended } = await setup(
    { "fake/quote": McpToolPolicy.Auto },
    [
      calling(AgentToolName.ToolSearch, { query: "latest price" }),
      calling("mcp__fake__quote", { symbol: "2330" }),
      fauxAssistantMessage("Done."),
    ]
  );

  await start();

  const { tools } = await ended();
  const always = ["get_watchlist", "tool_search", "codemode"];

  expect(offered).toEqual([
    always,
    [...always, "mcp__fake__quote"],
    [...always, "mcp__fake__quote"],
  ]);
  expect(tools).toMatchObject([
    { toolName: AgentToolName.ToolSearch, status: "ok" },
    { toolName: "mcp__fake__quote", status: "ok" },
  ]);
});

test("stopping the run withdraws the question of a script's call, which is never sent", async () => {
  const { id, runtime, events, waiting, ended } = await runScript(
    ORDER_OR_WHY_NOT,
    {}
  );

  const toolCallId = await waiting("mcp__fake__order");

  await runtime.abort(id);

  const { tools } = await ended();

  expect(tools).toMatchObject([
    { toolName: AgentToolName.Codemode, status: "aborted" },
  ]);
  expect(foldEvents(events).pendingApprovals).toEqual([]);
  await expect(runtime.approve(id, toolCallId, true)).rejects.toThrow(
    "is not waiting for an approval"
  );
});

test("a script's call left waiting when the app quit still waits for the user once the script carries on, and is not sent once they refuse it", async () => {
  const path = join(directory, "agent.sqlite");

  const quitting = await setup(
    {},
    [calling(AgentToolName.Codemode, { code: ORDER_OR_WHY_NOT })],
    await openNodeSqliteStorage(path)
  );

  const id = await quitting.start();

  await quitting.waiting("mcp__fake__order");
  await quitting.close();

  const restarted = await setup(
    {},
    [fauxAssistantMessage("Done.")],
    await openNodeSqliteStorage(path)
  );

  await restarted.runtime.resume();
  await restarted.runtime.approve(
    id,
    await restarted.waiting("mcp__fake__order"),
    false
  );

  const { output } = await restarted.ended();

  // The script went on, told that its call did not run.
  expect(output).toContain("not placed: ");
  expect(output).not.toContain("order {}");
});
