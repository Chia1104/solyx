import { Mutex, countBy, groupBy, keyBy, pick, uniqBy } from "es-toolkit";

import { errorMessage } from "@solyx/utils/error";
import { fuseRankings } from "@solyx/utils/search";

import { Interval, candleDate } from "./candles.ts";
import type { Candle } from "./candles.ts";
import type { Council } from "./council.ts";
import { cachedVectors, clearlyNearest, cosine } from "./embedding.ts";
import type { Embedder, VectorCache } from "./embedding.ts";
import {
  bandsBetween,
  baseRates,
  checkForecast,
  readEvidence,
  forecastPassages,
  forecastRecord,
  horizonMoves,
  judgeForecast,
} from "./forecast.ts";
import type {
  EvidenceReading,
  FactReader,
  Forecast,
  ForecastAnchor,
  ForecastDraft,
  ForecastOutcome,
  ForecastRecord,
  ForecastViolation,
} from "./forecast.ts";
import type { Fundamentals } from "./fundamentals.ts";
import type { MarketData, MarketReturns } from "./market-data.ts";
import { exchangeDate, symbolKey } from "./market.ts";
import type { Market, SymbolRef } from "./market.ts";
import { storyText } from "./news.ts";
import type { NewsItem, NewsRecord } from "./news.ts";
import type { ProposalBasis } from "./order-desk.ts";
import {
  CLAIM_SUPPORT_LINE,
  eventClaim,
  passedEvents,
  reportPassages,
  reviseReport,
  revisionSummaries,
  stanceSpells,
} from "./report.ts";
import type {
  Audited,
  Claim,
  ClaimAuditor,
  ClaimSupport,
  Report,
  ReportDraft,
  ReportEvent,
  Revision,
  RevisionSummary,
  StanceSpell,
} from "./report.ts";
import type { TradingDays } from "./session.ts";

/** Where research persists. Synchronous so the desk checks a forecast and keeps it without an await between. */
export interface ResearchStore extends VectorCache {
  /** A listing's newest revision. */
  report(symbol: SymbolRef): Report | undefined;
  addReport(report: Report): void;
  forecast(id: string): Forecast | undefined;
  /** One listing's forecasts, or every listing's, oldest first. */
  forecasts(symbol?: SymbolRef): Forecast[];
  addForecast(forecast: Forecast): void;
  /** Keeps how a forecast came out. */
  settle(id: string, outcome: ForecastOutcome): void;
  /**
   * Up to `limit` listings' reports holding any word of `query`, best first: of each listing, its
   * newest revision that holds one. `symbol` keeps to that listing.
   */
  searchReports(query: string, limit: number, symbol?: SymbolRef): Report[];
  /** Up to `limit` forecasts holding any word of `query`, best first; `symbol` keeps to that listing. */
  searchForecasts(query: string, limit: number, symbol?: SymbolRef): Forecast[];
  /** Every news item a revision's falsifiers were read against. */
  falsifierChecks(symbol: SymbolRef, revision: number): FalsifierCheck[];
  addFalsifierCheck(symbol: SymbolRef, check: FalsifierCheck): void;
  /** The newest pass over a listing's falsifiers, whichever revision it read. */
  falsifierPass(symbol: SymbolRef): FalsifierPass | undefined;
  /** Keeps the pass in place of the listing's last. */
  setFalsifierPass(symbol: SymbolRef, pass: FalsifierPass): void;
  /** Every revision of one listing's report, or of every listing's, oldest first. */
  reports(symbol?: SymbolRef): Report[];
}

/** A news item a falsifier was read against, and how far the item states that it happened. */
export interface FalsifierCheck {
  falsifier: string;
  /** The revision whose falsifier it is. */
  revision: number;
  /** The news source that found the item. */
  source: string;
  item: Pick<NewsItem, "id" | "title" | "url" | "site" | "published">;
  support: ClaimSupport;
  /** Epoch ms. */
  checkedAt: number;
}

