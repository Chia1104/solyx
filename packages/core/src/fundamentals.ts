import {
  dropWhile,
  maxBy,
  median,
  minBy,
  percentile,
  range,
  sumBy,
  uniq,
} from "es-toolkit";

import { dateEpochDay, shiftDate, shiftMonth } from "@solyx/utils/date";

import { candleDate, yearsBefore } from "./candles.ts";
import type { Candle } from "./candles.ts";
import type {
  CompanyProfile,
  IndustryMembers,
  MemberSession,
  RevenueMix,
} from "./company.ts";
import type {
  AnalystOpinion,
  Estimates,
  ExpectedRelease,
} from "./estimates.ts";
import type { Market, SymbolRef } from "./market.ts";
import type { PriceLimits } from "./risk.ts";
import type { SectorMovers, SessionClose, TwSector } from "./sectors.ts";

/** One quarter's income statement, for that quarter alone, in the market's currency. */
export interface QuarterStatement {
  /** The quarter's last day, `YYYY-MM-DD`. */
  periodEnd: string;
  /** The exchange-local date its figures were public: the filing's where the provider tells it, else the filing deadline. */
  knownFrom: string;
  /** Net of what it paid for them where the industry files it so, as banks do; `null` where a quarter is filed without one, as Taiwan's insurers have since 2026. */
  revenue: number | null;
  /** `null` where the industry reports none, as banks do; it may leave out those of `unusualCharges` the company counts in its cost of sales. */
  grossProfit: number | null;
  /** As filed, other operating gains and losses apart; absent where the provider gives none. */
  operatingExpenses?: number;
  operatingIncome: number | null;
  /**
   * What `operatingIncome` was lowered by for restructuring, impairments and other unusual items,
   * negative where they were gains, where the provider lists them apart without telling whether the
   * company counted them there; absent where operating income is as filed.
   */
  unusualCharges?: number;
  /** Attributable to the parent's owners. */
  netIncome: number | null;
  /** Per share, as its market's provider gives it: basic for Taiwan, diluted for the US. */
  eps: number | null;
  /**
   * The day whose number of shares its EPS counts, where the provider restates past EPS for each
   * split; absent where the EPS is as filed.
   */
  sharesOn?: string;
}

/** What a company held and owed on a quarter's last day, in the market's currency; a line is `null` where it reports none, as a bank reports no inventories. */
export interface BalanceSheet {
  /** The quarter's last day, `YYYY-MM-DD`. */
  periodEnd: string;
  totalAssets: number;
  totalLiabilities: number | null;
  /** The owners' and the non-controlling interests' together. */
  equity: number | null;
  cash: number | null;
  /** Trade receivables, net, those due from related parties among them. */
  receivables: number | null;
  inventories: number | null;
  currentAssets: number | null;
  currentLiabilities: number | null;
  /**
   * The three borrowing lines as filed. Long-term debt due within a year is filed apart from
   * them, so they do not add up to all a company owes lenders.
   */
  shortTermBorrowings: number | null;
  longTermBorrowings: number | null;
  bondsPayable: number | null;
}

/** One quarter's cash flows, for that quarter alone, in the market's currency. */
export interface CashFlow {
  /** The quarter's last day, `YYYY-MM-DD`. */
  periodEnd: string;
  /** From operations; negative where they used cash. */
  operating: number;
  /** Paid for property, plant and equipment, as a positive amount; `null` where none is reported. */
  capitalExpenditure: number | null;
  investing: number | null;
  financing: number | null;
}

export interface MonthlyRevenue {
  /** `YYYY-MM`. */
  month: string;
  revenue: number;
}

/** A distribution the company decided on, per share, with the days its shares trade without it. */
export interface Dividend {
  /** The period whose earnings it distributes, as the company names it, such as `114年第2季`. */
  period: string;
  /** The exchange-local date it was announced, `YYYY-MM-DD`; `null` where the provider gives none, as for a fund's. */
  announced: string | null;
  /** Cash per share, in the market's currency. */
  cash: number;
  /** Shares distributed per share, at their par value in the market's currency. */
  stock: number;
  /** The first session the shares trade without the cash; `null` while there is none or it is not set. */
  cashExDate: string | null;
  /** `null` while there is no cash or the day is not set. */
  cashPaidOn: string | null;
  /** The first session the shares trade without the stock; `null` while there is none or it is not set. */
  stockExDate: string | null;
}

/** A split of a listing's shares, as a change of par value is, a reverse split or a capital reduction. */
export interface Split {
  /** The first session the shares trade split, `YYYY-MM-DD`. */
  exDate: string;
  /** How many shares one became, below one for a reverse split or a reduction. */
  ratio: number;
  /** Set for a capital reduction, which cancels shares and leaves their par value as it was. */
  reduction?: true;
}

/** A limit the exchange puts on how a listing trades. */
export const RestrictionKind = {
  /** Selling short on margin is suspended, as around an ex-date or a shareholders' meeting. */
  ShortSaleSuspension: "short-sale-suspension",
  /** Day trading that sells before it buys is suspended. */
  DayTradingSuspension: "day-trading-suspension",
  /** The listing is under disposition: its orders match in batches, and may need paying for in advance. */
  Disposition: "disposition",
  /** Trading is halted. */
  Halt: "halt",
  /** Its trading met one of the exchange's attention criteria, which the exchange gives notice of. */
  Attention: "attention",
  /** It met the attention criteria sessions running, so one more may put it under disposition. */
  NearDisposition: "near-disposition",
  /** It trades under altered terms: paid for in full in advance, and it may match in batches. */
  AlteredTrading: "altered-trading",
} as const;

export type RestrictionKind =
  (typeof RestrictionKind)[keyof typeof RestrictionKind];

export interface TradingRestriction {
  kind: RestrictionKind;
  /** The first day it applies, `YYYY-MM-DD` on the exchange's calendar. */
  from: string;
  /** The last day it applies; `null` while no end is set. */
  until: string | null;
  /** Why, or what it imposes, in the exchange's words; `null` where it gives none. */
  note: string | null;
}

