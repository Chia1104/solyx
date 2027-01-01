import { expect, test } from "vite-plus/test";

import { AgentThinking } from "@solyx/agent/providers";
import { ExternalAgentState } from "@solyx/api/settings";
import type { AgentSettings, ExternalAgentSettings } from "@solyx/api/settings";
import { DecisionMode, MagiUnit } from "@solyx/core/council";
import { ExternalAgent } from "@solyx/core/external-agent";

import { offeredModels } from "../src/modules/agent/offered-models.ts";
import { isModelReady } from "../src/modules/settings/settings-query.ts";

const model = (provider: string, id: string) => ({
  provider,
  id,
  name: id,
  reasoning: false,
  contextWindow: null,
  images: true,
});

const SETTINGS: AgentSettings = {
  providers: [],
  provider: "anthropic",
  model: "opus",
  thinking: AgentThinking.Medium,
  decisionMode: DecisionMode.Single,
  magi: {
    [MagiUnit.Melchior]: null,
    [MagiUnit.Balthasar]: null,
    [MagiUnit.Casper]: null,
  },
  titleModel: null,
  models: [model("anthropic", "opus")],
  ready: true,
};

const CLAUDE = { provider: ExternalAgent.ClaudeCode, id: "sonnet" };

const claudeCode = (
  state: ExternalAgentState = ExternalAgentState.Read
): ExternalAgentSettings => ({
  agent: ExternalAgent.ClaudeCode,
  name: "Claude Code",
  enabled: state !== ExternalAgentState.Off,
  state,
  missing: [],
  failure: null,
  install: "",
  signIn: "claude",
  models:
    state === ExternalAgentState.Read
      ? [model(CLAUDE.provider, CLAUDE.id)]
      : [],
});

const providersOf = ({ models }: ReturnType<typeof offeredModels>) =>
  models.map(({ provider }) => provider);

test("a new conversation may start on either agent, and one switched off is not offered", () => {
  expect(providersOf(offeredModels(SETTINGS, [claudeCode()], null))).toEqual([
    "anthropic",
    ExternalAgent.ClaudeCode,
  ]);
  expect(
    providersOf(
      offeredModels(SETTINGS, [claudeCode(ExternalAgentState.Off)], null)
    )
  ).toEqual(["anthropic"]);
});

test("a conversation under way is offered only its own agent's models", () => {
  expect(
    providersOf(
      offeredModels(SETTINGS, [claudeCode()], { id: "12", model: null })
    )
  ).toEqual(["anthropic"]);
  expect(
    providersOf(
      offeredModels(SETTINGS, [claudeCode()], {
        id: "external-1",
        model: CLAUDE,
      })
    )
  ).toEqual([ExternalAgent.ClaudeCode]);
});

test("a conversation's agent can run until it is known not to", () => {
  const readyWhile = (state: ExternalAgentState) =>
    isModelReady(
      offeredModels(SETTINGS, [claudeCode(state)], {
        id: "external-1",
        model: CLAUDE,
      }),
      CLAUDE
    );

  expect(readyWhile(ExternalAgentState.Checking)).toBe(true);
  expect(readyWhile(ExternalAgentState.Read)).toBe(true);
  expect(readyWhile(ExternalAgentState.SignedOut)).toBe(false);
  expect(readyWhile(ExternalAgentState.Off)).toBe(false);
});
