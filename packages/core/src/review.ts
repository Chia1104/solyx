import { mean, sum } from "es-toolkit";

import { Currency, currencyOf, symbolKey } from "./market.ts";
import type { SymbolRef } from "./market.ts";
import type { TradeProposal } from "./order-desk.ts";
import { Side } from "./order.ts";
import type { Fill, Position } from "./order.ts";
import { ReportStance } from "./report.ts";

/** A position in one listing from the buy that opened it to the sale that left none. */
export interface RoundTrip {
  instrument: SymbolRef;
  /** UTC milliseconds of its first buy. */
  openedAt: number;
  /** UTC milliseconds of the sale that closed it. */
  closedAt: number;
  /**
   * What its sales gained in all over the average cost, before fees and tax, in the market's
   * currency; `null` while the broker has yet to reckon one of them.
   */
  realized: number | null;
  /** The stance of the report its first buy was proposed under; `null` where none was in force. */
  stance: ReportStance | null;
}

/** Two sales' gains in all; `null` where either is not reckoned. */
const together = (one: number | null, other: number | null) =>
  one === null || other === null ? null : one + other;

/**
 * The round trips the fills close, oldest first, each opened under the research its first buy's
 * proposal kept. What the account held before the first fill is worked out from what it holds now
 * less what the fills bought and sold, and a position it held then opens no trip, however it was
 * added to, until it is sold off: its first buy, and so its research, is not among the fills.
 */
export function roundTrips(
  fills: readonly Fill[],
  proposals: readonly TradeProposal[],
  holdings: readonly Position[]
): RoundTrip[] {
  const basisOf = new Map(
    proposals.flatMap((proposal) =>
      proposal.brokerOrderId === undefined
        ? []
        : [[proposal.brokerOrderId, proposal.basis] as const]
    )
  );

  // Each listing's shares, and the trip they belong to; `null` for shares held before the fills began.
  const positions = new Map<string, { held: number; trip: RoundTrip | null }>();

  for (const { instrument, quantity } of holdings) {
    positions.set(symbolKey(instrument), { held: quantity, trip: null });
  }

  for (const { instrument, side, quantity } of fills) {
    const position = positions.get(symbolKey(instrument)) ?? {
      held: 0,
      trip: null,
    };

    position.held += side === Side.Buy ? -quantity : quantity;
    positions.set(symbolKey(instrument), position);
  }

  for (const position of positions.values()) {
    position.held = Math.max(position.held, 0);
  }

  const closed: RoundTrip[] = [];

  for (const fill of fills.toSorted((a, b) => a.filledAt - b.filledAt)) {
    const position = positions.get(symbolKey(fill.instrument));

    // Every fill's listing was given one above, so this only narrows the type.
    if (!position) continue;

    if (fill.side === Side.Buy) {
      if (position.held === 0) {
        position.trip = {
          instrument: fill.instrument,
          openedAt: fill.filledAt,
          closedAt: fill.filledAt,
          realized: 0,
          stance: basisOf.get(fill.orderId)?.report?.stance ?? null,
        };
      }

      position.held += fill.quantity;
    } else {
      position.held -= fill.quantity;

      if (position.trip) {
        position.trip.realized = together(
          position.trip.realized,
          fill.realized
        );
      }

      if (position.held <= 0) {
        if (position.trip) {
          closed.push({ ...position.trip, closedAt: fill.filledAt });
        }

        position.held = 0;
        position.trip = null;
      }
    }
  }

  return closed;
}

/**
 * How a set of round trips went: how many gained, and what the average gain was against the average
 * loss. Every figure but `trips` leaves out those the broker has yet to reckon.
 */
export interface TradeRecord {
  trips: number;
  /** The trips the broker has yet to reckon. */
  unreckoned: number;
  wins: number;
  losses: number;
  /** `null` with no trip reckoned. */
  winRate: number | null;
  /** `null` with no wins. */
  averageWin: number | null;
  /** As a loss below zero; `null` with no losses. */
  averageLoss: number | null;
  /** The average win over the size of the average loss; `null` without both. */
  payoffRatio: number | null;
  /** `null` with no trip reckoned. */
  realized: number | null;
}

export function tradeRecord(trips: readonly RoundTrip[]): TradeRecord {
  const gains = trips.flatMap(({ realized }) => realized ?? []);
  const wins = gains.filter((gain) => gain > 0);
  const losses = gains.filter((gain) => gain < 0);
  const averageWin = wins.length > 0 ? mean(wins) : null;
  const averageLoss = losses.length > 0 ? mean(losses) : null;

  return {
    trips: trips.length,
    unreckoned: trips.length - gains.length,
    wins: wins.length,
    losses: losses.length,
    winRate: gains.length > 0 ? wins.length / gains.length : null,
    averageWin,
    averageLoss,
    payoffRatio:
      averageWin !== null && averageLoss !== null
        ? averageWin / -averageLoss
        : null,
    realized: gains.length > 0 ? sum(gains) : null,
  };
}

/** A currency's round trips: all of them, and those opened under each stance, `null` for no report. */
export interface CurrencyRecord {
  currency: Currency;
  all: TradeRecord;
  stances: { stance: ReportStance | null; record: TradeRecord }[];
}

/** The trips' records per currency they were traded in, each stance's only where it opened some. */
export function recordsByStance(trips: readonly RoundTrip[]): CurrencyRecord[] {
  return Object.values(Currency).flatMap((currency) => {
    const theirs = trips.filter(
      ({ instrument }) => currencyOf(instrument.market) === currency
    );

    if (theirs.length === 0) return [];

    const stances = [...Object.values(ReportStance), null].flatMap((stance) => {
      const opened = theirs.filter((trip) => trip.stance === stance);

      return opened.length > 0 ? [{ stance, record: tradeRecord(opened) }] : [];
    });

    return [{ currency, all: tradeRecord(theirs), stances }];
  });
}
