import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import {
  McpServerState,
  McpTransportKind,
  McpToolPolicy,
} from "@solyx/agent/mcp-config";
import type { SetupArea } from "@solyx/agent/setup";
import { BackupInterval } from "@solyx/api/backup";
import type { BackupSettings, BackupStatus } from "@solyx/api/backup";
import {
  FubonFile,
  FubonSessionState,
  MarketDataSource,
  Secret,
  mcpSecretKey,
} from "@solyx/api/settings";
import type {
  MarketDataStatus,
  TaiwanMarketDataSource,
} from "@solyx/api/settings";
import { SettingsSection, settingsLink } from "@solyx/api/settings-section";
import type { StorageUsage } from "@solyx/api/storage";
import { EVERY_CHANGE } from "@solyx/core/changes";
import { Market } from "@solyx/core/market";
import { ScheduleApproval, ScheduleKind } from "@solyx/core/schedule";
import type { ScheduledTask } from "@solyx/core/schedule";
import { FinMindPlan } from "@solyx/fundamentals/finmind";
import { FUGLE_PLANS, FuglePlan } from "@solyx/market-data/fugle";
import { DAY_MINUTES } from "@solyx/utils/date";

import { createAgentModels } from "../src/modules/agent/agent-models.ts";
import { createAgentSetup } from "../src/modules/agent/agent-setup.ts";
import type { McpServers } from "../src/modules/agent/mcp-servers.ts";
import { createDecisions } from "../src/modules/decisions/decisions.ts";
import type { Devices } from "../src/modules/devices/devices.ts";
import { createEmbeddings } from "../src/modules/embeddings/embeddings.ts";
import { createAppearance } from "../src/modules/settings/appearance.ts";
import { createConfigFile } from "../src/modules/settings/config-file.ts";
import { createSecretStore } from "../src/modules/settings/secret-store.ts";
import { createWindowPicture } from "../src/modules/settings/window-picture.ts";
import { createWebSearch } from "../src/modules/web-search/web-search.ts";

import { fakeCipher } from "./fake-cipher.ts";

let home: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "solyx-setup-"));
});

const USAGE: StorageUsage = {
  candles: {
    bytes: 12_340_000,
    sources: [
      { source: "fugle", series: 40, bars: 118_000 },
      { source: "fubon", series: 5, bars: 2000 },
    ],
  },
  conversations: { bytes: 3_100_000, conversations: 1 },
  memory: { bytes: 98_000, memories: 8 },
  news: { bytes: 1_250_000_000, items: 1234 },
  research: { bytes: 400, reports: 3, forecasts: 14 },
  watchlist: { listings: 6 },
};

afterEach(() => rm(home, { recursive: true, force: true }));

function marketStatus(
  source: TaiwanMarketDataSource,
  ready: boolean,
  usReady = false
): MarketDataStatus {
  return {
    markets: {
      TW: { source, ready },
      US: { source: MarketDataSource.Longbridge, ready: usReady },
    },
    fugle: { plan: FuglePlan.Basic, plans: Object.values(FUGLE_PLANS) },
    fubon: {
      plan: FUGLE_PLANS[FuglePlan.Basic],
      ready: source === MarketDataSource.Fubon && ready,
      files: {
        [FubonFile.Sdk]: join(home, "fubon-sdk"),
        [FubonFile.Certificate]: null,
      },
      sdkVersion: "2.5.0",
      testedSdkVersions: ["2.4.0"],
      session: { state: FubonSessionState.SignedOut },
    },
  };
}