/** One implementation per provider (`@solyx/fundamentals/*`). */
export interface FundamentalsProvider {
  readonly id: string;
  readonly markets: readonly Market[];
  /** Quarters ending on or after `since` (`YYYY-MM-DD`), oldest first; none for a listing without statements, such as an ETF. */
  getStatements(symbol: SymbolRef, since: string): Promise<QuarterStatement[]>;
  /** Balance sheets of quarters ending on or after `since` (`YYYY-MM-DD`), oldest first; none for a listing without statements. */
  getBalanceSheets(symbol: SymbolRef, since: string): Promise<BalanceSheet[]>;
  /** Cash flows of quarters ending on or after `since` (`YYYY-MM-DD`), oldest first; none for a listing without statements. */
  getCashFlows(symbol: SymbolRef, since: string): Promise<CashFlow[]>;
  /** Months from `since` (`YYYY-MM`) on, oldest first; none where the market reports none. */
  getMonthlyRevenue(
    symbol: SymbolRef,
    since: string
  ): Promise<MonthlyRevenue[]>;
  /** Distributions announced on or after `since` (`YYYY-MM-DD`), or dated so by the provider where none says when, oldest first, those still to go ex among them. */
  getDividends(symbol: SymbolRef, since: string): Promise<Dividend[]>;
  /** Splits that go ex on or after `since` (`YYYY-MM-DD`), oldest first, those still to come among them where the provider lists them. */
  getSplits(symbol: SymbolRef, since: string): Promise<Split[]>;
  /**
   * The days the provider expects the company's coming results out, soonest first; none where the market's rules set the days instead, as Taiwan's deadlines do.
   */
  getExpectedReleases(symbol: SymbolRef): Promise<ExpectedRelease[]>;
  /** `null` for a listing no analyst estimates, as a fund, or where the provider has none of its market's. */
  getEstimates(symbol: SymbolRef): Promise<Estimates | null>;
  /** `null` for a listing no analyst rates, as a fund, or where the provider has none of its market's. */
  getAnalystOpinion(symbol: SymbolRef): Promise<AnalystOpinion | null>;
  /** `null` for a listing that is no company, as a fund, or where the provider keeps none of its market's. */
  getProfile(symbol: SymbolRef): Promise<CompanyProfile | null>;
  /** `null` for a company that breaks its revenue into no parts, or where the provider has none of its market's. */
  getRevenueMix(symbol: SymbolRef): Promise<RevenueMix | null>;
  /** The industry it classes the listing in, without its companies' sessions; `null` for one it classes in none, as a fund, or where the provider classes none of its market's. */
  getIndustry(symbol: SymbolRef): Promise<IndustryMembers | null>;
}

/** What a fund is, as its exchange lists it. */
export interface FundProfile {
  /** Its full name. */
  name: string;
  /** The kind of fund in the exchange's words, such as `槓桿/反向指數股票型基金`. */
  category: string;
  /** The index it tracks; `null` for a fund that tracks none, as an actively managed one. */
  index: string | null;
  /** What an actively managed fund measures itself against; `null` where it names nothing. */
  benchmark: string | null;
  /** Whether it may hold securities listed abroad; `null` where the exchange does not say. */
  foreignHoldings: boolean | null;
  manager: string | null;
  /** The exchange-local date it listed, `YYYY-MM-DD`; `null` where the exchange gives none. */
  listedOn: string | null;
  /** Units outstanding on `asOf`; `null` where the exchange gives none. */
  units: number | null;
  /** The exchange-local date the exchange drew its list up, `YYYY-MM-DD`. */
  asOf: string;
}

/** What a unit of a fund was worth as a session closed, as its issuer struck it. */
export interface NetAssetValue {
  /** The session it was struck for, `YYYY-MM-DD` on the exchange's calendar. */
  date: string;
  /** In the market's currency. */
  value: number;
}

/** What a fund paid out of its assets over a month, each in percent of its net assets over that month. */
export interface FundCosts {
  /** `YYYY-MM`. */
  month: string;
  management: number;
  custody: number;
  /** What a guaranteed fund pays for its guarantee. */
  guarantee: number;
  /** Paid to brokers for the fund's own trades. */
  commission: number;
  /** Paid on the fund's own trades. */
  tax: number;
  other: number;
  /** As the source adds them up. */
  total: number;
}

/** Where a listing's price stands against its earnings, dividends and book value, as its exchange works them out from a session's close. */
export interface ExchangeMultiples {
  /** The session whose close they are of, `YYYY-MM-DD` on the exchange's calendar. */
  asOf: string;
  /** `null` where the exchange works none out, as for a company whose earnings add up to a loss. */
  priceToEarnings: number | null;
  /** The dividend the exchange counts for a share over the close, in percent; `null` where it gives none. */
  dividendYield: number | null;
  priceToBook: number | null;
}

/** An exchange's notice of the first session a listing's shares trade without a distribution or a right. */
export interface ExNotice {
  /** That session's day, `YYYY-MM-DD` on the exchange's calendar. */
  date: string;
  /** Whether the shares go ex a cash distribution that day. */
  exDividend: boolean;
  /** Whether the shares go ex a right that day: a stock dividend, or subscribing to newly issued shares. */
  exRights: boolean;
  /** Cash per share, in the market's currency; `null` where the shares go ex none, or its amount is not announced yet. */
  cash: number | null;
}

/** A shareholders' meeting a company has called, as its exchange lists it. */
export interface ShareholdersMeeting {
  /** The day it is held, `YYYY-MM-DD` on the exchange's calendar. */
  date: string;
  /** Whether it is the year's regular meeting, or one called apart from it. */
  regular: boolean;
  /** Whether it elects directors. */
  election: boolean;
}

/** The industry an exchange classes a company in. */
export interface Industry {
  /** The exchange's own code for it, which is what companies of one industry share. */
  code: string;
  /** What the exchange calls it. */
  name: string;
}

