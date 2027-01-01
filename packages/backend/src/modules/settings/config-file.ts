import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

import { isPlainObject } from "es-toolkit";
import * as z from "zod";

import {
  DEFAULT_PROVIDER,
  AgentThinking,
  agentAuthSchema,
  agentProviderSchema,
  agentModelRefSchema,
  agentThinkingSchema,
} from "@solyx/agent/providers";
import type { AgentModelRef, AgentProvider } from "@solyx/agent/providers";
import {
  BackupInterval,
  backupBucketSchema,
  backupIntervalSchema,
  backupPrefixSchema,
  backupRegionSchema,
} from "@solyx/api/backup";
import type { BackupSetting } from "@solyx/api/backup";
import { NewsRetention, newsRetentionSchema } from "@solyx/api/news";
import {
  ColorScheme,
  DEFAULT_CORNER_RADIUS,
  Palette,
  cornerRadiusSchema,
  customPalettesSchema,
  hasPalette,
} from "@solyx/api/palette";
import type { CustomPalette, PaletteToken } from "@solyx/api/palette";
import {
  PICTURE_RANGES,
  PictureSetting,
  endpointSchema,
  LanguagePreference,
  MarketDataSource,
  PriceColors,
  Theme,
  TimeZonePreference,
  TradingBroker,
  WindowBackground,
  languagePreferenceSchema,
  taiwanMarketDataSourceSchema,
  pictureLookSchema,
  priceColorsSchema,
  themeSchema,
  tradingBrokerSchema,
  timeZonePreferenceSchema,
  windowBackgroundSchema,
} from "@solyx/api/settings";
import type { FubonFile, PictureLook } from "@solyx/api/settings";
import { DEFAULT_REGION } from "@solyx/backup/s3";
import {
  DecisionMode,
  MagiUnit,
  decisionModeSchema,
} from "@solyx/core/council";
import { Currency } from "@solyx/core/market";
import type { Market } from "@solyx/core/market";
import { NewsVoice } from "@solyx/core/news";
import {
  CollectionJob,
  ScheduleKind,
  collectionPlanSchema,
} from "@solyx/core/schedule";
import type { CollectionPlan } from "@solyx/core/schedule";
import {
  CLOUDFLARE_BASE_URL,
  CLOUDFLARE_DEFAULT_MODEL,
} from "@solyx/decisions/cloudflare";
import { OPENAI_BASE_URL, OPENAI_DEFAULT_MODEL } from "@solyx/decisions/openai";
import {
  DecisionsProvider,
  decisionsProviderSchema,
} from "@solyx/decisions/provider";
import {
  TYPESAFE_BASE_URL,
  TYPESAFE_DEFAULT_MODEL,
} from "@solyx/decisions/typesafe";
import {
  EMBEDDINGS_DEFAULTS,
  EmbeddingsProvider,
  embeddingsProviderSchema,
} from "@solyx/embeddings/provider";
import { FinMindPlan, finMindPlanSchema } from "@solyx/fundamentals/finmind";
import { FuglePlan, fuglePlanSchema } from "@solyx/market-data/fugle";
import { HOUR_MINUTES } from "@solyx/utils/date";
import { parseJson } from "@solyx/utils/json";
import {
  readTextIfExistsSync,
  watchFile,
  writeFileAtomicSync,
} from "@solyx/utils/server";
import {
  WebSearchProvider,
  webSearchProviderSchema,
} from "@solyx/web-search/provider";

const unitModelSchema = agentModelRefSchema.nullable().catch(null);

// Text that is empty or of the wrong shape reads as missing.
const textSchema = z.string().trim().min(1).optional().catch(undefined);

// One that does not parse reads as nothing left to lose, so buys are refused until it is mended.
const lossLimitSchema = z
  .number()
  .positive()
  .optional()
  .catch(0)
  .meta({ default: undefined });

