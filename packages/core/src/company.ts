import { orderBy, sumBy } from "es-toolkit";

import { Market } from "./market.ts";

/** The markets some source has the parts of a company's revenue in. */
export const REVENUE_MIX_MARKETS: ReadonlySet<Market> = new Set([Market.US]);

/** Someone who runs a company. */
export interface Officer {
  name: string;
  /** In the source's words. */
  title: string;
}

/** What a company says of itself, as its exchange or a data provider keeps it. */
export interface CompanyProfile {
  /** Its registered name. */
  name: string;
  /** What it does, in the source's words; `null` where the source has none, as Taiwan's exchanges do. */
  description: string | null;
  /** The year, or the day (`YYYY-MM-DD`), it was founded. */
  founded: string | null;
  /** The exchange-local date it listed, `YYYY-MM-DD`. */
  listedOn: string | null;
  employees: number | null;
  address: string | null;
  /** An `http` or `https` address. */
  website: string | null;
  /** In the source's order. */
  officers: Officer[];
  /** The exchange-local date the source drew it up, or it was read where the source gives none, `YYYY-MM-DD`. */
  asOf: string;
}

/** A part of a quarter's revenue, by what was sold or where. */
export interface RevenuePart {
  name: string;
  /** Below zero for what is taken off between parts. */
  revenue: number;
  /** Its share of the parts the company breaks its revenue into, from 0 to 1; `null` where the source gives none, as for one below zero. */
  share: number | null;
  /** Against the same quarter a year before; `null` where the company did not report the part then. */
  onYear: number | null;
}

/** What one quarter's revenue came from. */
export interface RevenueQuarter {
  /** The quarter's last day, `YYYY-MM-DD`. */
  periodEnd: string;
  parts: Pick<RevenuePart, "name" | "revenue" | "share">[];
}

/** What a company's revenue comes from, as its filings break it down. */
export interface RevenueMix {
  currency: string;
  /** The newest quarter's last day, `YYYY-MM-DD`. */
  periodEnd: string;
  /** The day it was reported, `YYYY-MM-DD`; `null` where the source gives none. */
  reportedOn: string | null;
  revenue: number;
  /** The segments the company reports by, which some draw by region. */
  segments: RevenuePart[];
  /** Where its revenue came from; none where it does not say. */
  regions: RevenuePart[];
  /** The newest quarters by segment, oldest first. */
  quarters: RevenueQuarter[];
}

/** What a company's place in its industry is measured by, the larger the higher. */
export const RankedFigure = {
  MarketValue: "market-value",
  /** The last four quarters' net income. */
  NetIncome: "net-income",
  /** The newest month's revenue. */
  MonthlyRevenue: "monthly-revenue",
  /** That month against the same one a year before. */
  RevenueGrowth: "revenue-growth",
  /** The last four quarters' net income over the newest book value. */
  ReturnOnEquity: "return-on-equity",
  DividendYield: "dividend-yield",
} as const;

export type RankedFigure = (typeof RankedFigure)[keyof typeof RankedFigure];

/** How a company's newest session closed, or stands so far. */
export interface MemberSession {
  /** Exchange-local, `YYYY-MM-DD`. */
  date: string;
  close: number;
  /** From its reference price; `null` where its exchange gives none, as TPEx on the day a listing goes ex. */
  change: number | null;
}

/** A listed company of an industry. */
export interface IndustryMember {
  symbol: string;
  name: string;
  /** The shares its listing trades as; `null` where the source gives none. */
  shares: number | null;
  /** Its newest session; `null` where it has not traded or no quote of it reads. */
  session: MemberSession | null;
  /** Cash paid on a share over the last year, which its close makes a yield of where `figures` holds none; `null` where it paid none or the source does not say. */
  dividends: number | null;
  /** Its other figures, of those its market's sources have. */
  figures: Partial<Record<RankedFigure, number | null>>;
}

/** An industry as a source classes companies in it. */
export interface IndustryMembers {
  /** What the source calls it. */
  name: string;
  members: IndustryMember[];
  /** Whether the source lists its companies' sessions, so one without has none to ask for. */
  sessionsListed: boolean;
  /** The month its companies' revenue is of, `YYYY-MM`; `null` where none reports any by the month. */
  revenueMonth: string | null;
}

/** A company's place by one figure among its industry's companies that have it. */
export interface IndustryRank {
  figure: RankedFigure;
  value: number | null;
  /** From 1, the largest; `null` where it has no such figure. */
  place: number | null;
  /** How many have one, itself among them. */
  of: number;
}

/** How many of an industry's companies moved so far. */
export interface MoveBand {
  /** The least they moved either way, as a fraction. */
  from: number;
  up: number;
  down: number;
}

