import { partition, pick, sumBy, uniqBy, uniqWith } from "es-toolkit";
import * as z from "zod";

import { RankedFigure } from "@solyx/core/company";
import type {
  CompanyProfile,
  IndustryMember,
  IndustryMembers,
  RevenueMix,
  RevenuePart,
  RevenueQuarter,
} from "@solyx/core/company";
import { EstimatedLine } from "@solyx/core/estimates";
import type {
  AnalystOpinion,
  Estimates,
  ExpectedRelease,
  FiscalQuarter,
  LineEstimate,
  PriceTargets,
  QuarterEstimates,
  RatingCounts,
} from "@solyx/core/estimates";
import type {
  BalanceSheet,
  CashFlow,
  Dividend,
  FundamentalsProvider,
  QuarterStatement,
  Split,
} from "@solyx/core/fundamentals";
import { Market, exchangeDate } from "@solyx/core/market";
import type { SymbolRef } from "@solyx/core/market";
import { readListed } from "@solyx/longbridge/client";
import type { Longbridge } from "@solyx/longbridge/client";
import {
  Command,
  decodeStaticInfo,
  securitiesRequest,
} from "@solyx/longbridge/wire";
import type { StaticInfo } from "@solyx/longbridge/wire";
import { readRows } from "@solyx/utils/rows";

import { websiteOf } from "./website.ts";

// The latest a quarter's figures are due, a 10-Q's for the smallest filers, and a fiscal year's 10-K.
const QUARTER_DUE_DAYS = 45;

const YEAR_DUE_DAYS = 90;

/** Which of a quarter's statements a request reads. */
const ReportKind = {
  Income: "IS",
  Balance: "BS",
  Cash: "CF",
} as const;

type ReportKind = (typeof ReportKind)[keyof typeof ReportKind];

const US_SUFFIX = ".US";

// Each quarter alone, as Longbridge reports them.
const QUARTERS_REPORT = "qf";

/** One line's figure for a period: its fiscal label, its last day as UTC seconds and the figure as decimal text, empty for none. */
const periodValueSchema = z.object({
  period: z.string(),
  fp_end: z.string(),
  value: z.string(),
});

/** A line's figure for one period, under the line's field. */
const lineValueSchema = z.object({
  field: z.string(),
  entry: periodValueSchema,
});

type LineValue = z.infer<typeof lineValueSchema>;

const reportsSchema = z.object({
  list: z.record(
    z.string(),
    z.object({
      indicators: z.array(
        z.object({
          accounts: z.array(
            z.object({ field: z.string(), values: z.array(z.unknown()) })
          ),
        })
      ),
    })
  ),
});

/** A statement in full, a period's lines each under its field, its headings without one and a line it reports nothing on without a figure. */
const fullStatementSchema = z.object({
  fp_end: z.string(),
  fields: z.array(
    z.object({ field: z.string().nullish(), value: z.string().nullish() })
  ),
});

const fullStatementsSchema = z.object({ list: z.array(z.unknown()) });

/** A lender's revenue before its provision for credit losses, as it files it; the reports' own revenue has that taken off. */
const LENDER_REVENUE = "rev_before_ll";

/** Net income before preferred dividends, as filed; the reports' own has those taken off. */
const NET_INCOME = "ni";

/** Longbridge's operating income, before the lines it lists apart as unusual. */
const OPERATING_INCOME = "oper_inc";

/** Those lines that companies count in their operating income, each a charge where positive. */
const UNUSUAL_LINES = ["merger_restructure", "impairment_gw", "other_unusual"];

/** What Longbridge calls each line it has estimates of; its normalized EPS leaves one-off items out. */
const ESTIMATED_LINES = {
  [EstimatedLine.Revenue]: "revenue",
  [EstimatedLine.Ebit]: "ebit",
  [EstimatedLine.NetIncome]: "net_income",
  [EstimatedLine.Eps]: "eps",
  [EstimatedLine.AdjustedEps]: "normalized_eps",
} as const satisfies Record<EstimatedLine, string>;