// What stops orders fails closed: an entry that is missing reads as its default, but one that does
// not parse as locked, or as nothing left to lose. `meta` names the default, since the JSON Schema
// would take the value caught for it.
const tradingSchema = z.looseObject({
  broker: tradingBrokerSchema.catch(TradingBroker.Paper).meta({
    description:
      "The broker orders go to: the paper account, or Fubon once its sign-in is set up in Brokers. Only you can switch it, and it takes effect when Solyx starts again.",
  }),
  account: z.string().min(1).nullable().catch(null).meta({
    description:
      "The broker's account orders go to, as `<branch>-<account>` for one of Fubon's stock accounts; none for the paper account. A Fubon account must be picked before anything goes to it.",
  }),
  locked: z.boolean().default(false).catch(true).meta({
    default: false,
    description:
      "Refuses every order: proposals are refused, and none waiting can be sent, until it is switched off. Only you can switch it; the agent cannot. A value other than true or false locks orders.",
  }),
  maxDailyLoss: z
    .looseObject({
      [Currency.TWD]: lossLimitSchema,
      [Currency.USD]: lossLimitSchema,
    })
    .default({})
    .catch({ [Currency.TWD]: 0, [Currency.USD]: 0 })
    .meta({
      default: {},
      description:
        "The most the account's sales may lose in a market's day, per currency. Once the day's loss reaches it, buys in that currency are refused, while sales still go. Unset has no limit, and a value that is not a positive number refuses every buy.",
    }),
});

const paletteIdSchema = z.string().min(1).catch(Palette.Blueprint);

/**
 * When each of the app's own collections runs until the user says otherwise, on this computer's
 * clock: news every three days, so a web search vendor's free tier covers a watchlist of about ten
 * listings, and themes daily, since a theme moves over weeks.
 */
export const DEFAULT_COLLECTION_PLANS: Record<CollectionJob, CollectionPlan> = {
  [CollectionJob.News]: {
    enabled: true,
    schedule: { kind: ScheduleKind.Interval, everyMinutes: 72 * HOUR_MINUTES },
    timeZone: Temporal.Now.timeZoneId(),
  },
  [CollectionJob.Themes]: {
    enabled: true,
    schedule: { kind: ScheduleKind.Interval, everyMinutes: 24 * HOUR_MINUTES },
    timeZone: Temporal.Now.timeZoneId(),
  },
};

/** A section that is missing or of the wrong shape reads as empty, so each of its entries reads as its default. */
function section<T extends z.ZodType>(schema: T) {
  return schema.catch(() => schema.parse({}));
}

const pictureEntry = (setting: PictureSetting) =>
  pictureLookSchema.shape[setting].catch(PICTURE_RANGES[setting].initial);

