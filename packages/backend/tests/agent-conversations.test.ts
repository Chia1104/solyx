import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import { defineExtension } from "@earendil-works/pi-durable";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { AgentThinking } from "@solyx/agent/providers";
import { createAgentRuntime } from "@solyx/agent/runtime";
import { openAgentStore } from "@solyx/db/agent";

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "solyx-conversations-"));
});

afterEach(() => rm(directory, { recursive: true, force: true }));

const WATCHLIST = defineExtension({
  name: "test",
  tools: [
    {
      name: "get_watchlist",
      description: "The watchlist",
      parameters: { type: "object", properties: {} },
      replay: "safe",
      execute: async () => ({ output: [{ type: "text", text: "TW 2330" }] }),
    },
  ],
});

/** The runtime over the store the app opens, on a model that answers as the test says. */
function setup() {
  const faux = fauxProvider();
  const models = createModels();

  models.setProvider(faux.provider);

  const ends: string[] = [];
  const reported = vi.fn();
  const store = openAgentStore(join(directory, "conversations.sqlite"));

  const open = () =>
    createAgentRuntime({
      host: store.host,
      models,
      model: async () => ({
        model: faux.getModel(),
        thinking: AgentThinking.Off,
      }),
      tools: async () => ({ offered: [WATCHLIST], deferred: [] }),
      onEvent(sessionId, { event }) {
        if (event.type === "run:end") ends.push(sessionId);
      },
      onReport: reported,
    });

  /** Resolves once `count` runs have ended. */
  const ended = (count: number) =>
    vi.waitFor(() => expect(ends).toHaveLength(count));

  return { faux, open, ends, ended, reported, store };
}

test("a conversation deleted while it answers is erased, and the others carry on", async () => {
  const { faux, open, ends, ended, reported, store } = setup();
  const runtime = open();

  const gone = await runtime.create();
  const kept = await runtime.create();

  faux.setResponses([
    fauxAssistantMessage([fauxToolCall("get_watchlist", {})]),
    fauxAssistantMessage("You watch 2330."),
    fauxAssistantMessage("Hello."),
    fauxAssistantMessage("a long answer ".repeat(400)),
    fauxAssistantMessage("Hello again."),
  ]);

  await runtime.send(gone.id, { text: "What do I watch?", context: "" });
  await ended(1);
  await runtime.send(kept.id, { text: "Hi", context: "" });
  await ended(2);

  const bytes = store.bytes();

  await runtime.send(gone.id, { text: "Tell me more", context: "" });
  await runtime.delete(gone.id);

  await expect(
    runtime.send(gone.id, { text: "Still there?", context: "" })
  ).rejects.toThrow();
  expect(runtime.busy(gone.id)).toBe(false);
  expect((await runtime.sessions()).map(({ id }) => id)).toEqual([kept.id]);

  await runtime.send(kept.id, { text: "Hi again", context: "" });
  await vi.waitFor(() =>
    expect(ends.filter((id) => id === kept.id)).toHaveLength(2)
  );

  expect(reported).not.toHaveBeenCalled();
  expect(bytes).toBeGreaterThan(0);

  await runtime.close();

  const reopened = open();

  expect((await reopened.sessions()).map(({ id }) => id)).toEqual([kept.id]);

  await reopened.close();
});
