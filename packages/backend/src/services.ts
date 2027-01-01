import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import { MemoryPublisher } from "@orpc/publisher/memory";
import { debounce, kebabCase, omit } from "es-toolkit";

import { SANDBOX_SUPPORTED, createSandbox } from "@solyx/agent/sandbox";
import type { Approval } from "@solyx/api/inbox";
import { ColorScheme } from "@solyx/api/palette";
import {
  AppLocation,
  Secret,
  TradingBroker,
  resolveLocale,
  resolveTimeZone,
  shownBackground,
} from "@solyx/api/settings";
import { createFubonBroker } from "@solyx/brokers/fubon";
import { createPaperBroker } from "@solyx/brokers/paper";
import { BrokerMode } from "@solyx/core/broker";
import { Interval } from "@solyx/core/candles";
import { changesSince, watchesListings } from "@solyx/core/changes";
import {
  BENCHMARK,
  Currency,
  Market,
  symbolKey,
  symbolLabel,
} from "@solyx/core/market";
import type { SymbolRef } from "@solyx/core/market";
import { heldThenWatched } from "@solyx/core/order";
import { OrderDesk, ProposalStatus } from "@solyx/core/order-desk";
import type { RiskLimits } from "@solyx/core/risk";
import { CollectionJob } from "@solyx/core/schedule";
import { Session } from "@solyx/core/session";
import { openAgentStore } from "@solyx/db/agent";
import { openCache } from "@solyx/db/cache";
import { openExternal } from "@solyx/db/external";
import { openMemory } from "@solyx/db/memory";
import { openNews } from "@solyx/db/news";
import { openResearch } from "@solyx/db/research";
import { openUserData } from "@solyx/db/user";
import { createFinMind } from "@solyx/fundamentals/finmind";
import { createLongbridgeFundamentals } from "@solyx/fundamentals/longbridge";
import { createSitca } from "@solyx/fundamentals/sitca";
import { createTwExchanges } from "@solyx/fundamentals/tw-exchanges";
import { createLongbridge } from "@solyx/longbridge/client";
import { createCbc } from "@solyx/macro/cbc";
import { createDgbas } from "@solyx/macro/dgbas";
import { createLongbridgeMacro } from "@solyx/macro/longbridge";
import { createStatGovTw } from "@solyx/macro/stat-gov-tw";
import { createTreasury } from "@solyx/macro/treasury";

