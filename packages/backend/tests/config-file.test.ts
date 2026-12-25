import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import type { JSONType } from "zod";

import { AgentThinking } from "@solyx/agent/providers";
import { Palette } from "@solyx/api/palette";
import {
  LanguagePreference,
  MarketDataSource,
  PriceColors,
  Theme,
  TimeZonePreference,
  TradingBroker,
} from "@solyx/api/settings";
import {
  CLOUDFLARE_BASE_URL,
  CLOUDFLARE_DEFAULT_MODEL,
} from "@solyx/decisions/cloudflare";
import { OPENAI_BASE_URL, OPENAI_DEFAULT_MODEL } from "@solyx/decisions/openai";
import { DecisionsProvider } from "@solyx/decisions/provider";
import {
  TYPESAFE_BASE_URL,
  TYPESAFE_DEFAULT_MODEL,
} from "@solyx/decisions/typesafe";
import {
  EMBEDDINGS_DEFAULTS,
  EmbeddingsProvider,
} from "@solyx/embeddings/provider";
import { FinMindPlan } from "@solyx/fundamentals/finmind";
import { FuglePlan } from "@solyx/market-data/fugle";
import { WebSearchProvider } from "@solyx/web-search/provider";

import {
  DEFAULT_COLLECTION_PLANS,
  createConfigFile,
} from "../src/modules/settings/config-file.ts";

import { handEdit } from "./hand-edit.ts";

let directory: string;

let file: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "solyx-config-"));
  file = join(directory, ".solyx", "config.json");
});

afterEach(() => rm(directory, { recursive: true, force: true }));

const fuglePlan = (config: ReturnType<typeof createConfigFile>) =>
  config.read().providers.fugle.plan;

test("a missing file reads as the defaults, which a new file's template holds beside its schema", async () => {
  const config = createConfigFile(file);
  const defaults = config.read();

  expect(defaults).toEqual({
    appearance: {
      theme: Theme.System,
      palette: { light: Palette.Blueprint, dark: Palette.Blueprint },
      palettes: {},
      priceColors: PriceColors.Market,
      language: LanguagePreference.System,
      timeZone: TimeZonePreference.System,
    },
    trading: {
      broker: TradingBroker.Paper,
      account: null,
      locked: false,
      maxDailyLoss: {},
    },
    remote: { enabled: false, port: 18321 },
    tray: { show: true, hideDock: false },
    marketData: { TW: MarketDataSource.Fugle },
    providers: {
      fugle: { plan: FuglePlan.Basic },
      finmind: { plan: FinMindPlan.Free },
      fubon: {},
    },
    agent: {
      providers: [],
      provider: "anthropic",
      thinking: AgentThinking.Medium,
      auth: {},
      endpoints: {},
      sharedSkills: [],
      shell: false,
      shellSandbox: true,
      decisionMode: "single",
      magi: { melchior: null, balthasar: null, casper: null },
      titleModel: null,
      memory: true,
      mcpTools: {},
    },
    collection: DEFAULT_COLLECTION_PLANS,
    news: { kept: { press: "90d", crowd: "30d" } },
    updates: { check: true },
    otlp: {},
    backup: { automatic: true, every: "1h" },
    crashReports: { send: false },
    webSearch: { provider: WebSearchProvider.Firecrawl },
    decisions: {
      provider: DecisionsProvider.TypeSafe,
      typesafe: {},
      cloudflare: {},
      openai: {},
    },
    embeddings: {
      enabled: false,
      provider: EmbeddingsProvider.Local,
      local: {},
      openai: {},
    },
  });

  config.create();

  // The template names its schema, and each decisions and embeddings model and endpoint.
  expect(config.read()).toEqual({
    $schema: "./config.schema.json",
    ...defaults,
    decisions: {
      provider: DecisionsProvider.TypeSafe,
      typesafe: { model: TYPESAFE_DEFAULT_MODEL, baseURL: TYPESAFE_BASE_URL },
      cloudflare: {
        model: CLOUDFLARE_DEFAULT_MODEL,
        baseURL: CLOUDFLARE_BASE_URL,
      },
      openai: { model: OPENAI_DEFAULT_MODEL, baseURL: OPENAI_BASE_URL },
    },
    embeddings: {
      enabled: false,
      provider: EmbeddingsProvider.Local,
      local: {
        model: EMBEDDINGS_DEFAULTS[EmbeddingsProvider.Local].model,
        baseURL: EMBEDDINGS_DEFAULTS[EmbeddingsProvider.Local].baseURL,
      },
      openai: {
        model: EMBEDDINGS_DEFAULTS[EmbeddingsProvider.OpenAI].model,
        baseURL: EMBEDDINGS_DEFAULTS[EmbeddingsProvider.OpenAI].baseURL,
      },
    },
  });
  expect(JSON.parse(await readFile(file, "utf8"))).toMatchObject({
    $schema: "./config.schema.json",
  });
  expect(
    JSON.parse(
      await readFile(join(directory, ".solyx", "config.schema.json"), "utf8")
    )
  ).toMatchObject({
    properties: {
      agent: {
        properties: {
          thinking: {
            default: AgentThinking.Medium,
            enum: Object.values(AgentThinking),
          },
        },
      },
    },
  });

  if (process.platform !== "win32") {
    expect((await stat(file)).mode & 0o777).toBe(0o600);
  }
});

