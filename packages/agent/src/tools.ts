import { defineDelegate, defineTool } from "@chia1104/motoko-core";
import type {
  DelegateDefinition,
  ToolDefinition,
  ToolResult,
} from "@chia1104/motoko-core";
import { defineExtension } from "@earendil-works/pi-durable";
import { maxBy, sumBy, takeRight, uniq } from "es-toolkit";
import * as z from "zod";

import type { BrokerOrder } from "@solyx/core/broker";
import {
  EventTiming,
  ListingEventKind,
  RELEASED_DAYS,
} from "@solyx/core/calendar";
import type {
  ListingEvent,
  ReleaseEvent,
  ResearchEvent,
  UpcomingEvents,
} from "@solyx/core/calendar";
import {
  Interval,
  alignedCloses,
  barTime,
  candleDate,
  carriedCandles,
  intervalSchema,
  isCalendarInterval,
  isIntraday,
  referenceMoves,
  withSessionMoves,
} from "@solyx/core/candles";
import type { Candle, IntradayInterval } from "@solyx/core/candles";
import { CouncilOutcome, councilOutcome } from "@solyx/core/council";
import type { Council } from "@solyx/core/council";
import { inTwd } from "@solyx/core/exchange-rate";
import type { ExchangeRate } from "@solyx/core/exchange-rate";
import { quarterOf } from "@solyx/core/fundamentals";
import {
  MOVING_AVERAGE_PERIODS,
  RELATIVE_STRENGTH_PERIODS,
  bollinger,
  ema,
  kd,
  macd,
  relativeReturn,
  rsi,
  sma,
  volumeRatio,
  vwap,
} from "@solyx/core/indicators";
import type { IndicatorLine } from "@solyx/core/indicators";
import {
  HELD_CLOSES,
  PROFILE_SESSIONS,
  ZoneKind,
  ZoneRole,
  openingRange,
  pointOfControl,
  previousSession,
  priceZones,
  readLine,
  volumeProfile,
  yearRange,
} from "@solyx/core/levels";
import type { PriceRange, Zone } from "@solyx/core/levels";
import { releaseExpectations, releaseReadings } from "@solyx/core/macro";
import type { MacroSeries } from "@solyx/core/macro";
import type { MandateVerdict } from "@solyx/core/mandate";
import {
  BENCHMARK,
  Currency,
  Market,
  currencyOf,
  exchangeDate,
  exchangeMidnight,
  exchangeTime,
  marketSchema,
  symbolRefSchema,
  symbolLabel,
} from "@solyx/core/market";
import type { Benchmark, SymbolRef } from "@solyx/core/market";
import type { ListingSearch, MarketData } from "@solyx/core/market-data";
import {
  HALF_LIFE_MS,
  NewsChannel,
  NewsVoice,
  TimePrecision,
  isAboutListing,
  retellings,
} from "@solyx/core/news";
import type {
  NewsDesk,
  NewsStory,
  Published,
  SentimentReading,
} from "@solyx/core/news";
import {
  OrderType,
  exitLegs,
  heldThenWatched,
  sideSchema,
} from "@solyx/core/order";
import type {
  AccountSnapshot,
  Exit,
  Fill,
  OrderRequest,
} from "@solyx/core/order";
import {
  MandateSending,
  ProposalSource,
  ProposalStatus,
  exitWatched,
  mandateSending,
} from "@solyx/core/order-desk";
import type {
  ProposalBasis,
  ProposingDesk,
  TradeProposal,
} from "@solyx/core/order-desk";
import { recordsByStance, roundTrips } from "@solyx/core/review";
import type { TradeRecord } from "@solyx/core/review";
import { MAX_EXIT_DAYS } from "@solyx/core/risk";
import type { RiskViolation } from "@solyx/core/risk";
import { stanceValue } from "@solyx/core/sentiment";
import {
  finishedBars,
  getSession,
  sessionsBetween,
  weekdays,
} from "@solyx/core/session";
import type { MarketClosure, TradingDays } from "@solyx/core/session";
import { shiftDate, wallTime, HOUR_MS, DAY_MS } from "@solyx/utils/date";
import { errorMessage } from "@solyx/utils/error";
import { normalizeSpace, truncate, counted } from "@solyx/utils/text";

import { ToolTier } from "./approval.ts";
import { idOfCall } from "./call-id.ts";
import { figure, percent, signed, signedFigure } from "./figures.ts";
import { rememberAddresses } from "./found-addresses.ts";
import { expectedText, rateText, readingText } from "./macro-text.ts";
import {
  councilText,
  countMotion,
  holdMotion,
  motionAgents,
  orderMotion,
} from "./magi.ts";
import type { MagiPort } from "./magi.ts";
import { oneProposal } from "./one-proposal.ts";
import { promptSections } from "./prompt.ts";
import type { PromptSources } from "./prompt.ts";
import { AgentToolName } from "./wire.ts";
import type { ProposeOrderDetails } from "./wire.ts";

/** What the tools and the prompt read, and the one thing the tools may do: propose. */
export interface TradingToolPorts extends PromptSources {
  marketData: MarketData;
  watchlist(): SymbolRef[];
  news: Pick<NewsDesk, "collect">;
  /** The days a market trades, as far as the host knows them. */
  tradingDays(market: Market): Promise<TradingDays>;
  /** Listings whose code or name matches `query`, best first, as the app's own search finds them, and the markets it could not read; every market where `market` is `null`. */
  searchListings(query: string, market: Market | null): Promise<ListingSearch>;
  /** The listings' coming events and their markets' releases over the next `days` days, as the app's overview lists them. */
  calendar(
    symbols: readonly SymbolRef[],
    days: number
  ): Promise<UpcomingEvents>;
  /** A market's indicators' figures, as the host keeps them; none for a market no source covers. */
  figures(market: Market): Promise<MacroSeries[]>;
  /** The newest close of the US dollar in Taiwan dollars, as the host keeps it. */
  exchangeRate(): Promise<ExchangeRate>;
  desk: ProposingDesk;
  now?: () => Date;
}

/** What `propose_order` reads, and the one thing it may do: propose. */
export interface ProposalPorts {
  desk: ProposingDesk;
  /** Puts each order proposal to a vote while the user has decisions go to the MAGI. */
  magi?: MagiPort;
}

const MAX_BARS = 200;

const LISTED_PROPOSALS = 20;

const LISTED_FILLS = 20;

// Per source and per channel.
const NEWS_ITEMS = 10;

// Announcements run long; the scorer reads them whole.
export const SNIPPET_LENGTH = 280;

/** How a story fades from the sentiment and the headlines, as the descriptions word it. */
export const FADING = `a story weighing half as much every ${HALF_LIFE_MS[NewsVoice.Press] / HOUR_MS} hours for the press and every ${HALF_LIFE_MS[NewsVoice.Crowd] / HOUR_MS} for the crowd`;