import type { Host } from "./host.ts";
import { createAgentService } from "./modules/agent/agent-service.ts";
import { createExternalAgents } from "./modules/agent/external-agents.ts";
import { createMcpServers } from "./modules/agent/mcp-servers.ts";
import { loginShellPath } from "./modules/agent/shell-path.ts";
import { createBacktests } from "./modules/backtests/backtests.ts";
import {
  CONVERSION_PROGRESS,
  EXTERNAL_DATABASE,
  OLD_AGENT_DATABASE,
  databasePlace,
  WINDOW_PICTURE,
} from "./modules/backup/backup-places.ts";
import { createBackupThreads } from "./modules/backup/backup-threads.ts";
import { createBackups } from "./modules/backup/backups.ts";
import { settleRestore, takeRestore } from "./modules/backup/staged-restore.ts";
import { createCalendar } from "./modules/calendar/calendar.ts";
import { createDecisions } from "./modules/decisions/decisions.ts";
import { createDeviceRegistry } from "./modules/devices/device-registry.ts";
import { createDevices } from "./modules/devices/devices.ts";
import { createEmbeddings } from "./modules/embeddings/embeddings.ts";
import { createFlows } from "./modules/flows/flows.ts";
import { createFundamentals } from "./modules/fundamentals/fundamentals.ts";
import { createInbox } from "./modules/inbox/inbox.ts";
import { createKernel } from "./modules/kernel/kernel-client.ts";
import { createMacro } from "./modules/macro/macro.ts";
import {
  marketDirectories,
  searchListings,
} from "./modules/market/listing-search.ts";
import { createLongbridgeAccess } from "./modules/market/longbridge-access.ts";
import { createMarketDataSources } from "./modules/market/market-data-sources.ts";
import { createMarketData } from "./modules/market/market-data.ts";
import {
  createMarketReturns,
  fundTotalReturn,
} from "./modules/market/market-returns.ts";
import { createRotations } from "./modules/market/rotations.ts";
import { createScheduleDays } from "./modules/market/schedule-days.ts";
import {
  createMarketDays,
  createTradingCalendar,
  marketSessions,
} from "./modules/market/trading-calendar.ts";
import { createMemories } from "./modules/memory/memories.ts";
import { createNewsCollector } from "./modules/news/news-collector.ts";
import { createNewsRetention } from "./modules/news/news-retention.ts";
import { createNewsSources } from "./modules/news/news-sources.ts";
import { createNews } from "./modules/news/news.ts";
import { createResearch } from "./modules/research/research.ts";
import { createCollections } from "./modules/schedules/collections.ts";
import { createSchedules } from "./modules/schedules/schedules.ts";
import { createAppearance } from "./modules/settings/appearance.ts";
import type { ConfigFile } from "./modules/settings/config-file.ts";
import { installationId } from "./modules/settings/installation-id.ts";
import { createMandateStore } from "./modules/settings/mandate-store.ts";
import { createSecretStore } from "./modules/settings/secret-store.ts";
import { createWindowPicture } from "./modules/settings/window-picture.ts";
import { createStorageApi } from "./modules/storage/storage-api.ts";
import { createStrategies } from "./modules/strategies/strategies.ts";
import { createStrategyApprovals } from "./modules/strategies/strategy-approvals.ts";
import { createStrategyPort } from "./modules/strategies/strategy-port.ts";
import { createStrategyRunner } from "./modules/strategies/strategy-runner.ts";
import { createStrategySnapshots } from "./modules/strategies/strategy-snapshots.ts";
import { createTelemetry } from "./modules/telemetry/telemetry.ts";
import { createThemes } from "./modules/themes/themes.ts";
import { createTray } from "./modules/tray/tray.ts";
import type { TrayState } from "./modules/tray/tray.ts";
import { createUpdates } from "./modules/updates/updates.ts";
import { createWatchlist } from "./modules/watchlist/watchlist.ts";
import { createWebSearch } from "./modules/web-search/web-search.ts";
import { createWorkspace } from "./modules/workspace/workspace.ts";
import type { WindowEvents } from "./rpc/window-events.ts";
import { createScheduler } from "./scheduler.ts";

const PAPER_CASH = { [Currency.TWD]: 1_000_000, [Currency.USD]: 30_000 };

// Paper trading is allowed around the clock so the flow can be tried after the close.
const PAPER_LIMITS: RiskLimits = {
  maxOrderNotional: PAPER_CASH,
  allowedSessions: Object.values(Session),
};

// Fubon tells of one order in a few reports at once (taken, changed, filled), which one read covers.
const BROKER_REPORTS_SETTLE_MS = 500;

// How often the desk asks the broker which exit legs it still watches, so one sale ends the rest
// and the paper account checks the last price of a listing the live stream does not cover.
const EXIT_WATCH_MS = 60_000;

// A live account's orders go only to the regular session, whose books every broker takes alike.
const LIVE_LIMITS: RiskLimits = {
  maxOrderNotional: PAPER_CASH,
  allowedSessions: [Session.Regular],
};

