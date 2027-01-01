import { noop, omit, partition, sumBy } from "es-toolkit";

import { errorMessage } from "@solyx/utils/error";

import { BrokerOrderStatus, OrderRefusedError, orderTag } from "./broker.ts";
import type {
  BrokerAdapter,
  BrokerMode,
  BrokerOrder,
  WatchedExitLeg,
} from "./broker.ts";
import type { Forecast } from "./forecast.ts";
import { mandateViolations } from "./mandate.ts";
import type { Mandate, MandateDay, MandateVerdict } from "./mandate.ts";
import {
  currencyOf,
  exchangeDate,
  exchangeMidnight,
  symbolKey,
} from "./market.ts";
import type { Currency, Market, SymbolRef } from "./market.ts";
import { OrderType, Side, exitLegs, realizedIn } from "./order.ts";
import type {
  AccountSnapshot,
  Exit,
  ExitRequest,
  Fill,
  OrderRequest,
} from "./order.ts";
import type { Report } from "./report.ts";
import {
  RiskViolationCode,
  checkExit,
  checkOrder,
  premiseViolations,
  sessionBand,
} from "./risk.ts";
import type {
  OrderPremise,
  PriceLimits,
  RiskLimits,
  RiskViolation,
} from "./risk.ts";
import { getSession, sessionDayAt } from "./session.ts";
import type { TradingDays } from "./session.ts";

export const ProposalSource = {
  Agent: "agent",
  /** An external agent, whose proposals the mandate never covers: each waits for the user. */
  ExternalAgent: "external-agent",
  User: "user",
} as const;

export type ProposalSource =
  (typeof ProposalSource)[keyof typeof ProposalSource];

export const ProposalStatus = {
  AwaitingConfirmation: "awaiting-confirmation",
  /** Claimed for sending, by the user or the mandate, and being checked again. */
  Confirming: "confirming",
  /** It may have reached the broker. */
  Submitting: "submitting",
  Submitted: "submitted",
  Rejected: "rejected",
  Dismissed: "dismissed",
  Failed: "failed",
} as const;

export type ProposalStatus =
  (typeof ProposalStatus)[keyof typeof ProposalStatus];

export const SubmissionFailureCode = {
  /** The broker refused the order, so it holds nothing of it. */
  Refused: "refused",
  /** Placing the order failed without the broker saying it refused it, so it may hold the order. */
  Unknown: "unknown",
  /** The app exited before the broker answered, so it may hold the order. */
  Interrupted: "interrupted",
  /** Its session is over and the broker holds no order under its tag and watches no leg of its exit, so it never took it. */
  Absent: "absent",
} as const;

export type SubmissionFailure =
  | {
      code:
        | typeof SubmissionFailureCode.Refused
        | typeof SubmissionFailureCode.Unknown;
      message: string;
    }
  | {
      code:
        | typeof SubmissionFailureCode.Interrupted
        | typeof SubmissionFailureCode.Absent;
    };

/** What research held of a listing as a proposal for it was made, kept as it stood then. */
export interface ProposalBasis {
  /** The report in force; `null` while the listing had none. */
  report: Pick<Report, "revision" | "revisedAt" | "stance"> | null;
  /** The newest forecast made under that report; `null` while it had none. */
  forecast: Pick<Forecast, "id" | "createdAt" | "direction" | "horizon"> | null;
}

export interface TradeProposal {
  id: string;
  /** The id of the broker it was proposed to, the only one that may take it. */
  broker: string;
  order: OrderRequest;
  source: ProposalSource;
  /** Why this trade: the agent's argument or the user's note. Kept for the review log. */
  rationale: string;
  /** The research it was made under; `null` where the desk kept none. */
  basis: ProposalBasis | null;
  /** What the market stood at as it was made; `null` where the desk kept none, which no confirmation accepts. */
  premise: OrderPremise | null;
  /**
   * What the user's mandate made of an agent's proposal that passed every check; `null` where
   * there was none to ask. One it covered outside shadow the desk sent itself.
   */
  mandate: MandateVerdict | null;
  createdAt: number;
  status: ProposalStatus;
  violations: RiskViolation[];
  brokerOrderId?: string;
  failure?: SubmissionFailure;
  /**
   * The exit whose sale `order` is, which the broker watches and sends itself rather than placing
   * the order as it is confirmed; missing for an order.
   */
  exit?: Exit;
  /** The broker's refs for the exit's legs once it watches them, in `exitLegs` order. */
  exitRefs?: string[];
  /**
   * When the broker stopped watching the exit; `cancelled` where that was the user's cancel alone,
   * and not a leg that sold, expired or was taken off.
   */
  exitEnded?: { at: number; cancelled: boolean };
}

