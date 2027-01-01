import { uniqBy } from "es-toolkit";

import { listingText } from "@solyx/agent/prompt";
import type { ContextListing, TurnContext } from "@solyx/agent/prompt";
import { messageTokens } from "@solyx/agent/wire";
import { AccountTab } from "@solyx/api/account-tab";
import { ScreenKind } from "@solyx/api/agent";
import type { AgentScreen } from "@solyx/api/agent";
import type { BacktestSetup } from "@solyx/api/backtests";
import { ChartIndicator } from "@solyx/api/chart-indicator";
import { ListingTab } from "@solyx/api/listing-tab";
import { OverviewTab, overviewMarket } from "@solyx/api/overview-tab";
import { ResearchScope, ResearchTab } from "@solyx/api/research-scope";
import { yearsBefore } from "@solyx/core/candles";
import { REVENUE_MIX_MARKETS } from "@solyx/core/company";
import { Market, symbolKey } from "@solyx/core/market";
import type { SymbolRef } from "@solyx/core/market";
import { setupRules } from "@solyx/core/strategy-templates";

/** An indicator the chart draws, in the words the agent's tools use for it. */
const INDICATOR_WORDS: Record<ChartIndicator, string> = {
  [ChartIndicator.MovingAverage]: "short MAs",
  [ChartIndicator.LongMovingAverage]: "long MAs",
  [ChartIndicator.Bollinger]: "Bollinger Bands",
  [ChartIndicator.Vwap]: "VWAP",
  [ChartIndicator.Macd]: "MACD",
  [ChartIndicator.Rsi]: "RSI",
  [ChartIndicator.Kd]: "KD",
  [ChartIndicator.VolumeRatio]: "volume over its average",
  [ChartIndicator.RelativeStrength]: "relative strength",
  [ChartIndicator.YearRange]: "52-week range",
  [ChartIndicator.Zones]: "support zones",
  [ChartIndicator.VolumeProfile]: "volume profile",
  [ChartIndicator.SessionLevels]: "session levels",
  [ChartIndicator.ForeignFlow]: "foreign net buying",
  [ChartIndicator.TrustFlow]: "investment trust net buying",
  [ChartIndicator.DealerFlow]: "dealer net buying",
  [ChartIndicator.Margin]: "margin balances",
  [ChartIndicator.Short]: "short balances",
  [ChartIndicator.ForeignHolding]: "foreign holding ratio",
};

/** An overview tab in the words the context uses for it. */
const TAB_WORDS: Record<OverviewTab, string> = {
  [OverviewTab.Today]: "today's moves",
  [OverviewTab.News]: "the headlines",
  [OverviewTab.Calendar]: "the dates ahead",
  [OverviewTab.Market]: "the market's sectors and flows",
};

/** An account tab in the words the context uses for it. */
const ACCOUNT_WORDS: Record<AccountTab, string> = {
  [AccountTab.Holdings]: "what it is worth and holds",
  [AccountTab.Orders]: "its working orders and fills",
  [AccountTab.Review]: "what its closed round trips made",
};

/** What the research page lists in the words the context uses for it. */
const SCOPE_WORDS: Record<ResearchScope, string> = {
  [ResearchScope.All]: "every report you keep",
  [ResearchScope.Waiting]: "the reports that wait for a revision",
  [ResearchScope.Changed]: "the reports whose view changed lately",
};

/**
 * The call of the agent's that runs what the panel ran, its years back from `now` as the day they
 * start: `backtest.rules` with its template as the rules it writes, or `strategies.backtest` for a
 * strategy the user wrote.
 */
function backtestCall(
  { symbol, interval, years, strategy, ...options }: BacktestSetup,
  now: Date
) {
  const reach = {
    symbol,
    interval,
    since: yearsBefore(symbol.market, years, now),
  };

  if ("name" in strategy) {
    return `strategies.backtest(${JSON.stringify({ strategy: strategy.name, ...reach, params: strategy.params, ...options })})`;
  }

  return `backtest.rules(${JSON.stringify({ ...reach, strategy: setupRules(strategy), ...options })})`;
}

