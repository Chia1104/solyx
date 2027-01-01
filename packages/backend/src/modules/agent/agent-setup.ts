import { sumBy } from "es-toolkit";
import * as z from "zod";

import {
  McpServerState,
  McpToolPolicy,
  mcpToolKey,
} from "@solyx/agent/mcp-config";
import { AgentThinking } from "@solyx/agent/providers";
import { SANDBOX_SUPPORTED } from "@solyx/agent/sandbox";
import type { SetupArea, SetupPort, SetupSetting } from "@solyx/agent/setup";
import { SkillSource } from "@solyx/agent/skill-source";
import type { SkillCatalog } from "@solyx/agent/skills";
import { whenText } from "@solyx/agent/tasks";
import type { SettingChange } from "@solyx/agent/wire";
import type { BackupSettings, BackupStatus } from "@solyx/api/backup";
import { RETENTION_DAYS } from "@solyx/api/news";
import { TASKS_LINK, THEMES_LINK } from "@solyx/api/page-links";
import { ColorScheme, Palette } from "@solyx/api/palette";
import {
  DECISIONS_SECRETS,
  FubonFile,
  FubonSessionState,
  LanguagePreference,
  MarketDataSource,
  PriceColors,
  Secret,
  SecretState,
  Theme,
  isDecisionsReady,
  isMarketDataReady,
  isWebSearchReady,
  mcpSecretKey,
  timeZonePreferenceSchema,
  taiwanMarketDataSourceSchema,
} from "@solyx/api/settings";
import { SettingsSection, settingsLink } from "@solyx/api/settings-section";
import { DecisionMode } from "@solyx/core/council";
import type { Mandate } from "@solyx/core/mandate";
import { Currency, Market, symbolLabel } from "@solyx/core/market";
import type { MemoryStore } from "@solyx/core/memory";
import { NewsVoice } from "@solyx/core/news";
import { CollectionJob, ScheduleKind } from "@solyx/core/schedule";
import type { ScheduleStore } from "@solyx/core/schedule";
import type { ThemeStore } from "@solyx/core/theme";
import { DecisionsProvider } from "@solyx/decisions/provider";
import { EmbeddingsProvider } from "@solyx/embeddings/provider";
import { FinMindPlan } from "@solyx/fundamentals/finmind";
import { FuglePlan } from "@solyx/market-data/fugle";
import { HOUR_MINUTES } from "@solyx/utils/date";
import { formatBytes } from "@solyx/utils/format";
import { tildify, counted } from "@solyx/utils/text";
import { WebSearchProvider } from "@solyx/web-search/provider";

import type { Decisions } from "../decisions/decisions.ts";
import type { Devices } from "../devices/devices.ts";
import type { Embeddings } from "../embeddings/embeddings.ts";
import type { MarketDataModule } from "../market/market-data.ts";
import type { AppearanceSettings } from "../settings/appearance.ts";
import { entryDescription } from "../settings/config-file.ts";
import type { ConfigFile, ConfigPath } from "../settings/config-file.ts";
import type { SecretStore } from "../settings/secret-store.ts";
import type { StorageApi } from "../storage/storage-api.ts";
import type { WebSearchModule } from "../web-search/web-search.ts";

import type { AgentModels } from "./agent-models.ts";
import type { McpServers } from "./mcp-servers.ts";

/** What the agent's setup reads beyond what the agent itself holds. */
export interface AgentSetupSources {
  appearance: Pick<
    AppearanceSettings,
    | "read"
    | "setTheme"
    | "setPalette"
    | "setPriceColors"
    | "setLanguage"
    | "setTimeZone"
  >;
  marketData: Pick<MarketDataModule, "status">;
  webSearch: Pick<WebSearchModule, "settings">;
  decisions: Pick<Decisions, "settings">;
  embeddings: Pick<Embeddings, "settings">;
  /** The scheduled tasks the user wrote, which only they change. */
  schedules: Pick<ScheduleStore, "list">;
  /** The themes the app watches for the user. */
  themes: Pick<ThemeStore, "list">;
  /** What the app keeps on disk, which only the user clears. */
  storage: Pick<StorageApi, "usage">;
  /** The browsers paired with this computer, which only the user pairs. */
  devices: Pick<Devices, "remoteAccess" | "list">;
  /** Backups of what the app keeps, which only the user sets up. */
  backups: {
    settings(): Promise<BackupSettings>;
    status(): Promise<BackupStatus>;
  };
  /** The user's trading mandate, which only they set. */
  mandate: () => Mandate | null;
  version: string;
  /** Paths are shown with it as `~`. */
  home: string;
}