/** What the exchanges keep on record of how a company is run. */
export const GovernanceKind = {
  /** How much of their own shares its directors and supervisors have pledged, which the exchanges list for every company each month. */
  DirectorPledge: "director-pledge",
  /** The Financial Supervisory Commission sanctioned it or those who run it. */
  Sanction: "sanction",
  /** Its exchange fined it for disclosing late or wrongly, or for failings of its internal controls. */
  ExchangeFine: "exchange-fine",
  /** Control of it changed hands. */
  ControlChange: "control-change",
} as const;

export type GovernanceKind =
  (typeof GovernanceKind)[keyof typeof GovernanceKind];

export interface GovernanceRecord {
  kind: GovernanceKind;
  /** The day the letter went out, control changed or, for a pledge, the exchange drew up its list, `YYYY-MM-DD`. */
  date: string;
  /** What happened, in the exchange's or the regulator's words; `null` for a pledge. */
  note: string | null;
  /** The part of their own shares its directors and supervisors pledged, in percent; `null` for any other record. */
  pledged: number | null;
}

/** The name the exchanges quote a listing under, such as 台積電. */
export interface ListingName {
  name: string;
}

/** A listed company as its exchange lists it. */
export interface Company {
  industry: Industry;
  /** The common shares it has issued, which its listing trades as; `null` where the list gives none, as for a depositary receipt, whose list gives its foreign issuer's shares. */
  shares: number | null;
}

/** What a company sold over its newest month on file, as its exchange lists it. */
export interface CompanyMonth {
  /** `YYYY-MM`. */
  month: string;
  /** In the market's currency. */
  revenue: number;
  /** The same month's a year before; `null` where the list gives none. */
  yearBefore: number | null;
}

/** Where one of a listing's multiples stands among the same multiple of its industry's other listings. */
export interface MultipleStanding {
  /** The listing's own; `null` where its exchange works none out. */
  value: number | null;
  /** How many of the others have one. */
  peers: number;
  /** Theirs in the middle; `null` where none has one. */
  median: number | null;
  /** The share of theirs the listing's is above; `null` where it has none or none of them does. */
  above: number | null;
}

/** A listing's multiples against those of the other listings its exchanges class in its industry. */
export interface PeerStanding {
  industry: Industry;
  /** How many listings the exchanges class there, itself among them. */
  listings: number;
  /** The session the listing's own multiples are of. */
  asOf: string;
  priceToEarnings: MultipleStanding;
  dividendYield: MultipleStanding;
  priceToBook: MultipleStanding;
}

/** A row of an exchange's list with the listing it is about, since an exchange lists its whole market's at once. */
export type Listed<Row> = Row & {
  /** The listing's exchange code, as a `SymbolRef` writes it. */
  symbol: string;
};

/**
 * One implementation per source of the exchanges' own lists (`@solyx/fundamentals/*`). Each list
 * is a market's whole as its exchanges publish it today, and empty for a market the source does
 * not cover.
 */
export interface ExchangeListsProvider {
  readonly id: string;
  readonly markets: readonly Market[];
  /** Oldest first: the restrictions in force, those announced, and whichever ended ones the lists still hold. */
  getRestrictions(market: Market): Promise<Listed<TradingRestriction>[]>;
  /** Every fund the exchanges list. */
  getFunds(market: Market): Promise<Listed<FundProfile>[]>;
  /** Every listing the exchanges work multiples out for. */
  getMultiples(market: Market): Promise<Listed<ExchangeMultiples>[]>;
  /** The notices the exchanges hold of shares going ex, those of days just past among them. */
  getExNotices(market: Market): Promise<Listed<ExNotice>[]>;
  /** The shareholders' meetings the exchanges list, those already held among them. */
  getMeetings(market: Market): Promise<Listed<ShareholdersMeeting>[]>;
  /** Every listed company, with the industry the exchanges class it in and the shares it has issued. */
  getCompanies(market: Market): Promise<Listed<Company>[]>;
  /** What every listed company says of itself. */
  getProfiles(market: Market): Promise<Listed<CompanyProfile>[]>;
  /** What every listed company that has filed it sold over the newest month. */
  getMonthlyRevenues(market: Market): Promise<Listed<CompanyMonth>[]>;
  /** Every listing the exchanges quoted in the last session, warrants aside, with its name there. */
  getListingNames(market: Market): Promise<Listed<ListingName>[]>;
  /** Every listing's price limits as the exchanges set them after the last session. */
  getPriceLimits(market: Market): Promise<Listed<PriceLimits>[]>;
  /** The last session's close of every listing the market's sector indices are drawn from. */
  getSectorCloses(market: Market): Promise<Listed<SessionClose>[]>;
  /** The last session's close of every other listing, warrants aside. */
  getOtherCloses(market: Market): Promise<Listed<MemberSession>[]>;
  /** What the exchanges and the regulator keep on record of how each company is run, as their lists hold it now. */
  getGovernance(market: Market): Promise<Listed<GovernanceRecord>[]>;
}

/**
 * One implementation per source of what listed funds report of themselves
 * (`@solyx/fundamentals/*`). Each list is a market's whole as the source holds it now, and empty
 * for a market the source does not cover.
 */
export interface FundReportsProvider {
  readonly id: string;
  readonly markets: readonly Market[];
  /** The newest net asset value of every listed fund the source has one for. */
  getNetAssetValues(market: Market): Promise<Listed<NetAssetValue>[]>;
  /** What every listed fund the source has them for paid over the newest month it has. */
  getCosts(market: Market): Promise<Listed<FundCosts>[]>;
}