test("saving a plan keeps the entries around it, the app's and others alike", async () => {
  const config = createConfigFile(file);

  config.create();
  await writeFile(
    file,
    JSON.stringify({
      $schema: "./config.schema.json",
      appearance: { theme: "dark" },
      providers: { fugle: { plan: "developer", region: "tw" } },
    })
  );

  expect(fuglePlan(config)).toBe("developer");

  config.set(["providers", "fugle", "plan"], "advanced");
  config.set(["providers", "fubon", "sdk"], "/sdk/package");

  expect(fuglePlan(config)).toBe("advanced");
  expect(config.read().providers.fubon.sdk).toBe("/sdk/package");
  expect(JSON.parse(await readFile(file, "utf8"))).toEqual({
    $schema: "./config.schema.json",
    appearance: { theme: "dark" },
    providers: {
      fugle: { plan: "advanced", region: "tw" },
      fubon: { sdk: "/sdk/package" },
    },
  });
});

test("an update saves every entry", async () => {
  const config = createConfigFile(file);

  config.create();
  config.update([
    [["agent", "mcpTools", "github/create_issue"], "off"],
    [["agent", "mcpTools", "github/get_issue"], "auto"],
    [["appearance", "theme"], "dark"],
  ]);

  expect(config.read().agent.mcpTools).toEqual({
    "github/create_issue": "off",
    "github/get_issue": "auto",
  });
  expect(config.read().appearance.theme).toBe("dark");
});

test("saving beneath an entry of the wrong shape replaces it, since it reads as its default", async () => {
  const config = createConfigFile(file);

  config.create();
  await writeFile(file, '{ "providers": { "fugle": "developer" } }');

  config.set(["providers", "fugle", "plan"], "advanced");
  // Nothing stands beneath a palette that is not an object, so removing a colour leaves it.
  config.set(["appearance", "palettes", "dusk", "light", "accent"], undefined);

  expect(fuglePlan(config)).toBe("advanced");
  expect(JSON.parse(await readFile(file, "utf8"))).toEqual({
    providers: { fugle: { plan: "advanced" } },
  });
});

test("a file with syntax errors reads as defaults and is never overwritten", async () => {
  const config = createConfigFile(file);

  // Comments are not JSON.
  const broken =
    '{ "providers": { "fugle": { "plan": "developer" } } } // mine';

  config.create();
  await writeFile(file, broken);

  expect(fuglePlan(config)).toBe(FuglePlan.Basic);
  expect(() => config.set(["providers", "fugle", "plan"], "basic")).toThrow(
    /syntax errors/
  );
  expect(await readFile(file, "utf8")).toBe(broken);
});

test("the app's own saves are reported as they are written, once even while watched", async () => {
  const config = createConfigFile(file);
  const heard: string[] = [];

  config.create();
  config.onChange(() => heard.push(fuglePlan(config)));

  const stop = config.watch();

  config.set(["providers", "fugle", "plan"], FuglePlan.Developer);

  expect(heard).toEqual([FuglePlan.Developer]);

  // Longer than the watcher waits before it reports.
  await new Promise((resolve) => setTimeout(resolve, 400));
  stop();

  expect(heard).toEqual([FuglePlan.Developer]);
});

test("changes made outside the app are reported while watched", async () => {
  const config = createConfigFile(file);

  config.create();

  const stop = config.watch();
  const changes = vi.fn();

  config.onChange(changes);

  await handEdit(
    file,
    '{ "providers": { "fugle": { "plan": "advanced" } } }',
    () => changes.mock.calls.length > 0
  );
  stop();

  expect(changes).toHaveBeenCalledOnce();
  expect(fuglePlan(config)).toBe("advanced");
});

test("an entry of the wrong shape reads as its default and leaves the rest in force", async () => {
  const config = createConfigFile(file);

  config.create();
  await writeFile(
    file,
    JSON.stringify({
      marketData: { TW: 5 },
      providers: {
        fugle: "developer",
        fubon: { sdk: "/sdk", certificate: [] },
      },
      agent: {
        provider: "openai",
        thinking: "forever",
        sharedSkills: "all",
        endpoints: {
          anthropic: "file:///etc/hosts",
          google: "https://gateway.example/v1beta",
        },
      },
      decisions: {
        provider: "nobody",
        typesafe: { model: " ", baseURL: "file:///etc/hosts" },
        cloudflare: "none",
      },
    })
  );

  expect(config.read()).toMatchObject({
    marketData: { TW: MarketDataSource.Fugle },
    providers: {
      fugle: { plan: FuglePlan.Basic },
      fubon: { sdk: "/sdk", certificate: undefined },
    },
    agent: {
      provider: "openai",
      thinking: AgentThinking.Medium,
      sharedSkills: [],
      endpoints: {
        anthropic: undefined,
        google: "https://gateway.example/v1beta",
      },
    },
    decisions: {
      provider: DecisionsProvider.TypeSafe,
      typesafe: { model: undefined, baseURL: undefined },
      cloudflare: {},
    },
  });
});