/** A listing's page as the tab on screen shows it, since its chart and backtest are out of sight on another. */
function listingContext(
  screen: Extract<AgentScreen, { kind: typeof ScreenKind.Listing }>,
  now: Date
): Pick<TurnContext, "viewing" | "backtest"> {
  const listing = listingText(screen);

  switch (screen.tab) {
    case ListingTab.Research:
      return {
        viewing: `the research of ${listing}: your report on it, its forecasts and the report's earlier revisions, of which get_research reads the report in force and the newest forecasts`,
      };

    case ListingTab.Financials:
      return {
        viewing: `the financials of ${listing}: its filed income, balance sheets and cash flows, which a fund files none of, and its distributions`,
      };

    case ListingTab.Valuation: {
      const industry =
        screen.symbol.market === Market.TW
          ? ", and its price to earnings, price to book and dividend yield beside its industry's medians"
          : "";

      return {
        viewing: `the valuation of ${listing}: its price to earnings week by week${industry}, none of which shows for a fund`,
      };
    }

    case ListingTab.Estimates:
      return {
        viewing: `the estimates of ${listing}: what analysts expect of its results, how past ones came out against that, their ratings and their price targets, which get_estimates reads`,
      };

    case ListingTab.Company:
      return {
        viewing: `the company view of ${listing}: what the company is and who runs it${REVENUE_MIX_MARKETS.has(screen.symbol.market) ? ", what its revenue comes from" : ""}, its place in its industry and how that industry moved, which get_company reads and a fund has none of`,
      };

    case ListingTab.Chart: {
      const drawn = screen.indicators
        .map((indicator) => INDICATOR_WORDS[indicator])
        .join(", ");

      return {
        viewing: `${listing} on a ${screen.interval} chart${screen.adjusted ? "" : " of prices as traded, not adjusted for splits or what went ex"}${drawn && ` with ${drawn}`}`,
        backtest: screen.backtest && backtestCall(screen.backtest, now),
      };
    }
  }
}

/** What a message's context says of the screen it was written at. */
export function screenContext(
  screen: AgentScreen | null,
  now: Date
): Pick<TurnContext, "viewing" | "backtest"> {
  switch (screen?.kind) {
    case ScreenKind.Listing:
      return listingContext(screen, now);

    case ScreenKind.Overview: {
      const market = overviewMarket(screen.tab, screen.market);

      return {
        viewing: `the overview, ${TAB_WORDS[screen.tab]}${market ? `, kept to ${market}` : ""}`,
      };
    }

    case ScreenKind.Account:
      return {
        viewing: `the account page, ${ACCOUNT_WORDS[screen.tab]}${screen.market ? `, kept to ${screen.market}` : ""}`,
      };

    case ScreenKind.Research:
      if (screen.tab === ResearchTab.Themes) {
        return { viewing: "the research page, the themes the app watches" };
      }

      return {
        viewing: `the research page, ${SCOPE_WORDS[screen.scope]}${screen.market ? `, kept to ${screen.market}` : ""}`,
      };

    case ScreenKind.Settings:
      return {
        viewing: `the settings, ${screen.section.replaceAll("-", " ")}`,
      };
    case ScreenKind.Tasks:
      return { viewing: "the page of the scheduled tasks" };
    case ScreenKind.Strategies:
      return {
        viewing:
          screen.name === undefined
            ? "the strategies page"
            : `the page of the strategy ${screen.name}`,
      };
    default:
      return {};
  }
}

export interface MessageContextSources {
  /** The listing on screen, named as the renderer shows it. */
  focus: ContextListing | null;
  watchlist(): readonly SymbolRef[];
  /** What the account holds, asked only for a code the screen and the watchlist miss, since a live broker answers over the network. */
  holdings(): Promise<readonly SymbolRef[]>;
  /** The exchange's name for a listing, when its source knows it. */
  name(symbol: SymbolRef): Promise<string | undefined>;
  /** Listings in any market whose code is `code`, as the app's search finds them, for one the rest miss. */
  find(code: string): Promise<readonly SymbolRef[]>;
  /** The skills the user may ask for with `/name`. */
  commands(): Promise<readonly string[]>;
}

/**
 * The listings a message names with `@` and the skill its leading `/name` asks for, as far as
 * the app knows them. A token naming neither stays the user's text, and a source that fails
 * leaves out what only it knew rather than failing the message.
 */
export async function messageContext(
  text: string,
  sources: MessageContextSources
) {
  const { skill, codes } = messageTokens(text);

  const near = [
    ...(sources.focus ? [sources.focus.symbol] : []),
    ...sources.watchlist(),
  ];

  const named = (listings: readonly SymbolRef[], code: string) =>
    listings.find((listing) => listing.symbol.toUpperCase() === code);

  const held = codes.some((code) => !named(near, code))
    ? await sources.holdings().catch(() => [])
    : [];

  const known = [...near, ...held];

  const found = await Promise.all(
    codes.map(async (code) => {
      const listing = named(known, code);

      return listing ? [listing] : await sources.find(code).catch(() => []);
    })
  );

  const symbols = uniqBy(found.flat(), symbolKey);

  const focusKey = sources.focus && symbolKey(sources.focus.symbol);

  const mentions = await Promise.all(
    symbols.map(async (symbol): Promise<ContextListing> => {
      const name =
        symbolKey(symbol) === focusKey
          ? sources.focus?.name
          : await sources.name(symbol).catch(() => undefined);

      return name ? { symbol, name } : { symbol };
    })
  );

  const asked =
    skill !== undefined && (await sources.commands()).includes(skill)
      ? skill
      : undefined;

  return { mentions, skill: asked };
}
