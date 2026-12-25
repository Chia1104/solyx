import { DECISIONS_SECRETS } from "@solyx/api/settings";
import type { DecisionsSettings } from "@solyx/api/settings";
import {
  CLOUDFLARE_BASE_URL,
  CLOUDFLARE_DEFAULT_MODEL,
  createCloudflare,
} from "@solyx/decisions/cloudflare";
import {
  OPENAI_BASE_URL,
  OPENAI_DEFAULT_MODEL,
  createOpenAI,
} from "@solyx/decisions/openai";
import { DecisionsProvider } from "@solyx/decisions/provider";
import {
  TYPESAFE_BASE_URL,
  TYPESAFE_DEFAULT_MODEL,
  createTypeSafe,
} from "@solyx/decisions/typesafe";

import type { ConfigFile } from "../settings/config-file.ts";
import type { SecretStore } from "../settings/secret-store.ts";

export interface DecisionsOptions {
  config: ConfigFile;
  secrets: SecretStore;
}

const TYPESAFE_DEFAULTS = {
  model: TYPESAFE_DEFAULT_MODEL,
  baseURL: TYPESAFE_BASE_URL,
};

const CLOUDFLARE_DEFAULTS = {
  model: CLOUDFLARE_DEFAULT_MODEL,
  baseURL: CLOUDFLARE_BASE_URL,
};

const OPENAI_DEFAULTS = {
  model: OPENAI_DEFAULT_MODEL,
  baseURL: OPENAI_BASE_URL,
};

/**
 * The decisions model the config file and the saved key pick. Each scorer reads them afresh, so
 * a changed provider, key, model or endpoint applies to the next text without a restart.
 */
export function createDecisions({ config, secrets }: DecisionsOptions) {
  /** Each provider's settings, with its default for every entry the config file does not set. */
  function read() {
    const { provider, typesafe, cloudflare, openai } = config.read().decisions;

    return {
      provider,
      typesafe: {
        model: typesafe.model ?? TYPESAFE_DEFAULTS.model,
        baseURL: typesafe.baseURL ?? TYPESAFE_DEFAULTS.baseURL,
      },
      cloudflare: {
        model: cloudflare.model ?? CLOUDFLARE_DEFAULTS.model,
        baseURL: cloudflare.baseURL ?? CLOUDFLARE_DEFAULTS.baseURL,
        accountId: cloudflare.accountId ?? null,
      },
      openai: {
        model: openai.model ?? OPENAI_DEFAULTS.model,
        baseURL: openai.baseURL ?? OPENAI_DEFAULTS.baseURL,
      },
    };
  }

  function settings(): DecisionsSettings {
    const { provider, typesafe, cloudflare, openai } = read();

    return {
      provider,
      providers: [
        {
          provider: DecisionsProvider.TypeSafe,
          ...typesafe,
          defaults: TYPESAFE_DEFAULTS,
        },
        {
          provider: DecisionsProvider.Cloudflare,
          ...cloudflare,
          defaults: CLOUDFLARE_DEFAULTS,
        },
        {
          provider: DecisionsProvider.OpenAI,
          ...openai,
          defaults: OPENAI_DEFAULTS,
        },
      ],
    };
  }

  /** `undefined` until the user saves a key, and for Cloudflare an account. */
  async function model() {
    const { provider, typesafe, cloudflare, openai } = read();
    const apiKey = await secrets.get(DECISIONS_SECRETS[provider]);

    if (apiKey === undefined) return undefined;

    switch (provider) {
      case DecisionsProvider.TypeSafe:
        return createTypeSafe({ apiKey, ...typesafe });
      case DecisionsProvider.Cloudflare: {
        const { accountId, ...endpoint } = cloudflare;

        return accountId === null
          ? undefined
          : createCloudflare({ apiKey, accountId, ...endpoint });
      }

      case DecisionsProvider.OpenAI:
        return createOpenAI({ apiKey, ...openai });
    }
  }

  return {
    settings,
    scorer: async () => (await model())?.scorer,
    commandJudge: async () => (await model())?.commandJudge,
    codeJudge: async () => (await model())?.codeJudge,
    claimAuditor: async () => (await model())?.claimAuditor,
    factReader: async () => (await model())?.factReader,
  };
}

export type Decisions = ReturnType<typeof createDecisions>;
