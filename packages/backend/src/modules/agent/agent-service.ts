import { lstat, readdir, rm } from "node:fs/promises";
import { basename, join, sep } from "node:path";
import { pathToFileURL } from "node:url";

import type { MotokoEvent, MotokoEventType } from "@chia1104/motoko-wire";
import type { Tracer } from "@opentelemetry/api";
import { noop, omit, orderBy, sum } from "es-toolkit";

import { createAnalysis } from "@solyx/agent/analysis";
import { createCompanyTools } from "@solyx/agent/company";
import { createEstimateTools } from "@solyx/agent/estimates";
import type { StartAdapter } from "@solyx/agent/external-process";
import { createExternalRuntime } from "@solyx/agent/external-runtime";
import { createFlowTools } from "@solyx/agent/flows";
import { createHeadlineTools } from "@solyx/agent/headlines";
import { createHistory } from "@solyx/agent/history";
import { createMacroTools } from "@solyx/agent/macro";
import type { MagiPort } from "@solyx/agent/magi";
import { mcpScriptExtension } from "@solyx/agent/mcp-script";
import { createMemory } from "@solyx/agent/memory";
import { AppPlace, externalPrompt, formatContext } from "@solyx/agent/prompt";
import type { AgentModelPick } from "@solyx/agent/providers";
import { createQuoteTools } from "@solyx/agent/quotes";
import { createAttachmentTools } from "@solyx/agent/read-attachment";
import { createResearch, createSubmitForecast } from "@solyx/agent/research";
import { createAgentRuntime } from "@solyx/agent/runtime";
import type { Sandbox } from "@solyx/agent/sandbox";
import { createScriptRunner } from "@solyx/agent/script-runner";
import { createSectorTools } from "@solyx/agent/sectors";
import { createSetupTools } from "@solyx/agent/setup";
import { createShell } from "@solyx/agent/shell";
import type { ShellOptions } from "@solyx/agent/shell";
import { loadInstructions, loadSkillCatalog } from "@solyx/agent/skills";
import type { SkillFolders } from "@solyx/agent/skills";
import { createStrategyTools } from "@solyx/agent/strategies";
import type { StrategiesPort } from "@solyx/agent/strategies";
import { createTaskTools } from "@solyx/agent/tasks";
import type { TaskPort } from "@solyx/agent/tasks";
import { createThemeTools } from "@solyx/agent/themes";
import { createProposeOrder, createTrading } from "@solyx/agent/tools";
import type { TradingToolPorts } from "@solyx/agent/tools";
import { createRunTraces } from "@solyx/agent/traces";
import { conversationTexts } from "@solyx/agent/transcript";
import { createWatchlistTools } from "@solyx/agent/watchlist";
import type { WatchlistPort } from "@solyx/agent/watchlist";
import { createWebTools } from "@solyx/agent/web";
import { AgentToolName, ApprovalMode } from "@solyx/agent/wire";
import type {
  AgentSession,
  AgentSessionSetup,
  TakenBackMessage,
} from "@solyx/agent/wire";
import { AgentUpdateType, ScreenKind, previewText } from "@solyx/api/agent";
import type { AgentScreen, AgentUpdate } from "@solyx/api/agent";
import { OverviewTab, overviewLink } from "@solyx/api/overview-tab";
import { ACCOUNT_LINK, RESEARCH_LINK } from "@solyx/api/page-links";
import type { ConversationsUsage } from "@solyx/api/storage";
import { strategiesLink } from "@solyx/api/strategies";
import { researchLink, symbolLink } from "@solyx/api/symbol-link";
import type { BacktestKernel } from "@solyx/core/backtest";
import { BrokerMode } from "@solyx/core/broker";
import type { Change } from "@solyx/core/changes";
import { DecisionMode } from "@solyx/core/council";
import type { Embedder } from "@solyx/core/embedding";
import {
  ExternalAgent,
  isExternalSession,
  pickedAgent,
} from "@solyx/core/external-agent";
import type { Flows } from "@solyx/core/flows";
import type { Fundamentals } from "@solyx/core/fundamentals";
import type { Market } from "@solyx/core/market";
import type { ListingSearch, MarketData } from "@solyx/core/market-data";
import type { MemoryStore } from "@solyx/core/memory";
import type { NewsDesk } from "@solyx/core/news";
import { externalAgentDesk } from "@solyx/core/order-desk";
import type { ProposingDesk } from "@solyx/core/order-desk";
import type { ResearchDesk } from "@solyx/core/research";
import { ScheduleApproval } from "@solyx/core/schedule";
import type { ScheduledTask } from "@solyx/core/schedule";
import type { ThemeDesk } from "@solyx/core/theme";
import type { WebReader, WebSearch } from "@solyx/core/web-search";
import type { AgentStore } from "@solyx/db/agent";
import type { openExternal } from "@solyx/db/external";
import { isErrnoError } from "@solyx/utils/error";
import { isEnumValue } from "@solyx/utils/is";

