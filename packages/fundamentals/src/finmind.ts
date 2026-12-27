import { groupBy, memoize, sumBy } from "es-toolkit";
import ky from "ky";
import * as z from "zod";

import {
  Investor,
  emptyListingFlows,
  emptyMarketFlows,
} from "@solyx/core/flows";
import type {
  FlowsProvider,
  FuturesPosition,
  InvestorTrades,
  MarketMargin,
} from "@solyx/core/flows";
import { parValueOn } from "@solyx/core/fundamentals";
import type {
  BalanceSheet,
  CashFlow,
  Dividend,
  FundamentalsProvider,
  MonthlyRevenue,
  QuarterStatement,
  Split,
} from "@solyx/core/fundamentals";
import { Market } from "@solyx/core/market";
import type { SymbolRef } from "@solyx/core/market";
import type { TotalReturnProvider } from "@solyx/core/market-data";
import { TW_BOARD_LOT, twFilingDeadline } from "@solyx/core/rules/tw";
import type { TradingCalendarProvider } from "@solyx/core/session";
import { HOUR_MS } from "@solyx/utils/date";
import { failuresOf, withinBudget } from "@solyx/utils/http";
import { createRateLimiter } from "@solyx/utils/rate-limit";
import { readRows } from "@solyx/utils/rows";

const FINMIND_API_URL = "https://api.finmindtrade.com/api/v4/";

// What FinMind allows an hour without a token, whatever the plan.
const ANONYMOUS_REQUESTS = 300;

export const FinMindPlan = {
  Free: "free",
  Backer: "backer",
  Sponsor: "sponsor",
  SponsorPro: "sponsor-pro",
} as const;

export type FinMindPlan = (typeof FinMindPlan)[keyof typeof FinMindPlan];

export const finMindPlanSchema = z.enum(FinMindPlan);

/** What a FinMind plan allows its token. */
export interface FinMindPlanLimits {
  id: FinMindPlan;
  requestsPerHour: number;
}

/** FinMind's published limits. */
export const FINMIND_PLANS = {
  [FinMindPlan.Free]: { id: FinMindPlan.Free, requestsPerHour: 600 },
  [FinMindPlan.Backer]: { id: FinMindPlan.Backer, requestsPerHour: 1600 },
  [FinMindPlan.Sponsor]: { id: FinMindPlan.Sponsor, requestsPerHour: 6000 },
  [FinMindPlan.SponsorPro]: {
    id: FinMindPlan.SponsorPro,
    requestsPerHour: 20_000,
  },
} satisfies { [Plan in FinMindPlan]: FinMindPlanLimits & { id: Plan } };

const responseSchema = z.object({ data: z.array(z.unknown()) });

// One line of a statement: the quarter's last day, the line's name and its figure for that quarter alone.
const statementRowSchema = z.object({
  date: z.iso.date(),
  type: z.string(),
  value: z.number(),
});

// FinMind dates a month's revenue by when it was announced, so the month is read from its own fields.
const revenueRowSchema = z.object({
  revenue: z.number(),
  revenue_year: z.number().int(),
  revenue_month: z.number().int().min(1).max(12),
});

// FinMind leaves a day that is not set, or does not apply, empty.
const dayOrUnsetSchema = z.union([
  z.iso.date(),
  z.literal("").transform(() => null),
]);

// One distribution, its amounts per share, cash and stock each from earnings and from surplus.
const dividendRowSchema = z.object({
  date: z.iso.date(),
  year: z.string(),
  // Unset for a fund's distribution, which no announcement of the exchange's carries.
  AnnouncementDate: dayOrUnsetSchema,
  CashEarningsDistribution: z.number(),
  CashStatutorySurplus: z.number(),
  StockEarningsDistribution: z.number(),
  StockStatutorySurplus: z.number(),
  CashExDividendTradingDate: dayOrUnsetSchema,
  CashDividendPaymentDate: dayOrUnsetSchema,
  StockExDividendTradingDate: dayOrUnsetSchema,
});