/** What keeps a report's falsifiers from being read against the news. */
export const WatchGap = {
  /** No Ollama model embeds the news and the falsifiers. */
  NoLocalEmbedder: "no-local-embedder",
  /** `FALSIFIER_FLOORS` holds no floor for the space the model embeds in. */
  Unmeasured: "unmeasured",
  /** No decisions model reads an item against a falsifier. */
  NoAuditor: "no-auditor",
} as const;

export type WatchGap = (typeof WatchGap)[keyof typeof WatchGap];

/** One reading of a revision's falsifiers against the news within reach. */
export interface FalsifierPass {
  revision: number;
  /** Epoch ms. */
  at: number;
  /** The news items within reach the falsifiers were compared with. */
  items: number;
  /** Items near a falsifier that the decisions model could not read, which the next pass reads again. */
  unread: number;
  /** Why the pass failed, which leaves both counts at none; `null` when it went through. */
  failure: string | null;
}

/** Whether the news is read against a report's falsifiers, so a quiet report can be told from an unread one. */
export interface FalsifierWatch {
  /** What keeps them from being read now; empty while nothing does. */
  gaps: WatchGap[];
  /** The newest pass over the revision in force; `null` before its first. */
  pass: FalsifierPass | null;
}

/**
 * By space, the cosine below which a news item lies too far from a falsifier to be read against
 * it. A falsifier is a condition and an item a headline, so they read less alike than two
 * headlines do; a space not listed watches nothing.
 */
export const FALSIFIER_FLOORS = new Map<string, number>([
  ["qwen3-embedding:0.6b", 0.45],
]);

// The items read against each falsifier: the nearest above the floor.
const FALSIFIER_CANDIDATES = 3;

const checkKey = (falsifier: string, source: string, item: string) =>
  JSON.stringify([falsifier, source, item]);

export interface ResearchDeskOptions {
  store: ResearchStore;
  marketData: Pick<MarketData, "candles">;
  /** The days a market trades, which tell when a forecast's last session has closed. */
  tradingDays: (market: Market) => Promise<TradingDays>;
  /** Each market's index on total return, which a report's stance is measured against. */
  marketReturns: Pick<MarketReturns, "closes">;
  fundamentals: Pick<Fundamentals, "statements">;
  /** Reads each claim against its quote as it is kept; none until the user sets up a decisions model. */
  auditor?: () => Promise<ClaimAuditor | undefined>;
  /** Reads how each fact a forecast rests on bears on the price; none until the user sets up a decisions model. */
  reader?: () => Promise<FactReader | undefined>;
  /**
   * Embeds what the desk keeps to search it by meaning, and the falsifiers it reads against the
   * news; only Ollama, which the user runs, never OpenAI's, since it is the user's own.
   */
  embedder?: () => Embedder | undefined;
  /** Called after a listing's research changes, so whoever shows it can refresh. */
  onChange?: (symbol: SymbolRef) => void;
  now?: () => number;
}

/** What a forecast is kept with, read before any vote on it. It is JSON, so a caller can keep it while the vote is held. */
export interface PreparedForecast {
  anchor: ForecastAnchor;
  /** The base rate of each scenario's band, which its motion is voted against; `null` where the bars hold too few moves. */
  baseRates: number[] | null;
  /** The last day of the newest quarter public; `null` when none is. */
  newestQuarter: string | null;
  /** How each claim stood up to its quote, in the draft's order; `null` for one no model read. */
  support: (ClaimSupport | null)[];
  /** How a decisions model read the facts it rests on; `null` where none did. */
  evidence: EvidenceReading | null;
}

export type ForecastResult =
  | { ok: true; forecast: Forecast }
  | { ok: false; violations: ForecastViolation[] };

/** A forecast that passed every check, with the report it would be kept under, or the one its id already made. */
export type ForecastPreparation =
  | ForecastResult
  | { ok: true; prepared: PreparedForecast; report: Report };

/** A forecast to keep, under the id its caller keeps so that running again makes no second one. */
export type NewForecast = ForecastDraft & { id: string };