/** A quarter's estimates, each line's figures as decimal text, empty for none. */
const consensusRowSchema = z.object({
  fiscal_year: z.number().int(),
  /** The fiscal quarter alone, such as `4`. */
  fiscal_period: z.string().regex(/^[1-4]$/),
  details: z.array(
    z.object({
      key: z.string(),
      estimate: z.string(),
      actual: z.string(),
      is_released: z.boolean(),
    })
  ),
});

const consensusSchema = z.object({
  list: z.array(z.unknown()),
  currency: z.string(),
});

/** A snapshot's counts, its day alone written as the language asked for writes one. */
const ratingRowSchema = z.object({
  date: z.string().regex(/^\d{2}\/\d{2}\/\d{4}$/),
  // Longbridge's own SDK reads a null here as none.
  strong_buy: z
    .number()
    .nullish()
    .transform((count) => count ?? 0),
  buy: z.number(),
  hold: z.number(),
  under: z.number(),
  sell: z.number(),
});

/** A price as decimal text; zero for the empty text of a snapshot without one. */
const priceSchema = z.string().transform(Number).pipe(z.number().nonnegative());

/** A snapshot's targets and the price then, its time as UTC seconds. */
const targetRowSchema = z.object({
  timestamp: z.string().regex(/^\d+$/),
  price: priceSchema,
  avg_target: priceSchema,
  min_target: priceSchema,
  max_target: priceSchema,
});

/** A listing nobody rates has neither list. */
const opinionSchema = z.object({
  evaluate: z.object({ list: z.array(z.unknown()).nullish() }).nullish(),
  target: z.object({ list: z.array(z.unknown()).nullish() }).nullish(),
});

// A rating's day comes as DD/MM/YYYY in it, with nothing else to tell the day by.
const OPINION_LANGUAGE = "zh-HK";

/** A fund's overview names no company. */
const overviewSchema = z.object({
  company_name: z.string(),
  profile: z.string(),
  founded: z.string(),
  employees: z.string(),
  address: z.string(),
  website: z.string(),
});

const officerRowSchema = z.object({
  name: z.string().min(1),
  title: z.string(),
});

/** One group for each listing asked for. */
const officersSchema = z.object({
  professional_list: z.array(
    z.object({ professionals: z.array(z.unknown()).nullish() })
  ),
});

/** A part of a period's revenue, its share and its change on the year in percent, empty or left out for none. */
const segmentRowSchema = z.object({
  name: z.string().min(1),
  value: z.string().min(1).transform(Number).pipe(z.number()),
  percent: z.string().default(""),
  yoy: z.string().default(""),
});

const segmentsSchema = z.object({
  currency: z.string(),
  total: z.string(),
  fp_end: z.string(),
  rpt_date: z.string(),
  business: z.array(z.unknown()),
  regionals: z.array(z.unknown()),
});

const segmentQuarterSchema = z.object({
  fp_end: z.string(),
  business: z.array(z.unknown()),
});

const segmentHistorySchema = z.object({ historical: z.array(z.unknown()) });

/** Quarters of segments kept, so the newest stands beside the same one a year before and a year more. */
const SEGMENT_QUARTERS = 8;

const memberRowSchema = z.object({
  symbol: z.string().endsWith(US_SUFFIX),
  name: z.string(),
});

const industrySchema = z.object({
  industry_name: z.string(),
  items: z.array(z.unknown()),
});

/** The most companies an answer of an industry holds, more than any industry has. */
const INDUSTRY_SIZE = "500";

const dividendRowSchema = z.object({
  id: z.string(),
  desc: z.string(),
  ex_date: z.string(),
  payment_date: z.string(),
});

const dividendsSchema = z.object({ list: z.array(z.unknown()) });

/** A company's action: a distribution's announcement, ex, record and payment days under its id, each quarter's results as released, and each split. */
const actionRowSchema = z.object({
  id: z.string(),
  action: z.string(),
  act_desc: z.string(),
  date: z.string(),
});

type Action = z.infer<typeof actionRowSchema>;

const actionsSchema = z.object({ items: z.array(z.unknown()) });

