import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, onTestFinished, test, vi } from "vite-plus/test";

import { ExternalAgentState } from "@solyx/api/settings";
import { ExternalAgent } from "@solyx/core/external-agent";

import { startScripted } from "../../agent/tests/fixtures/external.ts";
import { createExternalAgents } from "../src/modules/agent/external-agents.ts";
import type { ExternalAgentsOptions } from "../src/modules/agent/external-agents.ts";
import { createConfigFile } from "../src/modules/settings/config-file.ts";

const { ClaudeCode } = ExternalAgent;

/** External agents over a PATH that holds `programs`, on a config file of the test's own. */
async function setup(
  programs: string[],
  options: Partial<ExternalAgentsOptions> = {}
) {
  const directory = await mkdtemp(join(tmpdir(), "solyx-external-agents-"));
  const bin = join(directory, "bin");

  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  await mkdir(bin);

  for (const name of programs) {
    await writeFile(join(bin, name), "");
    await chmod(join(bin, name), 0o755);
  }

  const config = createConfigFile(join(directory, "config.json"));
  const onChange = vi.fn();
  const start = vi.fn(startScripted);

  const agents = createExternalAgents({
    config,
    version: "1.0.0",
    folder: join(directory, "external-agents"),
    path: async () => bin,
    onChange,
    start,
    ...options,
  });

  return { agents, bin, config, onChange, start };
}

test("an agent is off until the user switches it on, and is never started before", async () => {
  const { agents, start } = await setup(["claude", "claude-agent-acp"]);

  await agents.checkAll();
  await agents.check(ClaudeCode);

  expect(agents.settings()).toMatchObject([
    { agent: ClaudeCode, enabled: false, state: ExternalAgentState.Off },
  ]);
  expect(start).not.toHaveBeenCalled();
  await expect(agents.programs(ClaudeCode)).rejects.toThrow("switched off");
});

test("switched on, it is asked what it offers, and its programs are named by where they are", async () => {
  const { agents, bin, config, onChange } = await setup([
    "claude",
    "claude-agent-acp",
  ]);

  await agents.setEnabled(ClaudeCode, true);

  expect(config.read().agent.externalAgents).toEqual([ClaudeCode]);
  expect(agents.settings()).toMatchObject([
    {
      enabled: true,
      state: ExternalAgentState.Read,
      models: [
        { provider: ClaudeCode, id: "default", name: "Default" },
        { provider: ClaudeCode, id: "opus", name: "Opus" },
      ],
    },
  ]);
  expect(onChange).toHaveBeenCalled();
  expect(await agents.programs(ClaudeCode)).toEqual({
    adapter: join(bin, "claude-agent-acp"),
    cli: join(bin, "claude"),
    path: bin,
  });

  // Asking again what has not changed tells no window.
  onChange.mockClear();
  await agents.check(ClaudeCode);
  expect(onChange).not.toHaveBeenCalled();

  await agents.setEnabled(ClaudeCode, false);
  expect(agents.settings()).toMatchObject([
    { state: ExternalAgentState.Off, models: [] },
  ]);

  // It may still be asked to erase what it keeps of a deleted conversation.
  expect(await agents.erasingPrograms(ClaudeCode)).toMatchObject({ path: bin });
});

test("a program that is not installed is named, with how to install the adapter", async () => {
  const { agents, start } = await setup(["claude"]);

  await agents.setEnabled(ClaudeCode, true);

  expect(agents.settings()).toMatchObject([
    {
      state: ExternalAgentState.Missing,
      missing: ["claude-agent-acp"],
      install: expect.stringContaining("claude-agent-acp"),
    },
  ]);
  expect(start).not.toHaveBeenCalled();
  await expect(agents.programs(ClaudeCode)).rejects.toThrow(
    "needs claude-agent-acp installed"
  );
});

test("an agent that cannot be asked says why", async () => {
  const { agents } = await setup(["claude", "claude-agent-acp"], {
    start() {
      throw new Error("Not allowed");
    },
  });

  await agents.setEnabled(ClaudeCode, true);

  expect(agents.settings()).toMatchObject([
    { state: ExternalAgentState.Failed, failure: "Not allowed" },
  ]);
});