/** An industry over its newest session, by its companies that traded in it. */
export interface IndustrySession {
  /** Exchange-local, `YYYY-MM-DD`. */
  date: string;
  /** What its companies' market value gained in all, as a fraction; `null` where none's shares are known. */
  percent: number | null;
  up: number;
  down: number;
  flat: number;
  /** Those that moved, the widest moves first. */
  bands: MoveBand[];
}

/** One of an industry's companies beside the others. */
export interface IndustryPeer {
  symbol: string;
  name: string;
  marketValue: number;
  place: number;
  /** Its move over the industry's newest session, as a fraction; `null` where it did not trade in it or its exchange gives none. */
  percent: number | null;
}

/** Where a company stands in its industry, and what the industry did over its newest session. */
export interface IndustryStanding {
  industry: string;
  companies: number;
  ranks: IndustryRank[];
  revenueMonth: string | null;
  /** `null` while none of its companies has a session to read. */
  session: IndustrySession | null;
  /** The largest by market value, and the company itself where it is not among them. */
  peers: IndustryPeer[];
}

const MOVE_BANDS = [0.07, 0.05, 0.03, 0];

/** How many of an industry's largest companies are named. */
export const INDUSTRY_PEERS = 10;

function figureOf(member: IndustryMember, figure: RankedFigure): number | null {
  const { session, dividends, figures } = member;

  if (figure === RankedFigure.MarketValue) return marketValueOf(member);

  if (figure === RankedFigure.DividendYield && dividends !== null) {
    return session && dividends / session.close;
  }

  return figures[figure] ?? null;
}

const moveOf = ({ close, change }: { close: number; change: number }) => {
  const before = close - change;

  return before > 0 ? change / before : 0;
};

const marketValueOf = ({ shares, session }: IndustryMember) =>
  shares === null || session === null ? null : shares * session.close;

/** The members that moved in the session of `date`, or ended it where they began. */
const tradedOn = (members: readonly IndustryMember[], date: string) =>
  members.flatMap(({ symbol, shares, session }) =>
    session?.date === date && session.change !== null
      ? [{ symbol, shares, close: session.close, change: session.change }]
      : []
  );

function industrySession(
  date: string,
  traded: ReturnType<typeof tradedOn>
): IndustrySession {
  const moves = traded.map(moveOf);

  const before = sumBy(
    traded,
    ({ shares, close, change }) => (shares ?? 0) * (close - change)
  );

  return {
    date,
    percent:
      before > 0
        ? sumBy(traded, ({ shares, change }) => (shares ?? 0) * change) / before
        : null,
    up: moves.filter((move) => move > 0).length,
    down: moves.filter((move) => move < 0).length,
    flat: moves.filter((move) => move === 0).length,
    bands: MOVE_BANDS.map((from, index) => {
      const below = MOVE_BANDS[index - 1] ?? Number.POSITIVE_INFINITY;

      const within = moves.filter(
        (move) => Math.abs(move) >= from && Math.abs(move) < below
      );

      return {
        from,
        up: within.filter((move) => move > 0).length,
        down: within.filter((move) => move < 0).length,
      };
    }),
  };
}

/** Where `symbol` stands among its industry's companies; `null` where the industry does not hold it. */
export function industryStanding(
  symbol: string,
  { name, members, revenueMonth }: IndustryMembers
): IndustryStanding | null {
  const own = members.find((member) => member.symbol === symbol);

  if (!own) return null;

  const ranks = Object.values(RankedFigure).flatMap(
    (figure): IndustryRank[] => {
      const theirs = members
        .map((member) => figureOf(member, figure))
        .filter((value) => value !== null);

      const value = figureOf(own, figure);

      return theirs.length === 0
        ? []
        : [
            {
              figure,
              value,
              place:
                value === null
                  ? null
                  : theirs.filter((each) => each > value).length + 1,
              of: theirs.length,
            },
          ];
    }
  );

  // ISO dates sort as text, and a company that did not trade keeps an older one.
  const date = members
    .flatMap(({ session }) => (session ? [session.date] : []))
    .toSorted()
    .at(-1);

  const traded = date === undefined ? [] : tradedOn(members, date);
  const moves = new Map(traded.map((each) => [each.symbol, moveOf(each)]));

  const largest = orderBy(
    members.flatMap((member) => {
      const marketValue = marketValueOf(member);

      return marketValue === null
        ? []
        : [
            {
              symbol: member.symbol,
              name: member.name,
              marketValue,
              percent: moves.get(member.symbol) ?? null,
            },
          ];
    }),
    [({ marketValue }) => marketValue],
    ["desc"]
  ).map((peer, index): IndustryPeer => ({ ...peer, place: index + 1 }));

  return {
    industry: name,
    companies: members.length,
    ranks,
    revenueMonth,
    session: date === undefined ? null : industrySession(date, traded),
    peers: largest.filter(
      (peer) => peer.place <= INDUSTRY_PEERS || peer.symbol === symbol
    ),
  };
}