/** The action that dates a quarter's results being released. */
const RESULTS_RELEASED = "FinancialReport";

/** The action that dates a quarter's results expected out. */
const RESULTS_EXPECTED = "ReportDate";

/** The action whose days, announcement first, belong to one distribution. */
const DISTRIBUTION = "DividendExDate";

/** The actions that date a split, whose description alone tells its ratio and which way it goes. */
const SPLITS = new Set(["StockSplit", "ReverseStockSplit"]);

// A split's ratio and the quarter of coming results are read from the description, which Longbridge writes in the language asked for.
const ACTIONS_LANGUAGE = "en";

export interface LongbridgeFundamentalsOptions {
  /** The sign-in's Longbridge, whose budget its other readers share. */
  api: Pick<Longbridge, "read" | "request">;
  /** @default () => new Date() */
  now?: () => Date;
}

/** A figure as Longbridge writes it; `null` for the empty text it sends for none. */
function figure(text: string): number | null {
  if (text === "") return null;

  const value = Number(text);

  return Number.isFinite(value) ? value : null;
}

/** `YYYY-MM-DD` from the `YYYYMMDD` or `YYYY.MM.DD` Longbridge writes; `null` for a day it left empty or wrote otherwise. */
function day(text: string): string | null {
  const digits = text.replaceAll(/[.-]/g, "");

  return /^\d{8}$/.test(digits)
    ? `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6)}`
    : null;
}

/** A quarter's lines by field, with its fiscal label, such as `Q4 2025`. */
interface Quarter {
  periodEnd: string;
  label: string;
  lines: Map<string, number | null>;
}

/** Every quarter the figures fall in, oldest first, each with its lines. */
function quartersOf(values: readonly LineValue[]): Quarter[] {
  const quarters = new Map<string, Quarter>();

  for (const {
    field,
    entry: { period, fp_end, value },
  } of values) {
    const seconds = Number(fp_end);

    if (!Number.isInteger(seconds) || seconds <= 0) continue;

    const periodEnd = exchangeDate(Market.US, new Date(seconds * 1000));

    const quarter = quarters.get(periodEnd) ?? {
      periodEnd,
      label: period,
      lines: new Map(),
    };

    quarter.lines.set(field, figure(value));
    quarters.set(periodEnd, quarter);
  }

  return [...quarters.values()].toSorted((a, b) =>
    a.periodEnd.localeCompare(b.periodEnd)
  );
}

/** What a quarter's income statement in full tells and its report does not. */
interface FullIncome {
  /** `null` for a company that is no lender. */
  lenderRevenue: number | null;
  netIncome: number | null;
  /** Operating income with the unusual charges taken off, and how much they were; `null` alone for a statement without one, as a bank's. */
  operating: Pick<QuarterStatement, "operatingIncome" | "unusualCharges">;
}

const NOT_READ: FullIncome = {
  lenderRevenue: null,
  netIncome: null,
  operating: { operatingIncome: null },
};

function fullIncomeOf({
  fields,
}: z.infer<typeof fullStatementSchema>): FullIncome {
  const lineOf = (name: string) =>
    figure(fields.find(({ field }) => field === name)?.value ?? "");

  const before = lineOf(OPERATING_INCOME);
  const unusualCharges = sumBy(UNUSUAL_LINES, (name) => lineOf(name) ?? 0);

  return {
    lenderRevenue: lineOf(LENDER_REVENUE),
    netIncome: lineOf(NET_INCOME),
    operating:
      before === null
        ? { operatingIncome: null }
        : { operatingIncome: before - unusualCharges, unusualCharges },
  };
}

const line = (quarter: Quarter, field: string) =>
  quarter.lines.get(field) ?? null;

/**
 * When a quarter's figures were public: the first release of results after it ends, as
 * Longbridge dates them, unless that comes after the filing deadline, which then stands, since
 * a later release is the next quarter's where one is missing.
 */
