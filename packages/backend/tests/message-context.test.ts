import { expect, test, vi } from "vite-plus/test";

import { AccountTab } from "@solyx/api/account-tab";
import { ScreenKind } from "@solyx/api/agent";
import type { AgentScreen } from "@solyx/api/agent";
import { ChartIndicator } from "@solyx/api/chart-indicator";
import { ListingTab } from "@solyx/api/listing-tab";
import { OverviewTab } from "@solyx/api/overview-tab";
import { ResearchScope, ResearchTab } from "@solyx/api/research-scope";
import { SettingsSection } from "@solyx/api/settings-section";
import { Interval } from "@solyx/core/candles";
import { Market } from "@solyx/core/market";
import type { SymbolRef } from "@solyx/core/market";
import { StrategyTemplate } from "@solyx/core/strategy-templates";

import {
  messageContext,
  screenContext,
} from "../src/modules/agent/message-context.ts";
import type { MessageContextSources } from "../src/modules/agent/message-context.ts";

const listing = (market: Market, symbol: string): SymbolRef => ({
  market,
  symbol,
});

function sources(change: Partial<MessageContextSources> = {}) {
  return {
    focus: { symbol: listing(Market.TW, "2317"), name: "鴻海" },
    watchlist: () => [listing(Market.TW, "2330"), listing(Market.US, "NVDA")],
    holdings: vi.fn(async () => [listing(Market.TW, "2454")]),
    name: vi.fn(async (symbol: SymbolRef) =>
      symbol.symbol === "2330" ? "台積電" : undefined
    ),
    commands: vi.fn(async () => ["deep-analysis"]),
    find: vi.fn(async (code: string) =>
      code === "AAPL" ? [listing(Market.US, "AAPL")] : []
    ),
    ...change,
  } satisfies MessageContextSources;
}

test("codes resolve against the screen and the watchlist without reading the account", async () => {
  const from = sources();

  expect(
    await messageContext("/deep-analysis @2317 和 @2330、@nvda", from)
  ).toEqual({
    mentions: [
      { symbol: listing(Market.TW, "2317"), name: "鴻海" },
      { symbol: listing(Market.TW, "2330"), name: "台積電" },
      { symbol: listing(Market.US, "NVDA") },
    ],
    skill: "deep-analysis",
  });
  expect(from.holdings).not.toHaveBeenCalled();
  expect(from.name).not.toHaveBeenCalledWith(listing(Market.TW, "2317"));
});

test("a code the screen, the watchlist and the account miss is found by the app's search, in any market", async () => {
  const from = sources();

  expect(await messageContext("看 @aapl 跟 @2330", from)).toEqual({
    mentions: [
      { symbol: listing(Market.US, "AAPL") },
      { symbol: listing(Market.TW, "2330"), name: "台積電" },
    ],
    skill: undefined,
  });
  expect(from.find).toHaveBeenCalledExactlyOnceWith("AAPL");
});

test("a code only the account holds is read from it, and one nobody knows stays text", async () => {
  const from = sources();

  expect(await messageContext("@2454 跟 @9999", from)).toEqual({
    mentions: [{ symbol: listing(Market.TW, "2454") }],
    skill: undefined,
  });
  expect(from.holdings).toHaveBeenCalledOnce();
  expect(from.commands).not.toHaveBeenCalled();
});

test("a skill the user may not ask for is not named, and failing sources leave out only what they knew", async () => {
  expect(
    await messageContext(
      "/taiwan-market @2454 @2330",
      sources({
        holdings: () => Promise.reject(new Error("broker offline")),
        name: () => Promise.reject(new Error("no source")),
      })
    )
  ).toEqual({
    mentions: [{ symbol: listing(Market.TW, "2330") }],
    skill: undefined,
  });
});

// 10:00 in Taipei on 2026-10-26.
const NOW = new Date("2026-10-26T02:00:00Z");