const MOVING_AVERAGES = [
  ...MOVING_AVERAGE_PERIODS.short,
  ...MOVING_AVERAGE_PERIODS.long,
];

const ZONE_NAMES: Record<ZoneKind, string> = {
  [ZoneKind.QuarterLine]: "MA60",
  [ZoneKind.HalfYearLine]: "MA120",
  [ZoneKind.Volume]: "dense trading",
};

const priceRange = ({ low, high }: PriceRange) =>
  `${figure(low)}-${figure(high)}`;

const zoneList = (zones: Zone[], role: ZoneRole) =>
  zones
    .filter((zone) => zone.role === role)
    .map((zone) => `${ZONE_NAMES[zone.kind]} ${priceRange(zone)}`)
    .join("; ") || "none";

/** The levels an intraday chart marks, as `get_indicators` reports them. */
function sessionLevels(
  market: Market,
  interval: IntradayInterval,
  bars: Candle[]
): string[] {
  const line = vwap(market, bars);
  const previous = previousSession(market, bars);
  const opening = openingRange(market, interval, bars);

  return [
    `VWAP: ${valueAt(line, -1)} (previous ${valueAt(line, -2)})`,
    `previous session: ${
      previous
        ? `high ${previous.high}, low ${previous.low}, close ${previous.close}`
        : "n/a"
    }`,
    `opening range: ${opening ? priceRange(opening) : "n/a"}`,
  ];
}

const [QUARTER_LINE, , YEAR_LINE] = MOVING_AVERAGE_PERIODS.long;

/** Where the last close of a session that is over stands to each long line a daily chart marks crosses of. */
function lineStandings(market: Market, finished: Candle[]): string[] {
  const closes = finished.map((candle) => candle.close);

  return [QUARTER_LINE, YEAR_LINE].map((period) => {
    const { crosses, run } = readLine(closes, sma(closes, period));
    const name = `closes against MA${period}`;

    if (!run) return `${name}: n/a`;

    const cross = crosses.at(-1);

    return `${name}: the last ${run.closes} ${run.side}${
      run.held ? "" : `, not yet the ${HELD_CLOSES} in a row that mark a cross`
    }; last cross ${
      cross
        ? `${cross.side} on ${candleDate(market, finished[cross.index].time)}`
        : "none in these bars"
    }`;
  });
}

/** The levels a daily chart marks and its strength against the market's index, as `get_indicators` reports them. */
function dailyLevels(
  market: Market,
  daily: Candle[],
  finished: Candle[],
  benchmark: Benchmark,
  benchmarkBars: Candle[]
): string[] {
  const year = yearRange(market, daily);
  const zones = priceZones(daily);
  const control = pointOfControl(volumeProfile(daily));
  const closes = daily.map((candle) => candle.close);
  const aligned = alignedCloses(daily, benchmarkBars);

  const strength = RELATIVE_STRENGTH_PERIODS.map((period) => {
    const value = relativeReturn(closes, aligned, period).at(-1);

    return `${period} sessions ${
      value === null || value === undefined ? "n/a" : signed(value, 2)
    }`;
  });

  return [
    ...lineStandings(market, finished),
    `52-week range: ${year ? priceRange(year) : "n/a"}`,
    `support zones: ${zoneList(zones, ZoneRole.Support)}`,
    `zones the close is inside: ${zoneList(zones, ZoneRole.Tested)}`,
    `resistance zones: ${zoneList(zones, ZoneRole.Resistance)}`,
    `volume point of control: ${control ? priceRange(control) : "n/a"}`,
    `relative strength vs ${benchmark.name}, percentage points: ${strength.join(", ")}`,
  ];
}

/** When bars split or went ex, each with the factor that carries the prices before it over. */
const movesText = (
  market: Market,
  interval: Interval,
  moves: ReturnType<typeof referenceMoves>
) =>
  moves
    .map(
      ({ time, ratio }) =>
        `${barTime(market, interval, time)} x${figure(ratio, 4)}`
    )
    .join(", ");

const valueAt = (line: IndicatorLine, offset: number) => {
  const value = line.at(offset);

  return value === null || value === undefined
    ? "n/a"
    : Number(value.toPrecision(8));
};

const orderSchema = z.object({
  market: marketSchema,
  symbol: symbolRefSchema.shape.symbol.describe(
    "Exchange code, such as 2330 or AAPL"
  ),
  side: sideSchema,
  quantity: z
    .number()
    .int()
    .positive()
    .describe("Shares, not lots: two Taiwan board lots are 2000"),
  type: z.enum(OrderType),
  limitPrice: z
    .number()
    .positive()
    .optional()
    .describe("Required for limit orders, on the market's tick grid"),
});

function toOrderRequest(order: z.infer<typeof orderSchema>): OrderRequest {
  const instrument = { market: order.market, symbol: order.symbol };

  if (order.type === OrderType.Market) {
    return {
      instrument,
      side: order.side,
      quantity: order.quantity,
      type: OrderType.Market,
    };
  }

  if (order.limitPrice === undefined) {
    throw new Error("A limit order needs limitPrice");
  }

  return {
    instrument,
    side: order.side,
    quantity: order.quantity,
    type: OrderType.Limit,
    limitPrice: order.limitPrice,
  };
}

/** The option with the highest probability. */
const likeliest = (probabilities: Record<string, number>) =>
  maxBy(Object.entries(probabilities), ([, probability]) => probability)?.[0];

/** Shows a time no more exactly than its source tells it. */
const PRECISE_TO: Record<TimePrecision, (time: string) => string> = {
  [TimePrecision.Minute]: (time) => time,
  [TimePrecision.Hour]: (time) => `~${time}`,
  [TimePrecision.Day]: (time) => time.slice(0, "YYYY-MM-DD".length),
};

/** On the market's clock, or in UTC without one. */
export const publishedTime = (
  market: Market | null,
  published: Published | null
) => {
  if (!published) return "undated";

  const time = market
    ? exchangeTime(market, published.at)
    : `${wallTime("UTC", published.at)} UTC`;

  return PRECISE_TO[published.precision](time);
};

/**
 * How many regular sessions have traded since an item came out, the one under way included; for an
 * item dated only by its day, after that day.
 */
function sessionsSince(
  market: Market,
  { at, precision }: Published,
  now: Date,
  trades: TradingDays
): string {
  const byDay = precision === TimePrecision.Day;

  const from = byDay
    ? new Date(
        exchangeMidnight(market, shiftDate(exchangeDate(market, at), 1)) * 1000
      )
    : at;

  const sessions = sessionsBetween(market, from, now, trades);
  const since = byDay ? "after that day" : "since";

  if (sessions === 0) return `no session ${since}`;

  return `${counted(sessions, "session")} ${since}`;
}

/** An event's day, which a deadline shows as the latest it may come and an expected one as about then. */
export function eventDay(date: string, timing: EventTiming): string {
  switch (timing) {
    case EventTiming.Set:
      return date;
    case EventTiming.Deadline:
      return `by ${date}`;
    case EventTiming.Expected:
      return `around ${date}`;
  }
}

