import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { defineAgent, defineDelegate } from "@chia1104/motoko-core";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import type { FauxResponseFactory } from "@earendil-works/pi-ai";
import { defineExtension } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { SpanStatusCode } from "@opentelemetry/api";
import {
  TracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace";
import { expect, onTestFinished, test, vi } from "vite-plus/test";
import * as z from "zod";

import { ToolTier } from "../src/approval.ts";
import { createRunTraces } from "../src/traces.ts";

import { agentFixture, memoryHost } from "./fixtures/agent.ts";

function setup({
  tools,
  host,
}: Pick<Parameters<typeof agentFixture>[0] & object, "tools" | "host"> = {}) {
  const exporter = new InMemorySpanExporter();

  const provider = new TracerProvider({
    spanProcessors: [new SimpleSpanProcessor({ exporter })],
  });

  const traces = createRunTraces(provider.getTracer("test"));

  const { runtime, faux, events, ended } = agentFixture({
    ...(tools && { tools }),
    ...(host && { host }),
    settings: { retry: { maxRetries: 1, baseDelayMs: 1 } },
    extensions: async () => [
      {
        tier: () => ToolTier.Read,
        extension: defineExtension({
          name: "test",
          tools: [
            {
              name: "get_watchlist",
              description: "The watchlist",
              parameters: { type: "object", properties: {} },
              execute: async () => ({
                output: [{ type: "text", text: "TW 2330" }],
                isError: true,
              }),
            },
          ],
        }),
      },
      { extension: traces.extension },
      traces.delegated(tools ?? []),
    ],
    onEvent: traces.event,
  });

  return { exporter, faux, runtime, events, ended };
}

test("a run is one trace of its model requests and tool calls, which carry counts and never what was said", async () => {
  const { exporter, faux, runtime, ended } = setup();
  const { id } = await runtime.create();

  faux.setResponses([
    fauxAssistantMessage(fauxToolCall("get_watchlist", {}), {
      stopReason: "toolUse",
    }),
    fauxAssistantMessage("You watch 2330."),
  ]);

  await runtime.send(id, { text: "What do I watch?", context: "time: now" });
  await ended();

  const spans = exporter.getFinishedSpans();
  const run = spans.find(({ name }) => name === "invoke_agent Solyx");
  const model = faux.getModel().id;

  expect(run?.attributes).toMatchObject({ "gen_ai.conversation.id": id });
  expect(run?.status.code).not.toBe(SpanStatusCode.ERROR);
  expect(
    spans
      .filter((span) => span !== run)
      .map((span) => ({
        name: span.name,
        trace: span.spanContext().traceId,
        parent: span.parentSpanContext?.spanId,
      }))
  ).toEqual(
    [`chat ${model}`, "execute_tool get_watchlist", `chat ${model}`].map(
      (name) => ({
        name,
        trace: run?.spanContext().traceId,
        parent: run?.spanContext().spanId,
      })
    )
  );

  const [request] = spans;

  expect(request?.attributes).toMatchObject({
    "gen_ai.operation.name": "chat",
    "gen_ai.provider.name": faux.getModel().provider,
    "gen_ai.request.model": model,
    "gen_ai.response.finish_reasons": ["toolUse"],
    "gen_ai.conversation.id": id,
  });
  expect(request?.attributes["gen_ai.usage.output_tokens"]).toBeTypeOf(
    "number"
  );

  const tool = spans.find(({ name }) => name === "execute_tool get_watchlist");

  expect(tool?.attributes).toMatchObject({
    "gen_ai.tool.name": "get_watchlist",
    "error.type": "tool_error",
  });
  expect(tool?.status.code).toBe(SpanStatusCode.ERROR);

  const recorded = JSON.stringify(spans.map((span) => span.attributes));

  for (const said of ["What do I watch?", "time: now", "TW 2330", "You watch"])
    expect(recorded).not.toContain(said);

  await runtime.close();
});

test("a run that fails ends its trace as failed", async () => {
  const { exporter, faux, runtime, ended } = setup();
  const { id } = await runtime.create();

  faux.setResponses([
    fauxAssistantMessage("", {
      stopReason: "error",
      errorMessage: "invalid x-api-key",
    }),
  ]);

  await runtime.send(id, { text: "hi", context: "" });
  await ended();

  const spans = exporter.getFinishedSpans();

  expect(
    spans.map((span) => ({
      name: span.name,
      error: span.attributes["error.type"],
      status: span.status.code,
    }))
  ).toEqual([
    {
      name: `chat ${faux.getModel().id}`,
      error: "error",
      status: SpanStatusCode.ERROR,
    },
    {
      name: "invoke_agent Solyx",
      error: "error",
      status: SpanStatusCode.ERROR,
    },
  ]);
  expect(JSON.stringify(spans.map((span) => span.attributes))).not.toContain(
    "x-api-key"
  );

  await runtime.close();
});

const members = ["steady", "shaky"].map((kind) =>
  defineAgent({ kind, instructions: `You are ${kind}.`, tools: [] })
);

/** A call that asks two sub-agents at once and says how many answered. */
const council = defineDelegate({
  name: "council",
  description: "Asks the council",
  tier: "read",
  parameters: z.object({}),
  agents: members,
  start: async () => ({
    tasks: members.map((agent) => ({ agent, task: "Secret motion" })),
  }),
  finish: async (_args, { answers }) => ({
    text: `${answers.filter(({ isError }) => !isError).length} answered`,
  }),
});

const callsCouncil = () =>
  fauxAssistantMessage(fauxToolCall("council", {}), { stopReason: "toolUse" });

/** Answers the sub-agent a request is of by `answer`, and the agent by the next of `replies`. */
const answering = (
  answer: (kind: string, time: number) => ReturnType<FauxResponseFactory>,
  replies: ReturnType<typeof fauxAssistantMessage>[]
): FauxResponseFactory[] => {
  const asked = new Map<string, number>();

  return Array.from({ length: 12 }, () => (context) => {
    const kind = /You are (steady|shaky)/.exec(JSON.stringify(context))?.[1];

    if (kind === undefined) {
      return replies.shift() ?? fauxAssistantMessage("No reply is left.");
    }

    const time = (asked.get(kind) ?? 0) + 1;

    asked.set(kind, time);

    return answer(kind, time);
  });
};

test("each sub-agent is an agent under the call that asked it, over every request it made", async () => {
  const { exporter, faux, runtime, events, ended } = setup({
    tools: [council],
  });

  const { id } = await runtime.create();
  const model = `chat ${faux.getModel().id}`;

  faux.setResponses(
    answering(
      (kind, time) =>
        kind === "shaky" && time === 1
          ? fauxAssistantMessage("", {
              stopReason: "error",
              errorMessage: "503 overloaded",
            })
          : fauxAssistantMessage("Secret answer"),
      [callsCouncil(), fauxAssistantMessage("Both answered.")]
    )
  );

  await runtime.send(id, { text: "Ask them", context: "" });
  await ended();

  const spans = exporter.getFinishedSpans();

  const under = (parent: string | undefined) =>
    spans
      .filter((span) => span.parentSpanContext?.spanId === parent)
      .map((span) => ({
        name: span.name,
        error: span.attributes["error.type"],
        id: span.spanContext().spanId,
      }));

  const [run] = under(undefined);
  const call = under(run?.id).find(({ name }) => name.endsWith("council"));
  const agents = under(call?.id);

  expect(under(undefined)).toHaveLength(1);

  // The runs of the sub-agents are no conversation's, so the host is not told of them.
  expect(events.filter(({ type }) => type === "run:start")).toHaveLength(1);
  expect(agents.map(({ name, error }) => [name, error])).toEqual([
    ["invoke_agent steady", undefined],
    ["invoke_agent shaky", undefined],
  ]);
  expect(
    agents.map((agent) =>
      under(agent.id).map(({ name, error }) => [name, error])
    )
  ).toEqual([
    [[model, undefined]],
    [
      [model, "error"],
      [model, undefined],
    ],
  ]);

  const [first] = under(agents[0]?.id);
  const request = spans.find((span) => span.spanContext().spanId === first?.id);

  expect(request?.attributes["gen_ai.usage.output_tokens"]).toBeTypeOf(
    "number"
  );
  expect(request?.attributes["gen_ai.conversation.id"]).not.toBe(id);
  expect(JSON.stringify(spans.map((span) => span.attributes))).not.toContain(
    "Secret"
  );

  await runtime.close();
});

test("a run stopped while its sub-agents work ends their traces as stopped", async () => {
  const { exporter, faux, runtime, ended } = setup({ tools: [council] });
  const { id } = await runtime.create();
  let asked = 0;

  faux.setResponses(
    Array.from({ length: 3 }, () => (context, options) => {
      if (!JSON.stringify(context).includes("You are s")) return callsCouncil();

      asked += 1;

      return new Promise((resolve) => {
        options?.signal?.addEventListener("abort", () =>
          resolve(fauxAssistantMessage("", { stopReason: "aborted" }))
        );
      });
    })
  );

  await runtime.send(id, { text: "Ask them", context: "" });
  await vi.waitFor(() => expect(asked).toBe(2));
  await runtime.abort(id);
  await ended();

  expect(
    exporter
      .getFinishedSpans()
      .filter(({ name }) => /^invoke_agent (steady|shaky)$/.test(name))
      .map((span) => span.attributes["error.type"])
  ).toEqual(["aborted", "aborted"]);

  await runtime.close();
});

test("runs from before the app started are not traced again", async () => {
  const directory = await mkdtemp(join(tmpdir(), "solyx-traces-"));

  onTestFinished(() => rm(directory, { recursive: true, force: true }));

  const open = async () =>
    setup({
      host: memoryHost(
        await openNodeSqliteStorage(join(directory, "store.sqlite"))
      ),
    });

  const before = await open();
  const { id } = await before.runtime.create();

  before.faux.setResponses([
    fauxAssistantMessage("One."),
    fauxAssistantMessage("Two."),
  ]);

  for (const [index, text] of ["1", "2"].entries()) {
    await before.runtime.send(id, { text, context: "" });
    await before.ended(index + 1);
  }

  await before.runtime.close();

  const after = await open();

  await after.runtime.resume();
  after.faux.setResponses([fauxAssistantMessage("Three.")]);
  await after.runtime.send(id, { text: "3", context: "" });
  await after.ended();

  expect(after.exporter.getFinishedSpans().map(({ name }) => name)).toEqual([
    `chat ${after.faux.getModel().id}`,
    "invoke_agent Solyx",
  ]);

  await after.runtime.close();
});