/** What a listing's own daily bars say of a horizon, before any view of it. */
export interface HorizonHistory {
  /** The newest daily bar, which a forecast made now would count from. */
  anchor: ForecastAnchor;
  /** The exchange-local day of the oldest bar read. */
  since: string;
  /** Every move the bars hold over that many sessions, as the later close over the earlier. */
  moves: number[];
  /** The share of those moves that, carried from the anchor's price, land in each band the edges cut; `null` where the bars hold too few. */
  rates: number[] | null;
}

/** Everything research holds of a listing. */
export interface Coverage {
  report: Report | null;
  /** The last day of a quarter published since the report was revised, which it must take in before the next forecast; `null` when it is current. */
  newerFinancials: string | null;
  /** The report's events whose day has passed on the listing's exchange, which its next revision accounts for. */
  passedEvents: Audited<ReportEvent>[];
  /** Oldest first. */
  forecasts: Forecast[];
  record: ForecastRecord;
  /** News the report's falsifiers were read as stated by, newest first. */
  signals: FalsifierCheck[];
  /** Whether the news is read against the report's falsifiers; `null` while it has none. */
  watch: FalsifierWatch | null;
  /** Each stretch the report kept one stance, oldest first, against its market's index on total return; none while the bars or the index cannot be read. */
  stances: StanceSpell[];
}

/** What a listing's report in force has yet to take in, which its next revision does. */
export interface ReportBacklog {
  report: Report;
  /** News read as stating one of its falsifiers, newest first. */
  signals: FalsifierCheck[];
  /** Its events whose day has passed on its exchange. */
  passedEvents: Audited<ReportEvent>[];
}

/** A listing's report in force as a list of every listing's shows it. */
export interface ReportEntry extends ReportBacklog {
  /** The revision that took the view it holds. */
  view: RevisionSummary;
  /** Its forecasts whose horizon is still open. */
  openForecasts: number;
}

/** A report revision a search found. */
export interface ReportMatch {
  report: Report;
  /** The listing's newest revision, which is the one in force. */
  newest: number;
}

/** What a search found of every listing's research, best first. */
export interface ResearchMatches {
  reports: ReportMatch[];
  forecasts: Forecast[];
}

/** What keeps falsifiers from being read with this embedder and auditor. */
function watchGaps(
  embedder: Embedder | undefined,
  auditor: ClaimAuditor | undefined
): WatchGap[] {
  return [
    ...(embedder === undefined
      ? [WatchGap.NoLocalEmbedder]
      : FALSIFIER_FLOORS.has(embedder.space)
        ? []
        : [WatchGap.Unmeasured]),
    ...(auditor === undefined ? [WatchGap.NoAuditor] : []),
  ];
}

/** Looks a claim's support up among `readings`, which are in the claims' order, by what it says and quotes. */
function supportOf(
  claims: readonly Claim[],
  readings: readonly (ClaimSupport | null)[]
): (claim: Claim) => ClaimSupport | null {
  const seen = ({ text, quote }: Claim) => JSON.stringify([text, quote]);

  const read = new Map(
    claims.map((claim, index) => [seen(claim), readings[index]])
  );

  return (claim) => read.get(seen(claim)) ?? null;
}

/** The quarter that makes a report stale: one newer than the newest it was revised with. */
function newerFinancials(report: Report, newest: string | null) {
  return newest !== null && report.financialsThrough !== newest ? newest : null;
}

/**
 * A listing's research: the report, which holds a view over quarters and is revised, and the
 * forecasts made under it, each frozen once made and scored against what the price then did. The
 * desk stamps a forecast's anchor and report revision, and a report's newest quarter, itself.
 */
export class ResearchDesk {
  readonly #options: ResearchDeskOptions;

  /** One per listing, so its passes run one at a time. */
  readonly #passes = new Map<string, Mutex>();

  constructor(options: ResearchDeskOptions) {
    this.#options = options;
  }

  /** A listing's report in force; `undefined` while it has none. */
  report(symbol: SymbolRef): Report | undefined {
    return this.#options.store.report(symbol);
  }