/** Whether the broker watches the proposal's exit now. */
export function exitWatched(proposal: TradeProposal): boolean {
  return (
    proposal.exit !== undefined &&
    proposal.status === ProposalStatus.Submitted &&
    proposal.exitEnded === undefined
  );
}

/**
 * Where the desk keeps proposals across restarts. Synchronous so the desk can claim a
 * proposal before its first await, which is what stops a double click submitting twice.
 */
export interface ProposalStore {
  /** Oldest first. */
  list(): TradeProposal[];
  get(id: string): TradeProposal | undefined;
  add(proposal: TradeProposal): void;
  /** Replaces the stored proposal with the same id. */
  update(proposal: TradeProposal): void;
}

export interface OrderDeskOptions {
  /** The desk is its only holder, so nothing else can reach `placeOrder`. */
  broker: BrokerAdapter;
  store: ProposalStore;
  limits: RiskLimits;
  /**
   * The days a market trades, so an order on a holiday is checked against a closed session. It
   * must answer even while the exchange's days cannot be read.
   */
  tradingDays: (market: Market) => Promise<TradingDays>;
  /**
   * A listing's price limits as its exchange last set them, which a limit price is checked against
   * and a market order sized by. It must answer even while the exchange's lists cannot be read,
   * with `null`: then no limit price is checked against a band, and every market order is refused.
   */
  priceLimits: (symbol: SymbolRef) => Promise<PriceLimits | null>;
  /**
   * Whether the market's source lists a code, which a buy is refused without. It must answer even
   * while the source cannot be read or none covers the market, with `null`: then none is refused.
   */
  listed: (symbol: SymbolRef) => Promise<boolean | null>;
  /**
   * A listing's last price, which a proposal keeps as part of its premise and confirming it reads
   * again. It must answer even while quotes cannot be read, with `null`: then an order's
   * premise holds by its session alone, and every exit is refused.
   */
  lastPrice: (symbol: SymbolRef) => Promise<number | null>;
  /**
   * Whether the user locked orders, read at every check, so a lock refuses proposals and stops
   * those waiting from being sent until it is lifted.
   */
  locked: () => boolean;
  /**
   * The user's mandate, read at every agent proposal and again as one it covers is sent; `null`
   * while the user has none, so every proposal waits for them.
   */
  mandate: () => Mandate | null;
  /**
   * Locks orders as the user's lock does, which the desk asks for once an order it sent under the
   * mandate went unanswered, since whether the account holds it is not known. The host reports a
   * lock it cannot save rather than throwing: the desk sends nothing more under the mandate anyway
   * until it knows.
   */
  lockOrders: () => void;
  /**
   * The most the user lets the account's sales lose in a market's day, per currency, read at
   * every check: once the day's loss reaches it, buys in that currency are refused. A currency left
   * out has no limit.
   */
  maxDailyLoss: () => Partial<Record<Currency, number>>;
  /**
   * The store was put back from a backup. A proposal that waits in it may have been confirmed
   * since the backup was made, so the desk dismisses each as it opens.
   */
  restored: boolean;
  /**
   * What research holds of a listing, which the desk keeps with each proposal for it, so neither
   * the agent nor the user picks what a proposal is reviewed against.
   */
  basis: (symbol: SymbolRef) => ProposalBasis;
  /** Called after every change to a proposal or the account the desk hears of, so whoever shows them can refresh. */
  onChange: () => void;
  now?: () => number;
}

/** The desk as an agent may use it: proposing and reading, never confirming, dismissing or cancelling. */
export type ProposingDesk = Pick<
  OrderDesk,
  "check" | "propose" | "list" | "account" | "fills" | "working" | "mode"
>;

/**
 * The desk as an external agent's tools reach it, which marks every proposal as such an agent's
 * whatever its caller says, so none is ever sent without the user.
 */
export const externalAgentDesk = (desk: ProposingDesk): ProposingDesk => ({
  get mode() {
    return desk.mode;
  },
  check: (order) => desk.check(order),
  propose: (input) =>
    desk.propose({ ...input, source: ProposalSource.ExternalAgent }),
  list: () => desk.list(),
  account: () => desk.account(),
  fills: (...range) => desk.fills(...range),
  working: () => desk.working(),
});