export interface AgentSetupOptions extends AgentSetupSources {
  config: ConfigFile;
  secrets: Pick<SecretStore, "available" | "states" | "saved">;
  models: Pick<AgentModels, "settings" | "setDefaultProvider">;
  mcp: Pick<McpServers, "file" | "status" | "policies">;
  skills: () => Promise<SkillCatalog>;
  instructions: () => Promise<string | undefined>;
  memory: Pick<MemoryStore, "list">;
  /** Whether the agent has the shell now, which it never has beside a live account. */
  shellOn: () => boolean;
  files: { config: string; skills: string; instructions: string };
}

/** The mandate in words, with its bounds as the desk holds orders to them. */
function mandateText(mandate: Mandate | null): string {
  if (!mandate) return "none: every order waits for the user";

  const listings = mandate.listings.map(symbolLabel).join(", ");

  const values = Object.values(Currency)
    .flatMap((currency) => {
      const order = mandate.maxOrderValue[currency];

      return order === undefined
        ? []
        : [
            `${currency} ${order} an order, ${mandate.maxDayValue[currency] ?? 0} a day`,
          ];
    })
    .join("; ");

  return [
    `for the ${mandate.broker} account`,
    mandate.shadow ? "in shadow: it only marks what it would send" : "sending",
    `until ${new Date(mandate.expiresAt).toISOString()}`,
    `limit orders to ${mandate.sides.join(" and ")} ${listings}`,
    `at most ${values}, ${mandate.maxDayOrders} orders a day`,
  ].join("; ");
}

/** A config file entry by its path, described as the JSON Schema beside the file describes it. */
function entry(path: string[], value: string): SetupSetting {
  return {
    name: path.join("."),
    value,
    description: entryDescription(path),
  };
}

const stateText = (state: SecretState) =>
  state === SecretState.Unreadable
    ? "saved, but no longer readable on this computer; save it again"
    : state;

/** Whether a setting whose value the agent does not see is set. */
const setOrNot = (value: string | null | undefined) =>
  value ? "set" : "not set";

const onOff = (on: boolean) => (on ? "on" : "off");

/** A model picked in place of a conversation's own, or that none was. */
const pickedModel = (model: { provider: string; id: string } | null) =>
  model ? `${model.provider}/${model.id}` : "the conversation's model";

/** A setting the agent may change once the user allows it. */
interface Changeable {
  /** What it takes, worded for the model. */
  accepts: string;
  /** What saves `value`, or `undefined` where the setting does not take it. */
  parse(value: string): (() => Promise<void>) | undefined;
}

// More would crowd get_setup's answer; a gateway lists hundreds of models.
const LISTED_MODELS = 30;

const oneOf = (values: readonly string[]) => `one of ${values.join(", ")}`;

/** A setting that takes one of `values`. */
function choice<T extends string>(
  values: readonly T[],
  save: (value: T) => void | Promise<void>,
  accepts = oneOf(values)
): Changeable {
  return {
    accepts,
    parse(value) {
      const found = values.find((each) => each === value);

      return found === undefined
        ? undefined
        : async () => {
            await save(found);
          };
    },
  };
}

/** A setting that is on or off, as true or false. */
const flag = (save: (on: boolean) => void) =>
  choice(["true", "false"], (value) => save(value === "true"));

// A span between collections as the agent may set it, in whole hours, up to a week.
const hoursSchema = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(
    z
      .number()
      .int()
      .min(1)
      .max(7 * 24)
  );