function publishedOn(quarter: Quarter, releases: readonly string[]): string {
  const days = /^Q4\b/.test(quarter.label) ? YEAR_DUE_DAYS : QUARTER_DUE_DAYS;

  const deadline = Temporal.PlainDate.from(quarter.periodEnd)
    .add({ days })
    .toString();

  const release = releases.find((date) => date > quarter.periodEnd);

  return release !== undefined && release <= deadline ? release : deadline;
}

const partOf = ({
  name,
  value,
  percent,
  yoy,
}: z.infer<typeof segmentRowSchema>): RevenuePart => {
  const share = figure(percent);
  const onYear = figure(yoy);

  return {
    name,
    revenue: value,
    share: share === null ? null : share / 100,
    // A change of what is taken off between parts reads the wrong way round.
    onYear: onYear === null || value <= 0 ? null : onYear / 100,
  };
};

/** What a company earned in the last four quarters and is worth on its books; `null` where either is missing. */
function wholeOf({ totalShares, epsTtm, bps }: StaticInfo) {
  const earned = (figure(epsTtm) ?? 0) * totalShares;
  const book = (figure(bps) ?? 0) * totalShares;

  return earned === 0 || book === 0 ? null : { earned, book };
}

/** How far the wholes two classes of one company work out to may part, by the rounding of a share's figures. */
const SAME_WHOLE = 1e-4;

const isNear = (a: number, b: number) =>
  Math.abs(a - b) <= SAME_WHOLE * Math.abs(a);

/**
 * Whether two listings are classes of one company's shares, which Longbridge names nowhere: it
 * gives each class the whole company's shares, counted in that class, so both work out to the same
 * earnings and book value.
 */
function isSameCompany(a: StaticInfo, b: StaticInfo): boolean {
  const [one, other] = [wholeOf(a), wholeOf(b)];

  return (
    one !== null &&
    other !== null &&
    isNear(one.earned, other.earned) &&
    isNear(one.book, other.book)
  );
}

/** The figures of a share that rank a company, each times its shares where it is the company's. */
function memberOf(
  { symbol, name }: z.infer<typeof memberRowSchema>,
  info: StaticInfo
): IndustryMember {
  const shares = info.totalShares > 0 ? info.totalShares : null;
  const earned = figure(info.epsTtm);
  const book = figure(info.bps);
  const paid = figure(info.dividend);

  return {
    symbol: symbol.slice(0, -US_SUFFIX.length),
    name: name || symbol,
    shares,
    session: null,
    dividends: paid !== null && paid > 0 ? paid : null,
    figures: {
      [RankedFigure.NetIncome]:
        earned === null || shares === null ? null : earned * shares,
      // A return on a deficit says nothing.
      [RankedFigure.ReturnOnEquity]:
        earned === null || book === null || book <= 0 ? null : earned / book,
    },
  };
}

function quarterEstimatesOf({
  fiscal_year,
  fiscal_period,
  details,
}: z.infer<typeof consensusRowSchema>): QuarterEstimates {
  const lineOf = (line: EstimatedLine): LineEstimate => {
    const detail = details.find(({ key }) => key === ESTIMATED_LINES[line]);

    return {
      estimate: figure(detail?.estimate ?? ""),
      actual: detail?.is_released ? figure(detail.actual) : null,
    };
  };

  return {
    fiscalYear: fiscal_year,
    fiscalQuarter: Number(fiscal_period),
    released: details.some(({ is_released }) => is_released),
    lines: {
      [EstimatedLine.Revenue]: lineOf(EstimatedLine.Revenue),
      [EstimatedLine.Ebit]: lineOf(EstimatedLine.Ebit),
      [EstimatedLine.NetIncome]: lineOf(EstimatedLine.NetIncome),
      [EstimatedLine.Eps]: lineOf(EstimatedLine.Eps),
      [EstimatedLine.AdjustedEps]: lineOf(EstimatedLine.AdjustedEps),
    },
  };
}

/** What a distribution pays a share in US dollars, from Longbridge's description of it; `null` where it names none. */
function cashOf(description: string): number | null {
  const amount = /(\d+(?:\.\d+)?)\s*USD\b/.exec(description)?.[1];

  return amount === undefined ? null : Number(amount);
}

