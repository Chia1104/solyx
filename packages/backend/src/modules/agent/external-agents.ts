import { access, constants, mkdir } from "node:fs/promises";
import { delimiter, join } from "node:path";

import { isEqual, uniq } from "es-toolkit";

import {
  AGENT_PROFILES,
  readExternalAgent,
} from "@solyx/agent/external-process";
import type {
  ExternalAgentReading,
  ExternalPrograms,
  StartProcess,
} from "@solyx/agent/external-process";
import { ExternalAgentState } from "@solyx/api/settings";
import type { ExternalAgentSettings } from "@solyx/api/settings";
import { ExternalAgent } from "@solyx/core/external-agent";
import { errorMessage } from "@solyx/utils/error";

import type { ConfigFile } from "../settings/config-file.ts";

// What Windows runs by a name without an extension, a program before npm's shim for one.
const EXTENSIONS =
  process.platform === "win32" ? [".exe", ".cmd", ".bat"] : [""];

const MODE = process.platform === "win32" ? constants.F_OK : constants.X_OK;

/** Where `name` is on `path`; `undefined` where nothing of that name can run. */
async function findProgram(name: string, path: string) {
  for (const folder of path.split(delimiter).filter(Boolean)) {
    for (const extension of EXTENSIONS) {
      const file = join(folder, `${name}${extension}`);

      try {
        await access(file, MODE);

        return file;
      } catch {
        // The next place may have it.
      }
    }
  }

  return undefined;
}

export interface ExternalAgentsOptions {
  config: ConfigFile;
  version: string;
  /** The folder the agent is asked about itself in, which holds nothing of the user's. */
  folder: string;
  /** The PATH the user's login shell sets up. */
  path: () => Promise<string | undefined>;
  /** What the app knows of an agent changed, which windows read again. */
  onChange: () => void;
  start?: StartProcess;
}

type Known =
  | { state: typeof ExternalAgentState.Checking }
  | { state: typeof ExternalAgentState.Missing; missing: string[] }
  | { state: typeof ExternalAgentState.Failed; failure: string }
  | ({ state: typeof ExternalAgentState.Read } & ExternalAgentReading);

/**
 * The external agents a conversation may run on, each only once the user switched it on. What they
 * are is the user's own install and sign-in: the app finds their programs on the PATH, asks each
 * what it offers, and never installs one, signs in to it or reads its credentials.
 */
export function createExternalAgents(options: ExternalAgentsOptions) {
  const known = new Map<ExternalAgent, Known>();

  const enabled = (agent: ExternalAgent) =>
    options.config.read().agent.externalAgents.includes(agent);

  function know(agent: ExternalAgent, next: Known) {
    if (isEqual(known.get(agent), next)) return;

    known.set(agent, next);
    options.onChange();
  }

  /** The agent's programs, and the names of those not found. */
  async function find(agent: ExternalAgent) {
    const path = await options.path();
    const { adapter, cli } = AGENT_PROFILES[agent].programs;

    const [foundAdapter, foundCli] = await Promise.all([
      findProgram(adapter, path ?? ""),
      findProgram(cli, path ?? ""),
    ]);

    const programs: ExternalPrograms | undefined =
      foundAdapter !== undefined && foundCli !== undefined
        ? { adapter: foundAdapter, cli: foundCli, path }
        : undefined;

    return {
      programs,
      missing: [
        ...(foundCli === undefined ? [cli] : []),
        ...(foundAdapter === undefined ? [adapter] : []),
      ],
    };
  }

  /** Asks the agent for its sign-in and models again. One switched off is never started. */
  async function check(agent: ExternalAgent) {
    if (!enabled(agent)) return;

    if (!known.has(agent)) know(agent, { state: ExternalAgentState.Checking });

    try {
      const { programs, missing } = await find(agent);

      if (!programs) {
        know(agent, { state: ExternalAgentState.Missing, missing });

        return;
      }

      await mkdir(options.folder, { recursive: true });

      know(agent, {
        state: ExternalAgentState.Read,
        ...(await readExternalAgent({
          agent,
          programs,
          cwd: options.folder,
          version: options.version,
          start: options.start,
        })),
      });
    } catch (error) {
      know(agent, {
        state: ExternalAgentState.Failed,
        failure: errorMessage(error),
      });
    }
  }

  /** The agent's programs; rejects, saying how to install them, where one is not found. */
  async function installed(agent: ExternalAgent): Promise<ExternalPrograms> {
    const { name, programs: needed } = AGENT_PROFILES[agent];
    const { programs, missing } = await find(agent);

    if (!programs) {
      throw new Error(
        `${name} needs ${missing.join(" and ")} installed, which Solyx finds on your shell's PATH; the adapter installs with \`${needed.install}\``
      );
    }

    return programs;
  }

  return {
    check,
    enabled,

    /** For having the agent erase what it keeps of a deleted conversation, which it does even switched off. */
    erasingPrograms: installed,

    /** Asks every agent switched on what it offers, as the app starts. */
    async checkAll() {
      await Promise.all(Object.values(ExternalAgent).map(check));
    },

    settings: (): ExternalAgentSettings[] =>
      Object.values(ExternalAgent).map((agent) => {
        const { name, programs } = AGENT_PROFILES[agent];
        const on = enabled(agent);
        const found = on ? known.get(agent) : undefined;
        const read = found?.state === ExternalAgentState.Read ? found : null;

        return {
          agent,
          name,
          enabled: on,
          state: !on
            ? ExternalAgentState.Off
            : !found
              ? ExternalAgentState.Checking
              : read && !read.signedIn
                ? ExternalAgentState.SignedOut
                : found.state,
          missing:
            found?.state === ExternalAgentState.Missing ? found.missing : [],
          failure:
            found?.state === ExternalAgentState.Failed ? found.failure : null,
          install: programs.install,
          signIn: programs.cli,
          models: (read?.models ?? []).map(({ id, name: model }) => ({
            provider: agent,
            id,
            name: model,
            // How long it thinks and how much it holds are the agent's own to decide.
            reasoning: false,
            contextWindow: null,
            images: true,
          })),
        };
      }),

    async setEnabled(agent: ExternalAgent, on: boolean) {
      const current = options.config.read().agent.externalAgents;

      options.config.set(
        ["agent", "externalAgents"],
        on
          ? uniq([...current, agent])
          : current.filter((each) => each !== agent)
      );

      if (on) await check(agent);
    },

    /** The agent's programs; rejects, saying what to do, while it is switched off or not installed. */
    async programs(agent: ExternalAgent): Promise<ExternalPrograms> {
      if (!enabled(agent)) {
        throw new Error(
          `${AGENT_PROFILES[agent].name} is switched off in Settings; switch it on to go on with this conversation`
        );
      }

      return installed(agent);
    },
  };
}

export type ExternalAgents = ReturnType<typeof createExternalAgents>;
