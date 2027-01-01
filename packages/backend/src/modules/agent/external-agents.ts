import { access, constants, mkdir } from "node:fs/promises";
import { delimiter, join } from "node:path";

import { isEqual, uniq } from "es-toolkit";

import {
  AGENT_PROFILES,
  readExternalAgent,
} from "@solyx/agent/external-process";
import type {
  ExternalAgentReading,
  ExternalInstall,
  StartAdapter,
} from "@solyx/agent/external-process";
import { ExternalAgentState } from "@solyx/api/settings";
import type { ExternalAgentSettings } from "@solyx/api/settings";
import { ExternalAgent } from "@solyx/core/external-agent";
import { errorMessage } from "@solyx/utils/error";

import type { ConfigFile } from "../settings/config-file.ts";

// What Windows runs by a name without an extension, a program before a shim for one.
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
  /** Starts the app's copy of an agent's adapter. */
  start: StartAdapter;
}

type Known =
  | { state: typeof ExternalAgentState.Checking }
  | { state: typeof ExternalAgentState.Missing }
  | { state: typeof ExternalAgentState.Failed; failure: string }
  | ({ state: typeof ExternalAgentState.Read } & ExternalAgentReading);

/**
 * The external agents a conversation may run on, each only once the user switched it on. What they
 * are is the user's own install and sign-in: the app finds its program on the PATH, asks each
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

  /** Where the agent is installed; `undefined` where the user's shell finds none. */
  async function find(
    agent: ExternalAgent
  ): Promise<ExternalInstall | undefined> {
    const path = await options.path();

    const program = await findProgram(
      AGENT_PROFILES[agent].command,
      path ?? ""
    );

    return program === undefined ? undefined : { program, path };
  }

  /** Asks the agent for its sign-in and models again. One switched off is never started. */
  async function check(agent: ExternalAgent) {
    if (!enabled(agent)) return;

    if (!known.has(agent)) know(agent, { state: ExternalAgentState.Checking });

    try {
      const install = await find(agent);

      if (!install) {
        know(agent, { state: ExternalAgentState.Missing });

        return;
      }

      await mkdir(options.folder, { recursive: true });

      know(agent, {
        state: ExternalAgentState.Read,
        ...(await readExternalAgent({
          agent,
          install,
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

  /** Where the agent is installed; rejects where it is not. */
  async function installed(agent: ExternalAgent): Promise<ExternalInstall> {
    const install = await find(agent);

    if (!install) {
      const { name, command } = AGENT_PROFILES[agent];

      throw new Error(
        `${name} is not installed: no \`${command}\` is on your shell's PATH`
      );
    }

    return install;
  }

  return {
    check,
    enabled,

    /** For having the agent erase what it keeps of a deleted conversation, which it does even switched off. */
    erasingInstall: installed,

    /** Asks every agent switched on what it offers, as the app starts. */
    async checkAll() {
      await Promise.all(Object.values(ExternalAgent).map(check));
    },

    settings: (): ExternalAgentSettings[] =>
      Object.values(ExternalAgent).map((agent) => {
        const { name, command, installPage } = AGENT_PROFILES[agent];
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
          failure:
            found?.state === ExternalAgentState.Failed ? found.failure : null,
          installPage,
          command,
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

    /** Where the agent is installed; rejects, saying what to do, while it is switched off or not. */
    async install(agent: ExternalAgent): Promise<ExternalInstall> {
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