/** A listing's fundamentals from whichever provider covers its market, oldest first; none while no provider does. */
export interface Fundamentals {
  /** The id of the provider that covers a market; `undefined` while none does, which is why its listings have nothing to read. */
  source(market: Market): string | undefined;
  /** Enough quarters to compare each recent one with the year before. */
  statements(symbol: SymbolRef): Promise<QuarterStatement[]>;
  /** Enough quarters for each recent one to have the three before it. */
  balanceSheets(symbol: SymbolRef): Promise<BalanceSheet[]>;
  cashFlows(symbol: SymbolRef): Promise<CashFlow[]>;
  monthlyRevenue(symbol: SymbolRef): Promise<MonthlyRevenue[]>;
  /** As many years of distributions as of daily bars, further back than the statements go. */
  dividends(symbol: SymbolRef): Promise<Dividend[]>;
  /** As many years of splits, a fund's among them. */
  splits(symbol: SymbolRef): Promise<Split[]>;
  /** The days its source expects its coming results out, soonest first. */
  expectedReleases(symbol: SymbolRef): Promise<ExpectedRelease[]>;
  /** Analysts' estimates of its results; `null` where none estimates it or no source has its market's. */
  estimates(symbol: SymbolRef): Promise<Estimates | null>;
  /** Analysts' ratings and price targets; `null` where none rates it or no source has its market's. */
  analystOpinion(symbol: SymbolRef): Promise<AnalystOpinion | null>;
  /** What its exchange lists today, oldest first: the restrictions in force and those announced; none while no source lists its market's. */
  restrictions(symbol: SymbolRef): Promise<TradingRestriction[]>;
  /** What the listing is as a fund; `null` for one no source lists as a fund, which a stock is and a fund its exchange publishes no list of may be. */
  fund(symbol: SymbolRef): Promise<FundProfile | null>;
  /** Its newest net asset value; `null` for a listing no source has one for, which a stock is. */
  netAssetValue(symbol: SymbolRef): Promise<NetAssetValue | null>;
  /** What it paid out of its assets over the newest month a source has; `null` for a listing no source has them for, which a stock is. */
  fundCosts(symbol: SymbolRef): Promise<FundCosts | null>;
  /** Its multiples from the last close its exchange has worked them out for; `null` for a listing no source lists any for, which a fund is. */
  multiples(symbol: SymbolRef): Promise<ExchangeMultiples | null>;
  /** The notices its exchange holds of its shares going ex; none while no source lists its market's. */
  exNotices(symbol: SymbolRef): Promise<ExNotice[]>;
  /** The shareholders' meetings its exchange lists for it; none while no source lists its market's. */
  meetings(symbol: SymbolRef): Promise<ShareholdersMeeting[]>;
  /** Its multiples against its industry's; `null` for a listing its exchanges class in none or work no multiples out for, which a fund is. */
  peers(symbol: SymbolRef): Promise<PeerStanding | null>;
  /** The company as its exchange lists it; `null` for a listing no source lists as a company, which a fund is. */
  company(symbol: SymbolRef): Promise<Company | null>;
  /** What the company says of itself; `null` for a listing no source keeps as a company, which a fund is. */
  profile(symbol: SymbolRef): Promise<CompanyProfile | null>;
  /** What its revenue comes from; `null` where it breaks it into no parts or no source has its market's. */
  revenueMix(symbol: SymbolRef): Promise<RevenueMix | null>;
  /** The industry it is classed in, its companies' sessions only where its exchanges list them; `null` for a listing classed in none, which a fund is. */
  industry(symbol: SymbolRef): Promise<IndustryMembers | null>;
  /** Which of a Taiwan sector's companies moved its market value most over the exchange's last session; `null` while no source lists them. */
  sectorMovers(sector: TwSector): Promise<SectorMovers | null>;
  /** What the exchanges keep on record of how the company is run, newest first; none while no source lists its market's. */
  governance(symbol: SymbolRef): Promise<GovernanceRecord[]>;
  /** Its price limits as its exchange set them after the last session; `null` for a listing no source lists them for. */
  priceLimits(symbol: SymbolRef): Promise<PriceLimits | null>;
  /** Every listing a market's exchanges quoted in their last session, with its name; none while no source lists its market's. */
  listingNames(market: Market): Promise<Listed<ListingName>[]>;
}

function standing(
  value: number | null,
  others: readonly (number | null)[]
): MultipleStanding {
  const theirs = others.filter((each) => each !== null);

  return {
    value,
    peers: theirs.length,
    median: theirs.length === 0 ? null : median(theirs),
    above:
      value === null || theirs.length === 0
        ? null
        : theirs.filter((each) => each < value).length / theirs.length,
  };
}

/** A listing's multiples against those of its industry's other listings, each multiple among the ones that have it. */
export function peerStanding(
  own: ExchangeMultiples,
  others: readonly ExchangeMultiples[]
): Pick<PeerStanding, "priceToEarnings" | "dividendYield" | "priceToBook"> {
  return {
    priceToEarnings: standing(
      own.priceToEarnings,
      others.map((each) => each.priceToEarnings)
    ),
    dividendYield: standing(
      own.dividendYield,
      others.map((each) => each.dividendYield)
    ),
    priceToBook: standing(
      own.priceToBook,
      others.map((each) => each.priceToBook)
    ),
  };
}

/** How far a price stands above a fund's net asset value, as a share of it; below it is a discount, and negative. */
export function premium(price: number, nav: NetAssetValue): number {
  return price / nav.value - 1;
}

/** A quarter with what it says against the quarters around it; `null` where a figure it needs is missing. */
export interface StatementMetrics {
  statement: QuarterStatement;
  revenueYoY: number | null;
  revenueQoQ: number | null;
  grossMargin: number | null;
  operatingMargin: number | null;
  netMargin: number | null;
  /**
   * The day whose number of shares its EPS counts: the one its provider restated it on, or else
   * the one its figures were public, or the one before a stock dividend or split went ex where it
   * was filed ahead of that.
   */
  sharesOn: string;
  /**
   * Against the year before on this quarter's shares, so a stock dividend or split between them
   * reads as no fall. This, `trailingEps` and `comparableEps` are `null` while the changes to the
   * number of shares are not known.
   */
  epsYoY: number | null;
  /** This quarter's EPS and the three before it, all on this quarter's shares. */
  trailingEps: number | null;
  /** This quarter's EPS on the newest one's shares, which sets the quarters side by side. */
  comparableEps: number | null;
}

/** A balance sheet with what its lines say against each other; `null` where a line it needs is missing. */
export interface BalanceSheetMetrics {
  sheet: BalanceSheet;
  /** Current assets over current liabilities. */
  currentRatio: number | null;
  liabilitiesToAssets: number | null;
}