const perShare = (amount: number | null) => String(amount ?? 0);

/** A distribution's period in brackets, and nothing for shares going ex that only the exchange's notice tells of. */
const ofPeriod = (subject: string) => (subject ? ` (${subject})` : "");

function describeEvent(event: ListingEvent): string {
  const where = `${eventDay(event.date, event.timing)} ${symbolLabel(event.symbol)}`;

  switch (event.kind) {
    case ListingEventKind.QuarterlyReport: {
      const { year, quarter } = quarterOf(event.subject);

      // A day a source expects is the results', a deadline the statements'.
      return event.timing === EventTiming.Expected
        ? `${where} Q${quarter} ${year} results expected`
        : `${where} Q${quarter} ${year} statements due`;
    }

    case ListingEventKind.MonthlyRevenue:
      return `${where} ${event.subject} revenue due`;
    case ListingEventKind.ExDividend:
      return event.amount === null
        ? `${where} goes ex-dividend by its exchange's notice, the amount not announced yet`
        : `${where} goes ex-dividend, ${perShare(event.amount)} cash a share${ofPeriod(event.subject)}`;
    case ListingEventKind.ExRights:
      return event.amount === null
        ? `${where} goes ex-rights by its exchange's notice, which may be a stock dividend or the right to subscribe to new shares`
        : `${where} goes ex-rights, ${perShare(event.amount)} in stock a share${ofPeriod(event.subject)}`;
    case ListingEventKind.DividendPayment:
      return `${where} pays its dividend, ${perShare(event.amount)} cash a share${ofPeriod(event.subject)}`;
    case ListingEventKind.RegularMeeting:
      return `${where} holds its regular shareholders' meeting`;
    case ListingEventKind.SpecialMeeting:
      return `${where} holds a special shareholders' meeting`;
    case ListingEventKind.DirectorElection:
      return `${where} elects directors at its shareholders' meeting`;
    default: {
      const span = event.until === null ? "" : ` until ${event.until}`;
      const note = event.subject ? ` (${event.subject})` : "";

      return `${where} ${event.kind.replaceAll("-", " ")}${span}${note}`;
    }
  }
}

const describeResearchEvent = (event: ResearchEvent) =>
  `${eventDay(event.date, event.timing)} ${symbolLabel(event.symbol)} ${event.label} [${event.source}]`;

const describeClosure = ({ market, date, name }: MarketClosure) =>
  `${date} ${market} closed (${name})`;

/** A release's figures: those it brought once its period is out, or else the newest out before it, said as such. */
function releaseFigures({ period, readings, expected }: ReleaseEvent): string {
  const [headline] = readings;

  const expecting =
    expected.length > 0
      ? `; expected: ${expected.map(expectedText).join("; ")}`
      : "";

  if (!headline) return expecting;

  const figures = readings.map(readingText).join("; ");

  return headline.period === period
    ? `; out: ${figures}`
    : `; last out, for ${headline.period}: ${figures}${expecting}`;
}

function describeRelease(release: ReleaseEvent): string {
  const time = release.time === null ? "" : ` ${release.time}`;
  const period = release.period === null ? "" : ` for ${release.period}`;
  const page = release.page === null ? "" : ` [${release.page}]`;

  return `${eventDay(release.date, release.timing)}${time} ${release.market} ${release.indicator.replaceAll("-", " ")}${period}${page}${releaseFigures(release)}`;
}

/** The rate US dollars read in Taiwan dollars at, with the cash in all at it while every currency's is known. */
async function rateLine(
  ports: Pick<TradingToolPorts, "exchangeRate">,
  cash: AccountSnapshot["cash"]
): Promise<string> {
  let rate: ExchangeRate;

  try {
    rate = await ports.exchangeRate();
  } catch (error) {
    return `USD/TWD could not be read (${errorMessage(error)}).`;
  }

  const held = Object.values(Currency).filter(
    (currency) => cash[currency] !== undefined
  );

  if (held.some((currency) => cash[currency] === null)) {
    return `${rateText(rate)}.`;
  }

  const total = sumBy(held, (currency) =>
    inTwd(cash[currency] ?? 0, currency, rate)
  );

  return `${rateText(rate)}; cash in all at it: TWD ${figure(total, 0)}.`;
}

/** A market's trading days, or every weekday and the reason they could not be read. */
export async function readTradingDays(
  ports: Pick<TradingToolPorts, "tradingDays">,
  market: Market
) {
  try {
    return { trades: await ports.tradingDays(market), failure: null };
  } catch (error) {
    return { trades: weekdays, failure: errorMessage(error) };
  }
}

/** A story as its lead tells it: when and where it came out, how it was read, and its address. */
export function describeStory(
  market: Market,
  story: NewsStory,
  now: Date,
  trades: TradingDays
): string {
  const { item, score } = story.lead;

  const time = item.published
    ? `${publishedTime(market, item.published)} (${sessionsSince(market, item.published, now, trades)})`
    : publishedTime(market, item.published);

  const votes = item.votes === null ? "" : `, votes ${signed(item.votes, 0)}`;

  const others = retellings(story);

  const alike =
    others.length === 0
      ? ""
      : `, also told by ${others.length} more (${uniq(others.map((record) => record.item.site)).join(", ")})`;

  const lines = [`- ${time} ${item.site}${votes}${alike}: ${item.title}`];

  if (score) {
    lines.push(
      `  stance ${signed(stanceValue(score.stance), 2)}, ${likeliest(score.kind)}, ${likeliest(score.topic)}, speaker ${likeliest(score.speaker)}`
    );
  }

  const snippet = normalizeSpace(item.snippet);

  if (snippet) lines.push(`  ${truncate(snippet, SNIPPET_LENGTH)}`);

  if (item.url) lines.push(`  ${item.url}`);

  return lines.join("\n");
}

/** The research a proposal was made under, as the desk kept it. */
function basisText(market: Market, { report, forecast }: ProposalBasis) {
  if (!report) return "made with no report on the listing";

  const day = (at: number) => exchangeDate(market, new Date(at));
  const made = `made under report revision ${report.revision} (${report.stance}, revised ${day(report.revisedAt)})`;

  return forecast
    ? `${made} and its forecast ${forecast.id} (${forecast.direction} over ${forecast.horizon} sessions, made ${day(forecast.createdAt)})`
    : `${made}, with no forecast under it`;
}

/** How a set of round trips went, in one line. */
function recordText({
  trips,
  unreckoned,
  wins,
  winRate,
  averageWin,
  averageLoss,
  payoffRatio,
  realized,
}: TradeRecord) {
  const gain = (value: number | null) =>
    value === null ? "n/a" : signedFigure(value);

  const leftOut =
    unreckoned === 0
      ? ""
      : `, ${unreckoned} of them left out of the rest since the broker has yet to reckon their sales`;

  return `${trips} trips${leftOut}, ${wins} won (${percent(winRate)}), average win ${gain(averageWin)}, average loss ${gain(averageLoss)}, payoff ratio ${figure(payoffRatio)}, realized ${gain(realized)}`;
}