// Any other entry that no longer parses reads as its default, so one bad edit leaves the rest of the
// file in force. Loose objects keep keys this build does not know, so saving never drops someone's edits.
// Descriptions document each entry in the JSON Schema an editor checks the file against.
const configSchema = section(
  z.looseObject({
    appearance: section(
      z
        .looseObject({
          theme: themeSchema
            .catch(Theme.System)
            .meta({ description: "Light or dark, or follow the computer." }),
          background: windowBackgroundSchema
            .catch(WindowBackground.Classic)
            .meta({
              description:
                'What the side panes lie on: "classic" is the palette\'s background, "glass" the desktop blurred under it, on macOS and Windows 11 22H2 or later, and "picture" the one picked on the settings page.',
            }),
          pictureLook: section(
            z.looseObject({
              [PictureSetting.Cover]: pictureEntry(PictureSetting.Cover),
              [PictureSetting.PageCover]: pictureEntry(
                PictureSetting.PageCover
              ),
              [PictureSetting.PageBlur]: pictureEntry(PictureSetting.PageBlur),
            })
          ).meta({
            description:
              'How the picture shows: "cover" is how much of it the palette\'s background covers in percent, "pageCover" how much the page\'s surface does, and "pageBlur" how far it is blurred under the page in pixels.',
          }),
          cornerRadius: cornerRadiusSchema.catch(DEFAULT_CORNER_RADIUS).meta({
            description:
              "Base corner radius in pixels. A custom palette can override it with cornerRadius.",
          }),
          palette: section(
            z.looseObject({
              [ColorScheme.Light]: paletteIdSchema,
              [ColorScheme.Dark]: paletteIdSchema,
            })
          ).meta({
            description:
              'The palette each appearance shows, built in or an id from "palettes".',
          }),
          palettes: customPalettesSchema.meta({
            description:
              'Your own palettes by id. Each starts from a built-in one in "extends" and sets the colours it changes as "#rrggbb", under "light" and "dark"; the settings page copies one.',
          }),
          priceColors: priceColorsSchema.catch(PriceColors.Market).meta({
            description:
              'Which colour marks a rise; "market" is red in Taiwan and green in the US.',
          }),
          language: languagePreferenceSchema
            .catch(LanguagePreference.System)
            .meta({
              description:
                'The language Solyx shows, its windows and its tray menu alike; "system" follows the computer\'s, or English when Solyx has no translation for it.',
            }),
          timeZone: timeZonePreferenceSchema
            .catch(TimeZonePreference.System)
            .meta({
              description:
                'The clock the times of Solyx\'s own events show on, such as messages and scheduled runs, as an IANA name like "Asia/Taipei"; "system" follows the computer\'s. Charts and sessions keep each exchange\'s own zone.',
            }),
        })
        .transform((appearance) => {
          // A palette that is neither built in nor one of the user's reads as the default.
          const known = (id: string) =>
            hasPalette(id, appearance.palettes) ? id : Palette.Blueprint;

          return {
            ...appearance,
            palette: {
              [ColorScheme.Light]: known(appearance.palette.light),
              [ColorScheme.Dark]: known(appearance.palette.dark),
            },
          };
        })
    ),
    trading: tradingSchema
      .default(() => tradingSchema.parse({}))
      .catch(() => tradingSchema.parse({ locked: true }))
      .meta({ default: tradingSchema.parse({}) }),
    remote: section(
      z.looseObject({
        enabled: z.boolean().catch(false).meta({
          description:
            "Serves the workspace on this computer's own address, 127.0.0.1, to browsers you pair with it, such as one that reaches this computer over SSH. A paired browser can read and propose but not change settings, and it sends or cancels an order only with the passkey it added as it paired.",
        }),
        port: z.number().int().min(1024).max(65535).catch(18321).meta({
          description: "The port the workspace is served on while that is on.",
        }),
      })
    ),
    tray: section(
      z.looseObject({
        show: z.boolean().catch(true).meta({
          description:
            "Keeps an icon for Solyx in the menu bar, or the system tray on Windows and Linux, and keeps Solyx running there once its last window closes, so scheduled tasks and collections go on. Off, closing the last window quits Solyx on Windows and Linux.",
        }),
        hideDock: z.boolean().catch(false).meta({
          description:
            "On macOS, takes Solyx out of the Dock while none of its windows is open, so the icon in the menu bar is the way back to it. Applies only while that icon is shown.",
        }),
      })
    ),
    marketData: section(
      z.looseObject({
        TW: taiwanMarketDataSourceSchema
          .catch(MarketDataSource.Fugle)
          .meta({ description: "Where Taiwan charts come from." }),
      })
    ),
    providers: section(
      z.looseObject({
        fugle: section(
          z.looseObject({
            plan: fuglePlanSchema
              .catch(FuglePlan.Basic)
              .meta({ description: "Your Fugle key's plan." }),
          })
        ),
        finmind: section(
          z.looseObject({
            plan: finMindPlanSchema
              .catch(FinMindPlan.Free)
              .meta({ description: "Your FinMind token's plan." }),
          })
        ),
        fubon: section(
          z.looseObject({
            sdk: textSchema.meta({
              description: "The folder extracted from Fubon's SDK download.",
            }),
            certificate: textSchema.meta({
              description: "The certificate exported from Fubon's website.",
            }),
          })
        ),
      })
    ),
    agent: section(
      z.looseObject({
        // The default model's provider is always among them, listed or not; an id the app does
        // not offer is ignored where it is read, so one stale entry keeps the rest.
        providers: z.array(z.string()).catch([]).meta({
          description:
            "The providers whose models a conversation may pick, by id, each on the key saved in the app; the settings page lists them.",
        }),
        provider: agentProviderSchema.catch(DEFAULT_PROVIDER).meta({
          description:
            "The provider new conversations start on, which is always switched on.",
        }),
        // Model ids differ by provider, so the reader falls back to the provider's default.
        model: textSchema.meta({
          description:
            "The provider's model new conversations start on, by id, or its default when missing; the settings page lists them.",
        }),
        thinking: agentThinkingSchema.catch(AgentThinking.Medium).meta({
          description: "How long the model thinks before it answers.",
        }),
        // By provider id; an entry that is not a way to pay reads as an API key.
        auth: z
          .record(z.string(), agentAuthSchema.optional().catch(undefined))
          .catch({})
          .meta({
            description:
              "How a provider is paid for, by provider: on its API key unless set to subscription, which runs a provider that has one, such as OpenAI on ChatGPT, on the sign-in saved for it.",
          }),
        // By provider id; an entry that is not an endpoint reads as the provider's own.
        endpoints: z
          .record(z.string(), endpointSchema.optional().catch(undefined))
          .catch({})
          .meta({
            description:
              "Where a provider's requests go in place of its own endpoint, by provider, such as a gateway that speaks its API; your key is sent there. OpenAI's applies only on an API key, and OpenRouter, whose models use several, takes none.",
          }),
        // An id the app does not offer is ignored where it is read.
        externalAgents: z.array(z.string()).catch([]).meta({
          description:
            "The agents of their own, installed on this computer, that a conversation may run on in place of the app's agent, by id, such as claude-code. Each is given only the app's tools.",
        }),
        sharedSkills: z.array(z.string()).catch([]).meta({
          description:
            "Skills from ~/.agents/skills the agent may read, by name. The skills folder beside this file is always read.",
        }),
        shell: z.boolean().catch(false).meta({
          description:
            "Lets the agent run shell commands on this computer, each only after you allow it.",
        }),
        shellSandbox: z.boolean().catch(true).meta({
          description:
            "Runs the agent's shell commands in a sandbox that keeps them to their conversation's folder, away from your other files and off the network. macOS and Linux only; on Windows commands run with your access.",
        }),
        decisionMode: decisionModeSchema.catch(DecisionMode.Single).meta({
          description:
            "Who decides the agent's forecasts and order proposals: the agent alone, or the MAGI, three units that each vote on them as one side of a mind, at the cost of three more requests to the model each time.",
        }),
        // One model each, or null for the model of the conversation that put the motion.
        magi: section(
          z.object({
            [MagiUnit.Melchior]: unitModelSchema,
            [MagiUnit.Balthasar]: unitModelSchema,
            [MagiUnit.Casper]: unitModelSchema,
          })
        ).meta({
          description:
            "The model each MAGI unit answers on, by provider and model id; a unit without one answers on the conversation's model.",
        }),
        // Null for each conversation's own model.
        titleModel: unitModelSchema.meta({
          description:
            "The model that names conversations, by provider and model id; without one each conversation is named by its own model.",
        }),
        memory: z.boolean().catch(true).meta({
          description:
            "Lets the agent read what it kept from earlier conversations and ask to save, rewrite or forget a memory; each change waits for you to allow it.",
        }),
        // Values are checked one by one where they are read, so one bad entry keeps the rest.
        mcpTools: z.record(z.string(), z.string()).catch({}).meta({
          description:
            'Whether each MCP tool is off, asks first or runs on its own, by "server/tool"; the settings page sets them.',
        }),
      })
    ),
    collection: section(
      z.looseObject({
        [CollectionJob.News]: collectionPlanSchema
          .catch(DEFAULT_COLLECTION_PLANS[CollectionJob.News])
          .meta({
            description:
              "When news is collected for each listing you hold or watch while Solyx runs: every so many minutes, or at a time of day on timeZone's clock, which may keep to the days a market trades. Each collection spends the web search vendor's credits once its key is saved, and exchange announcements only reach back a day.",
          }),
        [CollectionJob.Themes]: collectionPlanSchema
          .catch(DEFAULT_COLLECTION_PLANS[CollectionJob.Themes])
          .meta({
            description:
              "When each theme's queries are searched for news while Solyx runs, timed as news collection is. Each query is one search on the web search vendor's key, and each item found is read against the theme's signposts by the decisions model.",
          }),
      })
    ),
    news: section(
      z.looseObject({
        kept: section(
          z.looseObject({
            [NewsVoice.Press]: newsRetentionSchema
              .catch(NewsRetention.Quarter)
              .meta({
                description:
                  "How long companies' announcements and news articles are kept from when they came out: 30d, 90d, 180d, 365d or forever. Older ones are deleted once a day, and at once when this is shortened; sources reach back only days, so they cannot be collected again.",
              }),
            [NewsVoice.Crowd]: newsRetentionSchema
              .catch(NewsRetention.Month)
              .meta({
                description:
                  "How long forum and social posts are kept from when they were posted, as press news is.",
              }),
          })
        ),
      })
    ),
    updates: section(
      z.looseObject({
        check: z.boolean().catch(true).meta({
          description:
            "Asks download.usesolyx.trade for a newer Solyx a minute after it starts and every six hours. On Windows the update downloads and installs when you restart; on macOS it is linked for you to download.",
        }),
      })
    ),
    otlp: section(
      z.looseObject({
        endpoint: endpointSchema.optional().catch(undefined).meta({
          description:
            "The OpenTelemetry endpoint Solyx sends traces and logs to over OTLP/HTTP, as OTEL_EXPORTER_OTLP_ENDPOINT names it, such as Grafana Cloud's OTLP gateway or a collector on this computer: traces go to its /v1/traces and logs to its /v1/logs. Each agent run is a trace of its model requests and tool calls, with models, token counts and timings but never what the conversation says, and each pass of scheduled work is one too. Each failure the app recovers from or did not expect is a log of what failed and its kind, never the message a provider sent. Headers it needs, such as Grafana Cloud's authorization, are saved in the app as a secret. Unset sends nothing.",
        }),
      })
    ),
    backup: section(
      z.looseObject({
        endpoint: endpointSchema.optional().catch(undefined).meta({
          description:
            "The S3 server backups are uploaded to, such as https://<account>.r2.cloudflarestorage.com for Cloudflare R2, a Backblaze B2 or MinIO address, or nothing for AWS itself in the region below. Solyx reaches the bucket in the path, as https://server/bucket/…, signed with the access key saved in the app.",
        }),
        region: backupRegionSchema.optional().catch(undefined).meta({
          description:
            "The region requests are signed for. AWS and Backblaze B2 need the bucket's own; Cloudflare R2 and MinIO take the default.",
          default: DEFAULT_REGION,
        }),
        bucket: backupBucketSchema.optional().catch(undefined).meta({
          description:
            "The bucket backups go to, which you make first. Each backup is one object holding the databases of what you made (watchlist, proposals, the paper account, research, memories, news and conversations), this file, mcp.json, AGENTS.md, skills and the conversations' folders, sealed under the passphrase saved in the app, so the server cannot read it. Keys and sign-ins are never part of one.",
        }),
        prefix: backupPrefixSchema.optional().catch(undefined).meta({
          description:
            "The folder in the bucket backups are kept under, each installation in a folder of its own beneath it; named after the app when missing, so each channel keeps its own.",
        }),
        automatic: z.boolean().catch(true).meta({
          description:
            "Makes a backup on its own while Solyx runs, once the bucket, its access key and a passphrase are set, and only when something has changed since the last one. After each backup the older ones of this installation are thinned out: the newest four stay, then the last of each of 24 hours, 7 days and 4 weeks that hold one.",
        }),
        every: backupIntervalSchema.catch(BackupInterval.Hour).meta({
          description:
            "How long after one backup the next is made on its own: 15m, 1h, 6h or 1d. A shorter span only brings the newest backup closer to now, since older ones are thinned out the same.",
        }),
      })
    ),
    crashReports: section(
      z.looseObject({
        send: z.boolean().catch(false).meta({
          description:
            "Sends Solyx's maintainer a report through Sentry when Solyx crashes or hits an error it did not expect: what went wrong, where in the code, and the versions of Solyx, Electron and the operating system. Reports leave out your keys, conversations, holdings and orders.",
        }),
      })
    ),
    webSearch: section(
      z.looseObject({
        provider: webSearchProviderSchema
          .catch(WebSearchProvider.Firecrawl)
          .meta({
            description:
              "Whose web search finds news articles and social posts and serves the agent's web searches and page reads, on the key saved in the app for it: Firecrawl, which searches Google, Exa's own index, or Tavily's.",
          }),
      })
    ),
    // A missing model or endpoint reads as the provider's default where it is read.
    decisions: section(
      z.looseObject({
        provider: decisionsProviderSchema
          .catch(DecisionsProvider.TypeSafe)
          .meta({
            description:
              "Whose decisions model scores news and posts, on the key saved in the app for it: TypeSafe's models, such as Jev, Cloudflare's Clef on Workers AI, or OpenAI's Luna.",
          }),
        typesafe: section(
          z.looseObject({
            model: textSchema.meta({
              description: "The id of TypeSafe's model.",
              default: TYPESAFE_DEFAULT_MODEL,
            }),
            baseURL: endpointSchema.optional().catch(undefined).meta({
              description:
                "Where requests to TypeSafe go; change it only for a proxy or a compatible endpoint.",
              default: TYPESAFE_BASE_URL,
            }),
          })
        ),
        cloudflare: section(
          z.looseObject({
            accountId: textSchema.meta({
              description:
                "The Cloudflare account whose Workers AI runs the model.",
            }),
            model: textSchema.meta({
              description: "The id of Cloudflare's model: clef or clef-flash.",
              default: CLOUDFLARE_DEFAULT_MODEL,
            }),
            baseURL: endpointSchema.optional().catch(undefined).meta({
              description:
                "Where requests to Cloudflare go; change it only for a proxy or a gateway.",
              default: CLOUDFLARE_BASE_URL,
            }),
          })
        ),
        openai: section(
          z.looseObject({
            model: textSchema.meta({
              description: "The id of OpenAI's decisions model.",
              default: OPENAI_DEFAULT_MODEL,
            }),
            baseURL: endpointSchema.optional().catch(undefined).meta({
              description:
                "Where requests to OpenAI go; change it only for a proxy or a gateway.",
              default: OPENAI_BASE_URL,
            }),
          })
        ),
      })
    ),
    // A missing model or endpoint reads as the provider's default where it is read.
    embeddings: section(
      z.looseObject({
        enabled: z.boolean().catch(false).meta({
          description:
            "Experimental: news also counts items two sites published on one day as one story when their vectors read alike, which catches a story reworded too far for its titles to match. Off, stories are told apart by their titles alone.",
        }),
        provider: embeddingsProviderSchema
          .catch(EmbeddingsProvider.Local)
          .meta({
            description:
              "Where vectors come from: Ollama, which sends nothing off this computer unless `local.baseURL` names another host, or OpenAI's, on the key saved in the app for it, which is sent each item's title and the start of its snippet. Only a model a line was measured on joins stories.",
          }),
        local: section(
          z.looseObject({
            model: textSchema.meta({
              description:
                "The model Ollama runs, which the embeddings settings download into it, as `ollama pull` does.",
              default: EMBEDDINGS_DEFAULTS[EmbeddingsProvider.Local].model,
            }),
            baseURL: endpointSchema.optional().catch(undefined).meta({
              description:
                "Where Ollama, or another server that speaks OpenAI's embeddings API, listens: this computer unless you run it on another host, which then receives news, your reports, memories and searches. A key for a proxy in front of it is saved in the app.",
              default: EMBEDDINGS_DEFAULTS[EmbeddingsProvider.Local].baseURL,
            }),
          })
        ),
        openai: section(
          z.looseObject({
            model: textSchema.meta({
              description: "The id of OpenAI's embedding model.",
              default: EMBEDDINGS_DEFAULTS[EmbeddingsProvider.OpenAI].model,
            }),
            baseURL: endpointSchema.optional().catch(undefined).meta({
              description:
                "Where requests to OpenAI go; change it only for a proxy or a gateway.",
              default: EMBEDDINGS_DEFAULTS[EmbeddingsProvider.OpenAI].baseURL,
            }),
          })
        ),
      })
    ),
  })
).meta({
  title: "Solyx settings",
  description:
    "Settings Solyx reads. Edit them here or on the settings page; saving this file applies them.",
});