/** The mandate covered it outside shadow, so the desk sends it without the user. */
function sentByMandate({ mandate }: TradeProposal): boolean {
  return mandate !== null && !mandate.shadow && mandate.violations.length === 0;
}

export const MandateSending = {
  /** The desk is checking it again before it sends it. */
  Checking: "checking",
  /** It reached the broker, or may have. */
  Sent: "sent",
  /** The checks before sending refused it or failed, so it waits for the user or was refused. */
  Stopped: "stopped",
} as const;

export type MandateSending =
  (typeof MandateSending)[keyof typeof MandateSending];

/** How far the desk got sending a proposal under the mandate; `null` where the mandate did not have it sent. */
export function mandateSending(proposal: TradeProposal): MandateSending | null {
  if (!sentByMandate(proposal)) return null;

  switch (proposal.status) {
    case ProposalStatus.Confirming:
      return MandateSending.Checking;
    case ProposalStatus.Submitting:
    case ProposalStatus.Submitted:
    case ProposalStatus.Failed:
      return MandateSending.Sent;
    case ProposalStatus.AwaitingConfirmation:
    case ProposalStatus.Rejected:
    case ProposalStatus.Dismissed:
      return MandateSending.Stopped;
  }
}

// A broker's clock may run behind the app's, so a leg placed for a proposal may read as placed a little before it.
const PLACED_SKEW_MS = 60_000;

/** A failure that leaves whether the broker holds the order unknown, until the desk finds it. */
export function mayBeHeld({ status, failure }: TradeProposal): boolean {
  return (
    status === ProposalStatus.Failed &&
    (failure?.code === SubmissionFailureCode.Unknown ||
      failure?.code === SubmissionFailureCode.Interrupted)
  );
}

/** The refs of a placed exit's legs, those among `watched` apart from those the broker no longer watches. */
function legsLeft(
  { exitRefs = [] }: TradeProposal,
  watched: readonly WatchedExitLeg[]
) {
  const [left, gone] = partition(exitRefs, (ref) =>
    watched.some((leg) => leg.ref === ref)
  );

  return { left, gone };
}

/**
 * The only road to an order: `propose`, its checks, then the user's `confirm` or a mandate that
 * covers it. Agents get a `ProposingDesk`; `confirm` must stay behind a user action in the UI.
 */
export class OrderDesk {
  readonly #options: OrderDeskOptions;

  /** The confirmation under way, which the next one waits for. */
  #sending: Promise<unknown> = Promise.resolve();

  /** The exit legs, by ref, the broker stopped watching at the user's request, as it answered each. */
  readonly #cancelledLegs = new Set<string>();

  constructor(options: OrderDeskOptions) {
    this.#options = options;

    // Nobody shows proposals before the desk exists, so these changes are told to no one.
    for (const proposal of options.store.list()) {
      // The app exited mid-submission, so the broker may hold the order: fail it, never resubmit.
      if (proposal.status === ProposalStatus.Submitting) {
        options.store.update({
          ...proposal,
          status: ProposalStatus.Failed,
          failure: { code: SubmissionFailureCode.Interrupted },
        });

        // As for one unanswered: nothing more goes until the user has looked at the account.
        if (sentByMandate(proposal)) options.lockOrders();
      } else if (
        proposal.status === ProposalStatus.Confirming ||
        proposal.status === ProposalStatus.AwaitingConfirmation
      ) {
        // One that waited in a backup may have been confirmed since, and one proposed to another
        // broker was argued on that account, not this one.
        const stale = options.restored || proposal.broker !== options.broker.id;

        // The app exited while checking it again, before anything was sent, so it waits again.
        if (stale || proposal.status === ProposalStatus.Confirming) {
          options.store.update({
            ...proposal,
            status: stale
              ? ProposalStatus.Dismissed
              : ProposalStatus.AwaitingConfirmation,
          });
        }
      }
    }
  }

  list(): TradeProposal[] {
    return this.#options.store.list();
  }

  get mode(): BrokerMode {
    return this.#options.broker.mode;
  }

  /** The id of the broker and account it trades, which every proposal it makes keeps. */
  get brokerId(): string {
    return this.#options.broker.id;
  }

  account(): Promise<AccountSnapshot> {
    return this.#options.broker.getAccount();
  }

  /** The account's fills from `since`, UTC milliseconds, on, oldest first. */
  fills(since: number): Promise<Fill[]> {
    return this.#options.broker.getFills(since);
  }