import type { Calendar } from "../calendar/calendar.ts";
import { listingIndustry } from "../fundamentals/listing-industry.ts";
import type { Macro } from "../macro/macro.ts";
import type { MarketDataModule } from "../market/market-data.ts";
import type { Rotations } from "../market/rotations.ts";
import { marketSessions } from "../market/trading-calendar.ts";
import type {
  MarketDays,
  TradingCalendar,
} from "../market/trading-calendar.ts";
import type { News } from "../news/news.ts";
import type { Diagnostics } from "../telemetry/diagnostics.ts";

import { createAgentModels } from "./agent-models.ts";
import type { AgentModelsOptions } from "./agent-models.ts";
import { createAgentSetup } from "./agent-setup.ts";
import type { AgentSetupSources } from "./agent-setup.ts";
import {
  attachmentText,
  fileText,
  keepAttachments,
  keptText,
  removeKept,
} from "./attachments.ts";
import { startConversion } from "./conversion.ts";
import type { ConversionOptions } from "./conversion.ts";
import type { ExternalAgents } from "./external-agents.ts";
import { createImageThreads } from "./image-threads.ts";
import type { McpServers } from "./mcp-servers.ts";
import { messageContext, screenContext } from "./message-context.ts";
import { createPdfThreads } from "./pdf-threads.ts";
import { loginShellPath } from "./shell-path.ts";

interface AgentServiceOptions extends AgentModelsOptions {
  /** Each run is a trace of its model requests and tool calls. */
  tracer: Tracer;
  skillFolders: SkillFolders;
  /** AGENTS.md beside the config file. */
  instructionsFile: string;
  /** The folder holding one folder per conversation, where its shell commands run. */
  workspaces: string;
  /** The app's one sandbox, which shell commands run in while the user keeps it on; none on Windows. */
  sandbox: Sandbox | undefined;
  judgeCommand: ShellOptions["judge"];
  /** The user's strategies, which the agent writes, backtests and asks to run. */
  strategies: StrategiesPort;
  /** Where conversations persist. */
  conversations: AgentStore;
  /** Where the conversations external agents run persist. */
  externalConversations: ReturnType<typeof openExternal>;
  externalAgents: ExternalAgents;
  /** Starts the app's copy of an external agent's adapter. */
  startAdapter: StartAdapter;
  /** The app's version, which an external agent is told. */
  version: string;
  /** The conversations the app kept before it ran on Motoko, which become sessions as it opens. */
  oldConversations: Pick<ConversionOptions, "file" | "progress" | "schedules">;
  diagnostics: Diagnostics;
  /** The market data, with what the overview reads of a listing or a market. */
  marketData: MarketData &
    Pick<MarketDataModule, "quote" | "sectors" | "sessions" | "candlesSince">;
  /** The app's listing search, the one the workspace's search opens. */
  searchListings: (input: {
    query: string;
    market: Market | null;
  }) => Promise<ListingSearch>;
  watchlist: WatchlistPort;
  news: NewsDesk & Pick<News, "headlines">;
  tradingDays: TradingCalendar;
  /** The days each market trades for telling its session, which answers even while they cannot be read. */
  marketDays: MarketDays;
  calendar: Calendar;
  /** The web search vendor the user set up; `undefined` until its key is saved. */
  web: () => Promise<(WebSearch & WebReader) | undefined>;
  desk: ProposingDesk;
  mcp: McpServers;
  memory: MemoryStore;
  /** Embeds memories to search them and tell one said again; only a model the user runs on Ollama. */
  localEmbedder: () => Embedder | undefined;
  research: ResearchDesk;
  themes: ThemeDesk;
  /** Searches a theme now, as the themes tab's own button does. */
  searchTheme: (id: string) => Promise<void>;
  /** The scheduled tasks, which run through this service and so are built after it. */
  tasks: TaskPort;
  fundamentals: Fundamentals;
  flows: Flows;
  macro: Pick<Macro, "series" | "exchangeRate" | "yields">;
  /** The sectors' and listings' rotation, as the overview's chart reads it. */
  rotations: Pick<Rotations, "sectors" | "listings">;
  /** Runs the backtests a script declares. */
  kernel: BacktestKernel;
  /** What the agent reads of the rest of the app's settings. */
  setup: AgentSetupSources;
  /** A run started or ended, or one of its calls began or stopped waiting for the user. */
  onActivity: () => void;
  /** What happened in a conversation, whichever it is, that changes what a window shows elsewhere. */
  onUpdate: (update: AgentUpdate) => void;
  /** The conversations' store failed, which `storeFailed` tells from then on. */
  onStoreFailed: () => void;
}

