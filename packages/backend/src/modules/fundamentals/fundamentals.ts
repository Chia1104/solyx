import { HISTORY_YEARS } from "@solyx/core/candles";
import { peerStanding } from "@solyx/core/fundamentals";
import type {
  ExchangeListsProvider,
  FundReportsProvider,
  Fundamentals,
  FundamentalsProvider,
} from "@solyx/core/fundamentals";
import { Market, exchangeDate, symbolKey } from "@solyx/core/market";
import type { SymbolRef } from "@solyx/core/market";
import { sectorMovers } from "@solyx/core/sectors";
import { HOUR_MS } from "@solyx/utils/date";
import { freshFor, keepFresh } from "@solyx/utils/fresh";
import type { AnswerStores } from "@solyx/utils/fresh";

import { twIndustry } from "./tw-industry.ts";

// Five years of quarters, so a multiple three years back still has four quarters behind it.
const STATEMENT_YEARS = 5;

// Three years of balance sheets and cash flows, so each recent quarter has the three before it and the same one a year back.
const SHEET_YEARS = 3;

const REVENUE_MONTHS = 36;

// As far back as a backtest reads daily bars, so each session it holds through has its cash.
const DISTRIBUTION_YEARS = HISTORY_YEARS;

// A quarter or a month is published once, so a listing is asked about twice a day at most.
const FRESH_MS = 12 * HOUR_MS;

// One read answers for every listing, so a list an exchange draws up each day is read once an hour at most.
const DAILY_LIST_FRESH_MS = HOUR_MS;

export interface FundamentalsOptions {
  /** One per market at most; the first that covers a listing's market answers for it. */
  providers: readonly FundamentalsProvider[];
  /** The sources of the exchanges' own lists, one per market at most. */
  exchanges: readonly ExchangeListsProvider[];
  /** The sources of what listed funds report of themselves, one per market at most. */
  fundReports: readonly FundReportsProvider[];
  /** Where each listing's answers, and each market's lists, are kept between runs. */
  answers: AnswerStores;
  /** @default () => new Date() */
  now?: () => Date;
}

interface Ask {
  symbol: SymbolRef;
  provider: FundamentalsProvider;
}

/** A source that answers for a whole market at once. */
interface MarketSource {
  readonly id: string;
  readonly markets: readonly Market[];
}

interface ListAsk<Source> {
  market: Market;
  provider: Source;
}

/**
 * Every market's fundamentals from the provider that covers it, each listing's answer kept on its
 * own, and what the market's exchanges list and its funds report, each list kept whole.
 */