type Config = z.infer<typeof configSchema>;

const DEFAULTS: Config = configSchema.parse({});

/** The values the app edits; the file may hold others a person added. */
export type ConfigPath =
  | [
      "appearance",
      (
        | "background"
        | "pictureLook"
        | "cornerRadius"
        | "theme"
        | "priceColors"
        | "language"
        | "timeZone"
      ),
    ]
  | ["appearance", "palette", ColorScheme]
  | ["appearance", "palettes", string]
  | ["appearance", "palettes", string, "name" | "cornerRadius"]
  | ["appearance", "palettes", string, ColorScheme, PaletteToken]
  | ["tray", "show" | "hideDock"]
  | ["remote", "enabled"]
  | ["trading", "broker" | "account" | "locked"]
  | ["trading", "maxDailyLoss", Currency]
  | ["marketData", typeof Market.TW]
  | ["providers", "fugle" | "finmind", "plan"]
  | ["providers", "fubon", FubonFile]
  | [
      "agent",
      (
        | "providers"
        | "provider"
        | "model"
        | "thinking"
        | "sharedSkills"
        | "externalAgents"
        | "shell"
        | "shellSandbox"
        | "decisionMode"
        | "titleModel"
        | "memory"
      ),
    ]
  | ["agent", "auth" | "endpoints", AgentProvider]
  | ["agent", "magi", MagiUnit]
  | ["agent", "mcpTools", string]
  | ["collection", CollectionJob]
  | ["backup", BackupSetting | "automatic" | "every"]
  | ["news", "kept", NewsVoice]
  | ["updates", "check"]
  | ["crashReports", "send"]
  | ["otlp", "endpoint"]
  | ["webSearch", "provider"]
  | ["decisions", "provider"]
  | ["decisions", DecisionsProvider, "model" | "baseURL"]
  | ["decisions", typeof DecisionsProvider.Cloudflare, "accountId"]
  | ["embeddings", typeof EmbeddingsProvider.Local, "baseURL"]
  | ["embeddings", "enabled" | "provider"];