// A change of par value, a split or a reverse split, by the close before it and the price it opens from.
const splitRowSchema = z.object({
  date: z.iso.date(),
  before_price: z.number().positive(),
  after_price: z.number().positive(),
});

// A capital reduction, by the close before it, the price its shares count from after it, and why.
const reductionRowSchema = z.object({
  date: z.iso.date(),
  ClosingPriceonTheLastTradingDay: z.number().positive(),
  PostReductionReferencePrice: z.number().positive(),
  ReasonforCapitalReduction: z.string(),
});

// FinMind gives a reason in Chinese or in English, as each exchange does.
const COVERS_LOSSES = /彌補虧損|making up losses/i;

const PAYS_BACK = /現金減資|退還股款|cash refund/i;

const tradingDateRowSchema = z.object({ date: z.iso.date() });

// The Taiwan Stock Exchange's capitalization-weighted index with what its members paid out reinvested.
const TOTAL_RETURN_INDEX = "TAIEX";

const totalReturnRowSchema = z.object({
  date: z.iso.date(),
  price: z.number().positive(),
});

// One group's buying and selling in a session: of a listing in shares, or of the whole market in New Taiwan dollars.
const tradesRowSchema = z.object({
  date: z.iso.date(),
  name: z.string(),
  buy: z.number(),
  sell: z.number(),
});

const listingTradesRowSchema = tradesRowSchema.extend({ stock_id: z.string() });

// A listing's margin and short balances at the close, in board lots.
const marginRowSchema = z.object({
  stock_id: z.string(),
  date: z.iso.date(),
  MarginPurchaseTodayBalance: z.number(),
  MarginPurchaseLimit: z.number(),
  ShortSaleTodayBalance: z.number(),
});

// Foreign investors' holding and its limit, in percent of the shares issued.
const shareholdingRowSchema = z.object({
  stock_id: z.string(),
  date: z.iso.date(),
  ForeignInvestmentSharesRatio: z.number(),
  ForeignInvestmentUpperLimitRatio: z.number(),
});

// One of the market's balances at the close: `MarginPurchase` and `ShortSale` in board lots, `MarginPurchaseMoney` in New Taiwan dollars.
const marketMarginRowSchema = z.object({
  date: z.iso.date(),
  name: z.string(),
  TodayBalance: z.number(),
});

const futuresRowSchema = z.object({
  date: z.iso.date(),
  institutional_investors: z.string(),
  long_open_interest_balance_volume: z.number(),
  short_open_interest_balance_volume: z.number(),
});

const failureSchema = z.object({ msg: z.string() }).transform(({ msg }) => msg);

// FinMind's names for the groups trading on the exchange; a foreign group's dealers count with it, and `total` is left out.
const EXCHANGE_INVESTORS = new Map<string, Investor>([
  ["Foreign_Investor", Investor.Foreign],
  ["Foreign_Dealer_Self", Investor.Foreign],
  ["Investment_Trust", Investor.InvestmentTrust],
  ["Dealer_self", Investor.Dealer],
  ["Dealer_Hedging", Investor.DealerHedging],
]);

// The futures exchange's names for the groups, which it does not split by hedging.
const FUTURES_INVESTORS = new Map<string, Investor>([
  ["外資", Investor.Foreign],
  ["投信", Investor.InvestmentTrust],
  ["自營商", Investor.Dealer],
]);

// TAIEX futures.
const INDEX_FUTURE = "TX";

const byDate = <Row extends { date: string }>(a: Row, b: Row) =>
  a.date.localeCompare(b.date);