export function createFundamentals({
  providers,
  exchanges,
  fundReports,
  answers,
  now = () => new Date(),
}: FundamentalsOptions): Fundamentals {
  const covering = (market: Market) =>
    providers.find(({ markets }) => markets.includes(market));

  /** A market's list from the one of `sources` that covers it, kept whole under `scope`, and the rows of it that are a listing's. */
  function listed<Source extends MarketSource, Row extends { symbol: string }>(
    scope: string,
    sources: readonly Source[],
    ask: (provider: Source, market: Market) => Promise<Row[]>,
    freshMs: number
  ) {
    const read = keepFresh<ListAsk<Source>, Row[]>({
      store: answers(`fundamentals:${scope}`),
      id: ({ provider, market }) => `${provider.id}:${market}`,
      ask: ({ provider, market }) => ask(provider, market),
      fresh: freshFor(freshMs),
      // The exchanges' CDN can answer a list in another format, such as CSV, for hours, so a
      // list that fails to read again stands as last read.
      keepOnFailure: true,
      now,
    });

    /** A market's whole list; none for a market no source lists. */
    const all = (market: Market): Promise<Row[]> => {
      const provider = sources.find(({ markets }) => markets.includes(market));

      return provider ? read({ market, provider }) : Promise.resolve([]);
    };

    return {
      all,
      of: async ({ market, symbol }: SymbolRef) =>
        (await all(market)).flatMap(({ symbol: code, ...row }) =>
          code === symbol ? [row] : []
        ),
    };
  }

  const funds = listed(
    "funds",
    exchanges,
    (provider, market) => provider.getFunds(market),
    FRESH_MS
  );

  const multiples = listed(
    "multiples",
    exchanges,
    (provider, market) => provider.getMultiples(market),
    DAILY_LIST_FRESH_MS
  );

  const netAssetValues = listed(
    "net-asset-values",
    fundReports,
    (provider, market) => provider.getNetAssetValues(market),
    DAILY_LIST_FRESH_MS
  );

  const fundCosts = listed(
    "fund-costs",
    fundReports,
    (provider, market) => provider.getCosts(market),
    FRESH_MS
  );

  const companies = listed(
    "companies",
    exchanges,
    (provider, market) => provider.getCompanies(market),
    FRESH_MS
  );

  const priceLimits = listed(
    "price-limits",
    exchanges,
    (provider, market) => provider.getPriceLimits(market),
    DAILY_LIST_FRESH_MS
  );

  const governance = listed(
    "governance",
    exchanges,
    (provider, market) => provider.getGovernance(market),
    FRESH_MS
  );

  const sectorCloses = listed(
    "sector-closes",
    exchanges,
    (provider, market) => provider.getSectorCloses(market),
    DAILY_LIST_FRESH_MS
  );

  const profiles = listed(
    "company-profiles",
    exchanges,
    (provider, market) => provider.getProfiles(market),
    FRESH_MS
  );

  const monthlyRevenues = listed(
    "company-months",
    exchanges,
    (provider, market) => provider.getMonthlyRevenues(market),
    FRESH_MS
  );

  const otherCloses = listed(
    "other-closes",
    exchanges,
    (provider, market) => provider.getOtherCloses(market),
    DAILY_LIST_FRESH_MS
  );

  const listingNames = listed(
    "listing-names",
    exchanges,
    (provider, market) => provider.getListingNames(market),
    DAILY_LIST_FRESH_MS
  );

  /** `ask`'s answer per listing, kept under `scope`. */
  function fresh<Answer>(
    scope: string,
    ask: (
      provider: FundamentalsProvider,
      symbol: SymbolRef,
      today: Temporal.PlainDate
    ) => Promise<Answer[]>
  ) {
    const read = keepFresh<Ask, Answer[]>({
      store: answers(`fundamentals:${scope}`),
      id: ({ provider, symbol }) => `${provider.id}:${symbolKey(symbol)}`,
      ask: ({ provider, symbol }) =>
        ask(
          provider,
          symbol,
          Temporal.PlainDate.from(exchangeDate(symbol.market, now()))
        ),
      fresh: freshFor(FRESH_MS),
      now,
    });

    return (symbol: SymbolRef): Promise<Answer[]> => {
      const provider = covering(symbol.market);

      return provider ? read({ provider, symbol }) : Promise.resolve([]);
    };
  }

  /** `ask`'s one answer per listing, kept as a list of one at most, as the filings are kept. */
  function freshOne<Answer>(
    scope: string,
    ask: (
      provider: FundamentalsProvider,
      symbol: SymbolRef
    ) => Promise<Answer | null>
  ) {
    const read = fresh(scope, async (provider, symbol) => {
      const answered = await ask(provider, symbol);

      return answered === null ? [] : [answered];
    });

    return async (symbol: SymbolRef): Promise<Answer | null> =>
      (await read(symbol)).at(0) ?? null;
  }

  const providedProfile = freshOne("profile", (provider, symbol) =>
    provider.getProfile(symbol)
  );

  const providedIndustry = freshOne("industry", (provider, symbol) =>
    provider.getIndustry(symbol)
  );

  return {
    source: (market) => covering(market)?.id,

    statements: fresh("statements", (provider, symbol, today) =>
      provider.getStatements(
        symbol,
        today.subtract({ years: STATEMENT_YEARS }).toString()
      )
    ),

    balanceSheets: fresh("balance-sheets", (provider, symbol, today) =>
      provider.getBalanceSheets(
        symbol,
        today.subtract({ years: SHEET_YEARS }).toString()
      )
    ),

    cashFlows: fresh("cash-flows", (provider, symbol, today) =>
      provider.getCashFlows(
        symbol,
        today.subtract({ years: SHEET_YEARS }).toString()
      )
    ),

    monthlyRevenue: fresh("monthly-revenue", (provider, symbol, today) =>
      provider.getMonthlyRevenue(
        symbol,
        today.toPlainYearMonth().subtract({ months: REVENUE_MONTHS }).toString()
      )
    ),

    expectedReleases: fresh("expected-releases", (provider, symbol) =>
      provider.getExpectedReleases(symbol)
    ),

    estimates: freshOne("estimates", (provider, symbol) =>
      provider.getEstimates(symbol)
    ),

    analystOpinion: freshOne("analyst-opinion", (provider, symbol) =>
      provider.getAnalystOpinion(symbol)
    ),

    profile: async (symbol) =>
      (await profiles.of(symbol)).at(0) ?? providedProfile(symbol),

    revenueMix: freshOne("revenue-mix", (provider, symbol) =>
      provider.getRevenueMix(symbol)
    ),

    async industry(symbol) {
      const { market } = symbol;
      const listed = await companies.all(market);

      if (listed.length === 0) return providedIndustry(symbol);

      const [names, indexed, others, worked, months] = await Promise.all([
        listingNames.all(market),
        sectorCloses.all(market),
        otherCloses.all(market),
        multiples.all(market),
        monthlyRevenues.all(market),
      ]);

      return twIndustry(symbol.symbol, {
        companies: listed,
        names,
        closes: [...indexed, ...others],
        multiples: worked,
        months,
      });
    },

    dividends: fresh("dividends", (provider, symbol, today) =>
      provider.getDividends(
        symbol,
        today.subtract({ years: DISTRIBUTION_YEARS }).toString()
      )
    ),

    splits: fresh("splits", (provider, symbol, today) =>
      provider.getSplits(
        symbol,
        today.subtract({ years: DISTRIBUTION_YEARS }).toString()
      )
    ),

    restrictions: listed(
      "restrictions",
      exchanges,
      (provider, market) => provider.getRestrictions(market),
      DAILY_LIST_FRESH_MS
    ).of,

    fund: async (symbol) => (await funds.of(symbol)).at(0) ?? null,

    netAssetValue: async (symbol) =>
      (await netAssetValues.of(symbol)).at(0) ?? null,

    fundCosts: async (symbol) => (await fundCosts.of(symbol)).at(0) ?? null,

    multiples: async (symbol) => (await multiples.of(symbol)).at(0) ?? null,

    async peers({ market, symbol }) {
      const [classed, worked] = await Promise.all([
        companies.all(market),
        multiples.all(market),
      ]);

      const own = classed.find((each) => each.symbol === symbol);
      const ownMultiples = worked.find((each) => each.symbol === symbol);

      if (!own || !ownMultiples) return null;

      const others = new Set(
        classed
          .filter(
            (each) =>
              each.industry.code === own.industry.code && each.symbol !== symbol
          )
          .map((each) => each.symbol)
      );

      return {
        industry: own.industry,
        listings: others.size + 1,
        asOf: ownMultiples.asOf,
        ...peerStanding(
          ownMultiples,
          worked.filter((each) => others.has(each.symbol))
        ),
      };
    },

    exNotices: listed(
      "ex-notices",
      exchanges,
      (provider, market) => provider.getExNotices(market),
      DAILY_LIST_FRESH_MS
    ).of,

    meetings: listed(
      "meetings",
      exchanges,
      (provider, market) => provider.getMeetings(market),
      FRESH_MS
    ).of,

    company: async (symbol) => (await companies.of(symbol)).at(0) ?? null,

    governance: governance.of,

    async sectorMovers(sector) {
      const [listed, closes] = await Promise.all([
        companies.all(Market.TW),
        sectorCloses.all(Market.TW),
      ]);

      return sectorMovers(sector, listed, closes);
    },

    priceLimits: async (symbol) => (await priceLimits.of(symbol)).at(0) ?? null,

    listingNames: listingNames.all,
  };
}