test("a lock or a loss limit that does not parse stops orders, and one left out does not", async () => {
  const config = createConfigFile(file);

  config.create();

  const trading = async (saved: JSONType) => {
    await writeFile(file, JSON.stringify({ trading: saved }));

    const { locked, maxDailyLoss } = config.read().trading;

    return { locked, maxDailyLoss };
  };

  await expect(trading({})).resolves.toEqual({
    locked: false,
    maxDailyLoss: {},
  });
  await expect(
    trading({ locked: "false", maxDailyLoss: { TWD: "50000", USD: 1000 } })
  ).resolves.toEqual({ locked: true, maxDailyLoss: { TWD: 0, USD: 1000 } });
  await expect(trading({ maxDailyLoss: 50_000 })).resolves.toEqual({
    locked: false,
    maxDailyLoss: { TWD: 0, USD: 0 },
  });
  await expect(trading("locked")).resolves.toEqual({
    locked: true,
    maxDailyLoss: {},
  });

  // The editor's schema still names what a missing entry reads as.
  expect(
    JSON.parse(
      await readFile(join(dirname(file), "config.schema.json"), "utf8")
    )
  ).toMatchObject({
    properties: {
      trading: {
        default: { locked: false },
        properties: { locked: { default: false } },
      },
    },
  });
});

test("the appearance falls back entry by entry until values the app knows are saved", async () => {
  const config = createConfigFile(file);

  const defaults = {
    theme: Theme.System,
    palette: { light: Palette.Blueprint, dark: Palette.Blueprint },
    palettes: {},
    priceColors: PriceColors.Market,
    language: LanguagePreference.System,
    timeZone: TimeZonePreference.System,
  };

  config.create();

  expect(config.read().appearance).toEqual(defaults);

  await writeFile(
    file,
    JSON.stringify({
      appearance: {
        theme: "sepia",
        palette: { light: "iris", dark: "neon" },
        priceColors: "blue-up",
        language: "tlh",
        timeZone: "Mars/Olympus",
      },
      marketData: { TW: "fubon" },
    })
  );

  expect(config.read().appearance).toEqual({
    ...defaults,
    palette: { light: Palette.Iris, dark: Palette.Blueprint },
  });

  config.set(["appearance", "theme"], "dark");
  config.set(["appearance", "palette", "dark"], "lagoon");
  config.set(["appearance", "priceColors"], "red-up");
  config.set(["appearance", "language"], "zh-TW");
  config.set(["appearance", "timeZone"], "Asia/Taipei");

  expect(config.read().appearance).toEqual({
    theme: Theme.Dark,
    palette: { light: Palette.Iris, dark: Palette.Lagoon },
    palettes: {},
    priceColors: PriceColors.RedUp,
    language: LanguagePreference.ZhTW,
    timeZone: "Asia/Taipei",
  });
  expect(config.read().marketData.TW).toBe("fubon");
});

test("custom palettes keep what parses, and a palette is shown only while it exists", async () => {
  const config = createConfigFile(file);

  config.create();
  await writeFile(
    file,
    JSON.stringify({
      appearance: {
        palette: { light: "dusk", dark: "missing" },
        palettes: {
          dusk: {
            name: "Dusk",
            extends: "iris",
            light: { accent: "#AA3366", muted: "teal", glow: "#ffffff" },
            dark: "none",
          },
          plain: { extends: "neon" },
          broken: "#ffffff",
          sepia: { name: "Mine", extends: "graphite" },
        },
      },
    })
  );

  expect(config.read().appearance).toMatchObject({
    palette: { light: "dusk", dark: Palette.Blueprint },
    palettes: {
      dusk: {
        name: "Dusk",
        extends: Palette.Iris,
        light: { accent: "#aa3366" },
        dark: {},
      },
      plain: { extends: Palette.Blueprint, light: {}, dark: {} },
    },
  });
  expect(Object.keys(config.read().appearance.palettes)).toEqual([
    "dusk",
    "plain",
  ]);

  config.set(
    ["appearance", "palettes", "dusk", "dark", "background"],
    "#101010"
  );
  config.set(["appearance", "palettes", "dusk", "light", "accent"], undefined);

  expect(config.read().appearance.palettes.dusk).toMatchObject({
    light: {},
    dark: { background: "#101010" },
  });

  config.set(["appearance", "palettes", "dusk"], undefined);

  expect(config.read().appearance.palette.light).toBe(Palette.Blueprint);
});