function setup(scheduled: ScheduledTask[] = []) {
  const configDir = join(home, ".solyx");
  const config = createConfigFile(join(configDir, "config.json"));

  config.create();

  const secrets = createSecretStore(
    join(home, "data", "secrets.json"),
    fakeCipher().cipher
  );

  const marketData = {
    status: vi.fn(async () => marketStatus(MarketDataSource.Fugle, false)),
  };

  const mcp = {
    file: join(configDir, "mcp.json"),
    status: vi.fn<McpServers["status"]>(async () => ({
      error: undefined,
      servers: [],
    })),
    policies: vi.fn<McpServers["policies"]>(() => ({})),
  };

  const models = createAgentModels({
    config,
    secrets,
    getDeviceId: () => "00000000-0000-4000-8000-000000000000",
    openExternal: vi.fn(),
    showSignInCode: vi.fn(),
    modelsFile: join(home, "data", "agent-models.json"),
    onModelsListed: vi.fn(),
  });

  const devices = {
    remoteAccess: vi.fn<Devices["remoteAccess"]>(() => ({
      enabled: false,
      port: 18_321,
      url: null,
      error: null,
    })),
    list: vi.fn<Devices["list"]>(() => []),
  };

  const settings: BackupSettings = {
    endpoint: null,
    region: null,
    bucket: null,
    prefix: null,
    defaults: { region: "us-east-1", prefix: "solyx" },
    automatic: true,
    every: BackupInterval.Hour,
  };

  const backups = {
    settings: vi.fn(async () => settings),
    status: vi.fn(async (): Promise<BackupStatus> => ({
      ready: false,
      activity: null,
      restoredFrom: null,
      lastBackupAt: null,
      stored: null,
      failure: null,
    })),
  };

  const port = createAgentSetup({
    config,
    secrets,
    appearance: createAppearance({
      config,
      hasGlass: true,
      picture: createWindowPicture("none"),
      onChange: vi.fn(),
    }),
    marketData,
    models,
    webSearch: createWebSearch({ config, secrets }),
    decisions: createDecisions({ config, secrets }),
    embeddings: createEmbeddings({
      config,
      secrets,
      diagnostics: { recovered: vi.fn() },
      onChange: vi.fn(),
    }),
    mcp,
    skills: async () => ({ skills: [], warnings: [] }),
    instructions: async () => undefined,
    memory: { list: () => [] },
    schedules: { list: () => scheduled },
    themes: { list: () => [] },
    storage: { usage: async () => USAGE },
    devices,
    backups,
    mandate: () => null,
    shellOn: () => false,
    version: "0.9.0",
    home,
    files: {
      config: config.file,
      skills: join(configDir, "skills"),
      instructions: join(configDir, "AGENTS.md"),
    },
  });

  return {
    port,
    config,
    secrets,
    models,
    marketData,
    mcp,
    devices,
    backups,
  };
}

const area = (areas: SetupArea[], name: string) => {
  const found = areas.find((each) => each.name === name);

  if (!found) throw new Error(`No area named ${name}`);

  return found;
};

const setting = (found: SetupArea, name: string) =>
  found.settings.find((each) => each.name === name);

test("a fresh install reads as missing what first-time setup asks for, each on its tab", async () => {
  const { port } = setup();

  const areas = await port.read();

  expect(areas.map((each) => [each.name, each.link])).toEqual([
    ["General", "#/settings?section=general"],
    ["Market data", "#/settings?section=market-data"],
    ["Brokers", "#/settings?section=brokers"],
    ["Orders", "#/settings?section=orders"],
    ["Models", "#/settings?section=models"],
    ["Web search", "#/settings?section=web-search"],
    ["Decisions model", "#/settings?section=decisions"],
    ["News grouping", "#/settings?section=embeddings"],
    ["Skills", "#/settings?section=skills"],
    ["Schedules", "#/settings?section=schedules"],
    ["Scheduled tasks", "#/tasks"],
    ["Themes", "#/research?tab=themes"],
    ["Memory", "#/settings?section=memory"],
    ["MCP servers", "#/settings?section=mcp"],
    ["Code execution", "#/settings?section=code-execution"],
    ["Devices", "#/settings?section=devices"],
    ["Storage", "#/settings?section=storage"],
    ["Backup", "#/settings?section=backup"],
    ["Observability", "#/settings?section=observability"],
    ["About", "#/settings?section=about"],
  ]);
  // Every tab of the settings page, so there is none the agent can neither explain nor link.
  expect(
    areas
      .map((each) => each.link)
      .filter((link) => link.startsWith("#/settings"))
      .toSorted()
  ).toEqual(Object.values(SettingsSection).map(settingsLink).toSorted());

  expect(area(areas, "Market data").missing).toEqual([
    "Taiwan's charts, quotes and news have no source: fugle still needs a Fugle API key.",
    "US charts, quotes and search have no source: the user signs in to Longbridge on this tab, which a paper login without a securities account is enough for.",
  ]);
  expect(setting(area(areas, "Market data"), "US market data")?.value).toBe(
    "from Longbridge, once the user signs in"
  );
  expect(area(areas, "Models").missing).toEqual([
    "No provider switched on has a key saved, a subscription signed in or a server listing a model, so the agent cannot run.",
  ]);
  expect(area(areas, "Web search").missing).toHaveLength(1);
  expect(area(areas, "Decisions model").missing).toHaveLength(1);
  expect(area(areas, "General").missing).toEqual([]);
  expect(area(areas, "Orders").settings).toMatchObject([
    { name: "trading.broker", value: "paper" },
    { name: "trading.account", value: "none" },
    {
      name: "trading.mandate",
      value: "none: every order waits for the user",
    },
    { name: "trading.locked", value: "false" },
    { name: "trading.maxDailyLoss.TWD", value: "no limit" },
    { name: "trading.maxDailyLoss.USD", value: "no limit" },
  ]);
});