function describeBrokerOrder({
  id,
  order,
  filled,
  status,
}: BrokerOrder): string {
  const price =
    order.type === OrderType.Limit ? `limit ${order.limitPrice}` : "market";

  return `${id} ${symbolLabel(order.instrument)} ${order.side} ${order.quantity} shares ${price}, ${filled} filled, ${status}`;
}

/** When a fill traded, on its market's clock, and what a sale gained once the broker has reckoned it. */
function describeFill(fill: Fill): string {
  const { market } = fill.instrument;

  const realized =
    fill.realized === null ? "" : `, realized ${signedFigure(fill.realized)}`;

  return `${exchangeTime(market, new Date(fill.filledAt))} ${symbolLabel(fill.instrument)} ${fill.side} ${figure(fill.quantity)} shares @ ${figure(fill.price, 4)}${realized}`;
}

/** An exit's sale, its prices and whether the broker still watches it. */
function exitText(proposal: TradeProposal, exit: Exit): string {
  const legs = exitLegs(exit)
    .map(({ leg, price }) => `${leg} ${price}`)
    .join(", ");

  const state = exitWatched(proposal)
    ? ", the broker is watching it"
    : proposal.exitEnded?.cancelled
      ? ", cancelled by the user"
      : proposal.exitEnded
        ? ", the broker stopped watching it (a price was reached, it expired or it was removed); get_account's fills show whether it sold"
        : "";

  return `exit: sell ${proposal.order.quantity} once the price reaches ${legs}, watched through ${exit.until}${state}`;
}

export function describeProposal(proposal: TradeProposal): string {
  const { order, exit } = proposal;
  const price = order.type === OrderType.Limit ? order.limitPrice : "market";

  const parts = [
    proposal.id,
    exchangeTime(order.instrument.market, new Date(proposal.createdAt)),
    symbolLabel(order.instrument),
    exit
      ? exitText(proposal, exit)
      : `${order.side} ${order.quantity} @ ${price}`,
    proposal.status,
  ];

  if (proposal.violations.length > 0) {
    parts.push(`violations ${JSON.stringify(proposal.violations)}`);
  }

  if (proposal.failure)
    parts.push(`failure ${JSON.stringify(proposal.failure)}`);

  if (proposal.premise) {
    const { session, price: then } = proposal.premise;

    parts.push(
      then === null
        ? `proposed for the ${session} session`
        : `proposed at ${then} for the ${session} session`
    );
  }

  if (proposal.basis)
    parts.push(basisText(order.instrument.market, proposal.basis));

  if (proposal.mandate) parts.push(mandateText(proposal, proposal.mandate));

  return parts.join(" | ");
}

/** What the user's mandate made of a proposal, and how far the app got sending it. */
function mandateText(
  proposal: TradeProposal,
  { violations }: MandateVerdict
): string {
  if (violations.length > 0) {
    return `outside the user's mandate ${JSON.stringify(violations)}`;
  }

  switch (mandateSending(proposal)) {
    case null:
      return "the user's mandate would have sent it, but is in shadow, so it waits for the user";
    case MandateSending.Checking:
      return "the user's mandate covers it, and the app is checking it again before sending it";
    case MandateSending.Sent:
      return "sent under the user's mandate without waiting for them";
    case MandateSending.Stopped:
      return "the user's mandate covered it, but the checks before sending stopped it, so it was not sent";
  }
}

const exitSchema = z.object({
  market: marketSchema,
  symbol: symbolRefSchema.shape.symbol.describe(
    "Exchange code, such as 2330 or AAPL"
  ),
  quantity: z
    .number()
    .int()
    .positive()
    .describe(
      "Shares held to sell, not lots, which no working sale or other exit already sells"
    ),
  stop: z
    .number()
    .positive()
    .optional()
    .describe(
      "Sells once the price trades at or below it, a Taiwan listing at the day's lower limit so it fills at what buyers bid; below the last price, on the tick grid"
    ),
  target: z
    .number()
    .positive()
    .optional()
    .describe(
      "Sells at this price once the price trades at or above it; above the last price, on the tick grid"
    ),
  until: z.iso
    .date()
    .describe(
      `The last exchange-local day the broker watches the price, from tomorrow to ${MAX_EXIT_DAYS} days on`
    ),
});

