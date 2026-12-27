import {
  Interval,
  isCalendarInterval,
  lookbackRange,
  olderRange,
  periodStart,
  resampleDaily,
} from "@solyx/core/candles";
import type { Candle } from "@solyx/core/candles";
import { Market, symbolKey } from "@solyx/core/market";
import type { SymbolRef } from "@solyx/core/market";
import type { Listing, MarketDataProvider } from "@solyx/core/market-data";
import { sessionQuote } from "@solyx/core/quote";
import type { SessionQuote } from "@solyx/core/quote";
import { SECTOR_INDICES } from "@solyx/core/sectors";
import type { SectorQuote, SessionClose } from "@solyx/core/sectors";
import { Session, getSession } from "@solyx/core/session";
import { DAY_MS, MINUTE_MS } from "@solyx/utils/date";
import { freshFor, keepFresh } from "@solyx/utils/fresh";
import type { AnswerStores } from "@solyx/utils/fresh";

import type { Diagnostics } from "../telemetry/diagnostics.ts";

import type { ListingEntry } from "./listing-search.ts";
import { createLiveCandles } from "./live-candles.ts";
import { createLiveDepth } from "./live-depth.ts";
import { createLiveStream } from "./live-stream.ts";
import type { MarketDataSources } from "./market-data-sources.ts";
import type { MarketDays } from "./trading-calendar.ts";

/** The sectors cost a request per index, so the overview's map and the agent share a read this long. */
const SECTORS_FRESH_MS = MINUTE_MS;

interface MarketDataOptions {
  sources: MarketDataSources;
  /** The days each market trades, which tell a session's hours and when a book is read again. */
  marketDays: MarketDays;
  /** Where the sectors' answer is kept between reads. */
  answers: AnswerStores;
  diagnostics: Pick<Diagnostics, "recovered">;
  /** Where some market's bars come from changed: charts load again and watch afresh. */
  onSourcesChanged: () => void;
  /** @default () => new Date() */
  now?: () => Date;
}

/**
 * Every market's bars, names, live bars and depth, from the sources the user's settings pick; weekly and
 * monthly bars are merged here from daily ones, for history and the live bar alike. Reopens the
 * live stream whenever the sources say it changed, and tells windows so.
 */