/** `undefined` removes the entry. */
type ConfigValue =
  | string
  | number
  | boolean
  | string[]
  | CustomPalette
  | AgentModelRef
  | CollectionPlan
  | PictureLook
  | null
  | undefined;

export type ConfigEntry = readonly [path: ConfigPath, value: ConfigValue];

/** The file's entries as written, so saving keeps the ones the app does not read. */
const savedSchema = z.record(z.string(), z.json());

interface Saved {
  [key: string]: SavedValue;
}

type SavedValue = z.infer<typeof savedSchema>[string] | ConfigValue | Saved;

const isSaved = (value: SavedValue): value is Saved => isPlainObject(value);

/** Named by the template's `$schema` and written beside the file. */
const SCHEMA_FILE = "config.schema.json";

const serialize = (value: Saved | Config | z.core.JSONSchema.JSONSchema) =>
  `${JSON.stringify(value, null, 2)}\n`;

// Generated from the schema the app reads with, so editors check the file against the same rules.
const jsonSchema = z.toJSONSchema(configSchema, {
  io: "input",
  target: "draft-07",
  // Every entry reads as its default when missing, so none is required.
  override: ({ jsonSchema }) => {
    delete jsonSchema.required;
  },
});

const JSON_SCHEMA = serialize(jsonSchema);