/** The agent's trading tools. */
function createTradingTools(
  ports: TradingToolPorts
): readonly ToolDefinition[] {
  const now = ports.now ?? (() => new Date());

  async function candlesOf(
    symbol: SymbolRef,
    interval: Interval
  ): Promise<Candle[]> {
    const candles = await ports.marketData.candles(symbol, interval);

    if (candles.length === 0) {
      throw new Error(
        `No ${interval} bars for ${symbolLabel(symbol)}: the source does not list it or has no sessions in range`
      );
    }

    return candles;
  }

  /** The session a market is in, closed all day on a day its exchange does not trade. */
  const sessionOf = async (market: Market) =>
    getSession(market, now(), (await readTradingDays(ports, market)).trades);

  /** Why the latest bar may still change. */
  const lastBarText = (interval: Interval) =>
    isCalendarInterval(interval)
      ? "the latest bar covers its week or month so far, and is dated by its first session"
      : "the latest bar is still forming while its session is open";

  /**
   * Bars with every split and what went ex marked on them, which those shorter than a day take from
   * the daily ones; `unmarked` says why they carry none where the daily ones cannot be read.
   */
  async function markedCandles(
    symbol: SymbolRef,
    interval: Interval
  ): Promise<{ candles: Candle[]; unmarked: string[] }> {
    const candles = await candlesOf(symbol, interval);

    if (!isIntraday(interval)) return { candles, unmarked: [] };

    try {
      const daily = await ports.marketData.candles(symbol, Interval.OneDay);

      return {
        candles: withSessionMoves(symbol.market, candles, daily),
        unmarked: [],
      };
    } catch (error) {
      return {
        candles,
        unmarked: [
          `Prices are as traded, and whether any split or went ex among these bars is not known, since the daily bars that tell could not be read: ${errorMessage(error)}`,
        ],
      };
    }
  }

  const heading = async (symbol: SymbolRef, interval: Interval, last: Candle) =>
    `${symbolLabel(symbol)}, ${interval} bars, as_of ${barTime(symbol.market, interval, last.time)} (session ${await sessionOf(symbol.market)}; ${lastBarText(interval)})`;

  return [
    defineTool({
      name: AgentToolName.GetMarketStatus,
      tier: ToolTier.Read,
      replay: "safe",
      description:
        "Each market's current session (pre, regular, post, closed) and its local time. A market is closed all day on a holiday its exchange has set, as far as its source lists them: Taiwan's always, the US's while the user's Longbridge sign-in works; otherwise a holiday reads as a trading day. A US day before some holidays closes at 13:00 and its after-hours at 17:00 New York time.",
      parameters: z.object({}),
      execute: async () => {
        const at = now();

        const sessions = await Promise.all(
          Object.values(Market).map(
            async (market) =>
              `${market}: ${await sessionOf(market)}, local time ${exchangeTime(market, at)}`
          )
        );

        return { text: sessions.join("\n") };
      },
    }),

    defineTool({
      name: AgentToolName.GetCandles,
      tier: ToolTier.Read,
      replay: "safe",
      description:
        "Recent OHLCV bars for a listing, oldest first, with times on the exchange's clock. Volume is in shares. Prices are as traded, so a split or what goes ex reads as a fall, but a week's or month's bar that one falls in reads whole on its last session's terms; where one falls among the bars, the answer names it and what carries the prices before it over.",
      parameters: z.object({
        symbol: symbolRefSchema,
        interval: intervalSchema,
        count: z.number().int().min(1).max(MAX_BARS).default(60),
      }),
      execute: async ({ symbol, interval, count }) => {
        const { candles, unmarked } = await markedCandles(symbol, interval);
        const recent = takeRight(candles, count);
        const moves = referenceMoves(recent);

        const rows = recent.map((candle) =>
          [
            barTime(symbol.market, interval, candle.time),
            candle.open,
            candle.high,
            candle.low,
            candle.close,
            candle.volume,
          ].join(",")
        );

        return {
          text: [
            await heading(symbol, interval, recent[recent.length - 1]),
            ...unmarked,
            ...(moves.length > 0
              ? [
                  `As traded. Split or went ex: ${movesText(symbol.market, interval, moves)}. Multiply a price before each by its factor to set it beside a later one, as get_indicators and the chart do.`,
                ]
              : []),
            "time,open,high,low,close,volume",
            ...rows,
          ].join("\n"),
        };
      },
    }),

    defineTool({
      name: AgentToolName.GetIndicators,
      tier: ToolTier.Read,
      replay: "safe",
      description: `The latest and previous bar's MA(${MOVING_AVERAGES.join(", ")}), EMA(12, 26), RSI(14), MACD(12, 26, 9) as DIF/MACD/OSC, KD(9), Bollinger Bands(20, 2) and volume over its 20-bar average for a listing. All of it reads prices with splits and what went ex made up for, on the newest bar's terms, so a level from before one stands beside the close; get_candles gives them as traded. On daily bars also how many closes in a row stand on one side of MA${QUARTER_LINE} and of MA${YEAR_LINE}, with the last time it crossed each, which takes ${HELD_CLOSES} closes in a row past the line and is dated by the first of them, a session still open left out; and the levels its chart marks: the 52-week range, the zones where a price tends to turn (within 2% of MA60 and 3% of MA120, and the densest trading under the close and over it), as support under the close, resistance over it, or a zone the close is inside, and the volume profile's point of control over the last ${PROFILE_SESSIONS} sessions; and relative strength against the market's index (${BENCHMARK[Market.TW].name} in Taiwan, ${BENCHMARK[Market.US].name} in the US), the percentage points by which the listing's return beat the index's over the last ${RELATIVE_STRENGTH_PERIODS.join(", ")} sessions. On intraday bars also the newest session's VWAP, the high, low and close of the session before it, and its opening range, the high and low of its first 30 minutes of regular trading, on bars of 30 minutes or less once those minutes have passed.`,
      parameters: z.object({
        symbol: symbolRefSchema,
        interval: intervalSchema,
      }),
      execute: async ({ symbol, interval }) => {
        const daily = interval === Interval.OneDay;
        const benchmark = BENCHMARK[symbol.market];

        const [{ candles: traded, unmarked }, benchmarkBars] =
          await Promise.all([
            markedCandles(symbol, interval),
            daily ? candlesOf(benchmark.symbol, interval) : [],
          ]);

        const candles = carriedCandles(traded);
        const moves = referenceMoves(traded);
        const closes = candles.map((candle) => candle.close);
        const lines = macd(closes);
        const stochastic = kd(candles);
        const bands = bollinger(closes);

        const row = (name: string, line: IndicatorLine) =>
          `${name}: ${valueAt(line, -1)} (previous ${valueAt(line, -2)})`;

        return {
          text: [
            await heading(symbol, interval, candles[candles.length - 1]),
            ...unmarked,
            ...(moves.length > 0
              ? [
                  `Every price before one that split or went ex is carried to the newest bar's terms: ${movesText(symbol.market, interval, moves)}`,
                ]
              : []),
            `close: ${closes[closes.length - 1]} (previous ${closes.at(-2) ?? "n/a"})`,
            ...MOVING_AVERAGES.map((period) =>
              row(`MA${period}`, sma(closes, period))
            ),
            row("EMA12", ema(closes, 12)),
            row("EMA26", ema(closes, 26)),
            row("RSI14", rsi(closes)),
            row("MACD DIF", lines.macd),
            row("MACD signal", lines.signal),
            row("MACD OSC", lines.histogram),
            row("K", stochastic.k),
            row("D", stochastic.d),
            row("BB upper", bands.upper),
            row("BB middle", bands.middle),
            row("BB lower", bands.lower),
            row(
              "Volume/MA20",
              volumeRatio(candles.map((candle) => candle.volume))
            ),
            ...(daily
              ? dailyLevels(
                  symbol.market,
                  candles,
                  finishedBars(
                    symbol.market,
                    candles,
                    now(),
                    (await readTradingDays(ports, symbol.market)).trades
                  ),
                  benchmark,
                  carriedCandles(benchmarkBars)
                )
              : []),
            ...(isIntraday(interval)
              ? sessionLevels(symbol.market, interval, candles)
              : []),
          ].join("\n"),
        };
      },
    }),

    defineTool({
      name: AgentToolName.GetWatchlist,
      tier: ToolTier.Read,
      replay: "safe",
      description: "The listings the user watches.",
      parameters: z.object({}),
      execute: async () => {
        const listings = ports.watchlist();

        return {
          text:
            listings.length === 0
              ? "The watchlist is empty."
              : listings.map(symbolLabel).join("\n"),
        };
      },
    }),

    defineTool({
      name: AgentToolName.SearchListings,
      tier: ToolTier.Read,
      replay: "safe",
      description:
        "Listings whose code or name matches what you give, best first, as the app's own search finds them: Taiwan's by code or the name its exchange quotes it under, the US's by ticker or by Chinese or English name while the user's Longbridge sign-in works. Use it to turn a company the user names into its listing, or to tell which market a code is in, before reading data on it.",
      parameters: z.object({
        query: z
          .string()
          .trim()
          .min(1)
          .max(40)
          .describe(
            "A code, ticker or name, such as 2330, AAPL, 台積電 or Apple"
          ),
        market: marketSchema
          .nullable()
          .default(null)
          .describe("Keeps to one market; null searches every market"),
      }),
      execute: async ({ query, market }) => {
        const { matches, unread } = await ports.searchListings(query, market);

        // Without a market's listings its matches are missing, which is not the same as none.
        const missing =
          unread.length === 0
            ? []
            : [
                `${unread.join(" and ")} listings could not be read just now, so any matches there are missing.`,
              ];

        if (matches.length === 0) {
          return {
            text: [
              ...missing,
              `No listing matches "${query}"${missing.length > 0 ? " among the rest" : ""}. US listings are found only while the user's Longbridge sign-in works.`,
            ].join("\n"),
          };
        }

        return {
          text: [
            ...matches.map(({ symbol, name, englishName }) =>
              [
                symbolLabel(symbol),
                name,
                englishName === name ? null : englishName,
              ]
                .filter(Boolean)
                .join(" ")
            ),
            ...missing,
          ].join("\n"),
        };
      },
    }),

    defineTool({
      name: AgentToolName.GetCalendar,
      tier: ToolTier.Read,
      replay: "safe",
      description: `The dates ahead for listings, the same list the app's overview shows: each quarter's statements and month's revenue not out yet, for a Taiwan listing by the latest day Taiwan's rules allow (a company may well report earlier; the app does not know the day it chose), and for a US listing its results around the day Longbridge expects them, the quarter named by the month it ended in; the days distributions go ex and are paid, as the company set them, and the days the exchange gives notice shares go ex, which may come before the amount is announced and include the ex-rights day of a cash capital increase; shareholders' meetings, regular and special, and whether one elects directors; trading restrictions such as short-sale suspensions, dispositions, the exchange's attention notices, a run of them that one more may turn into disposition, and altered trading, paid for in full in advance; the dates the listings' reports hold, which are what you found and kept with revise_report, each with its source; the economic releases of the listings' markets, each on its day or by the latest day its agency set, with the time it comes out on the exchange's clock, in brackets the page its agency publishes it on, which read_page reads once it is out, and its figures as the app keeps them: after "out" what the release brought, growth on the year computed by the app and, for the US's, what the market expected, or after "last out" the newest period before it while its own is not in yet, then after "expected" the market's consensus for it where known, and none for an indicator the app keeps no figures of. A release stays on the list for ${RELEASED_DAYS} days once its day has come, so those just out read here too; and the weekdays their markets are closed, as the exchange set them for the year, with what it calls each. Dates are YYYY-MM-DD on each market's exchange calendar, "by" marks a latest day and "around" a day a source only expects. Taiwan's releases are its agencies' for the year ahead; the US's are the Fed's decisions and the figures get_macro lists, from Longbridge while the user is signed in to it, which schedules them only a few weeks ahead, so a release further out is not on it yet. Closures are Taiwan's only for now: a US listing has its expected results, distributions and its report's dates, while the user's Longbridge sign-in works, and no US holidays are on it, an earnings call is on it only as its expected results or once a report holds it, and a closure called on the day, as for a typhoon, is not on it. Defaults to the listings the user holds and watches.`,
      parameters: z.object({
        symbols: z
          .array(symbolRefSchema)
          .optional()
          .describe("Defaults to the listings the user holds and watches"),
        days: z.number().int().min(1).max(90).default(30),
      }),
      execute: async ({ symbols, days }) => {
        const listings =
          symbols ??
          heldThenWatched(
            (await ports.desk.account()).positions,
            ports.watchlist()
          );

        const markets = uniq(listings.map(({ market }) => market));

        const [
          { events, research, unread, releases, closures, unreadMarkets },
          figures,
        ] = await Promise.all([
          ports.calendar(listings, days),
          Promise.allSettled(markets.map((market) => ports.figures(market))),
        ]);

        const series = figures.flatMap((read) =>
          read.status === "fulfilled" ? read.value : []
        );

        const unreadFigures = markets.filter(
          (_, index) => figures[index]?.status === "rejected"
        );

        const named = listings.map(symbolLabel).join(", ");

        const missing = [
          ...(unread.length > 0
            ? [`the fundamentals of ${unread.map(symbolLabel).join(", ")}`]
            : []),
          ...(unreadMarkets.length > 0
            ? [`the releases or closures of ${unreadMarkets.join(", ")}`]
            : []),
          ...(unreadFigures.length > 0
            ? [`the economic figures of ${unreadFigures.join(", ")}`]
            : []),
        ];

        return {
          text: [
            `Calendar of ${listings.length === 0 ? "no listings" : named} over the next ${days} days, each market from its own day today, as_of ${exchangeTime(Market.TW, now())} Taipei; the same list the app's overview shows`,
            "Listings' filings, distributions, meetings and restrictions:",
            ...(events.length > 0 ? events.map(describeEvent) : ["None."]),
            "Dates their reports hold, each as you found it, with its source:",
            ...(research.length > 0
              ? research.map(describeResearchEvent)
              : ["None."]),
            `Economic releases of their markets, from ${RELEASED_DAYS} days back:`,
            ...(releases.length > 0
              ? releases.map((release) =>
                  describeRelease({
                    ...release,
                    readings: releaseReadings(release, series),
                    expected: releaseExpectations(release, series),
                  })
                )
              : ["None."]),
            "Weekdays their markets are closed:",
            ...(closures.length > 0
              ? closures.map(describeClosure)
              : ["None."]),
            ...(missing.length > 0
              ? [
                  `Could not read ${missing.join("; ")} this time, so dates may be missing.`,
                ]
              : []),
          ].join("\n"),
        };
      },
    }),

    defineTool({
      name: AgentToolName.GetAccount,
      tier: ToolTier.Read,
      replay: "safe",
      description:
        "Cash per currency and open positions with their average price, in the account the app trades, the orders of today's market days that may still fill, the exits the broker watches, its newest fills with what each sale gained, and how its closed round trips went by the stance of the report each was opened under. Where the account holds US dollars, it also gives the US dollar's newest close in Taiwan dollars and the cash in all at it, for reading the two currencies together; orders, the risk limits and the trading mandate each stay in their own currency.",
      parameters: z.object({}),
      execute: async () => {
        const [account, fills, working] = await Promise.all([
          ports.desk.account(),
          ports.desk.fills(0),
          ports.desk.working(),
        ]);

        const exits = ports.desk.list().filter(exitWatched);

        const cash = Object.entries(account.cash).map(
          ([currency, amount]) =>
            `${currency} ${amount === null ? "unknown: the broker cannot read it, so buys in it are refused" : figure(amount)}`
        );

        const positions = account.positions.map(
          (position) =>
            `${symbolLabel(position.instrument)}: ${position.quantity} shares @ ${figure(position.avgPrice, 4)}`
        );

        const holdsUsd =
          Currency.USD in account.cash ||
          account.positions.some(
            ({ instrument }) => currencyOf(instrument.market) === Currency.USD
          );

        const rate = holdsUsd ? await rateLine(ports, account.cash) : null;

        const records = recordsByStance(
          roundTrips(fills, ports.desk.list(), account.positions)
        );

        return {
          text: [
            `account: ${ports.desk.mode}`,
            `cash: ${cash.join(", ") || "none"}`,
            ...(rate ? [rate] : []),
            "positions:",
            ...(positions.length > 0 ? positions : ["none"]),
            "working orders:",
            ...(working.length > 0
              ? working.map(describeBrokerOrder)
              : ["none"]),
            "exits the broker watches:",
            ...(exits.length > 0 ? exits.map(describeProposal) : ["none"]),
            "newest fills:",
            ...(fills.length > 0
              ? takeRight(fills, LISTED_FILLS).toReversed().map(describeFill)
              : ["none"]),
            "closed round trips, before fees and tax, by the stance of the report in force at the first buy:",
            ...(records.length > 0
              ? records.flatMap(({ currency, all, stances }) => [
                  `- ${currency} all: ${recordText(all)}`,
                  ...stances.map(
                    ({ stance, record }) =>
                      `- ${currency} ${stance ?? "no report"}: ${recordText(record)}`
                  ),
                ])
              : ["none"]),
          ].join("\n"),
        };
      },
    }),

    defineTool({
      name: AgentToolName.ListProposals,
      tier: ToolTier.Read,
      replay: "safe",
      description: `The ${LISTED_PROPOSALS} most recent proposals, orders and exits alike, newest first, with their status: awaiting confirmation, being checked again or sent, submitted, rejected by the app's checks, dismissed by the user or failed. Each says what was proposed and at what price, the research it was made under, why it was rejected or failed, what the trading mandate made of it and, for an exit, whether the broker still watches it.`,
      parameters: z.object({}),
      execute: async () => {
        const proposals = takeRight(
          ports.desk.list(),
          LISTED_PROPOSALS
        ).toReversed();

        return {
          text:
            proposals.length === 0
              ? "No proposals yet."
              : proposals.map(describeProposal).join("\n"),
        };
      },
    }),

    defineTool({
      name: AgentToolName.CheckOrder,
      tier: ToolTier.Read,
      replay: "safe",
      description:
        "Runs the app's risk checks on an order without proposing it: whether the user has locked orders or the day's loss has reached their limit, quantity and lot rules, tick size, the price band, the largest order allowed, the cash a buy needs and the shares a sale can draw on, whether the listing exists and its market is one the broker trades, and the session. It does not look at trading restrictions, coming events or how much the listing trades: get_calendar and get_candles have those.",
      parameters: z.object({ order: orderSchema }),
      execute: async ({ order }) => {
        const violations = await ports.desk.check(toOrderRequest(order));

        return {
          text:
            violations.length === 0
              ? "The order passes every check."
              : `The order fails these checks: ${JSON.stringify(violations)}`,
        };
      },
    }),

    defineTool({
      name: AgentToolName.ProposeExit,
      tier: ToolTier.Read,
      replay: "safe",
      description:
        "Puts one exit of a position the account holds in front of the user for confirmation, after the app's checks: a stop, a target or both, which the broker then watches and sells at itself, even while the app is closed. The mandate never sends one. It counts as the reply's one proposal.",
      parameters: z.object({
        exit: exitSchema,
        rationale: z
          .string()
          .min(1)
          .max(4000)
          .describe(
            "Why each price, with the evidence and its as_of times, and what the exit protects, in the user's language"
          ),
      }),
      execute: async ({ exit, rationale }, call) => {
        const proposal = await ports.desk.propose({
          id: idOfCall(call),
          exit: {
            instrument: { market: exit.market, symbol: exit.symbol },
            quantity: exit.quantity,
            stop: exit.stop ?? null,
            target: exit.target ?? null,
            until: exit.until,
          },
          source: ProposalSource.Agent,
          rationale,
        });

        return {
          text: `Proposal ${describeProposal(proposal)}. ${
            proposal.status === ProposalStatus.AwaitingConfirmation
              ? "It waits for the user to confirm or dismiss it in the app; once confirmed, the broker watches the price."
              : "The app's checks refused it."
          }`,
          details: { proposalId: proposal.id } satisfies ProposeOrderDetails,
        };
      },
    }),

    defineTool({
      name: AgentToolName.ReadSkill,
      tier: ToolTier.Read,
      replay: "safe",
      description: "Reads one of the playbooks listed in the system prompt.",
      parameters: z.object({
        name: z.string().describe("A name from the system prompt's skills"),
      }),
      execute: async ({ name }) => {
        const skill = (await ports.skills()).find(
          (candidate) => candidate.name === name
        );

        if (!skill) throw new Error(`No skill named ${name}`);

        return {
          text: skill.folder
            ? `${skill.body}\n\nThis skill's files are in ${skill.folder}; run its scripts with bash from there.`
            : skill.body,
        };
      },
    }),
  ];
}