/** A quarter's cash flows with what they leave and the year they close; `null` where a figure it needs is missing. */
export interface CashFlowMetrics {
  flow: CashFlow;
  /** Operating cash flow less capital expenditure. */
  freeCashFlow: number | null;
  /** This quarter's operating cash flow and the three before it. */
  trailingOperating: number | null;
  trailingFreeCashFlow: number | null;
}

export interface RevenueTrend {
  month: string;
  revenue: number;
  yoy: number | null;
  mom: number | null;
}

/** The change from `before` as a share of it, measured against its size so a loss turning to profit reads as a rise. */
function growth(
  now: number | null | undefined,
  before: number | null | undefined
): number | null {
  if (now === null || now === undefined) return null;

  if (before === null || before === undefined || before === 0) return null;

  return (now - before) / Math.abs(before);
}

/** A part of a whole; `null` where the whole is not above zero, as an insurer's revenue in a quarter of investment losses, since a loss would read as a gain. */
const share = (part: number | null, whole: number | null) =>
  part === null || whole === null || whole <= 0 ? null : part / whole;

// Half a quarter: a last day further than this from the one looked for is another quarter's.
const QUARTER_SLACK_DAYS = 45;

/**
 * Finds the day `months` before the one at an index of `days` (`YYYY-MM-DD`), or after it where
 * negative, as the index of the nearest; `undefined` where none is within `slack` days of it.
 */
function dayFinder(days: readonly string[], slack: number) {
  const epochDays = days.map(dateEpochDay);

  return (index: number, months: number): number | undefined => {
    const target = dateEpochDay(
      Temporal.PlainDate.from(days[index]).subtract({ months }).toString()
    );

    const apart = (each: number) => Math.abs(epochDays[each] - target);
    const nearest = minBy(range(days.length), apart);

    return nearest !== undefined && apart(nearest) <= slack
      ? nearest
      : undefined;
  };
}

/**
 * Finds the quarter `months` before the one at an index of `quarters`, by the nearest last day
 * rather than by month, since a fiscal year counted in weeks ends a quarter in May and the next
 * in September; `undefined` where none ended near it.
 */
const quarterFinder = (quarters: readonly { periodEnd: string }[]) =>
  dayFinder(
    quarters.map(({ periodEnd }) => periodEnd),
    QUARTER_SLACK_DAYS
  );

/** The sum of four quarters' figures; `null` where one is missing. */
function yearOf(
  quarters: readonly (number | null | undefined)[]
): number | null {
  let sum = 0;

  for (const each of quarters) {
    if (each === null || each === undefined) return null;

    sum += each;
  }

  return sum;
}

// The par value of a Taiwan share until its company changes it, which splits the shares as many ways.
const PAR_VALUE = 10;

/** The par value of a Taiwan share on `date` (`YYYY-MM-DD`), as the splits up to it left it. */
export const parValueOn = (splits: readonly Split[], date: string): number =>
  splits.reduce(
    (value, { exDate, ratio, reduction }) =>
      reduction || exDate > date ? value : value / ratio,
    PAR_VALUE
  );

/**
 * Everything that changed how many shares one is: the splits, and each stock dividend with an
 * ex-date as the split it amounts to at the par value of that day.
 */
export function shareChanges(
  dividends: readonly Dividend[],
  splits: readonly Split[]
): Split[] {
  const paid = dividends.flatMap(({ stock, stockExDate }): Split[] => {
    if (stock <= 0 || stockExDate === null) return [];

    const parValue = parValueOn(splits, stockExDate);

    return [{ exDate: stockExDate, ratio: 1 + stock / parValue }];
  });

  return [...splits, ...paid];
}

/**
 * How many shares one of `from`'s is on `to` (`YYYY-MM-DD`), which may be the earlier day. A
 * figure per share of `from`'s is divided by this to stand on `to`'s.
 */
export function sharesGrown(
  splits: readonly Split[],
  from: string,
  to: string
): number {
  if (to < from) return 1 / sharesGrown(splits, to, from);

  let grown = 1;

  for (const { exDate, ratio } of splits) {
    if (exDate > from && exDate <= to) grown *= ratio;
  }

  return grown;
}

/** The shares a quarter's EPS was worked out over; `null` where its figures do not tell. */
function countedShares({ netIncome, eps }: QuarterStatement): number | null {
  const shares = netIncome === null || !eps ? 0 : netIncome / eps;

  return shares > 0 ? shares : null;
}

// A company's results count a capital reduction once it takes effect, which its shares trade on
// only weeks later, under a new certificate.
const REDUCTION_LEAD_DAYS = 90;

/**
 * The day whose shares each statement's EPS counts, oldest first as given. A company often files
 * before the deadline `knownFrom` may be, so where shares went ex or split between a quarter's end
 * and that day, or were reduced soon after it, the shares its EPS was worked out over tell which
 * side of it the filing fell on.
 */
function sharesDays(
  statements: readonly QuarterStatement[],
  changes: readonly Split[]
): string[] {
  const days: string[] = [];

  for (const [index, statement] of statements.entries()) {
    const { periodEnd, knownFrom, sharesOn } = statement;

    if (sharesOn !== undefined) {
      days.push(sharesOn);
      continue;
    }

    const reducedBy = shiftDate(knownFrom, REDUCTION_LEAD_DAYS);

    const [exDate] = changes
      .filter(
        (change) =>
          change.exDate > periodEnd &&
          change.exDate <= (change.reduction ? reducedBy : knownFrom)
      )
      .map((change) => change.exDate)
      .toSorted();

    const shares = countedShares(statement);
    const before = index > 0 ? countedShares(statements[index - 1]) : null;

    if (exDate === undefined || shares === null || before === null) {
      days.push(knownFrom);
      continue;
    }

    const dayBefore = shiftDate(exDate, -1);
    const after = exDate > knownFrom ? exDate : knownFrom;

    const grown =
      shares / (before * sharesGrown(changes, days[index - 1], dayBefore));

    // Nearer the count from before it went ex than the one after, whichever of the two is larger.
    const change = Math.log(sharesGrown(changes, dayBefore, after));

    const ahead =
      Math.abs(Math.log(grown)) < Math.abs(Math.log(grown) - change);

    days.push(ahead ? (dayBefore < knownFrom ? dayBefore : knownFrom) : after);
  }

  return days;
}