test("US market data reads as Longbridge's once the user signs in to it", async () => {
  const { port, marketData } = setup();

  marketData.status.mockResolvedValue(
    marketStatus(MarketDataSource.Fugle, true, true)
  );

  const market = area(await port.read(), "Market data");

  expect(market.missing).toEqual([]);
  expect(setting(market, "US market data")?.value).toBe(
    "from Longbridge, signed in"
  );
});

test("a config entry carries the description its JSON Schema gives", async () => {
  const { port } = setup();

  const areas = await port.read();

  expect(setting(area(areas, "Market data"), "marketData.TW")).toEqual({
    name: "marketData.TW",
    value: MarketDataSource.Fugle,
    description: "Where Taiwan charts come from.",
    accepts: "one of fugle, fubon",
  });
  expect(setting(area(areas, "Models"), "agent.thinking")).toMatchObject({
    description: "How long the model thinks before it answers.",
  });
});

test("a saved key reads only as saved, never as its value", async () => {
  const { port, secrets, marketData } = setup();

  await secrets.save(Secret.FugleApiKey, "fugle-key-value");
  await secrets.save(Secret.FinMindToken, "finmind-token-value");
  marketData.status.mockResolvedValue(
    marketStatus(MarketDataSource.Fugle, true, true)
  );

  const areas = await port.read();
  const text = JSON.stringify(areas);

  expect(text).not.toContain("fugle-key-value");
  expect(text).not.toContain("finmind-token-value");
  expect(setting(area(areas, "Market data"), "Fugle API key")?.value).toBe(
    "saved"
  );
  expect(area(areas, "Market data").missing).toEqual([]);
  expect(
    setting(area(areas, "Market data"), "providers.finmind.plan")?.value
  ).toBe(FinMindPlan.Free);
});

test("a model provider's own endpoint reads as its host alone", async () => {
  const { port, config } = setup();

  config.set(
    ["agent", "endpoints", "anthropic"],
    "https://user:pass@gateway.example.com:8443/v1"
  );

  const text = JSON.stringify(await port.read());

  expect(text).toContain("requests to gateway.example.com:8443)");
  expect(text).not.toContain("user:pass");
});