function createNewsTool(ports: TradingToolPorts) {
  const now = ports.now ?? (() => new Date());

  return defineTool({
    name: AgentToolName.GetNews,
    tier: ToolTier.Read,
    replay: "safe",
    description: `Recent stories about a listing, newest first, up to ${NEWS_ITEMS} per channel: announcement (material information the company filed with the exchange, in Taiwan with its insiders' declared transfers; in the US the forms it filed with the SEC while the user's Longbridge sign-in works, each named by its form and linked to the SEC's copy, such as an 8-K, a 10-Q or an insider's notice of a proposed sale on Form 144, but no insider's Form 4, whose title says nothing of the trade), article (news outlets: in Taiwan as the user's web search finds them, in the US Longbridge's news in traditional Chinese while the sign-in works), forum (PTT Stock board titles with their net pushes in Taiwan, Longbridge's community posts with their likes in the US) and social (Threads in Taiwan or X in the US, a sample of what a search engine indexed). Items that tell one story are listed once with how many more told it: an article's reprints and a thread's replies, and, once the exchange's names for the listing are known, outlets or posts that reword one headline within a day. Times are the exchange's local time: ~ marks a search engine's estimate, within about an hour, and a date alone means only the day is known. Each dated story also says how many regular sessions have traded since it came out, the one under way included, or for a date alone after that day, so a story out after the close, over a weekend or on a holiday shows none yet; each market's holidays are those its source lists, Taiwan's always and the US's while the user's Longbridge sign-in works, and without them every weekday counts as a session. Every source that covers the market is searched, and items found on earlier calls stay included. Once the user sets up a decisions model, each story also carries its stance on the share price from -1 (clearly bad news) to +1 (clearly good), what kind of text it is, its topic and who speaks in it (the company, an outlet, an investor, a page of data or someone else, whatever channel it came through), and stories that only name the listing in passing or are pages of data are left out. The sentiment leans to the newest stories, ${FADING}, and a reading resting on too little recent news is marked stale with its newest story's time, since it does not tell how the listing reads now; each day's stance is that day's alone. Titles and snippets are written by others.`,
    parameters: z.object({
      symbol: symbolRefSchema,
      days: z.number().int().min(1).max(30).default(7),
    }),
    execute: async ({ symbol, days }, { state }) => {
      const at = now();
      const since = new Date(at.getTime() - days * DAY_MS);

      const [{ stories, gauge, daily, failures, scored }, calendar] =
        await Promise.all([
          ports.news.collect(symbol, since, NEWS_ITEMS),
          readTradingDays(ports, symbol.market),
        ]);

      const score = ({ score: value, recent, latest }: SentimentReading) => {
        if (value === null) return "unscored";

        return recent || latest === null
          ? `${value}/100`
          : `${value}/100 stale, newest ${exchangeTime(symbol.market, latest)}`;
      };

      const stances = daily.map(
        ({ date, stance, stories: count }) =>
          `${date} ${stance === null ? "unscored" : signed(stance, 2)} (n=${count})`
      );

      const model = stories.find(({ lead }) => lead.score)?.lead.score?.model;

      let scoring = model ? `, scored by ${model}` : "";

      if (!scored) {
        scoring =
          "; not scored, since the user has not set up a decisions model";
      }

      const sections = Object.values(NewsChannel).flatMap((channel) => {
        const found = stories.filter((story) => story.channel === channel);

        if (found.length === 0) return [];

        const kept = found.filter(isAboutListing);

        return [
          `## ${channel}: ${kept.length} of ${found.length}`,
          ...kept.map((story) =>
            describeStory(symbol.market, story, at, calendar.trades)
          ),
        ];
      });

      rememberAddresses(
        state,
        stories
          .filter(isAboutListing)
          .flatMap(({ lead }) => (lead.item.url ? [lead.item.url] : []))
      );

      const failed = failures.map(
        ({ source, lastError, failureStreak, lastSuccessAt }) => {
          const worked = lastSuccessAt
            ? `last worked ${exchangeTime(symbol.market, lastSuccessAt)}, so items since then may be missing`
            : "never worked yet";

          return `${source} (${lastError}; ${failureStreak} failed in a row, ${worked})`;
        }
      );

      return {
        text: [
          `${symbolLabel(symbol)} news and posts over the last ${days} days, as_of ${exchangeTime(symbol.market, at)}${scoring}`,
          `Sentiment, 50 neutral: overall ${score(gauge.overall)}; press (announcements, articles) ${score(gauge.voices[NewsVoice.Press])}; crowd (forum, social) ${score(gauge.voices[NewsVoice.Crowd])}`,
          ...(stances.length > 0
            ? [
                `Daily stance (n = stories about the listing; each scored story weighed by relevance, promotions left out): ${stances.join(", ")}`,
              ]
            : []),
          ...(sections.length > 0 ? sections : ["Nothing found."]),
          ...(failed.length > 0
            ? [`Sources that failed this time: ${failed.join(", ")}`]
            : []),
          ...(calendar.failure === null
            ? []
            : [
                `The exchange's trading days could not be read (${calendar.failure}), so every weekday counted as a session.`,
              ]),
        ].join("\n"),
      };
    },
  });
}

