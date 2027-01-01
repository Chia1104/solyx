import type { AgentModelRef } from "@solyx/agent/providers";
import { ExternalAgentState } from "@solyx/api/settings";
import type { AgentSettings, ExternalAgentSettings } from "@solyx/api/settings";
import { isExternalSession } from "@solyx/core/external-agent";

import type { OfferedModels } from "../settings/settings-query.ts";

/** An external agent as the provider of its models. */
const asProvider = ({ agent, name, state }: ExternalAgentSettings) => ({
  provider: agent,
  name,
  usable: state === ExternalAgentState.Read,
});

/**
 * What a conversation may run on. A new one may start on the app's own agent or an external one
 * switched on, and one under way stays on the agent it started on, since each keeps what its model
 * reads to itself.
 */
export function offeredModels(
  settings: AgentSettings,
  external: readonly ExternalAgentSettings[],
  session: { id: string; model: AgentModelRef | null } | null
): OfferedModels {
  if (session === null) {
    const on = external.filter(({ enabled }) => enabled);

    return {
      ...settings,
      providers: [...settings.providers, ...on.map(asProvider)],
      models: [...settings.models, ...on.flatMap(({ models }) => models)],
    };
  }

  if (!isExternalSession(session.id)) return settings;

  const { model } = session;
  const own = external.find(({ agent }) => agent === model?.provider);

  if (!own || !model) return { ...settings, providers: [], models: [] };

  // What it offers is not known until it is asked as the app starts, which keeps no message from it.
  return own.state === ExternalAgentState.Checking
    ? {
        ...settings,
        providers: [{ ...asProvider(own), usable: true }],
        models: [
          {
            ...model,
            name: model.id,
            reasoning: false,
            contextWindow: null,
            images: true,
          },
        ],
      }
    : { ...settings, providers: [asProvider(own)], models: own.models };
}
