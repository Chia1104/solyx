import { inProcessLeases } from "@chia1104/motoko-pi";
import type { MotokoHost } from "@chia1104/motoko-pi";
import { foldEvents } from "@chia1104/motoko-wire";
import type { MotokoEvent, MotokoSessionView } from "@chia1104/motoko-wire";
import { createModels, fauxProvider } from "@earendil-works/pi-ai";
import { MemoryStorage } from "@earendil-works/pi-durable";
import type { Storage } from "@earendil-works/pi-durable";
import { expect, vi } from "vite-plus/test";

import { AgentThinking } from "../../src/providers.ts";
import { createAgentRuntime } from "../../src/runtime.ts";
import type { AgentRuntimeOptions } from "../../src/runtime.ts";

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
};

/**
 * The agent on a faux provider and storage in memory, with every event its runtime tells the host
 * kept by conversation.
 */
export function agentFixture({
  faux = fauxProvider(),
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
    tools: async () => ({ offered: [], deferred: [] }),
    ...options,
    onEvent(sessionId, item, view) {
      events.push(item.event);
      bySession.set(sessionId, [
        ...(bySession.get(sessionId) ?? []),
        item.event,
      ]);
      options.onEvent?.(sessionId, item, view);
    },
  });

  /** The conversation as every event the host heard of it folds. */
  const view = (sessionId: string): MotokoSessionView =>
    foldEvents(bySession.get(sessionId) ?? []);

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

  return { runtime, faux, models, events, view, ended, asked };
}