/** Each group's trades per session, oldest first, the rows FinMind splits a group into added up. */
function investorTrades(
  rows: readonly z.infer<typeof tradesRowSchema>[]
): InvestorTrades[] {
  const named = rows.flatMap((row): InvestorTrades[] => {
    const investor = EXCHANGE_INVESTORS.get(row.name);

    return investor === undefined
      ? []
      : [{ date: row.date, investor, bought: row.buy, sold: row.sell }];
  });

  return Object.values(
    groupBy(named, ({ date, investor }) => `${date}:${investor}`)
  )
    .map(([first, ...rest]): InvestorTrades => ({
      ...first,
      bought: first.bought + sumBy(rest, ({ bought }) => bought),
      sold: first.sold + sumBy(rest, ({ sold }) => sold),
    }))
    .toSorted(byDate);
}

// Net income attributable to the parent's owners, then the whole group's where FinMind names only that.
const NET_INCOME_LINES = [
  "EquityAttributableToOwnersOfParent",
  "IncomeAfterTaxes",
  "IncomeAfterTax",
];

/** A statement's lines by the quarter they are filed for, oldest first, each read by its name. */
function byQuarter(lines: readonly z.infer<typeof statementRowSchema>[]) {
  return Object.entries(groupBy(lines, (line) => line.date))
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([periodEnd, quarter]) => ({
      periodEnd,
      /** The first of `names` the quarter reports; `null` where it reports none of them. */
      line: (...names: string[]) =>
        names
          .map((name) => quarter.find((each) => each.type === name)?.value)
          .find((value) => value !== undefined) ?? null,
    }));
}

/** A bank's or bills house's net revenue from its two parts, where FinMind leaves their sum out; `null` unless both are filed. */
function netRevenue(line: (name: string) => number | null): number | null {
  const interest = line("NetInterestIncome");
  const rest = line("NetNonInterestIncome");

  return interest === null || rest === null ? null : interest + rest;
}

/**
 * How many shares one is after a capital reduction; `null` where its reason or its prices do not
 * tell. One that covers losses moves the price by the number of shares alone. One that pays capital
 * back gives the par value of each share cancelled, so what is left of the close is spread over
 * the rest.
 */
function sharesLeft(
  row: z.infer<typeof reductionRowSchema>,
  parValue: number
): number | null {
  const close = row.ClosingPriceonTheLastTradingDay;
  const reference = row.PostReductionReferencePrice;
  const reason = row.ReasonforCapitalReduction;

  const ratio = COVERS_LOSSES.test(reason)
    ? close / reference
    : PAYS_BACK.test(reason)
      ? (close - parValue) / (reference - parValue)
      : Number.NaN;

  // Prices next to the par value leave no ratio to read, and a reduction never adds shares.
  return ratio > 0 && ratio < 1 ? ratio : null;
}

/** The sum of the lines a statement reports; `null` where it reports none of them. */
const sumOf = (...lines: (number | null)[]) =>
  lines.every((line) => line === null)
    ? null
    : sumBy(lines, (line) => line ?? 0);

export interface FinMindOptions {
  /** The user's FinMind token, read for every request; `undefined` asks without one, under the lowest limit and as the free plan. */
  token?: () => Promise<string | undefined>;
  /**
   * The plan the token belongs to, read for every request, which sets the limit.
   * @default () => FinMindPlan.Free
   */
  plan?: () => FinMindPlan;
  /** @default globalThis.fetch */
  fetch?: typeof globalThis.fetch;
}

/**
 * Taiwan listings' quarterly statements, monthly revenue and dividends, who trades them and the
 * market, the days the exchange trades and its index on total return, from FinMind on the user's
 * token and plan or none.
 */