// `vp pack` ships QuickJS beside the backend's bundle and builds the scripts' worker next to it.
const SCRIPT_FILES = {
  wasm: join(import.meta.dirname, "quickjs.wasm"),
  worker: pathToFileURL(join(import.meta.dirname, "../worker/script.mjs")),
};

// The same for Photon, which scales the images a message carries.
const IMAGE_FILES = {
  wasm: join(import.meta.dirname, "photon_rs_bg.wasm"),
  worker: pathToFileURL(join(import.meta.dirname, "../worker/images.mjs")),
};

// And for pdf.js's CMaps, which a PDF a message carries may need for its CJK text.
const PDF_FILES = {
  cmaps: join(import.meta.dirname, "cmaps") + sep,
  worker: pathToFileURL(join(import.meta.dirname, "../worker/pdf.mjs")),
};

// What starts or ends a run, or a wait for the user.
const ACTIVITY = new Set<MotokoEventType>([
  "run:start",
  "run:end",
  "approval:request",
  "approval:resolved",
]);

const TAB_OF_PLACE: Record<AppPlace, OverviewTab> = {
  [AppPlace.Moves]: OverviewTab.Today,
  [AppPlace.Headlines]: OverviewTab.News,
  [AppPlace.Calendar]: OverviewTab.Calendar,
  [AppPlace.Market]: OverviewTab.Market,
};

// A scheduled task names no way to let every call run, so no run nobody watches is set to bypass.
const UNATTENDED_MODE: Record<ScheduleApproval, ApprovalMode> = {
  [ScheduleApproval.Ask]: ApprovalMode.Ask,
  [ScheduleApproval.Auto]: ApprovalMode.Auto,
};

/** What a file takes up on disk, or a folder with everything under it; nothing once it is gone. */
async function diskBytes(path: string): Promise<number> {
  try {
    const stats = await lstat(path);

    if (!stats.isDirectory()) return stats.size;

    const entries = await readdir(path);

    return sum(
      await Promise.all(entries.map((entry) => diskBytes(join(path, entry))))
    );
  } catch (error) {
    if (isErrnoError(error, "ENOENT")) return 0;

    throw error;
  }
}