/** Composition root. A live broker is only ever wired here after the user explicitly turns it on. */
export function createServices(config: ConfigFile, host: Host) {
  const userDataDir = host.dataDir;
  const home = host.homeDir;
  const configDir = dirname(config.file);

  const folders = {
    dataDir: userDataDir,
    configDir,
    workspaces: join(userDataDir, "agent-workspaces"),
  };

  // Before anything opens a file, since a backup the user had restored takes their place here.
  const restored = takeRestore(folders);

  // Each window streams what it follows from here for as long as its page stays open.
  const windowEvents = new MemoryPublisher<WindowEvents>();

  const userData = openUserData(
    join(userDataDir, "user.sqlite"),
    join(import.meta.dirname, "migrations", "user")
  );

  const watchlist = createWatchlist({
    store: userData.watchlist,
    onChange() {
      void windowEvents.publish("watchlist:changed", {});
      void windowEvents.publish("inbox:changed", {});
    },
  });

  const secrets = createSecretStore(
    join(userDataDir, "secrets.json"),
    host.cipher
  );

  config.create();

  // Before the desk, which reports a lock it cannot save as it opens.
  const telemetry = createTelemetry({
    config,
    secrets,
    version: host.version,
    channel: host.channel,
    report: host.reportError,
  });

  const { diagnostics } = telemetry;

  // Read once: the desk trades one account for the app's life, and a switch waits for a restart.
  const picked = config.read().trading;
  const tradesFubon = picked.broker === TradingBroker.Fubon;

  const desk = new OrderDesk({
    broker: tradesFubon
      ? createFubonBroker({
          session: () => marketDataSources.fubonSession(),
          account: picked.account,
        })
      : createPaperBroker({
          cash: PAPER_CASH,
          ledger: userData.paperAccount,
          async getLastPrice(instrument) {
            const quote = await marketData.quote(instrument);

            if (!quote) {
              throw new Error(
                `No market data source covers ${symbolLabel(instrument)}`
              );
            }

            return quote.last;
          },
          // The live stream's minute bars, which charts share; past the plan's symbols, the last price is checked instead.
          bars: (instrument, signal) =>
            marketData.liveCandles(instrument, Interval.OneMinute, signal),
          // As Fubon's reports do, so the exit's proposal shows it ended and the account shows the sale.
          onExitSold: () =>
            void desk
              .brokerChanged()
              .catch((error) =>
                diagnostics.recovered(error, "desk.broker-changed")
              ),
        }),
    store: userData.proposals,
    limits: tradesFubon ? LIVE_LIMITS : PAPER_LIMITS,
    tradingDays: (market) => marketDays(market),
    // A quote out of reach leaves the price unknown rather than failing the check.
    lastPrice: (symbol) =>
      marketData.quote(symbol).then(
        (quote) => quote?.last ?? null,
        (error) => {
          diagnostics.recovered(error, "desk.last-price", {
            "solyx.listing": symbolKey(symbol),
          });

          return null;
        }
      ),
    // A source out of reach, or none for the market, leaves the listing unknown rather than refused.
    listed: async (symbol) => {
      try {
        return await marketData.lists(symbol);
      } catch (error) {
        diagnostics.recovered(error, "desk.listed", {
          "solyx.listing": symbolKey(symbol),
        });

        return null;
      }
    },
    // A list out of reach leaves the limits unknown rather than failing the check.
    priceLimits: (symbol) =>
      fundamentals.priceLimits(symbol).catch((error) => {
        diagnostics.recovered(error, "desk.price-limits", {
          "solyx.listing": symbolKey(symbol),
        });

        return null;
      }),
    locked: () => config.read().trading.locked,
    mandate: () => mandates.current(),
    lockOrders() {
      try {
        config.set(["trading", "locked"], true);
      } catch (error) {
        diagnostics.recovered(error, "desk.lock-orders");
      }
    },
    maxDailyLoss: () => config.read().trading.maxDailyLoss,
    restored: restored !== null,
    basis: (symbol) => research.desk.basis(symbol),
    onChange() {
      void windowEvents.publish("proposals:changed", {});
      void windowEvents.publish("inbox:changed", {});
      void tray.sync();
    },
  });

  // The desk has dismissed what waited in the backup, so the restore needs nothing more.
  settleRestore(userDataDir);

  const mandates = createMandateStore(secrets);

  const cache = openCache(
    join(userDataDir, "cache.sqlite"),
    // vp pack copies the migrations next to the bundle; see apps/desktop/vite.config.ts.
    join(import.meta.dirname, "migrations", "cache")
  );

  const devices = createDevices({
    config,
    registry: createDeviceRegistry(secrets),
    webRoot: host.webRoot,
    diagnostics,
    onChange: () => void windowEvents.publish("devices:changed", {}),
  });

  const longbridge = createLongbridgeAccess({
    secrets,
    openExternal: host.openExternal,
  });

  // One Longbridge sign-in serves US quotes, fundamentals, filings and economic figures alike,
  // every request of them within the one budget Longbridge allows an account.
  const longbridgeClient = createLongbridge({
    accessToken: () => longbridge.accessToken(),
    onRateLimited: (error) =>
      diagnostics.recovered(error, "longbridge.rate-limited"),
    onUnreadable: (cause, { command, bytes }) =>
      diagnostics.report(cause, "longbridge.unreadable", {
        command: String(command),
        bytes: String(bytes),
      }),
  });

  const marketDataSources = createMarketDataSources({
    config,
    secrets,
    candles: cache.candles,
    fubonLogDir: join(userDataDir, "fubon"),
    openFubonProcess: host.openFubonProcess,
    tradesFubon,
    longbridge,
    longbridgeClient,
    tradingDays: (market) => marketDays(market),
  });

  const marketData = createMarketData({
    sources: marketDataSources,
    marketDays: (market) => marketDays(market),
    answers: cache.answers,
    onSourcesChanged: () =>
      void windowEvents.publish("market:sources-changed", {}),
    diagnostics,
  });

  // One process runs the agent's backtests and the windows' alike.
  const kernel = createKernel(host.openKernelProcess);

  // Shell commands and the strategies' code run in one, whose proxies serve the whole process.
  const sandbox = SANDBOX_SUPPORTED
    ? createSandbox({ home, appFolders: [userDataDir, configDir] })
    : undefined;

  const strategies = createStrategies({
    folder: join(configDir, "strategies"),
    runner: createStrategyRunner({
      runs: join(userDataDir, "strategy-runs"),
      sandbox,
      sandboxed: () => config.read().agent.shellSandbox,
      path: loginShellPath,
    }),
    approvals: createStrategyApprovals(secrets),
    snapshots: createStrategySnapshots(join(userDataDir, "strategy-versions")),
    reach: () => ({
      sandboxed: sandbox !== undefined && config.read().agent.shellSandbox,
      live: desk.mode !== BrokerMode.Paper,
    }),
    showItemInFolder: (path) => host.settings.showItemInFolder(path),
    trashItem: (path) => host.trashItem(path),
    onChange: () => void windowEvents.publish("strategies:changed", {}),
  });

  // The user's own skills and instructions sit beside the config file they edit.
  const skillFolders = {
    solyx: join(configDir, "skills"),
    shared: join(home, ".agents", "skills"),
  };

  const instructionsFile = join(configDir, "AGENTS.md");

  const mcp = createMcpServers({
    file: join(configDir, "mcp.json"),
    config,
    secrets,
    version: host.version,
    openExternal: host.openExternal,
  });

  const decisions = createDecisions({ config, secrets });

  const embeddings = createEmbeddings({
    config,
    secrets,
    diagnostics,
    onChange: () => void windowEvents.publish("embeddings:changed", {}),
  });

  const webSearch = createWebSearch({ config, secrets });

  const newsData = openNews(
    join(userDataDir, "news.sqlite"),
    join(import.meta.dirname, "migrations", "news")
  );

  // Every window hears every write to the agent's memories, whoever made it.
  const memories = createMemories(
    openMemory(
      join(userDataDir, "memory.sqlite"),
      join(import.meta.dirname, "migrations", "memory")
    ),
    () => void windowEvents.publish("memory:changed", {})
  );

  const news = createNews({
    diagnostics,
    sources: createNewsSources(() => webSearch.vendor(), {
      signedIn: () => longbridge.signedIn(),
      api: longbridgeClient,
    }),
    store: newsData.store,
    scorer: () => decisions.scorer(),
    embedder: () => embeddings.embedder(),
    localEmbedder: () => embeddings.localEmbedder(),
    marketData,
    onChange(symbol) {
      void windowEvents.publish("news:changed", { symbol });
      void research.watch(symbol);
    },
  });

  // One client, so fundamentals, flows and trading days share FinMind's hourly limit.
  const finMind = createFinMind({
    token: () => secrets.get(Secret.FinMindToken),
    plan: () => config.read().providers.finmind.plan,
  });

  const twExchanges = createTwExchanges();

  const fundamentals = createFundamentals({
    providers: [
      finMind,
      createLongbridgeFundamentals({ api: longbridgeClient }),
    ],
    exchanges: [twExchanges],
    fundReports: [createSitca()],
    answers: cache.answers,
  });

  const flows = createFlows({ providers: [finMind], answers: cache.answers });

  const backtests = createBacktests({
    marketData: {
      candles: (symbol, interval) => marketData.candles(symbol, interval),
      candlesSince: (symbol, interval, since) =>
        marketData.candlesSince(symbol, interval, since),
      dividends: (symbol) => fundamentals.dividends(symbol),
    },
    kernel,
    history: userData.backtestRuns,
    strategies,
    onHistoryChange: () => void windowEvents.publish("backtests:changed", {}),
  });

  const rotations = createRotations({
    candlesBetween: (symbol, from, to) =>
      marketData.candlesBetween(symbol, Interval.OneDay, from, to),
    sourceId: (market) => marketData.sourceId(market),
    company: (symbol) => fundamentals.company(symbol),
    sectorQuotes: () => marketData.sectors(Market.TW),
    marketDays: (market) => marketDays(market),
  });

  const tradingDays = createTradingCalendar({
    provider: async (market) =>
      [finMind, await marketDataSources.longbridgeCalendar()].find((provider) =>
        provider?.markets.includes(market)
      ),
    answers: cache.answers,
  });

  const researchData = openResearch(
    join(userDataDir, "research.sqlite"),
    join(import.meta.dirname, "migrations", "research")
  );

  // No source serves the S&P 500 on total return, so the US's is SPY's.
  const marketReturns = createMarketReturns({
    providers: [
      finMind,
      fundTotalReturn(marketData, BENCHMARK[Market.US].symbol),
    ],
    answers: cache.answers,
  });

  // Every window hears every change to the agent's research, whoever made it.
  const research = createResearch(
    researchData,
    {
      marketData,
      tradingDays: (market) => marketDays(market),
      marketReturns,
      fundamentals,
      auditor: () => decisions.claimAuditor(),
      reader: () => decisions.factReader(),
      news: newsData.store,
      embedder: () => embeddings.localEmbedder(),
      diagnostics,
      sessions: () => marketSessions(marketDays),
    },
    () => {
      void windowEvents.publish("research:changed", {});
      void windowEvents.publish("inbox:changed", {});
    }
  );

  const usMacro = createLongbridgeMacro({ api: longbridgeClient });

  // The statistics portal's server leaves its intermediate certificate out, which Node's fetch does not make up for.
  const macro = createMacro({
    calendars: [createStatGovTw({ fetch: host.chromiumFetch }), usMacro],
    figures: [createDgbas(), usMacro],
    exchangeRates: createCbc(),
    yieldCurves: createTreasury(),
    answers: cache.answers,
  });

  const calendar = createCalendar({
    fundamentals,
    macro,
    closures: [twExchanges],
    reports: researchData.store,
    answers: cache.answers,
  });

  // The windows paint their chrome and pick their scheme from it; the rest is pushed to every
  // renderer, so a hand edit applies as the settings page's does.
  const appearance = createAppearance({
    config,
    hasGlass: host.hasGlass,
    picture: createWindowPicture(join(userDataDir, WINDOW_PICTURE)),
    onChange(next) {
      paintWindows();
      void windowEvents.publish("settings:appearance", next);
    },
  });

  function paintWindows() {
    host.paintWindows({
      theme: appearance.read().theme,
      background: shownBackground(appearance.read()),
      colors: {
        [ColorScheme.Light]: appearance.colors(ColorScheme.Light),
        [ColorScheme.Dark]: appearance.colors(ColorScheme.Dark),
      },
    });
  }

  const marketDays = createMarketDays({ tradingDays, diagnostics });
  const scheduleDays = createScheduleDays(marketDays);

  const themes = createThemes({
    store: userData.themes,
    web: () => webSearch.vendor(),
    auditor: () => decisions.claimAuditor(),
    plan: () => config.read().collection[CollectionJob.Themes],
    days: scheduleDays,
    diagnostics,
    onChange: () => void windowEvents.publish("themes:changed", {}),
  });

  // What the app writes itself is in the language and on the clock the windows show.
  const userLocale = () =>
    resolveLocale(appearance.read().language, host.locale);

  const userTimeZone = () =>
    resolveTimeZone(appearance.read().timeZone, Temporal.Now.timeZoneId());

  const deviceId = installationId(join(userDataDir, "installation-id"));

  const agent = createAgentService({
    config,
    secrets,
    tracer: telemetry.tracer,
    getDeviceId: deviceId,
    openExternal: host.openExternal,
    showSignInCode: (code) =>
      void windowEvents.publish("settings:sign-in-code", code),
    modelsFile: join(userDataDir, "agent-models.json"),
    onModelsListed: () => void windowEvents.publish("settings:changed", {}),
    skillFolders,
    instructionsFile,
    mcp,
    workspaces: folders.workspaces,
    sandbox,
    strategies: createStrategyPort(strategies, () => decisions.codeJudge()),
    async judgeCommand(input, signal) {
      const judgement = await (
        await decisions.commandJudge()
      )?.judge(input, { signal });

      return judgement && omit(judgement, ["model"]);
    },
    conversations: openAgentStore(join(userDataDir, "conversations.sqlite")),
    externalConversations: openExternal(
      databasePlace(folders, EXTERNAL_DATABASE).path,
      join(import.meta.dirname, "migrations", EXTERNAL_DATABASE)
    ),
    externalAgents: createExternalAgents({
      config,
      version: host.version,
      folder: join(userDataDir, "external-agents"),
      path: loginShellPath,
      onChange: () => void windowEvents.publish("settings:changed", {}),
      start: host.openAdapterProcess,
    }),
    startAdapter: host.openAdapterProcess,
    version: host.version,
    oldConversations: {
      file: databasePlace(folders, OLD_AGENT_DATABASE).path,
      progress: join(userDataDir, CONVERSION_PROGRESS),
      schedules: userData.schedules,
    },
    diagnostics,
    marketData,
    searchListings: (input) =>
      searchListings(input, marketDirectories({ fundamentals, marketData })),
    watchlist,
    news,
    tradingDays,
    marketDays,
    calendar,
    web: () => webSearch.vendor(),
    desk,
    memory: memories.store,
    localEmbedder: () => embeddings.localEmbedder(),
    research: research.desk,
    themes: themes.desk,
    searchTheme: (id) => themes.check(id),
    // The tasks run through the agent, so they are built after it and reached only as a tool is called.
    tasks: {
      list: () => schedules.list(),
      save: (id, draft) => schedules.save(id, draft),
      run: (id) => schedules.runNow(id),
      clock: () => ({ timeZone: userTimeZone(), locale: userLocale() }),
    },
    fundamentals,
    flows,
    macro,
    rotations,
    kernel,
    setup: {
      appearance,
      marketData,
      webSearch,
      decisions,
      embeddings,
      schedules: userData.schedules,
      themes: userData.themes,
      // Built after the agent, whose conversations it counts, and read only as a tool is called.
      storage: { usage: () => storage.usage() },
      devices,
      // Built after the agent as well.
      backups: {
        settings: () => backups.settings(),
        status: () => backups.status(),
      },
      mandate: () => mandates.current(),
      version: host.version,
      home,
    },
    onActivity() {
      void windowEvents.publish("inbox:changed", {});
      void tray.sync();
    },
    onUpdate: (update) => void windowEvents.publish("agent:update", update),
    onStoreFailed: () => void windowEvents.publish("agent:store-failed", {}),
  });

  const storage = createStorageApi({
    cache,
    agent,
    memories,
    news: newsData,
    research,
    watchlist,
    onNewsCleared: () =>
      void windowEvents.publish("news:changed", { symbol: null }),
  });

  const backups = createBackups({
    config,
    secrets,
    // `vp pack` builds the backups' worker next to the backend's bundle.
    engine: createBackupThreads(
      pathToFileURL(join(import.meta.dirname, "../worker/backup.mjs"))
    ),
    folders,
    // vp pack copies the migrations next to the bundle; see apps/desktop/vite.config.ts.
    migrations: join(import.meta.dirname, "migrations"),
    app: kebabCase(host.name),
    version: host.version,
    installation: deviceId,
    restored,
    restart: host.restart,
    timeZone: userTimeZone,
    diagnostics,
    onChange: () => void windowEvents.publish("backup:changed", {}),
    conversion: agent.conversion,
  });

  /** What the user holds, then what they watch, each once; a broker that cannot be read leaves the watchlist. */
  async function followedListings(): Promise<SymbolRef[]> {
    const positions = await desk.account().then(
      (account) => account.positions,
      (error) => {
        diagnostics.recovered(error, "desk.account");

        return [];
      }
    );

    return heldThenWatched(positions, watchlist.list());
  }

  const inbox = createInbox({
    desk,
    approvals,
    followed: followedListings,
    research: research.desk,
  });

  const newsCollector = createNewsCollector({
    diagnostics,
    news,
    listings: followedListings,
    plan: () => config.read().collection[CollectionJob.News],
    days: scheduleDays,
  });

  const collections = createCollections({
    config,
    collectors: {
      [CollectionJob.News]: newsCollector,
      [CollectionJob.Themes]: themes,
    },
  });

  const updates = createUpdates({
    updater: host.updater,
    checkEnabled: () => config.read().updates.check,
    onChange() {
      void windowEvents.publish("updates:changed", {});
      void tray.sync();
    },
  });

  const schedules = createSchedules({
    store: userData.schedules,
    agent,
    days: scheduleDays,
    async changes(since, scope) {
      // The account is read only for a scope that names no listings of its own.
      const listings = watchesListings(scope)
        ? (scope.listings ?? (await followedListings()))
        : [];

      return changesSince(
        since,
        Date.now(),
        {
          reports: listings.flatMap((symbol) => {
            const report = researchData.store.report(symbol);

            return report
              ? [
                  {
                    report,
                    checks: researchData.store.falsifierChecks(
                      symbol,
                      report.revision
                    ),
                  },
                ]
              : [];
          }),
          themes: themes.desk.list(),
        },
        scope
      );
    },
    diagnostics,
    onChange() {
      void windowEvents.publish("schedules:changed", {});
      void tray.sync();
    },
  });

  const workspace = createWorkspace({
    showWindow: host.showWindow,
    onDestination: () => void windowEvents.publish("workspace:changed", {}),
  });

  /** The conversations with a call waiting for the user to allow it. */
  async function approvals(): Promise<Approval[]> {
    return (await agent.waiting()).map(({ id, title }) => ({
      sessionId: id,
      title,
    }));
  }

  /** What the tray's menu lists of the desk, the agent, the scheduled tasks and updates. */
  async function trayState(): Promise<TrayState> {
    const [asked, tasks] = await Promise.all([approvals(), schedules.list()]);

    return {
      mode: desk.mode,
      proposals: desk
        .list()
        .filter(
          (proposal) => proposal.status === ProposalStatus.AwaitingConfirmation
        ).length,
      approvals: asked,
      tasks: tasks
        .filter((task) => task.enabled || task.running)
        .map(({ name, running, nextRunAt, lastRun }) => ({
          name,
          running,
          nextRunAt,
          sessionId: lastRun?.sessionId ?? null,
        })),
      update: updates.state(),
    };
  }

  const tray = createTray({
    settings: () => config.read().tray,
    locale: userLocale,
    timeZone: userTimeZone,
    state: trayState,
    open: (destination) => workspace.open(destination),
    installUpdate: () => updates.install(),
    shell: host.tray,
    diagnostics,
  });

  const scheduler = createScheduler({ telemetry });

  scheduler.register("News collection", newsCollector.work);
  scheduler.register(
    "News retention",
    createNewsRetention({ news: newsData, config, diagnostics })
  );
  scheduler.register("Update check", updates);
  scheduler.register("Scheduled tasks", schedules.work);
  scheduler.register("Change watch", schedules.changeWork);
  scheduler.register("Theme watch", themes.work);
  scheduler.register("Exchange clock", research.work);
  scheduler.register("Backup", backups.work);
  scheduler.register("Exit watch", {
    everyMs: EXIT_WATCH_MS,
    async run() {
      // Prices move only in a regular session, so outside one nothing can reach an exit.
      const sessions = await marketSessions(marketDays);

      if (Object.values(sessions).includes(Session.Regular)) {
        await desk.reconcileExits();
      }
    },
  });

  paintWindows();

  config.onChange(() => void windowEvents.publish("settings:changed", {}));
  // A collection's plan lives in the config file, so whoever shows the plans hears of every edit.
  config.onChange(() => void windowEvents.publish("schedules:changed", {}));
  secrets.onChange(() => void windowEvents.publish("settings:changed", {}));
  // Where backups go is settings and secrets both.
  config.onChange(() => void windowEvents.publish("backup:changed", {}));
  // Ollama's model and address are in the config file, and a key for a host of the user's own a secret.
  config.onChange(() => void windowEvents.publish("embeddings:changed", {}));
  secrets.onChange(() => void windowEvents.publish("embeddings:changed", {}));
  secrets.onChange(() => void windowEvents.publish("backup:changed", {}));
  // Its switches and its menu's language and clock all live in the config file.
  config.onChange(() => void tray.sync());
  config.watch();

  // A proposal whose sending was cut off or went unanswered may have reached the broker.
  desk
    .reconcile()
    .catch((error) => diagnostics.recovered(error, "desk.reconcile"));

  if (tradesFubon) {
    marketDataSources.onFubonChange(
      debounce(
        () =>
          void desk
            .brokerChanged()
            .catch((error) =>
              diagnostics.recovered(error, "desk.broker-changed")
            ),
        BROKER_REPORTS_SETTLE_MS
      )
    );
  }

  return {
    desk,
    tradingBroker: desk.brokerId,
    mandates,
    devices,
    marketDays,
    secrets,
    config,
    home,
    skillFolders,
    instructionsFile,
    locations: {
      [AppLocation.Data]: userDataDir,
      [AppLocation.Config]: config.file,
      [AppLocation.Skills]: skillFolders.solyx,
      [AppLocation.Mcp]: mcp.file,
    },
    appearance,
    marketData,
    longbridge,
    backtests,
    rotations,
    watchlist,
    memories,
    research,
    calendar,
    macro,
    flows,
    fundamentals,
    agent,
    /** The app's one sandbox, which shell commands and strategies' code run in; none on Windows. */
    sandbox,
    strategies,
    backups,
    /** The backup the app started on, when it was restored as it started. */
    restored,
    telemetry,
    mcp,
    decisions,
    embeddings,
    webSearch,
    news,
    updates,
    schedules,
    collections,
    themes,
    storage,
    scheduler,
    tray,
    workspace,
    inbox,
    windowEvents,
    settingsShell: host.settings,
    restart: host.restart,
  };
}

export type Services = ReturnType<typeof createServices>;