test("Fubon names what it still needs under Brokers, and a failed sign-in that waits for the user there", async () => {
  const { port, secrets, marketData } = setup();

  await secrets.save(Secret.FubonApiKey, "fubon-key");
  marketData.status.mockResolvedValue({
    ...marketStatus(MarketDataSource.Fubon, false, true),
    fubon: {
      ...marketStatus(MarketDataSource.Fubon, false, true).fubon,
      session: { state: FubonSessionState.Failed, message: "wrong password" },
    },
  });

  const areas = await port.read();

  expect(area(areas, "Market data").missing).toEqual([
    "Taiwan's charts, quotes and news have no source: Fubon's sign-in, set up under Brokers, still needs the certificate, the ID number.",
  ]);
  expect(area(areas, "Brokers").missing).toEqual([
    expect.stringMatching(/^Fubon's sign-in failed: wrong password\./),
  ]);
  expect(setting(area(areas, "Brokers"), "Fubon API key")?.value).toBe("saved");
  expect(setting(area(areas, "Brokers"), "providers.fubon.sdk")?.value).toBe(
    "fubon-neo 2.5.0, which Solyx has not been checked with (it has with 2.4.0)"
  );
});

test("storage reads as what each store holds, on the tab where the user clears it", async () => {
  const { port } = setup();

  expect(area(await port.read(), "Storage")).toEqual({
    name: "Storage",
    link: "#/settings?section=storage",
    missing: [],
    settings: [
      {
        name: "chart bars",
        value: "12.3 MB, 45 series and 120000 bars",
        description: "a cache, which charts fill again once it is cleared",
      },
      { name: "conversations", value: "3.1 MB, 1 conversation" },
      { name: "memories", value: "98 kB, 8 memories" },
      {
        name: "news",
        value:
          "1.3 GB, 1234 items; announcements and articles kept 90 days, forum and social posts 30 days, from when each came out; the user sets how long here",
      },
      { name: "research", value: "400 bytes, 3 reports and 14 forecasts" },
      { name: "watchlist", value: "6 listings" },
    ],
  });
});

test("paired browsers read as how many there are, with what kept the app from serving them", async () => {
  const { port, devices } = setup();

  devices.remoteAccess.mockReturnValue({
    enabled: true,
    port: 18_321,
    url: null,
    error: "listen EADDRINUSE: address already in use 127.0.0.1:18321",
  });
  devices.list.mockReturnValue([
    { id: "d1", name: "Phone", pairedAt: 0, signs: true },
    { id: "d2", name: "Laptop", pairedAt: 0, signs: false },
  ]);

  const found = area(await port.read(), "Devices");

  expect(found.missing).toEqual([
    "The workspace could not be served: listen EADDRINUSE: address already in use 127.0.0.1:18321.",
  ]);
  expect(setting(found, "remote.enabled")?.value).toBe("true");
  expect(setting(found, "paired browsers")?.value).toBe(
    "2, 1 of them with a passkey"
  );
});

test("backups say what they wait for and how the last went, and neither they nor traces show an address or a key", async () => {
  const { port, config, secrets, backups } = setup();

  await secrets.save(Secret.BackupAccessKeyId, "example-key-id");

  expect(area(await port.read(), "Backup").missing).toEqual([
    "Nothing is backed up until these are saved: the bucket, its secret access key, a passphrase.",
  ]);

  const server = "https://user:pass@storage.example.com";

  await secrets.save(Secret.BackupSecretAccessKey, "example-secret");
  await secrets.save(Secret.BackupPassphrase, "example-passphrase");
  await secrets.save(Secret.OtlpHeaders, "authorization=example-token");
  config.set(["otlp", "endpoint"], "https://user:pass@otlp.example.com");
  backups.settings.mockResolvedValue({
    ...(await backups.settings()),
    endpoint: server,
    bucket: "my-backups",
  });
  backups.status.mockResolvedValue({
    ready: true,
    activity: null,
    restoredFrom: null,
    lastBackupAt: Date.UTC(2026, 9, 14, 2),
    stored: { count: 12, bytes: 40_000_000 },
    failure: `${server} answered 503`,
  });

  const areas = await port.read();
  const backup = area(areas, "Backup");

  expect(backup.missing).toEqual([
    "The last backup the app made on its own failed; the tab says why.",
  ]);
  expect(setting(backup, "backup.endpoint")?.value).toBe("set");
  expect(setting(backup, "last backup")?.value).toBe(
    "2026-10-14T02:00:00.000Z"
  );
  expect(setting(backup, "backups in the bucket")?.value).toBe("12, 40 MB");

  const observability = area(areas, "Observability");

  expect(setting(observability, "otlp.endpoint")?.value).toBe("set");
  expect(setting(observability, "OTLP headers")?.value).toBe("saved");

  const said = JSON.stringify([backup, observability]);

  for (const held of ["example.com", "pass@", "example-", "my-backups"]) {
    expect(said).not.toContain(held);
  }
});

test("an MCP server says how many of its tools the user keeps from the agent", async () => {
  const { port, mcp } = setup();
  const tool = (name: string) => ({ name, readOnly: true });

  mcp.status.mockResolvedValue({
    error: undefined,
    servers: ["docs", "browser", "code"].map((name) => ({
      name,
      kind: McpTransportKind.Stdio,
      target: name,
      state: McpServerState.Connected,
      tools: [tool("read"), tool("write")],
      secrets: [],
      signedIn: false,
    })),
  });
  mcp.policies.mockReturnValue({
    "docs/read": McpToolPolicy.Auto,
    "browser/read": McpToolPolicy.Off,
    "browser/write": McpToolPolicy.Off,
    "code/write": McpToolPolicy.Off,
  });

  expect(area(await port.read(), "MCP servers").settings).toEqual([
    { name: "docs", value: "connected, 2 tools" },
    {
      name: "browser",
      value:
        "connected, 2 tools, all switched off by the user, so the agent is offered none",
    },
    {
      name: "code",
      value: "connected, 2 tools, 1 of them switched off by the user",
    },
  ]);
});

test("an MCP server says which secrets it waits for and why it failed", async () => {
  const { port, secrets, mcp } = setup();

  await secrets.save(mcpSecretKey("GITHUB_TOKEN"), "token");
  mcp.status.mockResolvedValue({
    error: undefined,
    servers: [
      {
        name: "github",
        kind: McpTransportKind.Stdio,
        target: "github-mcp",
        state: McpServerState.Failed,
        error: "exited with code 1",
        tools: [],
        secrets: ["GITHUB_TOKEN", "GITHUB_ORG"],
        signedIn: false,
      },
    ],
  });

  const found = area(await port.read(), "MCP servers");

  expect(found.missing).toEqual([
    "github needs the secrets GITHUB_ORG saved.",
    "github failed to connect: exited with code 1",
  ]);
  expect(found.settings).toEqual([
    { name: "github", value: "failed, 0 tools" },
  ]);
});

test("a setting the agent may change says what it takes; one only the user changes does not", async () => {
  const { port } = setup();

  const areas = await port.read();

  expect(setting(area(areas, "Models"), "agent.thinking")?.accepts).toBe(
    "one of off, low, medium, high"
  );
  expect(
    setting(area(areas, "News grouping"), "embeddings.enabled")
  ).toMatchObject({
    value: "false",
    accepts: "one of true, false",
  });
  expect(
    setting(area(areas, "Memory"), "agent.memory")?.accepts
  ).toBeUndefined();
  expect(
    setting(area(areas, "Code execution"), "agent.shell")?.accepts
  ).toBeUndefined();
  expect(
    setting(area(areas, "Market data"), "Fugle API key")?.accepts
  ).toBeUndefined();
});

test("a change goes through the writers the settings page uses", async () => {
  const { port, config, models } = setup();

  await port.change({ setting: "agent.thinking", value: "high" });
  await port.change({ setting: "agent.decisionMode", value: "magi" });
  await port.change({ setting: "appearance.theme", value: "dark" });
  await port.change({ setting: "appearance.palette.dark", value: "sepia" });
  await port.change({ setting: "embeddings.enabled", value: "true" });
  await port.change({ setting: "collection.news", value: "24" });
  await port.change({ setting: "collection.themes", value: "off" });

  await models.saveKey("anthropic", "anthropic-key");
  await port.change({ setting: "agent.provider", value: "anthropic" });

  const saved = config.read();

  expect(saved.agent).toMatchObject({
    thinking: "high",
    decisionMode: "magi",
    provider: "anthropic",
  });
  expect(saved.appearance.theme).toBe("dark");
  expect(saved.appearance.palette.dark).toBe("sepia");
  expect(saved.embeddings.enabled).toBe(true);
  expect(saved.collection.news).toMatchObject({
    enabled: true,
    schedule: { kind: ScheduleKind.Interval, everyMinutes: DAY_MINUTES },
  });
  // Switching off keeps when it would run.
  expect(saved.collection.themes).toMatchObject({
    enabled: false,
    schedule: { kind: ScheduleKind.Interval, everyMinutes: DAY_MINUTES },
  });
});

test("a change the agent may not make is refused with what the setting takes, and nothing is saved", async () => {
  const { port, config } = setup();
  const before = JSON.stringify(config.read());

  await expect(
    port.check({ setting: "agent.shell", value: "true" })
  ).rejects.toThrow("agent.shell is not a setting change_setting takes");
  await expect(
    port.check({ setting: "constructor", value: "x" })
  ).rejects.toThrow("constructor is not a setting change_setting takes");
  await expect(
    port.change({ setting: "agent.thinking", value: "max" })
  ).rejects.toThrow(
    'agent.thinking takes one of off, low, medium, high, not "max".'
  );
  await expect(
    port.check({ setting: "collection.news", value: "1e3" })
  ).rejects.toThrow(
    "collection.news takes off, on, or a whole number of hours from 1 to 168"
  );
  // A provider without a key saved could not run, so it cannot be the default.
  await expect(
    port.check({ setting: "agent.provider", value: "anthropic" })
  ).rejects.toThrow("agent.provider takes one of");

  expect(JSON.stringify(config.read())).toBe(before);
});

test("the scheduled tasks the user wrote read with when each runs and how its calls get past", async () => {
  const brief: ScheduledTask = {
    id: "brief",
    name: "Morning brief",
    prompt: "/watchlist-upkeep",
    schedule: {
      kind: ScheduleKind.FixedTime,
      time: "08:30",
      tradingDaysOf: Market.TW,
    },
    timeZone: "Asia/Taipei",
    locale: "zh-TW",
    approval: ScheduleApproval.Auto,
    maxToolCalls: 150,
    maxRunCost: null,
    enabled: true,
    createdAt: 0,
    updatedAt: 0,
    lastRun: null,
  };

  const hourly: ScheduledTask = {
    ...brief,
    id: "hourly",
    name: "Hourly check",
    schedule: { kind: ScheduleKind.Interval, everyMinutes: 60 },
    approval: ScheduleApproval.Ask,
    maxToolCalls: 150,
    maxRunCost: null,
    enabled: false,
  };

  const fresh = await setup().port.read();
  const collections = area(fresh, "Schedules").settings;

  // The app's own collections, each with what change_setting takes for it.
  expect(collections.map(({ name, value }) => [name, value])).toEqual([
    ["collection.news", "every 4320 minutes, on"],
    ["collection.themes", "every 1440 minutes, on"],
  ]);
  expect(area(fresh, "Scheduled tasks").settings).toEqual([
    { name: "tasks for the agent", value: "none written" },
  ]);
  expect(collections[0].accepts).toContain(
    "off, on, or a whole number of hours"
  );

  const onChange: ScheduledTask = {
    ...hourly,
    id: "upkeep",
    name: "Upkeep",
    schedule: {
      kind: ScheduleKind.OnChange,
      atMostEveryMinutes: 120,
      scope: EVERY_CHANGE,
    },
  };

  expect(
    area(
      await setup([brief, hourly, onChange]).port.read(),
      "Scheduled tasks"
    ).settings.map(({ name, value }) => ({ name, value }))
  ).toEqual([
    {
      name: 'task "Morning brief"',
      value:
        "at 08:30 Asia/Taipei, on days TW trades, on, calls that must ask: auto",
    },
    {
      name: 'task "Hourly check"',
      value: "every 60 minutes, off, calls that must ask: ask",
    },
    {
      name: 'task "Upkeep"',
      value:
        "once news may state a report's falsifier or a report's event passed or news may state a theme's signpost, of reports of every listing the user holds and watches and every theme, at most every 120 minutes, off, calls that must ask: ask",
    },
  ]);
});