export function createFinMind(
  options: FinMindOptions = {}
): FundamentalsProvider &
  FlowsProvider &
  TradingCalendarProvider &
  TotalReturnProvider {
  const api = ky.create({
    baseUrl: FINMIND_API_URL,
    fetch: options.fetch,
    hooks: failuresOf("FinMind", failureSchema),
  });

  // Each limit is FinMind's own, counted per hour, so each is kept apart.
  const hourly = memoize((limit: number) =>
    withinBudget(createRateLimiter({ limit, windowMs: HOUR_MS }))
  );

  /** The user's token, or none, with the requests an hour it allows. */
  async function access() {
    const token = await options.token?.();

    return {
      token,
      requestsPerHour:
        token === undefined
          ? ANONYMOUS_REQUESTS
          : FINMIND_PLANS[options.plan?.() ?? FinMindPlan.Free].requestsPerHour,
    };
  }

  /** A dataset's rows, each dropped unless it parses. */
  async function data<Row>(
    dataset: string,
    params: Record<string, string>,
    schema: z.ZodType<Row>
  ): Promise<Row[]> {
    const { token, requestsPerHour } = await access();

    const response = await api
      .get("data", {
        headers:
          token === undefined ? {} : { Authorization: `Bearer ${token}` },
        searchParams: { dataset, ...params },
        hooks: hourly(requestsPerHour),
      })
      .json();

    return readRows(
      responseSchema.parse(response).data,
      schema,
      "FinMind",
      dataset
    );
  }

  /** A dataset's rows for one listing from `since` on. */
  async function rows<Row>(
    dataset: string,
    symbol: SymbolRef,
    since: string,
    schema: z.ZodType<Row>
  ): Promise<Row[]> {
    if (symbol.market !== Market.TW) return [];

    return data(dataset, { data_id: symbol.symbol, start_date: since }, schema);
  }

  return {
    id: "finmind",
    markets: [Market.TW],

    async getStatements(symbol, since) {
      const lines = await rows(
        "TaiwanStockFinancialStatements",
        symbol,
        since,
        statementRowSchema
      );

      return byQuarter(lines).flatMap(
        ({ periodEnd, line }): QuarterStatement[] => {
          // Brokers file an income line in place of revenue.
          const revenue = line("Revenue", "Income") ?? netRevenue(line);
          const netIncome = line(...NET_INCOME_LINES);

          if (revenue === null && netIncome === null) return [];

          return [
            {
              periodEnd,
              knownFrom: twFilingDeadline(periodEnd),
              revenue,
              grossProfit: line("GrossProfit"),
              operatingExpenses: line("OperatingExpenses") ?? undefined,
              operatingIncome: line("OperatingIncome"),
              netIncome,
              eps: line("EPS"),
            },
          ];
        }
      );
    },

    async getBalanceSheets(symbol, since) {
      const lines = await rows(
        "TaiwanStockBalanceSheet",
        symbol,
        since,
        statementRowSchema
      );

      return byQuarter(lines).flatMap(({ periodEnd, line }): BalanceSheet[] => {
        const totalAssets = line("TotalAssets");

        if (totalAssets === null) return [];

        return [
          {
            periodEnd,
            totalAssets,
            totalLiabilities: line("Liabilities"),
            equity: line("Equity"),
            cash: line("CashAndCashEquivalents"),
            receivables: sumOf(
              line("AccountsReceivableNet"),
              line("AccountsReceivableDuefromRelatedPartiesNet")
            ),
            inventories: line("Inventories"),
            currentAssets: line("CurrentAssets"),
            currentLiabilities: line("CurrentLiabilities"),
            shortTermBorrowings: line("ShorttermBorrowings"),
            longTermBorrowings: line("LongtermBorrowings"),
            bondsPayable: line("BondsPayable"),
          },
        ];
      });
    },

    async getCashFlows(symbol, since) {
      // FinMind gives each line from the year's start through the quarter, and Taiwan's listings keep the calendar year, so the year is asked for from its first day.
      const lines = await rows(
        "TaiwanStockCashFlowsStatement",
        symbol,
        `${since.slice(0, 4)}-01-01`,
        statementRowSchema
      );

      const throughQuarter = byQuarter(lines);

      return throughQuarter.flatMap(({ periodEnd, line }): CashFlow[] => {
        if (periodEnd < since) return [];

        const { year, month } = Temporal.PlainDate.from(periodEnd);

        const before = throughQuarter.find((quarter) => {
          const end = Temporal.PlainDate.from(quarter.periodEnd);

          return end.year === year && end.month === month - 3;
        });

        /** A line for the quarter alone; `null` where it or the quarter before reports none, so it cannot be told. */
        const alone = (name: string) => {
          const through = line(name);

          if (through === null || month === 3) return through;

          const earlier = before?.line(name) ?? null;

          return earlier === null ? null : through - earlier;
        };

        const operating = alone("CashFlowsFromOperatingActivities");

        if (operating === null) return [];

        const paid = alone("PropertyAndPlantAndEquipment");

        return [
          {
            periodEnd,
            operating,
            // Filed as cash going out.
            capitalExpenditure: paid === null ? null : -paid,
            investing: alone("CashProvidedByInvestingActivities"),
            financing: alone("CashFlowsProvidedFromFinancingActivities"),
          },
        ];
      });
    },

    async getMonthlyRevenue(symbol, since) {
      const months = await rows(
        "TaiwanStockMonthRevenue",
        symbol,
        // A month is announced early in the next, which is the date FinMind files it under.
        `${since}-01`,
        revenueRowSchema
      );

      return months
        .map((row): MonthlyRevenue => ({
          month: `${row.revenue_year}-${String(row.revenue_month).padStart(2, "0")}`,
          revenue: row.revenue,
        }))
        .filter(({ month }) => month >= since)
        .toSorted((a, b) => a.month.localeCompare(b.month));
    },

    // Taiwan's rules set the day each quarter is due by, which the calendar works out itself.
    getExpectedReleases: async () => [],

    // FinMind has no estimates or ratings.
    getEstimates: async () => null,

    getAnalystOpinion: async () => null,

    // Nor what a company does or is classed as, which the exchanges list.
    getProfile: async () => null,

    getRevenueMix: async () => null,

    getIndustry: async () => null,

    async getSplits(symbol, since) {
      const [splits, reductions] = await Promise.all([
        rows("TaiwanStockSplitPrice", symbol, since, splitRowSchema),
        rows(
          "TaiwanStockCapitalReductionReferencePrice",
          symbol,
          since,
          reductionRowSchema
        ),
      ]);

      const split = splits.map(
        ({ date, before_price, after_price }): Split => ({
          exDate: date,
          ratio: before_price / after_price,
        })
      );

      return [
        ...split,
        ...reductions.flatMap((row): Split[] => {
          const ratio = sharesLeft(row, parValueOn(split, row.date));

          return ratio === null
            ? []
            : [{ exDate: row.date, ratio, reduction: true }];
        }),
      ].toSorted((a, b) => a.exDate.localeCompare(b.exDate));
    },

    async getDividends(symbol, since) {
      // FinMind dates a distribution after it goes ex, so asking from `since` finds every one announced since.
      const distributions = await rows(
        "TaiwanStockDividend",
        symbol,
        since,
        dividendRowSchema
      );

      return distributions
        .map((row) => ({
          // One with no announcement is placed by FinMind's own date for it.
          placed: row.AnnouncementDate ?? row.date,
          dividend: {
            period: row.year,
            announced: row.AnnouncementDate,
            cash: row.CashEarningsDistribution + row.CashStatutorySurplus,
            stock: row.StockEarningsDistribution + row.StockStatutorySurplus,
            cashExDate: row.CashExDividendTradingDate,
            cashPaidOn: row.CashDividendPaymentDate,
            stockExDate: row.StockExDividendTradingDate,
          } satisfies Dividend,
        }))
        .filter(
          ({ placed, dividend }) =>
            placed >= since && dividend.cash + dividend.stock > 0
        )
        .toSorted((a, b) => a.placed.localeCompare(b.placed))
        .map(({ dividend }) => dividend);
    },

    async getListingFlows(symbol, since) {
      if (symbol.market !== Market.TW) return emptyListingFlows();

      const own = ({ stock_id }: { stock_id: string }) =>
        stock_id === symbol.symbol;

      const [trades, margin, foreign] = await Promise.all([
        rows(
          "TaiwanStockInstitutionalInvestorsBuySell",
          symbol,
          since,
          listingTradesRowSchema
        ),
        rows(
          "TaiwanStockMarginPurchaseShortSale",
          symbol,
          since,
          marginRowSchema
        ),
        rows("TaiwanStockShareholding", symbol, since, shareholdingRowSchema),
      ]);

      return {
        trades: investorTrades(trades.filter(own)),
        margin: margin
          .filter(own)
          .map((row) => ({
            date: row.date,
            margin: row.MarginPurchaseTodayBalance * TW_BOARD_LOT,
            marginLimit: row.MarginPurchaseLimit * TW_BOARD_LOT,
            short: row.ShortSaleTodayBalance * TW_BOARD_LOT,
          }))
          .toSorted(byDate),
        foreign: foreign
          .filter(own)
          .map((row) => ({
            date: row.date,
            ratio: row.ForeignInvestmentSharesRatio / 100,
            limit: row.ForeignInvestmentUpperLimitRatio / 100,
          }))
          .toSorted(byDate),
      };
    },

    async getMarketFlows(market, since) {
      if (market !== Market.TW) return emptyMarketFlows();

      const [trades, balances, futures] = await Promise.all([
        data(
          "TaiwanStockTotalInstitutionalInvestors",
          { start_date: since },
          tradesRowSchema
        ),
        data(
          "TaiwanStockTotalMarginPurchaseShortSale",
          { start_date: since },
          marketMarginRowSchema
        ),
        data(
          "TaiwanFuturesInstitutionalInvestors",
          { data_id: INDEX_FUTURE, start_date: since },
          futuresRowSchema
        ),
      ]);

      // A session missing one of its balances is dropped, so every one reads whole.
      const margin = Object.entries(
        groupBy(balances, ({ date }) => date)
      ).flatMap(([date, session]): MarketMargin[] => {
        const balance = (name: string) =>
          session.find((row) => row.name === name)?.TodayBalance;

        const marginValue = balance("MarginPurchaseMoney");
        const shares = balance("MarginPurchase");
        const short = balance("ShortSale");

        return marginValue === undefined ||
          shares === undefined ||
          short === undefined
          ? []
          : [
              {
                date,
                marginValue,
                margin: shares * TW_BOARD_LOT,
                short: short * TW_BOARD_LOT,
              },
            ];
      });

      return {
        trades: investorTrades(trades),
        margin: margin.toSorted(byDate),
        futures: futures
          .flatMap((row): FuturesPosition[] => {
            const investor = FUTURES_INVESTORS.get(row.institutional_investors);

            return investor === undefined
              ? []
              : [
                  {
                    date: row.date,
                    investor,
                    long: row.long_open_interest_balance_volume,
                    short: row.short_open_interest_balance_volume,
                  },
                ];
          })
          .toSorted(byDate),
      };
    },

    async tradingDays(market, since) {
      if (market !== Market.TW) return { trading: [], earlyCloses: [] };

      const days = await data(
        "TaiwanStockTradingDate",
        { start_date: since },
        tradingDateRowSchema
      );

      // The Taiwan Stock Exchange closes no session early.
      return {
        trading: days.map(({ date }) => date).toSorted(),
        earlyCloses: [],
      };
    },

    async getTotalReturn(market, since) {
      if (market !== Market.TW) return [];

      const closes = await data(
        "TaiwanStockTotalReturnIndex",
        { data_id: TOTAL_RETURN_INDEX, start_date: since },
        totalReturnRowSchema
      );

      return closes
        .map(({ date, price }) => ({ date, close: price }))
        .toSorted(byDate);
    },
  };
}