/** The agent as the app wires it: the user's model and key, the trading tools and the desk. */
export function createAgentService(options: AgentServiceOptions) {
  const models = createAgentModels(options);

  // Read for every request and every settings view, so edits apply without a restart.
  const skills = () =>
    loadSkillCatalog(
      options.skillFolders,
      new Set(options.config.read().agent.sharedSkills)
    );

  const instructions = () => loadInstructions(options.instructionsFile);

  const traces = createRunTraces(options.tracer);

  // Reading the conversations opens their store and carries on the runs left in it, so what goes on
  // in them is read only once `resume` has.
  let resumed = false;

  // Set for good: only the app starting again opens the store anew.
  let storeFailed = false;

  // Every window hears every run, so lists and the tray follow conversations they do not show.
  const onEvent = (sessionId: string, { type }: MotokoEvent) => {
    if (isEnumValue(AgentUpdateType, type)) {
      options.onUpdate({ sessionId, type });
    }

    if (ACTIVITY.has(type)) options.onActivity();
  };

  // A command still reaches what the sandbox leaves it, and on Windows, where it runs unsandboxed,
  // the app's own files, so the shell stays off beside real money.
  const shellOn = () =>
    options.config.read().agent.shell && options.desk.mode === BrokerMode.Paper;

  // A conversation's id names its folder, so one that would reach past the folders names none.
  const workspace = (id: string) => {
    if (id !== basename(id) || id === "." || id === "..") {
      throw new Error(`Conversation ${id} not found`);
    }

    return join(options.workspaces, id);
  };

  const pdfs = createPdfThreads(PDF_FILES);

  const attachmentTools = createAttachmentTools({
    reader: {
      text: (sessionId, path) => attachmentText(workspace(sessionId), path),
    },
  });

  const shell = createShell({
    workspace,
    path: loginShellPath,
    judge: options.judgeCommand,
    sandbox: {
      box: options.sandbox,
      enabled: () => options.config.read().agent.shellSandbox,
      // A command runs the scripts of the skills offered, which `read_skill` names.
      readable: async () =>
        (await skills()).skills.flatMap((skill) =>
          skill.offered && skill.folder !== undefined ? [skill.folder] : []
        ),
    },
  });

  const decisionMode = () => options.config.read().agent.decisionMode;

  // A unit answers on its own model where the user picked one, else on the conversation's.
  const magi: MagiPort = async (sessionId) => {
    if (decisionMode() !== DecisionMode.Magi) return undefined;

    return {
      async model(unit) {
        const session = await runtime.session(sessionId);

        const { model } = await models.choice({
          model: options.config.read().agent.magi[unit] ?? session.model,
          thinking: session.thinking,
        });

        return { provider: model.provider, modelId: model.id };
      },
    };
  };

  const tradingPorts: TradingToolPorts = {
    marketData: options.marketData,
    watchlist: options.watchlist.list,
    news: options.news,
    tradingDays: options.tradingDays,
    searchListings: (query, market) =>
      options.searchListings({ query, market }),
    calendar: (symbols, days) => options.calendar.upcoming(symbols, days),
    figures: options.macro.series,
    exchangeRate: options.macro.exchangeRate,
    desk: options.desk,
    links: {
      listing: symbolLink,
      research: researchLink,
      reports: RESEARCH_LINK,
      account: ACCOUNT_LINK,
      overview: (place, market) => overviewLink(TAB_OF_PLACE[place], market),
      strategy: strategiesLink,
    },
    // A skill's folder is told only while the shell that could run its scripts is on.
    skills: async () =>
      (await skills()).skills
        .filter((skill) => skill.offered)
        .map((skill) => (shellOn() ? skill : omit(skill, ["folder"]))),
    instructions,
  };

  const trading = createTrading(tradingPorts);

  const scripts = createScriptRunner(SCRIPT_FILES);

  const analysis = createAnalysis({
    marketData: options.marketData,
    watchlist: options.watchlist.list,
    desk: options.desk,
    candlesSince: options.marketData.candlesSince,
    quote: options.marketData.quote,
    sectors: options.marketData.sectors,
    flows: options.flows,
    fundamentals: options.fundamentals,
    strategies: options.strategies,
    scripts,
    kernel: options.kernel,
  });

  const strategyTools = createStrategyTools(options.strategies);

  const quotes = createQuoteTools({
    quote: options.marketData.quote,
    marketData: options.marketData,
    watchlist: options.watchlist.list,
    desk: options.desk,
    exchangeRate: options.macro.exchangeRate,
  });

  const web = createWebTools({ vendor: options.web });

  const webOn = async () => (await options.web()) !== undefined;

  const memoryOn = () => options.config.read().agent.memory;

  const memory = createMemory({
    store: options.memory,
    embedder: options.localEmbedder,
  });

  const research = createResearch({
    desk: options.research,
    fundamentals: options.fundamentals,
    marketData: options.marketData,
    tradingDays: options.marketDays,
    read: conversationTexts,
  });

  const estimates = createEstimateTools({
    fundamentals: options.fundamentals,
  });

  const company = createCompanyTools({
    fundamentals: options.fundamentals,
    industry: (symbol) => listingIndustry(options, symbol),
  });

  const flows = createFlowTools({ flows: options.flows });

  const macro = createMacroTools({
    series: options.macro.series,
    yields: options.macro.yields,
  });

  const sectors = createSectorTools({
    sectors: options.marketData.sectors,
    rotations: options.rotations.sectors,
    listingRotations: options.rotations.listings,
    movers: (sector) => options.fundamentals.sectorMovers(sector),
    marketData: options.marketData,
  });

  const themes = createThemeTools({
    desk: options.themes,
    search: options.searchTheme,
  });

  const tasks = createTaskTools({
    tasks: options.tasks,
    conversations: {
      sessions: () => runtime.sessions(),
      session: (sessionId) => runtime.session(sessionId),
      view: (sessionId) => runtime.view(sessionId),
    },
    themes: options.themes,
  });

  const watched = createWatchlistTools({
    watchlist: options.watchlist,
    marketData: options.marketData,
  });

  const history = createHistory({
    research: options.research,
    news: options.news,
    desk: options.desk,
  });

  const headlines = createHeadlineTools({
    headlines: options.news.headlines,
    watchlist: options.watchlist.list,
    desk: options.desk,
    tradingDays: options.tradingDays,
  });

  const setupTools = createSetupTools(
    createAgentSetup({
      ...options.setup,
      config: options.config,
      secrets: options.secrets,
      models,
      mcp: options.mcp,
      skills,
      instructions,
      memory: options.memory,
      shellOn,
      files: {
        config: options.config.file,
        skills: options.skillFolders.solyx,
        instructions: options.instructionsFile,
      },
    })
  );

  // What neither reaches the order desk nor needs the app's own agent's hooks or sub-agents.
  const shared = [
    analysis,
    ...quotes,
    ...estimates,
    ...company,
    ...flows,
    ...macro,
    ...sectors,
    history,
    ...headlines,
    ...themes,
    ...web.tools,
    ...strategyTools.tools,
    ...tasks,
    ...watched,
    ...setupTools,
    ...attachmentTools,
  ];

  const tools = [
    ...trading.tools,
    ...shared,
    // Only the app's own agent's prompt lists what was remembered and says how to take it.
    ...memory.tools,
    ...research.tools,
    createProposeOrder({ desk: options.desk, magi }),
    createSubmitForecast({ desk: options.research, magi }),
  ];

  // What needs something the user has not set up, or switched off, is no part of the next run.
  const withheld = async () =>
    [
      ...((await webOn()) ? [] : web.tools),
      ...(memoryOn() ? [] : memory.tools),
      ...((await options.strategies.catalog()).strategies.length > 0
        ? []
        : strategyTools.ofWritten),
    ].map(({ name }) => name);

  const images = createImageThreads(IMAGE_FILES);

  const onNamed = (sessionId: string) => {
    options.onUpdate({ sessionId, type: AgentUpdateType.Named });
    // What lists the conversations that wait for the user shows their names.
    options.onActivity();
  };

  const externalDesk = externalAgentDesk(options.desk);

  const external = createExternalRuntime({
    store: options.externalConversations.store,
    version: options.version,
    install: (agent) => options.externalAgents.install(agent),
    start: options.startAdapter,
    workspace,
    erasingInstall: (agent) => options.externalAgents.erasingInstall(agent),
    prompt: async () =>
      externalPrompt(tradingPorts, [
        ...((await webOn()) ? [web.rules] : []),
        await strategyTools.rules(),
      ]),
    tools: [
      ...createTrading({ ...tradingPorts, desk: externalDesk }).tools,
      ...shared,
      // A report's and a forecast's quotes are checked by hooks of the app's own agent's.
      ...research.tools.filter(
        ({ name }) => name !== AgentToolName.ReviseReport
      ),
      createProposeOrder({
        desk: externalDesk,
        async magi() {
          if (decisionMode() !== DecisionMode.Magi) return undefined;

          throw new Error(
            "The user has the MAGI vote on every order, which only the app's own agent can put before them; nothing was proposed"
          );
        },
      }),
    ],
    withheld,
    images,
    onEvent,
    onNamed,
    onReport: (error) => options.diagnostics.report(error, "agent.external"),
  });

  // A switch turned off, by the settings page or in the file, ends what runs on it at once.
  const stopWatching = options.config.onChange(() => {
    for (const agent of Object.values(ExternalAgent)) {
      if (!options.externalAgents.enabled(agent)) {
        void external.stopAgent(agent);
      }
    }
  });

  /** What runs the conversation, which its id tells. */
  const runtimeOf = (sessionId: string) =>
    isExternalSession(sessionId) ? external : runtime;

  const allSessions = async () =>
    orderBy(
      [...(await runtime.sessions()), ...external.sessions()],
      [({ updatedAt }) => updatedAt],
      ["desc"]
    );

  const runtime = createAgentRuntime({
    host: options.conversations.host,
    models: models.models,
    model: (pick) => models.choice(pick),
    // Built again before each run, so it goes on the servers, policies and switches of the moment.
    async extensions() {
      const mcp = await options.mcp.extensions();

      return [
        ...[
          trading.extension,
          research.extension,
          strategyTools.extension,
          ...((await webOn()) ? [web.extension] : []),
          ...(memoryOn() ? [memory.extension] : []),
          traces.extension,
        ].map((extension) => ({ extension })),
        ...(shellOn() ? [shell.extension] : []),
        // MCP tools wait until the agent finds them, so only the servers' names ride every request.
        mcp.search,
        mcp.tools,
        mcpScriptExtension(mcp, scripts),
        traces.delegated(tools),
      ];
    },
    tools,
    withheld,
    autoChecks: {
      ...web.autoChecks,
      ...memory.autoChecks,
      ...strategyTools.autoChecks,
      ...shell.autoChecks,
    },
    env: shell.env,
    images,
    names: () => options.config.read().agent.titleModel,
    onNamed,
    onEvent(sessionId, event) {
      traces.event(sessionId, event);
      onEvent(sessionId, event);
    },
    onReport(instanceReport) {
      if (instanceReport.source === "runtime") {
        const { kind } = instanceReport;
        const error = "error" in instanceReport ? instanceReport.error : kind;

        // A provider that fails is not the app's fault: the user is asked instead of a decisions
        // model, and the conversation shows why a request failed.
        const outcome =
          kind === "auto_approve_failed" || kind === "request_failed"
            ? "recovered"
            : "report";

        options.diagnostics[outcome](error, "agent.runtime", { report: kind });

        return;
      }

      const { report } = instanceReport;

      // A storage error closes the instance for good: only the app starting again opens it anew.
      if (report.kind === "storage_failed") {
        if (storeFailed) return;

        storeFailed = true;
        options.diagnostics.report(report.error, "agent.store");
        options.onStoreFailed();

        return;
      }

      const about = Object.entries({
        report: report.kind,
        task: "task" in report ? report.task?.kind : undefined,
        extension: "extension" in report ? report.extension : undefined,
        callback: report.kind === "host_error" ? report.callback : undefined,
      }).filter((entry): entry is [string, string] => entry[1] !== undefined);

      options.diagnostics.report(
        report.error,
        "agent.durable",
        Object.fromEntries(about)
      );
    },
  });

  // Before anything makes a session, since an import takes only an instance that holds none.
  const converted = startConversion({
    ...options.oldConversations,
    workspaces: options.workspaces,
    importConversations: (conversations) =>
      runtime.importConversations(conversations),
    onConverted: options.onActivity,
    report: (error) => options.diagnostics.report(error, "agent.convert"),
  });

  /** The conversations something may go on in: none before the app carried them on or once their store failed. */
  const underWay = async () => (resumed && !storeFailed ? allSessions() : []);

  const onChanged = (sessionId: string) =>
    options.onUpdate({ sessionId, type: AgentUpdateType.Changed });

  /** Erases the conversation, then the folder its shell commands worked in. */
  async function deleteSession(id: string) {
    await runtimeOf(id).delete(id);
    onChanged(id);
    // Deleting it may stop a run whose end the runtime never tells.
    traces.event(id, { type: "run:end", reason: "aborted" });
    await rm(workspace(id), { recursive: true, force: true });
    options.onActivity();
  }

  /**
   * Takes away the files kept for messages taken back. Their user gets them back all the same, so
   * a folder that stays is only noted; it goes with its conversation.
   */
  async function dropFiles(id: string, messages: readonly TakenBackMessage[]) {
    const paths = messages.flatMap(({ attachments }) =>
      attachments.flatMap(({ path }) => (path === undefined ? [] : [path]))
    );

    try {
      await removeKept(workspace(id), paths);
    } catch (error) {
      options.diagnostics.recovered(error, "agent.attachments", {
        conversation: id,
      });
    }
  }

  /** Sends a message with the app's context for its moment; `scheduled` names the task that sent it in the user's place. */
  async function send(
    id: string,
    text: string,
    {
      screen,
      locale,
      timeZone,
      scheduled,
      changes,
      asksEveryCall,
      attachments = [],
    }: {
      /** What the window showed as the message was written; `null` for one nobody was at the app for. */
      screen: AgentScreen | null;
      locale: string;
      timeZone: string;
      scheduled?: string;
      /** What the app saw change, for a task that ran because of it. */
      changes?: readonly Change[];
      /** Whether its run asks before every call that can ask, as a paired device's message does. */
      asksEveryCall: boolean;
      /** The files the user attached, which only a message they wrote carries. */
      attachments?: readonly File[];
    }
  ) {
    const now = new Date();

    const { mentions, skill } = await messageContext(text, {
      focus: screen?.kind === ScreenKind.Listing ? screen : null,
      watchlist: options.watchlist.list,
      holdings: async () =>
        (await options.desk.account()).positions.map(
          (position) => position.instrument
        ),
      name: async (symbol) => (await options.marketData.listing(symbol))?.name,
      find: async (code) =>
        (await options.searchListings({ query: code, market: null })).matches
          .map((match) => match.symbol)
          .filter((symbol) => symbol.symbol === code),
      commands: async () =>
        (await skills()).skills
          .filter((each) => each.offered && each.userInvocable)
          .map((each) => each.name),
    });

    const kept = await keepAttachments(
      workspace(id),
      attachments,
      now.getTime(),
      pdfs
    );

    try {
      return await runtimeOf(id).send(id, {
        text,
        context: formatContext({
          now,
          sessions: await marketSessions(options.marketDays, now),
          brokerMode: options.desk.mode,
          ...screenContext(screen, now),
          mentions,
          skill,
          locale,
          timeZone,
          decisionMode: decisionMode(),
          scheduled,
          changes,
        }),
        asksEveryCall,
        attachments: kept.attachments,
      });
    } catch (error) {
      await kept.remove();

      throw error;
    }
  }

  return {
    models,
    skills,
    instructions,

    /** Settles once the conversations from before the app ran on Motoko are sessions, or failed to be. */
    conversion: converted,

    /**
     * Carries on the runs the app's exit cut off, once the models a server the user runs listed
     * last are back, and has that server list them again meanwhile.
     */
    async resume() {
      // Where it failed nothing was carried over, so there is nothing to carry on.
      await converted.catch(noop);
      await models.restoreServerModels();
      void models.listServerModels();
      external.resume();
      void options.externalAgents.checkAll();
      await runtime.resume();
      resumed = true;
      options.onActivity();
    },

    externalAgents: options.externalAgents,

    sessions: allSessions,

    async createSession(setup: AgentSessionSetup) {
      if (pickedAgent(setup.model)) return external.create(setup);

      await converted;

      return runtime.create(setup);
    },

    deleteSession,

    /** How many conversations there are, and what they and their folders take up on disk. */
    async sessionsUsage(): Promise<ConversationsUsage> {
      const [sessions, folders] = await Promise.all([
        allSessions(),
        diskBytes(options.workspaces),
      ]);

      return {
        conversations: sessions.length,
        bytes:
          options.conversations.bytes() +
          options.externalConversations.bytes() +
          folders,
      };
    },

    /** Erases every conversation and its folder. */
    async deleteAllSessions() {
      for (const session of await allSessions()) {
        await deleteSession(session.id);
      }
    },

    /** The conversation's events after `from`, or from its start, then as they happen. */
    follow: (id: string, from: string | null, signal?: AbortSignal) =>
      runtimeOf(id).events(id, from ?? undefined, signal),

    /** How many tokens the conversation's next request holds. */
    contextTokens: (id: string) => runtimeOf(id).contextTokens(id),

    async withdraw(id: string, submissionId: string) {
      const message = await runtimeOf(id).withdraw(id, submissionId);

      if (message) await dropFiles(id, [message]);

      return message;
    },

    async abort(id: string) {
      const messages = await runtimeOf(id).abort(id);

      await dropFiles(id, messages);

      return messages;
    },

    continue: (id: string, asksEveryCall: boolean) =>
      runtimeOf(id).continue(id, asksEveryCall),

    compact: (id: string, instructions: string | null) =>
      runtimeOf(id).compact(id, instructions ?? undefined),

    approve: (
      id: string,
      toolCallId: string,
      approved: boolean,
      comment?: string
    ) => runtimeOf(id).approve(id, toolCallId, approved, comment),

    async setApprovalMode(id: string, mode: ApprovalMode) {
      await runtimeOf(id).setApprovalMode(id, mode);
      onChanged(id);
    },

    async setModel(id: string, pick: AgentModelPick) {
      if (!isExternalSession(id) && pickedAgent(pick.model)) {
        throw new Error(
          "A conversation stays on the agent it started on; start another to change it"
        );
      }

      await runtimeOf(id).setModel(id, pick);
      onChanged(id);
    },

    /** Whether the store failed, so no conversation is read or written until the app restarts. */
    storeFailed: () => storeFailed,

    /** Closes the conversations, then the scripts and MCP servers their runs used, as the app quits. */
    async close() {
      stopWatching();
      await external.close();
      await runtime.close();
      options.externalConversations.close();
      await scripts.close();
      await options.mcp.close();
    },

    send,

    /**
     * The text a message carried as a file, a text file's own or a PDF's, as its conversation's
     * folder keeps it at `path`, for the thread to preview; `null` once the folder no longer keeps it.
     */
    async attachmentText(id: string, path: string) {
      const text = await keptText(workspace(id), path);

      return text === undefined ? null : previewText(text);
    },

    /** The text `send` would read of a file, a PDF's as its worker reads it, for the composer to preview. */
    fileText: async (file: File) => previewText(await fileText(file, pdfs)),

    /** Whether a run is going in the conversation; one since deleted has none. */
    busy: async (id: string) =>
      (await underWay()).some(
        (session) => session.id === id && session.status !== "idle"
      ),

    /** The conversations with a call waiting for the user to allow it. */
    waiting: async () =>
      (await underWay()).filter(({ status }) => status === "awaiting_approval"),

    /**
     * Starts a conversation of its own for a scheduled task and sends it the task's prompt, on the
     * default model and with no listing on screen, since nobody is at the app, with what the app
     * saw change where that is why it runs. A prompt that could not be sent leaves no conversation
     * behind.
     */
    async runScheduled(
      task: ScheduledTask,
      changes: readonly Change[]
    ): Promise<AgentSession> {
      await converted;

      const session = await runtime.create(
        {
          model: null,
          thinking: null,
          approvalMode: UNATTENDED_MODE[task.approval],
        },
        { id: task.id, name: task.name },
        {
          maxToolCalls: task.maxToolCalls,
          ...(task.maxRunCost !== null && { maxRunCost: task.maxRunCost }),
        }
      );

      try {
        await send(session.id, task.prompt, {
          screen: null,
          locale: task.locale,
          timeZone: task.timeZone,
          scheduled: task.name,
          changes,
          asksEveryCall: false,
        });
      } catch (error) {
        await deleteSession(session.id);

        throw error;
      }

      return session;
    },
  };
}

export type AgentService = ReturnType<typeof createAgentService>;