/**
 * Each quarter against the one before and the one a year before, oldest first as given.
 * `changes` are the listing's `shareChanges`, over which an earlier EPS is carried, or `null` where
 * they could not be read, which leaves out every figure they could move.
 */
export function statementMetrics(
  statements: readonly QuarterStatement[],
  changes: readonly Split[] | null
): StatementMetrics[] {
  const days = sharesDays(statements, changes ?? []);

  const quarters = statements.map((statement, index) => ({
    statement,
    sharesOn: days[index],
  }));

  type Quarter = (typeof quarters)[number];

  const epsOn = (day: string, quarter: Quarter | undefined) =>
    changes === null || !quarter || quarter.statement.eps === null
      ? null
      : quarter.statement.eps / sharesGrown(changes, quarter.sharesOn, day);

  const earlier = quarterFinder(statements);

  return quarters.map((quarter, index) => {
    const { statement, sharesOn } = quarter;

    const before = (months: number): Quarter | undefined => {
      const found = earlier(index, months);

      return found === undefined ? undefined : quarters[found];
    };

    const yearAgo = before(12);
    const year = [quarter, before(3), before(6), before(9)];

    return {
      statement,
      revenueYoY: growth(statement.revenue, yearAgo?.statement.revenue),
      revenueQoQ: growth(statement.revenue, before(3)?.statement.revenue),
      grossMargin: share(statement.grossProfit, statement.revenue),
      operatingMargin: share(statement.operatingIncome, statement.revenue),
      netMargin: share(statement.netIncome, statement.revenue),
      sharesOn,
      epsYoY: growth(statement.eps, epsOn(sharesOn, yearAgo)),
      trailingEps: yearOf(year.map((each) => epsOn(sharesOn, each))),
      comparableEps: epsOn(days[days.length - 1], quarter),
    };
  });
}

// A fiscal quarter counted in weeks may end this far into the next calendar quarter.
const SPILL_DAYS = 14;

/** The calendar quarter a period's last day closes, or closed days before. */
export function quarterOf(periodEnd: string) {
  const { year, month } = Temporal.PlainDate.from(periodEnd).subtract({
    days: SPILL_DAYS,
  });

  return { year, quarter: Math.ceil(month / 3) };
}

/** Each balance sheet's ratios, oldest first as given. */
export function balanceSheetMetrics(
  sheets: readonly BalanceSheet[]
): BalanceSheetMetrics[] {
  return sheets.map((sheet) => ({
    sheet,
    currentRatio:
      sheet.currentLiabilities === null
        ? null
        : share(sheet.currentAssets, sheet.currentLiabilities),
    liabilitiesToAssets: share(sheet.totalLiabilities, sheet.totalAssets),
  }));
}

const freeCashFlow = ({ operating, capitalExpenditure }: CashFlow) =>
  capitalExpenditure === null ? null : operating - capitalExpenditure;

/** Each quarter's free cash flow and the four quarters it closes, oldest first as given. */
export function cashFlowMetrics(flows: readonly CashFlow[]): CashFlowMetrics[] {
  const earlier = quarterFinder(flows);

  return flows.map((flow, index) => {
    const year = [0, 3, 6, 9].map((months): CashFlow | undefined => {
      const found = earlier(index, months);

      return found === undefined ? undefined : flows[found];
    });

    return {
      flow,
      freeCashFlow: freeCashFlow(flow),
      trailingOperating: yearOf(year.map((quarter) => quarter?.operating)),
      trailingFreeCashFlow: yearOf(
        year.map((quarter) => quarter && freeCashFlow(quarter))
      ),
    };
  });
}

/** Each month against the one before and the same month a year before, oldest first as given. */
export function revenueTrend(
  monthly: readonly MonthlyRevenue[]
): RevenueTrend[] {
  const byMonth = new Map(monthly.map((each) => [each.month, each.revenue]));

  return monthly.map(({ month, revenue }) => ({
    month,
    revenue,
    yoy: growth(revenue, byMonth.get(shiftMonth(month, -12))),
    mom: growth(revenue, byMonth.get(shiftMonth(month, -1))),
  }));
}

/**
 * What a distribution pays in cash per share of `date`'s, over the listing's `shareChanges`. It is
 * paid on the shares held before its ex day, so one that goes ex together with stock counts that
 * stock too.
 */
const cashOn = (
  { cash, cashExDate }: Dividend,
  changes: readonly Split[],
  date: string
) =>
  cashExDate === null
    ? 0
    : cash / sharesGrown(changes, shiftDate(cashExDate, -1), date);

/** The day a year before one, both `YYYY-MM-DD`. */
const yearBefore = (date: string) =>
  Temporal.PlainDate.from(date).subtract({ years: 1 }).toString();

// How far a distribution's ex day moves from one year to the next.
const EX_DAY_SLACK_DAYS = 60;

/**
 * The ex days through `date` (`YYYY-MM-DD`) that make up a year's distributions. Each counts until
 * the one a year after it comes, or for as long past its year as that one may be late, so a year
 * neither holds two of an annual distribution nor none as its day moves. A special one, paid apart
 * from those that come every year, is owed no other and counts for its year alone.
 */
function yearOfExDays(dividends: readonly Dividend[], date: string) {
  const days = uniq(
    dividends.flatMap(({ cash, cashExDate }) =>
      cash > 0 && cashExDate !== null && cashExDate <= date ? [cashExDate] : []
    )
  );

  const nearest = dayFinder(days, EX_DAY_SLACK_DAYS);

  // Each the other's nearest, so a month's distribution is not taken for the one before it.
  const paired = (index: number, months: number) => {
    const other = nearest(index, months);

    return other !== undefined && nearest(other, -months) === index;
  };

  const followed = days.map((_, index) => paired(index, -12));
  const recurring = days.map((_, index) => paired(index, 12));

  const special = (index: number) => {
    const before = yearBefore(days[index]);

    return (
      !recurring[index] &&
      days.some(
        (day, other) => recurring[other] && day > before && day < days[index]
      )
    );
  };

  const since = yearBefore(date);
  const overdueSince = shiftDate(since, -EX_DAY_SLACK_DAYS);

  return new Set(
    days.filter(
      (exDate, index) =>
        !followed[index] &&
        (exDate > since || (exDate > overdueSince && !special(index)))
    )
  );
}