/** The settings page's tabs as the agent reads them, with what keeps each from working. */
export function createAgentSetup(options: AgentSetupOptions): SetupPort {
  const { config, secrets } = options;

  function appearance(): SetupArea {
    const { theme, palette, palettes, priceColors, language, timeZone } =
      options.appearance.read();

    const tray = config.read().tray;

    const paletteName = (id: string) =>
      palettes[id] ? `${id} (the user's own "${palettes[id].name}")` : id;

    return {
      name: "General",
      link: settingsLink(SettingsSection.General),
      missing: [],
      settings: [
        entry(["appearance", "theme"], theme),
        ...Object.values(ColorScheme).map((scheme) => ({
          name: `appearance.palette.${scheme}`,
          value: paletteName(palette[scheme]),
          description: entryDescription(["appearance", "palette"]),
        })),
        entry(["appearance", "priceColors"], priceColors),
        entry(["appearance", "language"], language),
        entry(["appearance", "timeZone"], timeZone),
        entry(["tray", "show"], String(tray.show)),
        entry(["tray", "hideDock"], String(tray.hideDock)),
      ],
    };
  }

  /** Only the user changes these, since each lifts a limit on orders or picks the account they reach. */
  function trading(): SetupArea {
    const { broker, account, locked, maxDailyLoss } = config.read().trading;

    return {
      name: "Orders",
      link: settingsLink(SettingsSection.Orders),
      missing: [],
      settings: [
        entry(["trading", "broker"], broker),
        entry(["trading", "account"], account ?? "none"),
        {
          name: "trading.mandate",
          value: mandateText(options.mandate()),
          description:
            "Within it the order desk sends the agent's proposals without waiting for the user; only the user sets it, in the app's own settings.",
        },
        entry(["trading", "locked"], String(locked)),
        ...Object.values(Currency).map((currency) => ({
          name: `trading.maxDailyLoss.${currency}`,
          value: String(maxDailyLoss[currency] ?? "no limit"),
          description: entryDescription(["trading", "maxDailyLoss"]),
        })),
      ],
    };
  }

  /** Market data, then the brokers whose sign-in it and the order desk share. */
  async function marketData(): Promise<SetupArea[]> {
    const [status, states] = await Promise.all([
      options.marketData.status(),
      secrets.states(),
    ]);

    const source = status.markets[Market.TW].source;
    const { fubon } = status;

    const fubonNeeds = [
      ...(fubon.files[FubonFile.Sdk] ? [] : ["the SDK folder"]),
      ...(fubon.files[FubonFile.Certificate] ? [] : ["the certificate"]),
      ...(states[Secret.FubonPersonalId] === SecretState.Saved
        ? []
        : ["the ID number"]),
      ...(states[Secret.FubonApiKey] === SecretState.Saved
        ? []
        : ["the API key"]),
    ].join(", ");

    const usReady = status.markets[Market.US].ready;

    const marketMissing = [
      ...(isMarketDataReady(status)
        ? []
        : [
            source === MarketDataSource.Fubon
              ? `Taiwan's charts, quotes and news have no source: Fubon's sign-in, set up under Brokers, still needs ${fubonNeeds}.`
              : `Taiwan's charts, quotes and news have no source: ${source} still needs a Fugle API key.`,
          ]),
      ...(usReady
        ? []
        : [
            "US charts, quotes and search have no source: the user signs in to Longbridge on this tab, which a paper login without a securities account is enough for.",
          ]),
    ];

    const brokersMissing =
      fubon.session.state === FubonSessionState.Failed
        ? [
            `Fubon's sign-in failed: ${fubon.session.message}. It is not tried again until its settings change or the user signs in again on this tab, since repeated failures could lock the account.`,
          ]
        : [];

    const tested = fubon.testedSdkVersions.join(", ");

    const sdkText = !fubon.files[FubonFile.Sdk]
      ? "not chosen"
      : fubon.sdkVersion === null
        ? "chosen, but the folder holds no SDK"
        : fubon.testedSdkVersions.includes(fubon.sdkVersion)
          ? `fubon-neo ${fubon.sdkVersion}, which Solyx was checked with`
          : `fubon-neo ${fubon.sdkVersion}, which Solyx has not been checked with (it has with ${tested})`;

    const session =
      fubon.session.state === FubonSessionState.SignedIn
        ? `signed in, ${fubon.session.accounts} accounts`
        : fubon.session.state;

    return [
      {
        name: "Market data",
        link: settingsLink(SettingsSection.MarketData),
        missing: marketMissing,
        settings: [
          entry(["marketData", Market.TW], source),
          {
            name: "US market data",
            value: usReady
              ? "from Longbridge, signed in"
              : "from Longbridge, once the user signs in",
            description:
              "Bars, quotes, the best bid and ask, names and the US trading days, on the user's own Longbridge sign-in. Without a securities account the bars are the latest thousand of each interval, about four years of days.",
          },
          {
            name: "Fugle API key",
            value: stateText(states[Secret.FugleApiKey]),
          },
          entry(["providers", "fugle", "plan"], status.fugle.plan),
          {
            name: "FinMind token",
            value: stateText(states[Secret.FinMindToken]),
            description:
              "Optional: FinMind serves fundamentals, investor flows and trading days without one, under a lower limit.",
          },
          entry(
            ["providers", "finmind", "plan"],
            config.read().providers.finmind.plan
          ),
        ],
      },
      {
        name: "Brokers",
        link: settingsLink(SettingsSection.Brokers),
        missing: brokersMissing,
        settings: [
          entry(["providers", "fubon", FubonFile.Sdk], sdkText),
          entry(
            ["providers", "fubon", FubonFile.Certificate],
            fubon.files[FubonFile.Certificate] ? "chosen" : "not chosen"
          ),
          {
            name: "Fubon ID number",
            value: stateText(states[Secret.FubonPersonalId]),
          },
          {
            name: "Fubon API key",
            value: stateText(states[Secret.FubonApiKey]),
          },
          {
            name: "Fubon certificate password",
            value: stateText(states[Secret.FubonCertPassword]),
            description: "Optional: without it, the ID number is tried.",
          },
          {
            name: "Fubon sign-in",
            value: session,
            description:
              "One sign-in serves Taiwan's market data when it comes from Fubon and the order desk when it trades a Fubon account.",
          },
        ],
      },
    ];
  }

  async function agent(): Promise<SetupArea[]> {
    const [models, webSearch, states] = await Promise.all([
      options.models.settings(),
      options.webSearch.settings(),
      secrets.states(),
    ]);

    const decisions = options.decisions.settings();
    const embeddings = options.embeddings.settings();

    const providerText = models.providers
      .filter((each) => each.listed)
      .map((each) => {
        const access = each.server
          ? each.usable
            ? "its server lists models that can run the agent"
            : (each.server.failure ??
              "its server lists no model that can run the agent")
          : each.subscription?.signedIn
            ? "subscription signed in"
            : each.subscription?.only
              ? "subscription not signed in"
              : `key ${stateText(each.key)}`;

        const endpoint =
          each.endpoint && each.endpoint.url !== each.endpoint.default
            ? `, requests to ${new URL(each.endpoint.url).host}`
            : "";

        return `${each.provider} (${onOff(each.enabled)}, ${access}${endpoint})`;
      });

    const unlisted = models.providers
      .filter((each) => !each.listed)
      .map((each) => each.provider);

    const defaultModel = models.models.find(
      (each) => each.provider === models.provider && each.id === models.model
    );

    const defaultUsable = models.providers.some(
      (each) => each.provider === models.provider && each.usable
    );

    const magi = Object.entries(models.magi)
      .map(([unit, model]) => `${unit} ${pickedModel(model)}`)
      .join(", ");

    const secretsStatus = { available: await secrets.available(), states };

    const decisionsProvider = decisions.providers.find(
      (each) => each.provider === decisions.provider
    );

    const embeddingsMissing = embeddings.enabled
      ? [
          ...(embeddings.provider === EmbeddingsProvider.OpenAI &&
          states[Secret.EmbeddingsApiKey] !== SecretState.Saved
            ? ["OpenAI's embeddings have no key saved, so no vectors are made."]
            : []),
          ...(embeddings.measured
            ? []
            : [
                `No line was measured on ${embeddings.space}, so its vectors join no stories.`,
              ]),
        ]
      : [];

    return [
      {
        name: "Models",
        link: settingsLink(SettingsSection.Models),
        missing: [
          ...(models.ready
            ? []
            : [
                "No provider switched on has a key saved, a subscription signed in or a server listing a model, so the agent cannot run.",
              ]),
          ...(models.ready && !defaultUsable
            ? [
                `The default model's provider, ${models.provider}, has no key saved, subscription signed in or model listed, so a conversation on it cannot run.`,
              ]
            : []),
        ],
        settings: [
          {
            name: "agent.providers",
            value:
              providerText.length > 0
                ? providerText.join("; ")
                : "none switched on",
            description: entryDescription(["agent", "providers"]),
          },
          {
            name: "providers the app also offers",
            value: unlisted.join(", ") || "none",
          },
          entry(["agent", "provider"], models.provider),
          entry(
            ["agent", "model"],
            defaultModel ? `${defaultModel.id} (${defaultModel.name})` : "none"
          ),
          entry(["agent", "thinking"], models.thinking),
          entry(["agent", "decisionMode"], models.decisionMode),
          ...(models.decisionMode === DecisionMode.Magi
            ? [entry(["agent", "magi"], magi)]
            : []),
          entry(["agent", "titleModel"], pickedModel(models.titleModel)),
        ],
      },
      {
        name: "Web search",
        link: settingsLink(SettingsSection.WebSearch),
        missing: isWebSearchReady(webSearch)
          ? []
          : [
              `${webSearch.provider} has no key saved, so the agent has no web_search or read_page, and news searches only its sources that need no key.`,
            ],
        settings: [
          entry(["webSearch", "provider"], webSearch.provider),
          ...Object.entries(webSearch.keys).map(([vendor, state]) => ({
            name: `${vendor} key`,
            value: stateText(state),
          })),
        ],
      },
      {
        name: "Decisions model",
        link: settingsLink(SettingsSection.Decisions),
        missing: isDecisionsReady(decisions, secretsStatus)
          ? []
          : [
              `${decisions.provider} is not set up, so news goes unscored, research claims go unchecked and the auto approval mode asks about every shell command.`,
            ],
        settings: [
          entry(["decisions", "provider"], decisions.provider),
          ...(decisionsProvider
            ? [
                entry(
                  ["decisions", decisionsProvider.provider, "model"],
                  decisionsProvider.model
                ),
                {
                  name: `${decisionsProvider.provider} key`,
                  value: stateText(
                    states[DECISIONS_SECRETS[decisionsProvider.provider]]
                  ),
                },
              ]
            : []),
          ...(decisions.provider === DecisionsProvider.Cloudflare
            ? [
                entry(
                  ["decisions", "cloudflare", "accountId"],
                  setOrNot(decisionsProvider?.accountId)
                ),
              ]
            : []),
        ],
      },
      {
        name: "News grouping",
        link: settingsLink(SettingsSection.Embeddings),
        missing: embeddingsMissing,
        settings: [
          entry(["embeddings", "enabled"], String(embeddings.enabled)),
          entry(["embeddings", "provider"], embeddings.provider),
          { name: "embedding model", value: embeddings.space },
        ],
      },
    ];
  }

  async function skills(): Promise<SetupArea> {
    const [catalog, instructions] = await Promise.all([
      options.skills(),
      options.instructions(),
    ]);

    return {
      name: "Skills",
      link: settingsLink(SettingsSection.Skills),
      missing: catalog.warnings.map((warning) =>
        tildify(warning, options.home)
      ),
      settings: [
        {
          name: "the user's own skills",
          value:
            catalog.skills
              .filter((skill) => skill.source === SkillSource.Solyx)
              .map((skill) => skill.name)
              .join(", ") || "none",
        },
        entry(
          ["agent", "sharedSkills"],
          config.read().agent.sharedSkills.join(", ") || "none"
        ),
        {
          name: "AGENTS.md",
          value: instructions
            ? `${instructions.length} characters`
            : "none written",
        },
      ],
    };
  }

  function codeExecution(): SetupArea {
    const { shell, shellSandbox } = config.read().agent;

    return {
      name: "Code execution",
      link: settingsLink(SettingsSection.CodeExecution),
      missing: [],
      settings: [
        entry(
          ["agent", "shell"],
          shell && !options.shellOn()
            ? "true, but kept off while the account is live"
            : String(shell)
        ),
        entry(
          ["agent", "shellSandbox"],
          SANDBOX_SUPPORTED
            ? String(shellSandbox)
            : "this system has no sandbox, so commands and strategies run with the user's access"
        ),
      ],
    };
  }

  function memory(): SetupArea {
    return {
      name: "Memory",
      link: settingsLink(SettingsSection.Memory),
      missing: [],
      settings: [
        entry(["agent", "memory"], String(config.read().agent.memory)),
        {
          name: "memories kept",
          value: String(options.memory.list().length),
        },
      ],
    };
  }

  function schedules(): SetupArea {
    const plans = config.read().collection;

    return {
      name: "Schedules",
      link: settingsLink(SettingsSection.Schedules),
      missing: [],
      settings: Object.values(CollectionJob).map((job) =>
        entry(
          ["collection", job],
          `${whenText(plans[job].schedule, plans[job].timeZone)}, ${onOff(plans[job].enabled)}`
        )
      ),
    };
  }

  function tasks(): SetupArea {
    const written = options.schedules.list();

    return {
      name: "Scheduled tasks",
      link: TASKS_LINK,
      missing: [],
      settings:
        written.length === 0
          ? [{ name: "tasks for the agent", value: "none written" }]
          : written.map(({ name, schedule, timeZone, approval, enabled }) => ({
              name: `task "${name}"`,
              value: [
                whenText(schedule, timeZone),
                onOff(enabled),
                `calls that must ask: ${approval}`,
              ].join(", "),
            })),
    };
  }

  function themes(): SetupArea {
    const watched = options.themes.list();

    return {
      name: "Themes",
      link: THEMES_LINK,
      missing: [],
      settings: [
        {
          name: "themes watched",
          value: watched.map(({ title }) => title).join("; ") || "none",
        },
      ],
    };
  }

  async function mcp(): Promise<SetupArea> {
    const [{ error, servers }, saved] = await Promise.all([
      options.mcp.status(),
      secrets.saved(),
    ]);

    const policies = options.mcp.policies();

    /** How many tools the server has, and how many of them the user keeps from the agent. */
    const toolsText = ({ name, tools }: (typeof servers)[number]) => {
      const off = tools.filter(
        (tool) => policies[mcpToolKey(name, tool.name)] === McpToolPolicy.Off
      ).length;

      if (off === 0) return `${tools.length} tools`;

      return off === tools.length
        ? `${tools.length} tools, all switched off by the user, so the agent is offered none`
        : `${tools.length} tools, ${off} of them switched off by the user`;
    };

    const missing = [
      ...(error ? [`mcp.json could not be read: ${error}`] : []),
      ...servers.flatMap((server) => {
        const unsaved = server.secrets.filter(
          (name) => !saved.includes(mcpSecretKey(name))
        );

        return [
          ...(unsaved.length > 0
            ? [`${server.name} needs the secrets ${unsaved.join(", ")} saved.`]
            : []),
          ...(server.state === McpServerState.NeedsSignIn
            ? [`${server.name} waits for the user to sign in to it.`]
            : []),
          ...(server.state === McpServerState.Failed
            ? [
                `${server.name} failed to connect: ${server.error ?? "no reason given"}`,
              ]
            : []),
        ];
      }),
    ];

    return {
      name: "MCP servers",
      link: settingsLink(SettingsSection.Mcp),
      missing,
      settings:
        servers.length > 0
          ? servers.map((server) => ({
              name: server.name,
              value: `${server.state}, ${toolsText(server)}`,
            }))
          : [{ name: "servers", value: "none in mcp.json" }],
    };
  }

  function about(): SetupArea {
    return {
      name: "About",
      link: settingsLink(SettingsSection.About),
      missing: [],
      settings: [
        { name: "version", value: options.version },
        entry(["updates", "check"], String(config.read().updates.check)),
        {
          name: "config file",
          value: tildify(options.files.config, options.home),
        },
        {
          name: "skills folder",
          value: tildify(options.files.skills, options.home),
        },
        {
          name: "standing instructions",
          value: tildify(options.files.instructions, options.home),
        },
        { name: "mcp.json", value: tildify(options.mcp.file, options.home) },
      ],
    };
  }

  /** What each store holds, as the storage tab counts it. */
  async function storage(): Promise<SetupArea> {
    const { candles, conversations, memory, news, research, watchlist } =
      await options.storage.usage();

    const retention = config.read().news.kept;

    const kept = (voice: NewsVoice) => {
      const days = RETENTION_DAYS[retention[voice]];

      return days === null ? "for good" : `${days} days`;
    };

    return {
      name: "Storage",
      link: settingsLink(SettingsSection.Storage),
      missing: [],
      settings: [
        {
          name: "chart bars",
          value: `${formatBytes(candles.bytes, "en-US")}, ${sumBy(candles.sources, ({ series }) => series)} series and ${counted(
            sumBy(candles.sources, ({ bars }) => bars),
            "bar"
          )}`,
          description: "a cache, which charts fill again once it is cleared",
        },
        {
          name: "conversations",
          value: `${formatBytes(conversations.bytes, "en-US")}, ${counted(conversations.conversations, "conversation")}`,
        },
        {
          name: "memories",
          value: `${formatBytes(memory.bytes, "en-US")}, ${counted(memory.memories, "memory", "memories")}`,
        },
        {
          name: "news",
          value: `${formatBytes(news.bytes, "en-US")}, ${counted(news.items, "item")}; announcements and articles kept ${kept(NewsVoice.Press)}, forum and social posts ${kept(NewsVoice.Crowd)}, from when each came out; the user sets how long here`,
        },
        {
          name: "research",
          value: `${formatBytes(research.bytes, "en-US")}, ${counted(research.reports, "report")} and ${counted(research.forecasts, "forecast")}`,
        },
        { name: "watchlist", value: counted(watchlist.listings, "listing") },
      ],
    };
  }

  function devices(): SetupArea {
    const { enabled, port, error } = options.devices.remoteAccess();
    const paired = options.devices.list();
    const signing = paired.filter(({ signs }) => signs).length;

    return {
      name: "Devices",
      link: settingsLink(SettingsSection.Devices),
      missing: error ? [`The workspace could not be served: ${error}.`] : [],
      settings: [
        entry(["remote", "enabled"], String(enabled)),
        entry(["remote", "port"], String(port)),
        {
          name: "paired browsers",
          value:
            paired.length === 0
              ? "none"
              : `${paired.length}, ${signing} of them with a passkey`,
          description:
            "The user pairs one with a code this tab shows; one that added a passkey as it paired may also submit and cancel orders.",
        },
      ],
    };
  }

  /** The server's address and what a failure said are left out, since either may carry a credential. */
  async function backup(): Promise<SetupArea> {
    const [settings, status, states] = await Promise.all([
      options.backups.settings(),
      options.backups.status(),
      secrets.states(),
    ]);

    const needed = [
      ...(settings.bucket === null ? ["the bucket"] : []),
      ...(states[Secret.BackupAccessKeyId] === SecretState.Saved
        ? []
        : ["its access key ID"]),
      ...(states[Secret.BackupSecretAccessKey] === SecretState.Saved
        ? []
        : ["its secret access key"]),
      ...(states[Secret.BackupPassphrase] === SecretState.Saved
        ? []
        : ["a passphrase"]),
    ];

    return {
      name: "Backup",
      link: settingsLink(SettingsSection.Backup),
      missing: [
        ...(needed.length === 0
          ? []
          : [
              `Nothing is backed up until these are saved: ${needed.join(", ")}.`,
            ]),
        ...(status.failure === null
          ? []
          : [
              "The last backup the app made on its own failed; the tab says why.",
            ]),
      ],
      settings: [
        entry(["backup", "bucket"], setOrNot(settings.bucket)),
        entry(["backup", "endpoint"], setOrNot(settings.endpoint)),
        entry(["backup", "automatic"], String(settings.automatic)),
        entry(["backup", "every"], settings.every),
        {
          name: "last backup",
          value:
            status.lastBackupAt === null
              ? "none"
              : new Date(status.lastBackupAt).toISOString(),
        },
        {
          name: "backups in the bucket",
          value: status.stored
            ? `${status.stored.count}, ${formatBytes(status.stored.bytes, "en-US")}`
            : "not counted yet",
        },
      ],
    };
  }

  /** The endpoint's address is left out, since it may carry a credential. */
  async function observability(): Promise<SetupArea> {
    const states = await secrets.states();

    return {
      name: "Observability",
      link: settingsLink(SettingsSection.Observability),
      missing: [],
      settings: [
        entry(["otlp", "endpoint"], setOrNot(config.read().otlp.endpoint)),
        { name: "OTLP headers", value: stateText(states[Secret.OtlpHeaders]) },
      ],
    };
  }

  /**
   * The settings the agent may change, through the writers the settings page uses; one that would
   * widen what the agent reaches, or touch orders, is left out.
   */
  async function changeables(): Promise<Map<string, Changeable>> {
    const models = await options.models.settings();
    const { palettes } = options.appearance.read();

    const usable = models.providers
      .filter((each) => each.usable)
      .map((each) => each.provider);

    const modelIds = models.models
      .filter((each) => each.provider === models.provider)
      .map((each) => each.id);

    const paletteIds = [...Object.values(Palette), ...Object.keys(palettes)];

    /** Switches one of the app's collections on or off, or has it run every so many hours; a time of day stays the user's to set. */
    const collection = (job: CollectionJob): Changeable => ({
      accepts:
        "off, on, or a whole number of hours from 1 to 168 between collections, which also switches it on",
      parse(value) {
        const plan = config.read().collection[job];
        const hours = hoursSchema.safeParse(value);

        if (value === "off" || value === "on") {
          return async () =>
            config.set(["collection", job], {
              ...plan,
              enabled: value === "on",
            });
        }

        return hours.success
          ? async () =>
              config.set(["collection", job], {
                ...plan,
                enabled: true,
                schedule: {
                  kind: ScheduleKind.Interval,
                  everyMinutes: hours.data * HOUR_MINUTES,
                },
              })
          : undefined;
      },
    });

    /** A setting named by its path in the config file, which takes one of `values`. */
    const saved = (
      path: ConfigPath,
      values: readonly string[]
    ): [string, Changeable] => [
      path.join("."),
      choice(values, (value) => config.set(path, value)),
    ];

    return new Map([
      [
        "appearance.theme",
        choice(Object.values(Theme), (theme) =>
          options.appearance.setTheme(theme)
        ),
      ],
      ...Object.values(ColorScheme).map(
        (scheme) =>
          [
            `appearance.palette.${scheme}`,
            choice(paletteIds, (palette) =>
              options.appearance.setPalette(scheme, palette)
            ),
          ] as const
      ),
      [
        "appearance.priceColors",
        choice(Object.values(PriceColors), (priceColors) =>
          options.appearance.setPriceColors(priceColors)
        ),
      ],
      [
        "appearance.language",
        choice(Object.values(LanguagePreference), (language) =>
          options.appearance.setLanguage(language)
        ),
      ],
      [
        "appearance.timeZone",
        {
          accepts: 'system, or an IANA time zone name such as "Asia/Taipei"',
          parse(value) {
            const timeZone = timeZonePreferenceSchema.safeParse(value);

            return timeZone.success
              ? async () => options.appearance.setTimeZone(timeZone.data)
              : undefined;
          },
        },
      ],
      saved(["marketData", Market.TW], taiwanMarketDataSourceSchema.options),
      saved(["providers", "fugle", "plan"], Object.values(FuglePlan)),
      saved(["providers", "finmind", "plan"], Object.values(FinMindPlan)),
      [
        "agent.provider",
        choice(
          usable,
          (provider) => options.models.setDefaultProvider(provider),
          `${oneOf(usable)}, the providers that can run now; it starts on the provider's default model`
        ),
      ],
      [
        "agent.model",
        choice(
          modelIds,
          (model) => config.set(["agent", "model"], model),
          modelIds.length > LISTED_MODELS
            ? `a model id ${models.provider} lists, such as ${modelIds.slice(0, LISTED_MODELS).join(", ")}; ask the user for the id the model picker shows`
            : oneOf(modelIds)
        ),
      ],
      saved(["agent", "thinking"], Object.values(AgentThinking)),
      saved(["agent", "decisionMode"], Object.values(DecisionMode)),
      ...Object.values(CollectionJob).map(
        (job) => [`collection.${job}`, collection(job)] as const
      ),
      saved(["webSearch", "provider"], Object.values(WebSearchProvider)),
      saved(["decisions", "provider"], Object.values(DecisionsProvider)),
      [
        "embeddings.enabled",
        flag((enabled) => config.set(["embeddings", "enabled"], enabled)),
      ],
      saved(["embeddings", "provider"], Object.values(EmbeddingsProvider)),
      [
        "updates.check",
        flag((check) => config.set(["updates", "check"], check)),
      ],
    ]);
  }

  /** What makes the change, or the reason the agent may not make it, worded for the model. */
  async function prepare({ setting, value }: SettingChange) {
    const changeable = (await changeables()).get(setting);

    if (!changeable) {
      throw new Error(
        `${setting} is not a setting change_setting takes: either only the user changes it, on its tab, or no setting has that name. get_setup says which settings it takes.`
      );
    }

    const save = changeable.parse(value);

    if (!save) {
      throw new Error(
        `${setting} takes ${changeable.accepts}, not "${value}".`
      );
    }

    return save;
  }

  return {
    async read() {
      const [
        marketAreas,
        agentAreas,
        skillsArea,
        mcpArea,
        storageArea,
        backupArea,
        observabilityArea,
        changes,
      ] = await Promise.all([
        marketData(),
        agent(),
        skills(),
        mcp(),
        storage(),
        backup(),
        observability(),
        changeables(),
      ]);

      return [
        appearance(),
        ...marketAreas,
        trading(),
        ...agentAreas,
        skillsArea,
        schedules(),
        tasks(),
        themes(),
        memory(),
        mcpArea,
        codeExecution(),
        devices(),
        storageArea,
        backupArea,
        observabilityArea,
        about(),
      ].map((area) => ({
        ...area,
        settings: area.settings.map((setting) => {
          const accepts = changes.get(setting.name)?.accepts;

          return accepts ? { ...setting, accepts } : setting;
        }),
      }));
    },

    async check(change) {
      await prepare(change);
    },

    async change(change) {
      await (
        await prepare(change)
      )();
    },
  };
}