/** What the JSON Schema says of the entry at `path`, as an editor shows it beside the file. */
export function entryDescription(path: readonly string[]): string | undefined {
  let entry: z.core.JSONSchema._JSONSchema | undefined = jsonSchema;

  for (const key of path)
    entry = isPlainObject(entry) ? entry.properties?.[key] : undefined;

  return isPlainObject(entry) ? entry.description : undefined;
}

const TEMPLATE = serialize({ $schema: `./${SCHEMA_FILE}`, ...DEFAULTS });

/** The file's entries, or `undefined` while it has syntax errors; a file that is not an object holds none. */
const parseSaved = (text: string) => parseJson(text, savedSchema.catch({}));

/**
 * Writes `value` at `path` in `saved`, or removes the entry for `undefined`. An entry where an
 * object should stand already reads as its default, so it is replaced by the object the value needs.
 */
function edit(
  saved: Saved,
  [key, ...rest]: readonly string[],
  value: ConfigValue
) {
  if (rest.length === 0) {
    if (value === undefined) delete saved[key];
    else saved[key] = value;

    return;
  }

  let entry = saved[key];

  if (!isSaved(entry)) {
    // Nothing beneath an entry that is not an object can be removed.
    if (value === undefined) return;

    entry = {};
    saved[key] = entry;
  }

  edit(entry, rest, value);
}