test("the screen reaches the context in words: a listing's chart, or a page of the app", () => {
  const viewing = (screen: AgentScreen | null) =>
    screenContext(screen, NOW).viewing;

  const chart = {
    kind: ScreenKind.Listing,
    symbol: listing(Market.TW, "2317"),
    name: "鴻海",
    tab: ListingTab.Chart,
  };

  expect(
    viewing({
      ...chart,
      interval: Interval.FiveMinutes,
      indicators: [ChartIndicator.MovingAverage, ChartIndicator.ForeignFlow],
      adjusted: true,
    })
  ).toBe("TW 2317 (鴻海) on a 5m chart with short MAs, foreign net buying");
  const daily = { ...chart, interval: Interval.OneDay, indicators: [] };

  expect(viewing({ ...daily, adjusted: true })).toBe(
    "TW 2317 (鴻海) on a 1d chart"
  );
  expect(viewing({ ...daily, adjusted: false })).toBe(
    "TW 2317 (鴻海) on a 1d chart of prices as traded, not adjusted for splits or what went ex"
  );
  // The chart is on screen on its own tab alone.
  expect(
    viewing({ ...daily, tab: ListingTab.Financials, adjusted: true })
  ).toBe(
    "the financials of TW 2317 (鴻海): its filed income, balance sheets and cash flows, which a fund files none of, and its distributions"
  );
  expect(
    viewing({ ...daily, tab: ListingTab.Research, adjusted: true })
  ).toContain("the research of TW 2317 (鴻海): your report on it");
  expect(
    viewing({
      ...daily,
      symbol: listing(Market.US, "AAPL"),
      name: "Apple",
      tab: ListingTab.Estimates,
      adjusted: true,
    })
  ).toContain("the estimates of US AAPL (Apple): what analysts expect");
  expect(viewing({ ...daily, tab: ListingTab.Company, adjusted: true })).toBe(
    "the company view of TW 2317 (鴻海): what the company is and who runs it, its place in its industry and how that industry moved, which get_company reads and a fund has none of"
  );
  expect(
    viewing({ ...daily, tab: ListingTab.Valuation, adjusted: false })
  ).toBe(
    "the valuation of TW 2317 (鴻海): its price to earnings week by week, and its price to earnings, price to book and dividend yield beside its industry's medians, none of which shows for a fund"
  );
  expect(
    viewing({
      ...daily,
      symbol: listing(Market.US, "AAPL"),
      name: "Apple",
      tab: ListingTab.Valuation,
      adjusted: true,
    })
  ).toBe(
    "the valuation of US AAPL (Apple): its price to earnings week by week, none of which shows for a fund"
  );
  expect(viewing({ kind: ScreenKind.Overview, tab: OverviewTab.News })).toBe(
    "the overview, the headlines"
  );
  expect(
    viewing({
      kind: ScreenKind.Overview,
      tab: OverviewTab.News,
      market: Market.US,
    })
  ).toBe("the overview, the headlines, kept to US");
  // The market tab keeps to Taiwan while the address names no market.
  expect(viewing({ kind: ScreenKind.Overview, tab: OverviewTab.Market })).toBe(
    "the overview, the market's sectors and flows, kept to TW"
  );
  expect(
    viewing({ kind: ScreenKind.Settings, section: SettingsSection.MarketData })
  ).toBe("the settings, market data");
  expect(
    viewing({
      kind: ScreenKind.Research,
      tab: ResearchTab.Reports,
      scope: ResearchScope.Waiting,
      market: Market.US,
    })
  ).toBe("the research page, the reports that wait for a revision, kept to US");
  expect(viewing({ kind: ScreenKind.Account, tab: AccountTab.Review })).toBe(
    "the account page, what its closed round trips made"
  );
  expect(viewing({ kind: ScreenKind.Strategies })).toBe("the strategies page");
  expect(viewing({ kind: ScreenKind.Strategies, name: "close-mean" })).toBe(
    "the page of the strategy close-mean"
  );
  expect(viewing(null)).toBeUndefined();
});

test("the backtest the panel shows reaches the context as the call that runs it", () => {
  const { backtest } = screenContext(
    {
      kind: ScreenKind.Listing,
      symbol: listing(Market.TW, "2330"),
      tab: ListingTab.Chart,
      interval: Interval.OneDay,
      indicators: [],
      adjusted: true,
      backtest: {
        symbol: listing(Market.TW, "2330"),
        interval: Interval.OneDay,
        years: 5,
        strategy: {
          template: StrategyTemplate.MovingAverageCross,
          params: { fast: 5, slow: 20 },
          stopLoss: 0.08,
        },
        split: 0.75,
        capital: 1_000_000,
      },
    },
    NOW
  );

  expect(backtest).toBe(
    `backtest.rules(${JSON.stringify({
      symbol: listing(Market.TW, "2330"),
      interval: Interval.OneDay,
      since: "2021-10-26",
      strategy: {
        entry: { crossesAbove: [{ sma: 5 }, { sma: 20 }] },
        exit: { crossesBelow: [{ sma: 5 }, { sma: 20 }] },
        stopLoss: 0.08,
      },
      split: 0.75,
      capital: 1_000_000,
    })})`
  );
});

test("a strategy the user wrote reaches the context as the agent's call for it", () => {
  const { backtest } = screenContext(
    {
      kind: ScreenKind.Listing,
      symbol: listing(Market.TW, "2330"),
      tab: ListingTab.Chart,
      interval: Interval.OneDay,
      indicators: [],
      adjusted: true,
      backtest: {
        symbol: listing(Market.TW, "2330"),
        interval: Interval.OneDay,
        years: 5,
        strategy: { name: "atr-breakout", params: { period: 20 } },
        split: 0.75,
      },
    },
    NOW
  );

  expect(backtest).toBe(
    `strategies.backtest(${JSON.stringify({
      strategy: "atr-breakout",
      symbol: listing(Market.TW, "2330"),
      interval: Interval.OneDay,
      since: "2021-10-26",
      params: { period: 20 },
      split: 0.75,
    })})`
  );
});