  /** Every listing's report in force, the newest revised first, read from the store alone, so listing them costs no request. */
  entries(): ReportEntry[] {
    const { store } = this.#options;

    const open = countBy(
      store.forecasts().filter(({ outcome }) => outcome === null),
      ({ instrument }) => symbolKey(instrument)
    );

    return Object.entries(
      groupBy(store.reports(), ({ symbol }) => symbolKey(symbol))
    )
      .flatMap(([key, revisions]) => {
        const backlog = this.backlog(revisions[0].symbol);

        const view = revisionSummaries(revisions).findLast(
          (summary) => summary.view
        );

        return backlog && view
          ? [{ ...backlog, view, openForecasts: open[key] ?? 0 }]
          : [];
      })
      .toSorted((a, b) => b.report.revisedAt - a.report.revisedAt);
  }

  /** How the stance a listing's report holds has done since it was taken; `null` before a session has closed on it, or while its bars or index are out of reach. */
  async standing(symbol: SymbolRef): Promise<StanceSpell | null> {
    const spells = await this.#stances(symbol);

    return spells.findLast(({ until }) => until === null) ?? null;
  }

  /** Every revision of a listing's report, oldest first, each with what it changed. */
  revisions(symbol: SymbolRef): RevisionSummary[] {
    return revisionSummaries(this.#options.store.reports(symbol));
  }

  /** A listing's report as its `revision` kept it; `undefined` where it has none of that number. */
  revision(symbol: SymbolRef, revision: number): Report | undefined {
    return this.#options.store
      .reports(symbol)
      .find((report) => report.revision === revision);
  }

  /** What a proposal for the listing is kept with: its report in force and the newest forecast made under it, read from the store alone. */
  basis(symbol: SymbolRef): ProposalBasis {
    const { store } = this.#options;
    const report = store.report(symbol);

    const forecast = report
      ? store
          .forecasts(symbol)
          .findLast(({ reportRevision }) => reportRevision === report.revision)
      : undefined;

    return {
      report: report ? pick(report, ["revision", "revisedAt", "stance"]) : null,
      forecast: forecast
        ? pick(forecast, ["id", "createdAt", "direction", "horizon"])
        : null,
    };
  }

  async revise(draft: ReportDraft): Promise<Revision> {
    const { store, now = Date.now } = this.#options;

    const financialsThrough = await this.#newestQuarter(
      draft.symbol,
      store.report(draft.symbol)?.financialsThrough
    );

    const claims = [
      ...(draft.drivers ?? []),
      ...(draft.risks ?? []),
      ...(draft.events ?? []).map((event) =>
        eventClaim(event, draft.symbol.market)
      ),
    ];

    const support = supportOf(claims, await this.#audit(claims));

    const at = now();

    const revision = reviseReport(store.report(draft.symbol) ?? null, draft, {
      at,
      today: exchangeDate(draft.symbol.market, new Date(at)),
      financialsThrough,
      support,
    });

    if (revision.ok) {
      store.addReport(revision.report);
      this.#options.onChange?.(draft.symbol);
    }

    return revision;
  }

  /**
   * Checks a forecast and reads what it is kept with, keeping nothing yet, so its scenarios may be
   * put to a vote before `keepForecast`.
   */
  async prepareForecast({
    id,
    ...draft
  }: NewForecast): Promise<ForecastPreparation> {
    const made = this.#options.store.forecast(id);

    if (made) return { ok: true, forecast: made };

    const daily = await this.#daily(draft.instrument);
    const newest = daily[daily.length - 1];

    const anchor = {
      date: candleDate(draft.instrument.market, newest.time),
      price: newest.close,
    };

    const checked = {
      anchor,
      baseRates: baseRates(
        horizonMoves(daily, draft.horizon),
        anchor.price,
        draft.scenarios
      ),
      newestQuarter: await this.#newestQuarter(draft.instrument),
      support: await this.#audit(draft.claims),
    };

    const { report, violations } = this.#checkForecast(draft, checked);

    if (!report || violations.length > 0) return { ok: false, violations };

    return {
      ok: true,
      report,
      prepared: {
        ...checked,
        // Read only once every check has passed, so no request is spent on a forecast that is refused.
        evidence: await this.#read(draft.claims),
      },
    };
  }

  /**
   * Keeps a prepared forecast with how the vote on each of its scenarios came out, in their order,
   * or `null` where none was held. It is checked again, since the report may have been revised or
   * another forecast kept for the session while a model answered; one already kept under the id is
   * returned as it is.
   */
  async keepForecast(
    { id, ...draft }: NewForecast,
    prepared: PreparedForecast,
    motions: Council[] | null
  ): Promise<ForecastResult> {
    const { store, now = Date.now } = this.#options;
    const { instrument } = draft;
    const { anchor, support, evidence } = prepared;
    const made = store.forecast(id);

    if (made) return { ok: true, forecast: made };

    const daily = await this.#daily(instrument);
    const newest = candleDate(instrument.market, daily[daily.length - 1].time);

    // A vote may wait out a night the app was closed for, and a session gone by is one the forecast would already know.
    if (newest !== anchor.date) {
      throw new Error(
        `${symbolKey(instrument)} has a daily bar for ${newest} since this forecast was made from ${anchor.date}, so make it again from there`
      );
    }

    const { report, violations } = this.#checkForecast(draft, prepared);

    if (!report || violations.length > 0) return { ok: false, violations };

    const forecast: Forecast = {
      ...draft,
      claims: draft.claims.map((claim, index) => ({
        ...claim,
        support: support[index],
      })),
      baseRates: prepared.baseRates,
      id,
      createdAt: now(),
      anchor,
      reportRevision: report.revision,
      motions,
      evidence,
      outcome: null,
    };

    store.addForecast(forecast);
    this.#options.onChange?.(instrument);

    return { ok: true, forecast };
  }

  /** What refuses a forecast under the listing's report in force, both read from the store as it stands. */
  #checkForecast(
    draft: ForecastDraft,
    {
      anchor,
      baseRates: rates,
      newestQuarter,
      support,
    }: Omit<PreparedForecast, "evidence">
  ) {
    const { store } = this.#options;
    const report = store.report(draft.instrument);

    const violations = checkForecast(draft, {
      anchor,
      stance: report?.stance ?? null,
      newerFinancials: report ? newerFinancials(report, newestQuarter) : null,
      taken: store
        .forecasts(draft.instrument)
        .some((forecast) => forecast.anchor.date === anchor.date),
      baseRates: rates,
      support: supportOf(draft.claims, support),
    });

    return { report, violations };
  }