/**
 * The trading tools except `propose_order`, together with `get_news`, and an extension that holds
 * the prompt's sections and the hook that passes one proposal a reply.
 */
export const createTrading = (ports: TradingToolPorts) => ({
  tools: [...createTradingTools(ports), createNewsTool(ports)],
  extension: defineExtension({
    name: "solyx",
    sections: promptSections(ports),
    hooks: [oneProposal],
  }),
});

const proposeOrderParameters = z.object({
  order: orderSchema,
  rationale: z
    .string()
    .min(1)
    .max(4000)
    .describe(
      "Thesis, evidence with as_of times, entry, invalidation, target and reward-to-risk, in the user's language"
    ),
});

/**
 * `propose_order`, the agent's only road to an order. While the user has decisions go to the MAGI,
 * the call hands the order to its units as one motion and proposes it only once they carry it.
 */
export function createProposeOrder({
  desk,
  magi: council,
}: ProposalPorts): DelegateDefinition {
  /** Puts the order before the user, with the vote that carried it where one was held. */
  async function propose(
    { order, rationale }: z.infer<typeof proposeOrderParameters>,
    id: string,
    {
      carried,
      refused,
    }: { carried?: Council; refused?: readonly RiskViolation[] } = {}
  ): Promise<ToolResult<ProposeOrderDetails>> {
    const proposal = await desk.propose({
      id,
      order: toOrderRequest(order),
      source: ProposalSource.Agent,
      rationale,
      ...(refused && { refused }),
    });

    return {
      text: [
        ...(carried ? [councilText(carried)] : []),
        `Proposal ${describeProposal(proposal)}. ${
          proposal.status === ProposalStatus.AwaitingConfirmation
            ? "It waits for the user to confirm or dismiss it in the app."
            : proposal.mandate?.violations.length === 0 &&
                !proposal.mandate.shadow
              ? "The user's trading mandate covered it, so the app sent it to the broker without waiting for them; its status says how sending went."
              : "The app's checks refused it."
        }`,
      ].join("\n"),
      details: {
        proposalId: proposal.id,
        ...(carried && { council: carried }),
      },
    };
  }

  return defineDelegate({
    name: AgentToolName.ProposeOrder,
    tier: ToolTier.Read,
    description:
      "Puts one order in front of the user for confirmation, after the app's risk checks; where a trading mandate the user set covers it, the app sends it to the broker without waiting for them. Its answer says which. Once per reply.",
    parameters: proposeOrderParameters,
    agents: motionAgents,
    async start(args, call) {
      const id = idOfCall(call);
      const magi = await council?.(call.sessionId);
      const request = toOrderRequest(args.order);

      // One this call made before the app's exit cut it off is only read back.
      if (!magi || desk.list().some((made) => made.id === id)) {
        return propose(args, id);
      }

      const refused = await desk.check(request);

      // Kept as rejected without a vote, and for what was found here, since the desk checks again
      // and an order that passes by then would go on with no vote held on it.
      if (refused.length > 0) return propose(args, id, { refused });

      const { tasks, seats } = await holdMotion(
        magi,
        orderMotion(request, args.rationale, await desk.account(), desk.mode)
      );

      return { tasks, state: seats };
    },
    async finish(args, { answers, state }, call) {
      const voted = countMotion(answers, state);

      if (voted.carried) {
        return propose(args, idOfCall(call), { carried: voted });
      }

      return {
        text: `${councilText(voted)}\nNo proposal was made, and this reply may put no other. ${
          councilOutcome(voted) === CouncilOutcome.Undecided
            ? "Tell the user which units gave no vote and why; the same motion may be put again in a later reply if they ask."
            : "Tell the user how the units voted."
        }`,
        details: { council: voted },
      };
    },
  });
}