  /**
   * Asks the broker to cancel the account's order `orderId`, whoever placed it; the account's
   * orders then tell what came of it. Only a user action reaches it.
   */
  async cancel(orderId: string): Promise<void> {
    try {
      await this.#options.broker.cancelOrder(orderId);
    } finally {
      // Whatever the broker answered, the account may have changed.
      this.#options.onChange();
    }
  }

  /**
   * The broker told of a change to the account's orders or fills, such as a fill: the host shows
   * the account anew, and the desk looks for the orders of proposals whose sending went unanswered.
   */
  async brokerChanged(): Promise<void> {
    this.#options.onChange();
    await this.reconcile();
  }

  /** The orders of the account's current market days that may still fill, oldest first. */
  async working(): Promise<BrokerOrder[]> {
    const { broker, now = Date.now } = this.#options;
    const at = new Date(now());

    const since = Math.min(
      ...broker.markets.map(
        (market) => exchangeMidnight(market, exchangeDate(market, at)) * 1000
      )
    );

    return (await broker.getOrders(since)).filter(
      ({ status }) =>
        status === BrokerOrderStatus.Pending ||
        status === BrokerOrderStatus.Working
    );
  }

  /**
   * Finds the orders of proposals whose sending failed without the broker refusing them, by the
   * tag each was placed with: one the broker holds is kept as submitted, and one it does not hold
   * once its session is over failed for good. Never sends anything.
   */
  async reconcile(): Promise<void> {
    const { broker, store, now = Date.now } = this.#options;

    await this.reconcileExits();

    const unsure = store
      .list()
      .filter(
        (proposal) =>
          proposal.broker === broker.id &&
          proposal.exit === undefined &&
          mayBeHeld(proposal)
      );

    if (unsure.length === 0) return;

    // Taken before the orders are read, so a session over by then is over in what they list.
    const at = new Date(now());

    const orders = await broker.getOrders(
      Math.min(...unsure.map(({ createdAt }) => createdAt))
    );

    for (const listed of unsure) {
      const { id, order } = listed;
      const tag = orderTag(id);
      const { instrument, side } = order;
      const over = await this.#sessionOver(listed, at);

      const held = orders.find(
        (placed) =>
          placed.tag === tag &&
          symbolKey(placed.order.instrument) === symbolKey(instrument) &&
          placed.order.side === side
      );

      // Read again after the await: another reconcile may have settled it meanwhile.
      const proposal = store.get(id);

      if (!proposal || !mayBeHeld(proposal)) continue;

      if (held) {
        this.#save({
          ...omit(proposal, ["failure"]),
          status: ProposalStatus.Submitted,
          brokerOrderId: held.id,
        });
      } else if (over) {
        this.#save({
          ...proposal,
          failure: { code: SubmissionFailureCode.Absent },
        });
      }
    }
  }

  /** Whether the session a proposal was made for is over at `at`, so what the broker holds nothing of by then it never took. */
  async #sessionOver(
    { order, premise }: TradeProposal,
    at: Date
  ): Promise<boolean> {
    const { market } = order.instrument;
    const trades = await this.#options.tradingDays(market);

    return (
      premise !== null && sessionDayAt(market, at, trades) > premise.session
    );
  }

  /**
   * The exits the broker watches, and those whose placing went unanswered, by the legs it watches
   * now: one whose placing went unanswered is kept as submitted once every leg is found, and as
   * never placed where none is once its session is over. Once one leg of an exit is no longer
   * watched, since it sold, expired or was taken off, the others are cancelled, so one sale ends
   * the exit. Places nothing.
   */
  async reconcileExits(): Promise<void> {
    const { broker, store, now = Date.now } = this.#options;
    const { exits } = broker;

    if (!exits) return;

    const open = store
      .list()
      .filter(
        (proposal) =>
          proposal.broker === broker.id &&
          proposal.exit !== undefined &&
          (exitWatched(proposal) || mayBeHeld(proposal))
      );

    if (open.length === 0) return;

    // Taken before the legs are read, so a session over by then is over in what they list.
    const at = new Date(now());
    const watched = await exits.watching();

    for (const listed of open) {
      const over = await this.#sessionOver(listed, at);
      // Read again after each await: a cancel or another reconcile may have settled it meanwhile.
      const proposal = store.get(listed.id);

      if (proposal?.exit && mayBeHeld(proposal)) {
        const refs = this.#placedLegs(proposal, proposal.exit, watched);

        // With only some legs found it stays unsettled, since those may still sell its shares.
        if (refs.every((ref) => ref !== undefined)) {
          this.#save({
            ...omit(proposal, ["failure"]),
            status: ProposalStatus.Submitted,
            exitRefs: refs,
          });
        } else if (over && refs.every((ref) => ref === undefined)) {
          this.#save({
            ...proposal,
            failure: { code: SubmissionFailureCode.Absent },
          });
        }
      } else if (proposal && exitWatched(proposal)) {
        const { left, gone } = legsLeft(proposal, watched);

        if (gone.length === 0) continue;

        for (const ref of left) await exits.cancel(ref);

        const ended = store.get(proposal.id);

        if (ended && exitWatched(ended)) this.#endExit(ended, gone);
      }
    }
  }

  /**
   * Keeps `proposal`'s exit as ended, its legs `gone` having no longer been watched as it was looked
   * at: by the user only where the user's cancel took each of those off.
   */
  #endExit(proposal: TradeProposal, gone: readonly string[]): TradeProposal {
    const { now = Date.now } = this.#options;
    const cancelled = gone.every((ref) => this.#cancelledLegs.has(ref));

    // A reconcile may have kept it as ended already.
    if (proposal.exitEnded?.cancelled === cancelled) return proposal;

    return this.#save({ ...proposal, exitEnded: { at: now(), cancelled } });
  }

  /** The refs of `proposal`'s exit legs among those `watched`, `undefined` for one the broker does not watch. */
  #placedLegs(
    { id, order, createdAt }: TradeProposal,
    exit: Exit,
    watched: WatchedExitLeg[]
  ): (string | undefined)[] {
    // A leg another proposal already holds is not this one's.
    const held = new Set(
      this.#options.store
        .list()
        .flatMap((other) => (other.id === id ? [] : (other.exitRefs ?? [])))
    );

    return exitLegs(exit).map(
      ({ leg, price }) =>
        watched.find(
          (placed) =>
            !held.has(placed.ref) &&
            placed.leg === leg &&
            placed.price === price &&
            placed.quantity === order.quantity &&
            symbolKey(placed.instrument) === symbolKey(order.instrument) &&
            placed.placedAt >= createdAt - PLACED_SKEW_MS
        )?.ref
    );
  }

  /**
   * Asks the broker to stop watching exit `id`, a user's action alone; a leg that sold or ended
   * meanwhile is left as it is, and the exit is then kept as ended rather than cancelled.
   */
  async cancelExit(id: string): Promise<TradeProposal> {
    const { broker, store } = this.#options;
    const proposal = store.get(id);

    if (!proposal || !exitWatched(proposal) || !broker.exits) {
      throw new Error(`The broker watches no exit of proposal ${id}`);
    }

    try {
      const { left, gone } = legsLeft(proposal, await broker.exits.watching());

      for (const ref of left) {
        await broker.exits.cancel(ref);
        this.#cancelledLegs.add(ref);
      }

      return this.#endExit(store.get(id) ?? proposal, gone);
    } finally {
      // Whatever the broker answered, what it watches may have changed.
      this.#options.onChange();
    }
  }

  /**
   * Proposes an order, or an exit whose sale the broker sends itself. A caller that may run again
   * after a crash passes the same `id` each time, and gets back the proposal already made under it
   * instead of a second one.
   */
  async propose({
    id = crypto.randomUUID(),
    refused = [],
    ...input
  }: {
    id?: string;
    /** What the caller's own check refused the order for, which refuses it here even where the checks would pass by now. */
    refused?: readonly RiskViolation[];
    source: ProposalSource;
    rationale: string;
  } & (
    | { order: OrderRequest }
    | { exit: ExitRequest }
  )): Promise<TradeProposal> {
    const { store, basis, lastPrice, now = Date.now } = this.#options;
    const made = store.get(id);

    if (made) return made;

    if ("exit" in input) return this.#proposeExit(id, input);

    const [{ violations: found, session, band }, price] = await Promise.all([
      this.#checked(input.order),
      lastPrice(input.order.instrument),
    ]);

    const violations = found.length > 0 ? found : [...refused];
    const passed = violations.length === 0;
    const fromAgent = passed && input.source === ProposalSource.Agent;

    const placed =
      fromAgent && this.#options.mandate()
        ? await this.#placedThatDay(input.order.instrument.market)
        : [];

    // Nothing is awaited from here until the proposal is kept, so one made meanwhile counts in its day.
    const createdAt = now();

    const proposal: TradeProposal = {
      id,
      broker: this.#options.broker.id,
      ...input,
      basis: basis(input.order.instrument),
      premise: { session, price, band },
      mandate: fromAgent
        ? this.#verdict(id, input.order, createdAt, placed)
        : null,
      createdAt,
      status: passed
        ? ProposalStatus.AwaitingConfirmation
        : ProposalStatus.Rejected,
      violations,
    };

    store.add(proposal);
    this.#options.onChange();

    if (!sentByMandate(proposal)) return proposal;

    // A check that fails sends nothing and leaves the proposal waiting for the user.
    return this.#dispatch(proposal, true).catch(
      () => store.get(proposal.id) ?? proposal
    );
  }

  /** The exit as an order to sell its shares, which the broker sends at its prices. */
  async #proposeExit(
    id: string,
    {
      exit: request,
      ...input
    }: { exit: ExitRequest; source: ProposalSource; rationale: string }
  ): Promise<TradeProposal> {
    const { store, basis, now = Date.now } = this.#options;
    const { instrument, quantity, stop, target, until } = request;
    const { violations, session, price } = await this.#checkedExit(id, request);

    const proposal: TradeProposal = {
      id,
      broker: this.#options.broker.id,
      order: { instrument, side: Side.Sell, quantity, type: OrderType.Market },
      exit: { stop, target, until },
      ...input,
      basis: basis(instrument),
      premise: { session, price, band: null },
      // The mandate sends no exit: each waits for the user.
      mandate: null,
      createdAt: now(),
      status:
        violations.length === 0
          ? ProposalStatus.AwaitingConfirmation
          : ProposalStatus.Rejected,
      violations,
    };

    store.add(proposal);
    this.#options.onChange();

    return proposal;
  }

  /** The orders the broker lists from the start of `market`'s day on; `null` where they could not be read. */
  async #placedThatDay(market: Market): Promise<BrokerOrder[] | null> {
    const { broker, now = Date.now } = this.#options;
    const day = exchangeDate(market, new Date(now()));

    return broker
      .getOrders(exchangeMidnight(market, day) * 1000)
      .catch(() => null);
  }

  /**
   * What the mandate makes of an agent's order now, given the orders the broker lists for its day,
   * or `null` while the user has none. Where those could not be read, it covers nothing.
   */
  #verdict(
    id: string,
    order: OrderRequest,
    at: number,
    placed: BrokerOrder[] | null
  ): MandateVerdict | null {
    const mandate = this.#options.mandate();

    if (!mandate) return null;

    return {
      shadow: mandate.shadow,
      violations: mandateViolations(mandate, {
        order,
        broker: this.#options.broker.id,
        currency: currencyOf(order.instrument.market),
        now: at,
        day: placed && this.#mandateDay(id, order, at, placed),
      }),
    };
  }

  /**
   * What went out in the market day of an order made at `at`, besides proposal `id`: every order
   * of that day `placed` under the desk's tag, the user's own confirmed ones among them, as the
   * broker holds it, and each proposal the mandate covered that the broker does not list, as in
   * shadow. A restored backup or an edited store loses or changes proposals but not the broker's
   * orders, so a proposal never stands in for an order the broker lists.
   */
  #mandateDay(
    id: string,
    order: OrderRequest,
    at: number,
    placed: BrokerOrder[]
  ): MandateDay {
    const { market } = order.instrument;
    const day = exchangeDate(market, new Date(at));
    const currency = currencyOf(market);
    const proposals = this.#options.store.list();

    const inDay = ({ instrument }: OrderRequest, time: number) =>
      currencyOf(instrument.market) === currency &&
      exchangeDate(market, new Date(time)) === day;

    const judged = orderTag(id);

    const sent = placed.filter(
      ({ tag, order: made, placedAt }) =>
        tag !== null && tag !== judged && inDay(made, placedAt)
    );

    const atBroker = new Set(sent.map(({ tag }) => tag));

    const covered = [
      ...sent.map((made) => made.order),
      ...proposals
        .filter(
          (proposal) =>
            proposal.id !== id &&
            proposal.mandate?.violations.length === 0 &&
            inDay(proposal.order, proposal.createdAt) &&
            !atBroker.has(orderTag(proposal.id))
        )
        .map((proposal) => proposal.order),
    ];

    return {
      orders: covered.length,
      value: sumBy(covered, (covering) =>
        covering.type === OrderType.Limit
          ? covering.limitPrice * covering.quantity
          : 0
      ),
    };
  }

  /**
   * Checks the proposal again and sends it. Confirmations go one at a time, each checked once the
   * one before it has had the broker's answer, so a check reads the cash, shares and fills that
   * order left. A check that fails sends nothing, so the proposal waits for the user again and the
   * failure is thrown; once the order may have reached the broker, every outcome is kept on the
   * proposal.
   */
  async confirm(id: string): Promise<TradeProposal> {
    return this.#dispatch(this.#pending(id), false);
  }

  /** Sends `pending` once the confirmation before it has had the broker's answer. */
  #dispatch(
    pending: TradeProposal,
    byMandate: boolean
  ): Promise<TradeProposal> {
    // Claim it before any await so a double click cannot submit twice.
    this.#save({ ...pending, status: ProposalStatus.Confirming });

    const confirmed = this.#sending.then(() => this.#send(pending, byMandate));

    // One that fails leaves the next to go on.
    this.#sending = confirmed.catch(noop);

    return confirmed;
  }

  async #send(
    pending: TradeProposal,
    byMandate: boolean
  ): Promise<TradeProposal> {
    const { now = Date.now } = this.#options;

    if (byMandate) {
      const placed = await this.#placedThatDay(pending.order.instrument.market);

      // The user may have changed or revoked the mandate while the orders before it went.
      const mandate = this.#verdict(pending.id, pending.order, now(), placed);

      if (!mandate || mandate.shadow || mandate.violations.length > 0) {
        return this.#save({
          ...pending,
          status: ProposalStatus.AwaitingConfirmation,
          mandate,
        });
      }
    }

    let violations: RiskViolation[];

    try {
      violations = await this.#recheck(pending);
    } catch (error) {
      this.#save(pending);

      throw error;
    }

    violations = this.#lockedMeanwhile(violations);

    if (violations.length > 0) {
      return this.#save({
        ...pending,
        status: ProposalStatus.Rejected,
        violations,
      });
    }

    const sending: TradeProposal = {
      ...pending,
      status: ProposalStatus.Submitting,
      violations,
    };

    if (byMandate && this.#mandateUnsettled()) return this.#save(pending);

    this.#save(sending);

    try {
      const placed = await this.#place(sending);

      return this.#save({
        ...sending,
        status: ProposalStatus.Submitted,
        ...placed,
      });
    } catch (error) {
      const failed = this.#failed(sending, error);

      if (mayBeHeld(failed)) {
        // Nothing more goes until the user has looked at what the account holds.
        if (byMandate) this.#options.lockOrders();

        // The broker may list the order, or watch the exit, already; where that cannot be read, the
        // failure stands.
        void this.reconcile().catch(noop);
      }

      return failed;
    }
  }

  /**
   * What refuses `pending` as it is sent: prices and sessions move after it was proposed, so its
   * premise and every check are read again.
   */
  async #recheck({
    id,
    order,
    exit,
    premise,
  }: TradeProposal): Promise<RiskViolation[]> {
    const { instrument, quantity } = order;

    if (exit) {
      const checked = await this.#checkedExit(id, {
        ...exit,
        instrument,
        quantity,
      });

      return [...premiseViolations(premise, checked), ...checked.violations];
    }

    const [{ session, violations }, price] = await Promise.all([
      this.#checked(order),
      this.#options.lastPrice(instrument),
    ]);

    return [...premiseViolations(premise, { session, price }), ...violations];
  }

  /** Has the broker take the order, or watch the exit, and answers with what it is known by there. */
  async #place({
    id,
    order,
    exit,
  }: TradeProposal): Promise<
    Pick<TradeProposal, "brokerOrderId" | "exitRefs">
  > {
    const { broker } = this.#options;
    const tag = orderTag(id);

    if (!exit) {
      return { brokerOrderId: (await broker.placeOrder(order, tag)).orderId };
    }

    // The checks refuse an exit where the broker watches none.
    if (!broker.exits) throw new OrderRefusedError("The broker takes no exits");

    return {
      exitRefs: await broker.exits.place(
        order.instrument,
        order.quantity,
        exit,
        tag
      ),
    };
  }

  /** Whether an order the mandate sent went unanswered and has not been found or ruled out at the broker yet. */
  #mandateUnsettled(): boolean {
    const { broker, store } = this.#options;

    return store
      .list()
      .some(
        (proposal) =>
          proposal.broker === broker.id &&
          sentByMandate(proposal) &&
          mayBeHeld(proposal)
      );
  }

  /** `violations`, led by `OrdersLocked` where the user locked orders while the checks waited on the broker and the quote. */
  #lockedMeanwhile(violations: RiskViolation[]): RiskViolation[] {
    const locked =
      this.#options.locked() &&
      !violations.some(({ code }) => code === RiskViolationCode.OrdersLocked);

    return locked
      ? [{ code: RiskViolationCode.OrdersLocked }, ...violations]
      : violations;
  }

  /**
   * Keeps a sending the broker did not take as failed, for good: unless the broker refused it, it
   * may hold the order or watch the exit anyway, so nothing sends it again.
   */
  #failed(sending: TradeProposal, cause: unknown): TradeProposal {
    return this.#save({
      ...sending,
      status: ProposalStatus.Failed,
      failure: {
        code:
          cause instanceof OrderRefusedError
            ? SubmissionFailureCode.Refused
            : SubmissionFailureCode.Unknown,
        message: errorMessage(cause),
      },
    });
  }

  /** The exit's checks, with the session it was made in and the price it was checked against. */
  async #checkedExit(id: string, request: ExitRequest) {
    const {
      broker,
      store,
      tradingDays,
      lastPrice,
      locked,
      now = Date.now,
    } = this.#options;

    const { instrument } = request;
    const at = new Date(now());
    const trades = await tradingDays(instrument.market);

    const [account, price] = await Promise.all([
      broker.getAccount(),
      lastPrice(instrument),
    ]);

    // Shares the broker may already sell for the listing's other exits.
    const covered = sumBy(
      store
        .list()
        .filter(
          (other) =>
            other.id !== id &&
            other.broker === broker.id &&
            other.exit !== undefined &&
            symbolKey(other.order.instrument) === symbolKey(instrument) &&
            (exitWatched(other) ||
              mayBeHeld(other) ||
              other.status === ProposalStatus.Submitting)
        ),
      ({ order }) => order.quantity
    );

    return {
      violations: checkExit(request, {
        markets: broker.markets,
        account,
        locked: locked(),
        watches: broker.exits !== undefined,
        price,
        today: exchangeDate(instrument.market, at),
        covered,
      }),
      session: sessionDayAt(instrument.market, at, trades),
      price,
    };
  }

  dismiss(id: string): TradeProposal {
    const proposal: TradeProposal = {
      ...this.#pending(id),
      status: ProposalStatus.Dismissed,
    };

    this.#save(proposal);

    return proposal;
  }

  /** The risk checks alone, so an order can be tried before it is proposed. */
  async check(order: OrderRequest): Promise<RiskViolation[]> {
    return (await this.#checked(order)).violations;
  }

  /** The checks, with the session the order goes to and its band, which a proposal keeps. */
  async #checked(order: OrderRequest) {
    const {
      broker,
      limits,
      tradingDays,
      priceLimits,
      listed,
      locked,
      now = Date.now,
    } = this.#options;

    const { instrument } = order;
    const at = new Date(now());
    const trades = await tradingDays(instrument.market);

    const [account, limitsSet, known, dailyLoss] = await Promise.all([
      broker.getAccount(),
      priceLimits(instrument),
      listed(instrument),
      this.#dailyLoss(order, at),
    ]);

    const priceBand = sessionBand(limitsSet, instrument.market, at, trades);

    return {
      violations: checkOrder(order, limits, {
        session: getSession(instrument.market, at, trades),
        markets: broker.markets,
        account,
        locked: locked(),
        dailyLoss,
        priceBand,
        listed: known,
      }),
      session: sessionDayAt(instrument.market, at, trades),
      band: priceBand ?? null,
    };
  }

  /** The day's loss against its limit, read from the broker only for a buy that has one. */
  async #dailyLoss({ instrument, side }: OrderRequest, at: Date) {
    const currency = currencyOf(instrument.market);
    const max = this.#options.maxDailyLoss()[currency];

    if (side !== Side.Buy || max === undefined) return undefined;

    const dayStart = exchangeMidnight(
      instrument.market,
      exchangeDate(instrument.market, at)
    );

    const fills = await this.#options.broker.getFills(dayStart * 1000);

    return { realized: realizedIn(fills, currency), max };
  }

  #save(proposal: TradeProposal): TradeProposal {
    this.#options.store.update(proposal);
    this.#options.onChange();

    return proposal;
  }

  #pending(id: string): TradeProposal {
    const proposal = this.#options.store.get(id);

    if (!proposal) throw new Error(`Proposal ${id} not found`);

    if (proposal.status !== ProposalStatus.AwaitingConfirmation) {
      throw new Error(
        `Proposal ${id} is ${proposal.status} and can no longer change`
      );
    }

    return proposal;
  }
}