  /** A listing's daily bars, of which there must be one to count from. */
  async #daily(symbol: SymbolRef) {
    const daily = await this.#options.marketData.candles(
      symbol,
      Interval.OneDay
    );

    if (daily.length === 0) {
      throw new Error(`${symbolKey(symbol)} has no daily bars`);
    }

    return daily;
  }

  /**
   * How the listing's close has moved over `horizon` sessions, and how often those moves land in
   * each band `edges`, ascending prices, cut: what a forecast is measured against once kept.
   */
  async horizonHistory(
    symbol: SymbolRef,
    horizon: number,
    edges: readonly number[]
  ): Promise<HorizonHistory> {
    const daily = await this.#daily(symbol);
    const newest = daily[daily.length - 1];
    const moves = horizonMoves(daily, horizon);

    return {
      anchor: {
        date: candleDate(symbol.market, newest.time),
        price: newest.close,
      },
      since: candleDate(symbol.market, daily[0].time),
      moves,
      rates: baseRates(moves, newest.close, bandsBetween(edges)),
    };
  }

  async coverage(symbol: SymbolRef): Promise<Coverage> {
    const { store } = this.#options;
    const forecasts = await this.#settle(symbol, store.forecasts(symbol));
    const backlog = this.backlog(symbol);
    const report = backlog?.report ?? null;

    return {
      report,
      newerFinancials: report
        ? newerFinancials(report, await this.#newestQuarter(symbol))
        : null,
      passedEvents: backlog?.passedEvents ?? [],
      forecasts,
      record: forecastRecord(forecasts),
      stances: await this.#stances(symbol),
      signals: backlog?.signals ?? [],
      watch:
        report && report.falsifiers.length > 0
          ? await this.#falsifierWatch(report)
          : null,
    };
  }

  /**
   * What the listing's report in force has yet to take in, read from the store alone, so telling
   * costs no request; `null` while it has no report.
   */
  backlog(symbol: SymbolRef): ReportBacklog | null {
    const { store, now = Date.now } = this.#options;
    const report = store.report(symbol);

    if (!report) return null;

    return {
      report,
      signals: store
        .falsifierChecks(symbol, report.revision)
        .filter(({ support }) => support.supported >= CLAIM_SUPPORT_LINE)
        .toSorted(
          (a, b) =>
            (b.item.published?.at.getTime() ?? b.checkedAt) -
            (a.item.published?.at.getTime() ?? a.checkedAt)
        ),
      passedEvents: passedEvents(
        report,
        exchangeDate(symbol.market, new Date(now()))
      ),
    };
  }

  async #falsifierWatch(report: Report): Promise<FalsifierWatch> {
    const pass = this.#options.store.falsifierPass(report.symbol);

    return {
      gaps: watchGaps(
        this.#options.embedder?.(),
        await this.#options.auditor?.()
      ),
      pass: pass?.revision === report.revision ? pass : null,
    };
  }

  /**
   * Reads each of a listing's falsifiers against the items nearest it of those `news` lists in the
   * embedder's space, once per falsifier and item, and keeps the pass, failed or not, telling
   * `onChange`. Nothing is read while a `WatchGap` keeps it from being read. A listing's passes run
   * one at a time, so one never reads again what the one before it read, and the newest is the one
   * kept last.
   */
  async watch(
    symbol: SymbolRef,
    news: (space: string) => readonly NewsRecord[]
  ): Promise<void> {
    const key = symbolKey(symbol);
    const passes = this.#passes.get(key) ?? new Mutex();

    this.#passes.set(key, passes);
    await passes.acquire();

    try {
      await this.#watch(symbol, news);
    } finally {
      passes.release();
    }
  }

  async #watch(
    symbol: SymbolRef,
    news: (space: string) => readonly NewsRecord[]
  ): Promise<void> {
    const { store, now = Date.now } = this.#options;
    const report = store.report(symbol);

    if (!report || report.falsifiers.length === 0) return;

    const embedder = this.#options.embedder?.();
    const auditor = await this.#options.auditor?.();
    const floor = embedder && FALSIFIER_FLOORS.get(embedder.space);

    if (!embedder || !auditor || floor === undefined) return;

    const at = now();

    try {
      const counts = await this.#readFalsifiers(report, news, {
        embedder,
        auditor,
        floor,
      });

      store.setFalsifierPass(symbol, {
        revision: report.revision,
        at,
        ...counts,
        failure: null,
      });
    } catch (error) {
      store.setFalsifierPass(symbol, {
        revision: report.revision,
        at,
        items: 0,
        unread: 0,
        failure: errorMessage(error),
      });

      throw error;
    } finally {
      this.#options.onChange?.(symbol);
    }
  }

  async #readFalsifiers(
    report: Report,
    news: (space: string) => readonly NewsRecord[],
    {
      embedder,
      auditor,
      floor,
    }: { embedder: Embedder; auditor: ClaimAuditor; floor: number }
  ): Promise<Pick<FalsifierPass, "items" | "unread">> {
    const { store, now = Date.now } = this.#options;
    const { symbol } = report;

    const embedded = news(embedder.space).flatMap((record) =>
      record.embedding?.space === embedder.space
        ? [{ record, values: record.embedding.values }]
        : []
    );

    if (embedded.length === 0) return { items: 0, unread: 0 };

    const vectors = await cachedVectors(embedder, store, report.falsifiers);

    const checked = new Set(
      store
        .falsifierChecks(symbol, report.revision)
        .map((check) => checkKey(check.falsifier, check.source, check.item.id))
    );

    const due = report.falsifiers.flatMap((falsifier) => {
      const vector = vectors.get(falsifier);

      if (!vector) return [];

      return embedded
        .map(({ record, values }) => ({
          record,
          similarity: cosine(vector, values),
        }))
        .filter(({ similarity }) => similarity >= floor)
        .toSorted((a, b) => b.similarity - a.similarity)
        .slice(0, FALSIFIER_CANDIDATES)
        .filter(
          ({ record }) =>
            !checked.has(checkKey(falsifier, record.source, record.item.id))
        )
        .map(({ record }) => ({ falsifier, record }));
    });

    // An item near several falsifiers counts once, as the news it is.
    const unread = new Set<string>();

    for (const { falsifier, record } of due) {
      const { item } = record;

      const support = await auditor
        .audit({
          text: falsifier,
          source: (item.url ?? item.site).slice(0, 300),
          quote: storyText(item),
        })
        .catch(() => null);

      if (!support) {
        unread.add(`${record.source}:${item.id}`);
        continue;
      }

      store.addFalsifierCheck(symbol, {
        falsifier,
        revision: report.revision,
        source: record.source,
        item: pick(item, ["id", "title", "url", "site", "published"]),
        support,
        checkedAt: now(),
      });
    }

    return { items: embedded.length, unread: unread.size };
  }

  async trackRecord(): Promise<ForecastRecord> {
    return forecastRecord(
      await this.#settleAll(this.#options.store.forecasts())
    );
  }

  /**
   * Up to `limit` reports and `limit` forecasts holding any word of `query`, as the store finds
   * them, each forecast past its horizon settled as `coverage` settles it.
   */
  async search(
    query: string,
    limit: number,
    symbol?: SymbolRef
  ): Promise<ResearchMatches> {
    const { store } = this.#options;
    const near = await this.#nearest(query, limit, symbol);

    // Each listing's best revision, by words or by meaning.
    const reports = uniqBy(
      fuseRankings(
        [store.searchReports(query, limit, symbol), near?.reports ?? []],
        (report) => `${symbolKey(report.symbol)}#${report.revision}`
      ),
      (report) => symbolKey(report.symbol)
    ).slice(0, limit);

    const found = fuseRankings(
      [store.searchForecasts(query, limit, symbol), near?.forecasts ?? []],
      (forecast) => forecast.id
    ).slice(0, limit);

    const settled = keyBy(
      await this.#settleAll(found),
      (forecast) => forecast.id
    );

    return {
      reports: reports.map((report) => ({
        report,
        newest: store.report(report.symbol)?.revision ?? report.revision,
      })),
      forecasts: found.map((forecast) => settled[forecast.id]),
    };
  }

  /**
   * The report revisions and forecasts with a passage reading clearly nearest `query`, nearest
   * first; `undefined` without an embedder, or while it cannot be reached, so search goes on by words.
   */
  async #nearest(
    query: string,
    limit: number,
    symbol?: SymbolRef
  ): Promise<{ reports: Report[]; forecasts: Forecast[] } | undefined> {
    const embedder = this.#options.embedder?.();

    if (!embedder) return undefined;

    const { store } = this.#options;
    const reports = store.reports(symbol);
    const forecasts = store.forecasts(symbol);

    const reportParts = reports.map((report) => [
      report.thesis,
      ...reportPassages(report),
    ]);

    const forecastParts = forecasts.map(forecastPassages);

    let vectors: Map<string, Float32Array>;
    let asked: Float32Array;

    try {
      [asked] = await embedder.embed([query]);
      vectors = await cachedVectors(embedder, this.#options.store, [
        ...reportParts.flat(),
        ...forecastParts.flat(),
      ]);
    } catch {
      return undefined;
    }

    const nearestOf = (parts: string[]) =>
      Math.max(
        ...parts.flatMap((part) => {
          const vector = vectors.get(part);

          return vector ? [cosine(asked, vector)] : [];
        })
      );

    return {
      reports: clearlyNearest(
        reports.map((item, index) => ({
          item,
          similarity: nearestOf(reportParts[index]),
        })),
        limit
      ),
      forecasts: clearlyNearest(
        forecasts.map((item, index) => ({
          item,
          similarity: nearestOf(forecastParts[index]),
        })),
        limit
      ),
    };
  }

  /** Has each claim read against its quote, in the claims' order; `null` for one no model read. */
  async #audit(claims: readonly Claim[]): Promise<(ClaimSupport | null)[]> {
    const auditor = await this.#options.auditor?.();

    return Promise.all(
      claims.map(async (claim) =>
        // A claim is kept unread rather than lost when the model cannot be reached.
        auditor ? auditor.audit(claim).catch(() => null) : null
      )
    );
  }

  /** How a decisions model reads the facts a forecast rests on, each alone; `null` where none could be read. */
  async #read(claims: readonly Claim[]): Promise<EvidenceReading | null> {
    const reader = await this.#options.reader?.();

    if (!reader) return null;

    const readings = await Promise.all(
      // A fact the model could not be reached for is left out rather than failing the forecast.
      claims.map((claim) => reader.read(claim).catch(() => null))
    );

    return readEvidence(readings.filter((reading) => reading !== null));
  }

  /** The last day of the newest quarter public for a listing, `null` when none is; `unread` where it cannot be read. */
  async #newestQuarter(
    symbol: SymbolRef,
    unread: string | null = null
  ): Promise<string | null> {
    try {
      const statements = await this.#options.fundamentals.statements(symbol);

      return statements.at(-1)?.periodEnd ?? null;
    } catch {
      // Fundamentals can be out of reach; research goes on without knowing of a newer quarter.
      return unread;
    }
  }

  /** Each stretch the listing's report kept one stance, against its market's index on total return. */
  async #stances(symbol: SymbolRef): Promise<StanceSpell[]> {
    const { store, marketData, marketReturns } = this.#options;
    const revisions = store.reports(symbol);

    if (revisions.length === 0) return [];

    try {
      const [daily, benchmark] = await Promise.all([
        marketData.candles(symbol, Interval.OneDay),
        marketReturns.closes(symbol.market),
      ]);

      return stanceSpells(revisions, daily, benchmark);
    } catch {
      // Bars or the index can be out of reach; the report still reads without how its stance has done.
      return [];
    }
  }

  /** Settles forecasts of several listings, each listing's together, and answers them grouped by listing. */
  async #settleAll(forecasts: Forecast[]): Promise<Forecast[]> {
    const listings = Object.values(
      groupBy(forecasts, ({ instrument }) => symbolKey(instrument))
    );

    const settled = await Promise.all(
      listings.map((theirs) => this.#settle(theirs[0].instrument, theirs))
    );

    return settled.flat();
  }

  /** Judges a listing's forecasts whose horizon has passed and keeps each outcome. */
  async #settle(symbol: SymbolRef, forecasts: Forecast[]): Promise<Forecast[]> {
    const { store, marketData, tradingDays, now = Date.now } = this.#options;

    if (forecasts.every((forecast) => forecast.outcome)) return forecasts;

    let daily: Candle[];

    try {
      daily = await marketData.candles(symbol, Interval.OneDay);
    } catch {
      // Bars can be out of reach, as while no source covers the market; what is kept still reads,
      // and a later read settles it.
      return forecasts;
    }

    const trades = await tradingDays(symbol.market);
    const at = new Date(now());

    const judged = forecasts.map((forecast) => {
      const outcome =
        forecast.outcome ?? judgeForecast(forecast, daily, trades, at);

      if (outcome && !forecast.outcome) store.settle(forecast.id, outcome);

      return { ...forecast, outcome };
    });

    if (
      judged.some(
        (forecast, index) => forecast.outcome !== forecasts[index].outcome
      )
    ) {
      this.#options.onChange?.(symbol);
    }

    return judged;
  }
}