/**
 * Cash of a year's distributions as of `date` (`YYYY-MM-DD`), per share of `date`'s once the
 * listing's `shareChanges` are carried over.
 */
export function trailingCash(
  dividends: readonly Dividend[],
  changes: readonly Split[],
  date: string
): number {
  const counted = yearOfExDays(dividends, date);

  return sumBy(dividends, (dividend) =>
    dividend.cashExDate !== null && counted.has(dividend.cashExDate)
      ? cashOn(dividend, changes, date)
      : 0
  );
}

/** What went ex over a calendar year. */
export interface DistributionYear {
  year: number;
  /** Per share of today's, so a stock dividend or split since reads as no cut. */
  cash: number;
  /** As distributed, per share of then at its par value. */
  stock: number;
}

/** What a listing has distributed and what it has decided on. */
export interface DistributionRecord {
  /** `trailingCash` as of today. */
  trailingCash: number;
  /** Oldest first from the first year with any through this one, whose rest may still come; none where nothing went ex over them. */
  years: DistributionYear[];
  /** Those with an ex or a payment day still to come or not yet set, oldest first. */
  ahead: Dividend[];
}

/**
 * A listing's distributions by the year they went ex, `count` years through `today`'s
 * (`YYYY-MM-DD`), over its `shareChanges`. One with a day not set and nothing dated over the last
 * year is taken for a gap in the source rather than one ahead.
 */
export function distributionRecord(
  dividends: readonly Dividend[],
  changes: readonly Split[],
  today: string,
  count: number
): DistributionRecord {
  const thisYear = Temporal.PlainDate.from(today).year;
  const wentEx = (date: string | null) => date !== null && date <= today;

  const years = range(thisYear - count + 1, thisYear + 1).map(
    (year): DistributionYear => {
      const within = (date: string | null) =>
        wentEx(date) && date?.startsWith(`${year}-`) === true;

      return {
        year,
        cash: sumBy(dividends, (each) =>
          within(each.cashExDate) ? cashOn(each, changes, today) : 0
        ),
        stock: sumBy(dividends, ({ stock, stockExDate }) =>
          within(stockExDate) ? stock : 0
        ),
      };
    }
  );

  const since = yearBefore(today);

  const comes = ({
    announced,
    cash,
    cashExDate,
    cashPaidOn,
    stock,
    stockExDate,
  }: Dividend) => {
    const days = [
      ...(cash > 0 ? [cashExDate, cashPaidOn] : []),
      ...(stock > 0 ? [stockExDate] : []),
    ];

    return (
      days.some((date) => date !== null && date > today) ||
      (days.includes(null) &&
        [announced, ...days].some((date) => date !== null && date > since))
    );
  };

  return {
    trailingCash: trailingCash(dividends, changes, today),
    years: dropWhile(years, ({ cash, stock }) => cash === 0 && stock === 0),
    ahead: dividends.filter(comes),
  };
}

/** The lines a statement goes down by, from what it sold to what its owners keep. */
export const IncomeLine = {
  Revenue: "revenue",
  GrossProfit: "gross-profit",
  OperatingIncome: "operating-income",
  NetIncome: "net-income",
} as const;

export type IncomeLine = (typeof IncomeLine)[keyof typeof IncomeLine];

/** What takes a statement from one of its lines to the next, whole where it does not split it. */
export const IncomeItem = {
  Cost: "cost",
  OperatingExpenses: "operating-expenses",
  /** Other operating gains and losses, and anything else the statement counts there. */
  OtherOperating: "other-operating",
  AllOperating: "all-operating",
  CostAndOperating: "cost-and-operating",
  BelowOperating: "below-operating",
  AllAfterCost: "all-after-cost",
  Everything: "everything",
} as const;

export type IncomeItem = (typeof IncomeItem)[keyof typeof IncomeItem];

export interface IncomeChange {
  item: IncomeItem;
  /** Negative where it lowers the line after it. */
  amount: number;
}

/** A line of a quarter with what led to it from the line before. */
export interface IncomeStep {
  line: IncomeLine;
  amount: number;
  /** They add up to the difference from the line before; none for the first. */
  changes: IncomeChange[];
}

/** What lies between two lines of a statement that splits nothing between them. */
function unsplit(from: IncomeLine, to: IncomeLine): IncomeItem {
  if (to === IncomeLine.GrossProfit) return IncomeItem.Cost;

  const afterCost = from !== IncomeLine.Revenue;

  if (to === IncomeLine.OperatingIncome) {
    return afterCost ? IncomeItem.AllOperating : IncomeItem.CostAndOperating;
  }

  if (from === IncomeLine.OperatingIncome) return IncomeItem.BelowOperating;

  return afterCost ? IncomeItem.AllAfterCost : IncomeItem.Everything;
}

/** A quarter's way from its revenue to its net income by the lines it reports, passing over one it does not, as a bank's gross profit. */
export function incomePath({
  revenue,
  grossProfit,
  operatingExpenses,
  operatingIncome,
  netIncome,
}: QuarterStatement): IncomeStep[] {
  const lines = [
    { line: IncomeLine.Revenue, amount: revenue },
    { line: IncomeLine.GrossProfit, amount: grossProfit },
    { line: IncomeLine.OperatingIncome, amount: operatingIncome },
    { line: IncomeLine.NetIncome, amount: netIncome },
  ];

  const steps: IncomeStep[] = [];

  for (const { line, amount } of lines) {
    if (amount === null) continue;

    const before = steps.at(-1);

    if (!before) {
      steps.push({ line, amount, changes: [] });
      continue;
    }

    const change = amount - before.amount;
    const item = unsplit(before.line, line);

    const split =
      item === IncomeItem.AllOperating && operatingExpenses !== undefined
        ? [
            { item: IncomeItem.OperatingExpenses, amount: -operatingExpenses },
            {
              item: IncomeItem.OtherOperating,
              amount: change + operatingExpenses,
            },
          ].filter((each) => each.amount !== 0)
        : [{ item, amount: change }];

    steps.push({ line, amount, changes: split });
  }

  return steps;
}

