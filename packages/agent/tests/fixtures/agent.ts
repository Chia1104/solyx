import { inProcessLeases } from "@chia1104/motoko-pi";
import type { MotokoHost } from "@chia1104/motoko-pi";
import { foldEvents } from "@chia1104/motoko-wire";
import type {
  MotokoEvent,
  MotokoSessionView,
  ToolItem,
} from "@chia1104/motoko-wire";
import {
  contentText,
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import type { FauxResponseStep, ToolCall } from "@earendil-works/pi-ai";
import { MemoryStorage } from "@earendil-works/pi-durable";
import type { Storage } from "@earendil-works/pi-durable";
import { expect, vi } from "vite-plus/test";

import { AgentThinking } from "../../src/providers.ts";
import { createAgentRuntime } from "../../src/runtime.ts";
import type { AgentRuntimeOptions } from "../../src/runtime.ts";
import { ApprovalMode } from "../../src/wire.ts";
import type { AgentToolName } from "../../src/wire.ts";

/** A host whose every open finds the same storage, leased in this test alone. */
export const memoryHost = (
  storage: Storage = new MemoryStorage()
): MotokoHost => ({
  wake: { kind: "process" },
  lease: inProcessLeases(),
  storage: async () => storage,
});

type FixtureOptions = Partial<AgentRuntimeOptions> & {
  faux?: ReturnType<typeof fauxProvider>;
  /** What a run `start` begins answers once its calls are done. */
  last?: FauxResponseStep;
};

/**
 * The agent on a faux provider and storage in memory, with every event its runtime tells the host
 * kept by conversation.
 */
export function agentFixture({
  faux = fauxProvider(),
  last = fauxAssistantMessage("Done."),
  ...options
}: FixtureOptions = {}) {
  const models = createModels();

  models.setProvider(faux.provider);

  const events: MotokoEvent[] = [];
  const bySession = new Map<string, MotokoEvent[]>();

  const runtime = createAgentRuntime({
    host: memoryHost(),
    models,
    model: async () => ({
      model: faux.getModel(),
      thinking: AgentThinking.Off,
    }),
    extensions: async () => [],
    ...options,
    onEvent(sessionId, event) {
      events.push(event);
      bySession.set(sessionId, [...(bySession.get(sessionId) ?? []), event]);
      options.onEvent?.(sessionId, event);
    },
  });

  /** The conversation as every event the host heard of it folds. */
  const view = (sessionId: string): MotokoSessionView =>
    foldEvents(bySession.get(sessionId) ?? []);

  /** Every tool call the host heard of, for a test of one conversation. */
  const calls = () =>
    foldEvents(events).items.filter(
      (item): item is ToolItem => item.kind === "tool"
    );

  /** Starts a run that makes each tool call in turn, in a new conversation set to `mode`. */
  async function start(
    mode: ApprovalMode,
    ...toolCalls: (readonly [AgentToolName, ToolCall["arguments"]])[]
  ) {
    const { id } = await runtime.create({
      model: null,
      thinking: null,
      approvalMode: mode,
    });

    faux.setResponses([
      ...toolCalls.map(([name, args]) =>
        fauxAssistantMessage(fauxToolCall(name, args), {
          stopReason: "toolUse",
        })
      ),
      last,
    ]);

    await runtime.send(id, { text: "Go on", context: "" });

    return id;
  }

  /** Resolves once `count` runs have ended. */
  const ended = (count = 1) =>
    vi.waitFor(() =>
      expect(events.filter((event) => event.type === "run:end")).toHaveLength(
        count
      )
    );

  /** Resolves once the conversation has a call waiting for the user, with its id. */
  const asked = async (sessionId: string) => {
    await vi.waitFor(() =>
      expect(view(sessionId).pendingApprovals).not.toHaveLength(0)
    );

    return view(sessionId).pendingApprovals[0] ?? "";
  };

  return { runtime, faux, events, view, calls, start, ended, asked };
}

/** Makes one call as the agent, and returns what the model read of it and the details its thread keeps. */
export async function runCall(
  options: Omit<FixtureOptions, "last">,
  name: AgentToolName,
  args: ToolCall["arguments"]
) {
  let text = "";

  const { runtime, calls, start, ended } = agentFixture({
    ...options,
    last(context) {
      for (const message of context.messages) {
        if (message.role === "toolResult") text = contentText(message.content);
      }

      return fauxAssistantMessage("Done.");
    },
  });

  await start(ApprovalMode.Ask, [name, args]);
  await ended();
  await runtime.close();

  return { text, details: calls()[0]?.details };
}