export function createMarketData({
  sources,
  marketDays,
  answers,
  diagnostics,
  onSourcesChanged,
  now = () => new Date(),
}: MarketDataOptions) {
  const listings = new Map<string, Listing>();
  const stream = createLiveStream(() => sources.openStream());

  const live = createLiveCandles({
    stream,
    async dailyCandles(request) {
      const provider = await sources.provider(request.symbol.market);

      return provider ? provider.getCandles(request) : [];
    },
    now,
  });

  const depth = createLiveDepth({
    stream,
    async read(symbol) {
      const provider = await sources.provider(symbol.market);

      return provider ? provider.getDepth(symbol) : null;
    },
    trading: async (market) =>
      getSession(market, now(), await marketDays(market)) === Session.Regular,
    diagnostics,
  });

  // Kept per market and per the provider that read them, so another source reads its own.
  const sectorQuotes = keepFresh<
    { provider: MarketDataProvider; market: Market },
    SectorQuote[]
  >({
    store: answers("market:sectors"),
    id: ({ provider, market }) => `${market}:${provider.id}`,
    ask: ({ provider, market }) =>
      Promise.all(
        SECTOR_INDICES[market].map(async (index) => ({
          ...index,
          quote: await provider.getQuote({ market, symbol: index.symbol }),
        }))
      ),
    fresh: freshFor(SECTORS_FRESH_MS),
    now,
  });

  // Longbridge adds and drops listings as they list and delist, which a day's list keeps up with.
  const usListings = keepFresh<"longbridge", ListingEntry[]>({
    store: answers("market:us-listings"),
    id: (source) => source,
    ask: () => sources.usListings(),
    fresh: freshFor(DAY_MS),
    now,
  });

  async function providerOf(market: Market) {
    const provider = await sources.provider(market);

    if (!provider) {
      throw new Error(
        market === Market.US
          ? "No market data for US: the user has not signed in to Longbridge in Settings → Market data"
          : `No market data for ${market}: its source's settings are incomplete in Settings → Market data`
      );
    }

    return provider;
  }

  sources.onStreamChange(() => {
    // Windows watch again once told, and their watches wait for the stream this restart opens.
    stream
      .restart()
      .catch((error) => diagnostics.recovered(error, "market.stream.restart"));
    onSourcesChanged();
  });

  async function read(
    symbol: SymbolRef,
    interval: Interval,
    { from, to }: { from: string; to: string }
  ): Promise<Candle[]> {
    const provider = await providerOf(symbol.market);

    if (!isCalendarInterval(interval)) {
      return provider.getCandles({ symbol, interval, from, to });
    }

    // Whole periods of daily bars, the ones the live bar of the current period starts from.
    const daily = await provider.getCandles({
      symbol,
      interval: Interval.OneDay,
      from: periodStart(from, interval),
      to,
    });

    return resampleDaily(daily, interval, symbol.market);
  }

  /** Kept for the session once found, since news groups a listing's stories by its names on every read. */
  async function listing(symbol: SymbolRef): Promise<Listing | null> {
    const known = listings.get(symbolKey(symbol));

    if (known) return known;

    const provider = await sources.provider(symbol.market);
    const found = provider ? await provider.getListing(symbol) : null;

    if (found) listings.set(symbolKey(symbol), found);

    return found;
  }

  return {
    candles: (symbol: SymbolRef, interval: Interval) =>
      read(symbol, interval, lookbackRange(symbol.market, interval, now())),

    /**
     * Bars from `since` (`YYYY-MM-DD` on the exchange's calendar) on, where that reaches further
     * back than the lookback; the candle cache keeps what a source was asked for once.
     */
    candlesSince(symbol: SymbolRef, interval: Interval, since: string) {
      const { from, to } = lookbackRange(symbol.market, interval, now());

      return read(symbol, interval, { from: since < from ? since : from, to });
    },

    /** Bars from `from` through `to` (`YYYY-MM-DD` on the exchange's calendar), whatever the lookback. */
    candlesBetween: (
      symbol: SymbolRef,
      interval: Interval,
      from: string,
      to: string
    ) => read(symbol, interval, { from, to }),

    /** The page of history before the bar opening at `before`; empty once the source has nothing older. */
    olderCandles: (symbol: SymbolRef, interval: Interval, before: number) =>
      read(symbol, interval, olderRange(symbol.market, interval, before)),

    /**
     * Reads the five-minute bars a chart of that interval reads, so both share one cached series
     * and neither trims the other's window; only today's session costs a request.
     */
    async quote(symbol: SymbolRef): Promise<SessionQuote | null> {
      const provider = await sources.provider(symbol.market);

      if (!provider) return null;

      const interval = Interval.FiveMinutes;
      const { from, to } = lookbackRange(symbol.market, interval, now());

      const [candles, trades] = await Promise.all([
        provider.getCandles({ symbol, interval, from, to }),
        marketDays(symbol.market),
      ]);

      return sessionQuote(symbol.market, candles, trades);
    },

    /** Every sector index's or fund's session so far in `market`; `null` when no source covers it. */
    async sectors(market: Market): Promise<SectorQuote[] | null> {
      const provider = await sources.provider(market);

      return provider ? sectorQuotes({ provider, market }) : null;
    },

    /** Each of `symbols`' newest session so far, by its symbol, one with none left out; none while no source covers `market`. A source that quotes one listing a request costs one each. */
    async sessions(
      market: Market,
      symbols: readonly string[]
    ): Promise<Map<string, SessionClose>> {
      const provider = await sources.provider(market);

      if (!provider) return new Map();

      const quotes = await Promise.all(
        symbols.map(async (symbol) => ({
          symbol,
          quote: await provider.getQuote({ market, symbol }),
        }))
      );

      return new Map(
        quotes.flatMap(({ symbol, quote }): [string, SessionClose][] =>
          quote
            ? [
                [
                  symbol,
                  {
                    date: quote.date,
                    close: quote.last,
                    change: quote.last - quote.reference,
                  },
                ],
              ]
            : []
        )
      );
    },

    /** The id of the source covering `market`; `null` while none does. */
    sourceId: async (market: Market) =>
      (await sources.provider(market))?.id ?? null,

    /**
     * Every listing of `market` its source lists, with its names, for search; none where the
     * source lists none, as Taiwan's do, or while it is signed out.
     */
    async listingDirectory(market: Market): Promise<ListingEntry[]> {
      if (market !== Market.US || !(await sources.provider(market))) return [];

      return usListings("longbridge");
    },

    listing,

    /** Whether the market's source lists `symbol`; `null` while none covers the market. */
    async lists(symbol: SymbolRef): Promise<boolean | null> {
      if (!(await sources.provider(symbol.market))) return null;

      return (await listing(symbol)) !== null;
    },

    /** Today's bars of `symbol` in `interval` as a live stream pushes them, as `follow` tells. */
    liveCandles: (
      symbol: SymbolRef,
      interval: Interval,
      signal?: AbortSignal
    ) => live.follow(symbol, interval, signal),

    /** `symbol`'s depth as it changes, as `follow` tells. */
    depth: (symbol: SymbolRef, signal?: AbortSignal) =>
      depth.follow(symbol, signal),

    status: () => sources.status(),

    signInFubon: () => sources.signInFubon(),
  };
}

export type MarketDataModule = ReturnType<typeof createMarketData>;