// ISO weekday numbering, Monday 1 to Sunday 7.
const FRIDAY = 5;

/** A week's close over trailing EPS; `null` where the four quarters behind it add up to no profit or are not all on file. */
export interface WeeklyMultiple {
  /** The day its bar is dated, `YYYY-MM-DD`. */
  date: string;
  pe: number | null;
}

/**
 * Each weekly bar's close over the trailing EPS that was public by its last session, so results out
 * inside a week count in its close and a past multiple never leans on results the market had not
 * seen, on the shares of that session, since the close is a price for one of those, over the
 * listing's `shareChanges`. `through` is the newest bar's last session, which the bar's own time
 * does not tell; an earlier one is taken to close its week on the Friday.
 */
export function priceToEarnings(
  market: Market,
  bars: readonly Candle[],
  {
    statements,
    changes,
    through,
  }: {
    statements: readonly QuarterStatement[];
    changes: readonly Split[];
    through: string;
  }
): WeeklyMultiple[] {
  const metrics = statementMetrics(statements, changes);

  return bars.map((bar, index): WeeklyMultiple => {
    const date = candleDate(market, bar.time);

    const friday = shiftDate(
      date,
      FRIDAY - Temporal.PlainDate.from(date).dayOfWeek
    );

    const last = index + 1 < bars.length ? friday : through;

    const known = metrics.findLast(
      ({ statement }) => statement.knownFrom <= last
    );

    if (!known || known.trailingEps === null || known.trailingEps <= 0) {
      return { date, pe: null };
    }

    const grown = sharesGrown(changes, known.sharesOn, last);

    return { date, pe: (bar.close * grown) / known.trailingEps };
  });
}

/** Years of weekly closes a multiple is set against, however far back the bars handed in reach. */
const MULTIPLE_YEARS = 3;

/** Where a listing's multiple has stood over the weeks that had one. */
export interface MultipleRange {
  weeks: number;
  low: { date: string; pe: number };
  high: { date: string; pe: number };
  median: number;
  /** The middle half of the weeks, a quarter of them at or below `from` and a quarter at or above `to`. */
  middle: { from: number; to: number };
  /** The share of the weeks the multiple now is above; `null` while there is none now. */
  above: number | null;
}

/** What a listing trades at against its trailing earnings, now and over the last three years' weeks. */
export interface EarningsValuation {
  /** The last day of the newest quarter on file, whose trailing EPS the multiple now is over. */
  periodEnd: string;
  /** The session of the newest close. */
  asOf: string;
  close: number;
  /** On the shares of that close; `null` while the last four quarters' are not all on file. */
  trailingEps: number | null;
  /** `null` where the trailing EPS is no profit or is not known. */
  priceToEarnings: number | null;
  /** Each week of them its bars reach through `asOf`, a past one over the results public by it and the newest at `priceToEarnings`. */
  weeks: WeeklyMultiple[];
  /** `null` where no week had a multiple. */
  range: MultipleRange | null;
}

function multipleRange(
  weeks: readonly WeeklyMultiple[],
  now: number | null
): MultipleRange | null {
  const priced = weeks.flatMap(({ date, pe }) =>
    pe === null ? [] : [{ date, pe }]
  );

  const low = minBy(priced, ({ pe }) => pe);
  const high = maxBy(priced, ({ pe }) => pe);

  if (!low || !high) return null;

  const multiples = priced.map(({ pe }) => pe);

  return {
    weeks: priced.length,
    low,
    high,
    median: median(multiples),
    middle: { from: percentile(multiples, 25), to: percentile(multiples, 75) },
    above:
      now === null
        ? null
        : multiples.filter((pe) => pe < now).length / multiples.length,
  };
}

/** A listing's multiple of its trailing earnings from its bars as traded and its filings, `null` without a statement or a finished session. */
export function earningsValuation(
  market: Market,
  {
    weekly,
    daily,
    statements,
    changes,
  }: {
    weekly: readonly Candle[];
    /** Its `finishedBars`, the last of which the newest week is priced at. */
    daily: readonly Candle[];
    statements: readonly QuarterStatement[];
    /** The listing's `shareChanges`. */
    changes: readonly Split[];
  }
): EarningsValuation | null {
  const newest = statementMetrics(statements, changes).at(-1);
  const session = daily.at(-1);

  if (!newest || !session) return null;

  // Before a session opens, or while a listing is halted, the newest close is of an earlier day's shares.
  const asOf = candleDate(market, session.time);

  const since = yearsBefore(
    market,
    MULTIPLE_YEARS,
    new Date(session.time * 1000)
  );

  // A week whose first session is still under way has no close yet.
  const bars = weekly.filter(({ time }) => {
    const date = candleDate(market, time);

    return date >= since && date <= asOf;
  });

  const latest = bars.at(-1);

  if (!latest) return null;

  const trailingEps =
    newest.trailingEps === null
      ? null
      : newest.trailingEps / sharesGrown(changes, newest.sharesOn, asOf);

  const multiple =
    trailingEps === null || trailingEps <= 0
      ? null
      : session.close / trailingEps;

  const past = priceToEarnings(market, bars, {
    statements,
    changes,
    through: asOf,
  }).slice(0, -1);

  // A quarter on file is out, however long before the deadline a past week counts it from.
  const weeks = [
    ...past,
    { date: candleDate(market, latest.time), pe: multiple },
  ];

  return {
    periodEnd: newest.statement.periodEnd,
    asOf,
    close: session.close,
    trailingEps,
    priceToEarnings: multiple,
    weeks,
    range: multipleRange(weeks, multiple),
  };
}