/**
 * Settings the app reads, kept as JSON for a person to edit beside the JSON Schema that
 * documents them. Every read parses the file, so saved edits apply to the next request; a file
 * with syntax errors reads as defaults and is never overwritten.
 */
export function createConfigFile(file: string) {
  const schemaFile = join(dirname(file), SCHEMA_FILE);
  const listeners = new Set<() => void>();

  // The text listeners last heard about, so the watcher skips the app's own saves.
  let announced: string | undefined;

  function announce(text: string | undefined) {
    announced = text;

    for (const listener of listeners) listener();
  }

  const write = (path: string, text: string) =>
    writeFileAtomicSync(path, text, { mode: 0o600 });

  /** Saves every entry in one write, so the file never holds only some of them. */
  function update(entries: readonly ConfigEntry[]) {
    const saved = parseSaved(readTextIfExistsSync(file) ?? TEMPLATE);

    if (saved === undefined) {
      throw new Error(`Fix the syntax errors in ${file} before saving`);
    }

    for (const [path, value] of entries) edit(saved, path, value);

    const text = serialize(saved);

    write(file, text);
    announce(text);
  }

  return {
    file,

    /**
     * Writes this build's schema, and a template when the file does not exist yet, so there is
     * something to edit.
     */
    create() {
      if (readTextIfExistsSync(schemaFile) !== JSON_SCHEMA)
        write(schemaFile, JSON_SCHEMA);

      if (readTextIfExistsSync(file) !== undefined) return;

      write(file, TEMPLATE);
      announced = TEMPLATE;
    },

    /** The saved settings, with the default for every entry that is missing or no longer parses. */
    read(): Config {
      const text = readTextIfExistsSync(file);

      return configSchema.parse(
        text === undefined ? undefined : parseSaved(text)
      );
    },

    set(path: ConfigPath, value: ConfigValue) {
      update([[path, value]]);
    },

    update,

    /**
     * Calls `listener` after every change: the app's own saves as they are written, and edits
     * made outside the app while `watch` runs. Listeners read what they need and compare it.
     */
    onChange(listener: () => void): () => void {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },

    /** Reports edits made outside the app to `onChange` shortly after they land, until the returned function stops. */
    watch(): () => void {
      mkdirSync(dirname(file), { recursive: true });
      announced ??= readTextIfExistsSync(file);

      return watchFile(file, () => {
        const text = readTextIfExistsSync(file);

        if (text !== announced) announce(text);
      });
    },
  };
}

export type ConfigFile = ReturnType<typeof createConfigFile>;