/** The last quarter a release covers, by what its description calls the period. */
const LAST_QUARTERS: ReadonlyMap<string, number> = new Map([
  ["Q1", 1],
  ["Q2", 2],
  ["Semi-Annual", 2],
  ["Q3", 3],
  ["Q4", 4],
  ["Annual", 4],
]);

/** The quarter coming results report, from a description such as `FY2027 Q4 Earning Release`; `null` where it names none. */
function quarterOfRelease(description: string): FiscalQuarter | null {
  const [, year, period = ""] =
    /^FY(\d{4}) (\S+) Earning Release/.exec(description) ?? [];

  const fiscalQuarter = LAST_QUARTERS.get(period);

  return fiscalQuarter === undefined
    ? null
    : { fiscalYear: Number(year), fiscalQuarter };
}

/** How many shares one became, from a description such as `10-for-1 Stock Split`; `null` where it names no ratio. */
function ratioOf(description: string): number | null {
  const [, became, was] =
    /(\d+(?:\.\d+)?)-for-(\d+(?:\.\d+)?)/.exec(description) ?? [];

  const ratio = Number(became) / Number(was);

  return Number.isFinite(ratio) && ratio > 0 ? ratio : null;
}

/**
 * US listings' quarterly statements and distributions from Longbridge's fundamentals, on the
 * user's sign-in. Longbridge gives no filing date, so a quarter is dated by its results' release,
 * and it restates every past EPS once a split goes ex. Its reports' operating income leaves out what
 * it holds unusual, their revenue a lender's credit losses and their net income preferred dividends,
 * so those come from the statement in full, which lists each apart.
 */
export function createLongbridgeFundamentals({
  api,
  now = () => new Date(),
}: LongbridgeFundamentalsOptions): FundamentalsProvider {
  function code(symbol: SymbolRef): string {
    if (symbol.market !== Market.US) {
      throw new Error(`Longbridge has no fundamentals for ${symbol.market}`);
    }

    return `${symbol.symbol}${US_SUFFIX}`;
  }

  async function quarters(
    symbol: SymbolRef,
    kind: ReportKind,
    since: string
  ): Promise<Quarter[]> {
    const what = `the statements of ${symbol.symbol}`;

    const { list } = await api.read(
      "v1/quote/financial-reports",
      { symbol: code(symbol), kind, report: QUARTERS_REPORT },
      reportsSchema,
      what
    );

    const answered = Object.values(list).flatMap(({ indicators }) =>
      indicators.flatMap(({ accounts }) =>
        accounts.flatMap(({ field, values }) =>
          values.map((value) => ({ field, entry: value }))
        )
      )
    );

    const values = readRows(answered, lineValueSchema, "Longbridge", what);

    return quartersOf(values).filter(({ periodEnd }) => periodEnd >= since);
  }

  /** Each quarter's statement in full by its last day; none while they cannot be read, which leaves the reports' own figures. */
  async function fullIncomes(
    symbol: SymbolRef
  ): Promise<Map<string, FullIncome>> {
    const what = `the income statements in full of ${symbol.symbol}`;

    const read = async () => {
      const { list } = await api.read(
        "v1/quote/financials/statements",
        {
          symbol: code(symbol),
          kind: ReportKind.Income,
          report: QUARTERS_REPORT,
        },
        fullStatementsSchema,
        what
      );

      return readRows(list, fullStatementSchema, "Longbridge", what);
    };

    const statements = await read().catch(() => []);

    return new Map(
      statements.flatMap((statement): [string, FullIncome][] => {
        const periodEnd = day(statement.fp_end);

        return periodEnd === null ? [] : [[periodEnd, fullIncomeOf(statement)]];
      })
    );
  }

  async function actions(symbol: SymbolRef): Promise<Action[]> {
    const what = `the corporate actions of ${symbol.symbol}`;

    const { items } = await api.read(
      "v1/quote/company-act",
      { symbol: code(symbol), req_type: "1", version: "3" },
      actionsSchema,
      what,
      ACTIONS_LANGUAGE
    );

    return readRows(items, actionRowSchema, "Longbridge", what);
  }

  return {
    id: "longbridge",
    markets: [Market.US],

    async getStatements(symbol, since): Promise<QuarterStatement[]> {
      const sharesOn = exchangeDate(Market.US, now());

      const [filed, taken, incomes] = await Promise.all([
        quarters(symbol, ReportKind.Income, since),
        actions(symbol),
        fullIncomes(symbol),
      ]);

      const releases = taken
        .flatMap(({ action, date }) => {
          const released = day(date);

          return action === RESULTS_RELEASED && released !== null
            ? [released]
            : [];
        })
        .toSorted();

      return filed.flatMap((quarter): QuarterStatement[] => {
        const revenue = line(quarter, "OperatingRevenue");

        if (revenue === null) return [];

        const margin = line(quarter, "GrossMgn");
        const full = incomes.get(quarter.periodEnd) ?? NOT_READ;

        return [
          {
            periodEnd: quarter.periodEnd,
            knownFrom: publishedOn(quarter, releases),
            revenue: full.lenderRevenue ?? revenue,
            // A bank reports no gross margin.
            grossProfit: margin === null ? null : (revenue * margin) / 100,
            ...full.operating,
            netIncome: full.netIncome ?? line(quarter, "NetProfit"),
            eps: line(quarter, "EPS"),
            sharesOn,
          },
        ];
      });
    },

    async getBalanceSheets(symbol, since): Promise<BalanceSheet[]> {
      const filed = await quarters(symbol, ReportKind.Balance, since);

      return filed.flatMap((quarter): BalanceSheet[] => {
        const totalAssets = line(quarter, "TotalAssets");
        const totalLiabilities = line(quarter, "TotalLiability");

        if (totalAssets === null) return [];

        return [
          {
            periodEnd: quarter.periodEnd,
            totalAssets,
            totalLiabilities,
            equity:
              totalLiabilities === null ? null : totalAssets - totalLiabilities,
            // Longbridge gives cash only with short-term investments.
            cash: null,
            receivables: line(quarter, "TotalReceiv"),
            inventories: line(quarter, "Inventory"),
            currentAssets: null,
            currentLiabilities: null,
            shortTermBorrowings: null,
            longTermBorrowings: null,
            bondsPayable: null,
          },
        ];
      });
    },

    async getCashFlows(symbol, since): Promise<CashFlow[]> {
      const filed = await quarters(symbol, ReportKind.Cash, since);

      return filed.flatMap((quarter): CashFlow[] => {
        const operating = line(quarter, "NetOperateCashFlow");
        const capitalExpenditure = line(quarter, "CapEx");

        if (operating === null) return [];

        return [
          {
            periodEnd: quarter.periodEnd,
            operating,
            // Longbridge counts what was paid as a negative flow.
            capitalExpenditure:
              capitalExpenditure === null ? null : Math.abs(capitalExpenditure),
            investing: line(quarter, "NetInvestCashFlow"),
            financing: line(quarter, "NetFinanceCashFlow"),
          },
        ];
      });
    },

    getMonthlyRevenue: async () => [],

    async getSplits(symbol, since): Promise<Split[]> {
      return (await actions(symbol))
        .flatMap(({ action, act_desc, date }): Split[] => {
          const exDate = day(date);

          if (!SPLITS.has(action) || exDate === null || exDate < since) {
            return [];
          }

          const ratio = ratioOf(act_desc);

          // Left out, it would put every multiple before it off by its ratio with nothing said.
          if (ratio === null) {
            throw new Error(
              `Longbridge gave ${symbol.symbol}'s split of ${exDate} no ratio: ${act_desc}`
            );
          }

          return [{ exDate, ratio }];
        })
        .toSorted((a, b) => a.exDate.localeCompare(b.exDate));
    },

    async getExpectedReleases(symbol): Promise<ExpectedRelease[]> {
      const expected = (await actions(symbol)).flatMap(
        ({ action, act_desc, date }): ExpectedRelease[] => {
          const expectedOn = day(date);

          return action === RESULTS_EXPECTED && expectedOn !== null
            ? [{ date: expectedOn, quarter: quarterOfRelease(act_desc) }]
            : [];
        }
      );

      return uniqBy(expected, ({ date }) => date).toSorted((a, b) =>
        a.date.localeCompare(b.date)
      );
    },

    async getEstimates(symbol): Promise<Estimates | null> {
      const what = `the estimates of ${symbol.symbol}`;

      const { list, currency } = await api.read(
        "v1/quote/financial-consensus-detail",
        { symbol: code(symbol) },
        consensusSchema,
        what
      );

      if (list.length === 0) return null;

      return {
        currency,
        quarters: readRows(list, consensusRowSchema, "Longbridge", what)
          .map(quarterEstimatesOf)
          .toSorted(
            (a, b) =>
              a.fiscalYear - b.fiscalYear || a.fiscalQuarter - b.fiscalQuarter
          ),
      };
    },

    async getAnalystOpinion(symbol): Promise<AnalystOpinion | null> {
      const what = `the analysts' ratings of ${symbol.symbol}`;

      const { evaluate, target } = await api.read(
        "v1/quote/institution-ratings/detail",
        { symbol: code(symbol) },
        opinionSchema,
        what,
        OPINION_LANGUAGE
      );

      const ratings = readRows(
        evaluate?.list ?? [],
        ratingRowSchema,
        "Longbridge",
        what
      ).map(({ date, strong_buy, buy, hold, under, sell }): RatingCounts => ({
        date: date.split("/").toReversed().join("-"),
        strongBuy: strong_buy,
        buy,
        hold,
        underperform: under,
        sell,
      }));

      const targets = readRows(
        target?.list ?? [],
        targetRowSchema,
        "Longbridge",
        what
      )
        .map(
          ({
            timestamp,
            price,
            avg_target,
            min_target,
            max_target,
          }): PriceTargets => ({
            date: exchangeDate(Market.US, new Date(Number(timestamp) * 1000)),
            price,
            mean: avg_target,
            low: min_target,
            high: max_target,
          })
        )
        // A listing rated without targets has snapshots with none in them.
        .filter(
          ({ price, mean, low, high }) => Math.min(price, mean, low, high) > 0
        );

      if (ratings.length === 0 && targets.length === 0) return null;

      const byDate = (a: { date: string }, b: { date: string }) =>
        a.date.localeCompare(b.date);

      return {
        ratings: ratings.toSorted(byDate),
        targets: targets.toSorted(byDate),
      };
    },

    async getProfile(symbol): Promise<CompanyProfile | null> {
      const what = `the profile of ${symbol.symbol}`;

      const [overview, { professional_list: groups }] = await Promise.all([
        api.read(
          "v1/quote/comp-overview",
          { symbol: code(symbol) },
          overviewSchema,
          what
        ),
        api.read(
          "v1/quote/company-professionals",
          { symbols: code(symbol) },
          officersSchema,
          `the officers of ${symbol.symbol}`
        ),
      ]);

      if (!overview.company_name) return null;

      return {
        name: overview.company_name,
        description: overview.profile || null,
        founded: overview.founded || null,
        listedOn: null,
        employees: figure(overview.employees),
        address: overview.address || null,
        website: overview.website ? websiteOf(overview.website) : null,
        officers: readRows(
          groups.flatMap(({ professionals }) => professionals ?? []),
          officerRowSchema,
          "Longbridge",
          `the officers of ${symbol.symbol}`
        ),
        asOf: exchangeDate(Market.US, now()),
      };
    },

    async getRevenueMix(symbol): Promise<RevenueMix | null> {
      const what = `the revenue segments of ${symbol.symbol}`;

      const [newest, { historical }] = await Promise.all([
        api.read(
          "v1/quote/fundamentals/business-segments",
          { symbol: code(symbol) },
          segmentsSchema,
          what
        ),
        api.read(
          "v1/quote/fundamentals/business-segments/history",
          { symbol: code(symbol), report: QUARTERS_REPORT },
          segmentHistorySchema,
          what
        ),
      ]);

      const periodEnd = day(newest.fp_end);
      const revenue = figure(newest.total);

      if (periodEnd === null || revenue === null) return null;

      const parts = (rows: readonly unknown[]) =>
        readRows(rows, segmentRowSchema, "Longbridge", what).map(partOf);

      const quarters = readRows(
        historical,
        segmentQuarterSchema,
        "Longbridge",
        what
      )
        .flatMap(({ fp_end, business }): RevenueQuarter[] => {
          const ended = day(fp_end);

          // A row that does not read leaves out itself alone, not its quarter nor the others.
          const sold = business.flatMap((row) => {
            const { data } = segmentRowSchema.safeParse(row);

            return data
              ? [pick(partOf(data), ["name", "revenue", "share"])]
              : [];
          });

          return ended === null || sold.length === 0
            ? []
            : [{ periodEnd: ended, parts: sold }];
        })
        .toSorted((a, b) => a.periodEnd.localeCompare(b.periodEnd))
        .slice(-SEGMENT_QUARTERS);

      return {
        currency: newest.currency,
        periodEnd,
        reportedOn: day(newest.rpt_date),
        revenue,
        segments: parts(newest.business),
        regions: parts(newest.regionals),
        quarters,
      };
    },

    async getIndustry(symbol): Promise<IndustryMembers | null> {
      const what = `the industry of ${symbol.symbol}`;

      const { industry_name: name, items } = await api.read(
        "v1/quote/institution-ratings/industry-rank",
        { symbol: code(symbol), page: "1", size: INDUSTRY_SIZE },
        industrySchema,
        what
      );

      if (!name || items.length === 0) return null;

      const rows = readRows(items, memberRowSchema, "Longbridge", what);

      const infos = await readListed(
        rows.map((row) => row.symbol),
        async (symbols) =>
          decodeStaticInfo(
            await api.request(
              Command.QuerySecurityStaticInfo,
              securitiesRequest(symbols)
            )
          )
      );

      const known = new Map(infos.map((info) => [info.symbol, info]));

      // One Longbridge ranks but no longer lists has no share data, and no quote either.
      const listed = rows.flatMap((row) => {
        const info = known.get(row.symbol);

        return info ? [{ row, info }] : [];
      });

      // The listing asked about stands for its company, whichever class it is.
      const [own, others] = partition(
        listed,
        ({ row }) => row.symbol === code(symbol)
      );

      const companies = uniqWith([...own, ...others], (a, b) =>
        isSameCompany(a.info, b.info)
      );

      return {
        name,
        members: companies.map(({ row, info }) => memberOf(row, info)),
        sessionsListed: false,
        revenueMonth: null,
      };
    },

    async getDividends(symbol, since): Promise<Dividend[]> {
      const what = `the distributions of ${symbol.symbol}`;

      const [{ list }, taken] = await Promise.all([
        api.read(
          "v1/quote/dividends",
          { symbol: code(symbol) },
          dividendsSchema,
          what
        ),
        actions(symbol),
      ]);

      // A distribution's days come under its id, the announcement the first of them.
      const announcements = new Map<string, string>();

      for (const { id, action, date } of taken) {
        const announced = day(date);

        if (action !== DISTRIBUTION || announced === null) continue;

        const known = announcements.get(id);

        if (known === undefined || announced < known) {
          announcements.set(id, announced);
        }
      }

      return readRows(list, dividendRowSchema, "Longbridge", what)
        .flatMap((row): Dividend[] => {
          const cash = cashOf(row.desc);
          const cashExDate = day(row.ex_date);
          const announced = announcements.get(row.id) ?? null;

          if (cash === null || cash <= 0) return [];

          if ((announced ?? cashExDate ?? "") < since) return [];

          return [
            {
              period: row.desc,
              announced,
              cash,
              stock: 0,
              cashExDate,
              cashPaidOn: day(row.payment_date),
              stockExDate: null,
            },
          ];
        })
        .toSorted((a, b) =>
          (a.announced ?? a.cashExDate ?? "").localeCompare(
            b.announced ?? b.cashExDate ?? ""
          )
        );
    },
  };
}
