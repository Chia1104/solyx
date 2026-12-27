import { MemoryPublisher } from "@orpc/publisher/memory";
import { noop, throttle } from "es-toolkit";

import {
  Interval,
  candleDate,
  isCalendarInterval,
  isIntraday,
  liveBar,
  periodStart,
} from "@solyx/core/candles";
import type { Candle } from "@solyx/core/candles";
import { exchangeDate, symbolKey } from "@solyx/core/market";
import type { SymbolRef } from "@solyx/core/market";
import type { CandleRequest, MarketDataStream } from "@solyx/core/market-data";
import { MINUTE_MS, shiftDate } from "@solyx/utils/date";

import type { LiveStream } from "./live-stream.ts";

// A busy symbol pushes several times a second; windows hear about it at most four times.
const FLUSH_MS = 250;

const DAILY_RETRY_MS = MINUTE_MS;

// Longer than any closure, so the session before a period is always among the bars read.
const DAYS_BEFORE = 21;

/** Where one watch's bars go. */
interface LiveSender {
  /** Each bar replaces the one with the same time. */
  send(bars: Candle[]): void;
  /** The symbol stopped being live under it, as when a restarted stream refuses it, so no bar comes again. */
  end(): void;
}

interface Watch {
  interval: Interval;
  /** Due the whole session on the next flush, as after it starts or its daily bars load. */
  fresh: boolean;
  /** The daily bars its own starts from on `date`, as `readDaily` reads them. */
  daily?: { date: string; bars: Candle[] };
  /** When its daily bars were last asked for, and for which date. */
  asked?: { date: string; at: number };
}

interface LiveSymbol {
  symbol: SymbolRef;
  stop: () => void;
  /** One session's minute bars by time. */
  minutes: Map<number, Candle>;
  /** Minute times changed since the last flush. */
  touched: Set<number>;
  watches: Map<LiveSender, Watch>;
}

interface LiveCandlesOptions {
  stream: LiveStream;
  /** Daily bars, whose references today's bars count from and which the current week's and month's start from. */
  dailyCandles(request: CandleRequest): Promise<Candle[]>;
  /** @default () => new Date() */
  now?: () => Date;
}

/**
 * Keeps today's minute bars for every watched symbol and pushes each window the bars of the
 * intervals it watches. Only today's session is pushed: earlier sessions come from history.
 */
export function createLiveCandles(options: LiveCandlesOptions) {
  const { stream } = options;
  const now = options.now ?? (() => new Date());
  const live = new Map<string, LiveSymbol>();

  /**
   * Reads what a watch of daily or longer bars starts from on `date`: the period's sessions through
   * today's, whose reference the stream does not push, after the last one before it. Asked again
   * after a while until today's is among them, since a source serves it only once it has traded.
   */
  function readDaily(state: LiveSymbol, watch: Watch, date: string) {
    const { interval, asked } = watch;

    if (isIntraday(interval)) return;

    const { market } = state.symbol;
    const newest = watch.daily?.bars.at(-1);
    const at = now().getTime();

    if (
      (newest && candleDate(market, newest.time) === date) ||
      (asked?.date === date && at - asked.at < DAILY_RETRY_MS)
    ) {
      return;
    }

    watch.asked = { date, at };

    const start = isCalendarInterval(interval)
      ? periodStart(date, interval)
      : date;

    const read = (bars: Candle[]) => {
      watch.daily = { date, bars };
      watch.fresh = true;
      flush();
    };

    options
      .dailyCandles({
        symbol: state.symbol,
        interval: Interval.OneDay,
        from: shiftDate(start, -DAYS_BEFORE),
        to: date,
      })
      .then(
        (bars) =>
          read(
            bars.slice(
              Math.max(
                bars.findLastIndex(
                  (bar) => candleDate(market, bar.time) < start
                ),
                0
              )
            )
          ),
        () => {
          // Without the period's earlier sessions a longer bar would be wrong, so history keeps it.
          if (interval === Interval.OneDay) read([]);
        }
      );
  }

  function barsFor(
    state: LiveSymbol,
    watch: Watch,
    minutes: Candle[],
    touched: number[],
    today: string
  ): Candle[] {
    readDaily(state, watch, today);

    if (!isIntraday(watch.interval) && watch.daily?.date !== today) return [];

    const changed = watch.fresh
      ? minutes.map((minute) => minute.time)
      : touched;

    watch.fresh = false;

    if (changed.length === 0) return [];

    // Every minute of the session feeds the daily, weekly and monthly bar alike.
    const times = isIntraday(watch.interval)
      ? changed
      : [minutes[minutes.length - 1].time];

    const bars = new Map<number, Candle>();

    for (const time of times) {
      const bar = liveBar(
        minutes,
        time,
        watch.interval,
        state.symbol.market,
        watch.daily?.bars
      );

      if (bar) bars.set(bar.time, bar);
    }

    return [...bars.values()].sort((left, right) => left.time - right.time);
  }

  const flush = throttle(() => {
    for (const state of live.values()) {
      const touched = [...state.touched];

      state.touched.clear();

      const minutes = [...state.minutes.values()].sort(
        (left, right) => left.time - right.time
      );

      const today = exchangeDate(state.symbol.market, now());

      if (
        minutes.length === 0 ||
        candleDate(state.symbol.market, minutes[0].time) !== today
      ) {
        continue;
      }

      for (const [sender, watch] of state.watches) {
        const bars = barsFor(state, watch, minutes, touched, today);

        if (bars.length > 0) sender.send(bars);
      }
    }
  }, FLUSH_MS);

  function listen(state: LiveSymbol, opened: MarketDataStream) {
    return opened.watchMinutes(state.symbol, {
      onSession(minutes) {
        state.minutes = new Map(minutes.map((minute) => [minute.time, minute]));

        for (const watch of state.watches.values()) watch.fresh = true;

        flush();
      },
      onMinute(minute) {
        const first = state.minutes.values().next().value;

        // A minute from a later session starts that session over.
        if (
          first &&
          candleDate(state.symbol.market, first.time) !==
            candleDate(state.symbol.market, minute.time)
        ) {
          state.minutes.clear();
        }

        state.minutes.set(minute.time, minute);
        state.touched.add(minute.time);
        flush();
      },
    });
  }

  async function watch(
    sender: LiveSender,
    symbol: SymbolRef,
    interval: Interval
  ): Promise<boolean> {
    const opened = await stream.ensure();

    if (!opened) return false;

    let state = live.get(symbolKey(symbol));

    if (!state) {
      const created: LiveSymbol = {
        symbol,
        stop: noop,
        minutes: new Map(),
        touched: new Set(),
        watches: new Map(),
      };

      const stop = listen(created, opened);

      if (!stop) return false;

      created.stop = stop;
      live.set(symbolKey(symbol), created);
      state = created;
    }

    // A symbol that was already live sends only this watch its whole session.
    const added: Watch = { interval, fresh: true };

    state.watches.set(sender, added);
    readDaily(state, added, exchangeDate(symbol.market, now()));

    if (state.minutes.size > 0) flush();

    return true;
  }

  function unwatch(sender: LiveSender, symbol: SymbolRef) {
    const state = live.get(symbolKey(symbol));

    if (!state?.watches.delete(sender) || state.watches.size > 0) return;

    state.stop();
    live.delete(symbolKey(symbol));
  }

  let restarts = 0;

  // Every symbol is watched again on the new stream, and one it refuses stops being live, which ends its watches.
  stream.onRestart(async () => {
    restarts += 1;

    const restart = restarts;

    for (const state of live.values()) state.stop();

    if (live.size === 0) return;

    const opened = await stream.ensure();

    // A restart since watches every symbol itself.
    if (restart !== restarts) return;

    for (const [key, state] of live) {
      const stop = opened && listen(state, opened);

      if (stop) {
        state.stop = stop;
      } else {
        live.delete(key);

        for (const sender of state.watches.keys()) sender.end();
      }
    }
  });

  return {
    /**
     * Today's bars of `symbol` in `interval` as they change, a batch for each push: an empty one
     * first once a live stream covers the symbol, and none, with the end at once, when none does.
     * Watches until `signal` aborts, the caller stops reading or the symbol stops being live.
     */
    async *follow(
      symbol: SymbolRef,
      interval: Interval,
      signal?: AbortSignal
    ): AsyncGenerator<Candle[]> {
      const batches = new MemoryPublisher<{ bars: { bars: Candle[] } }>();

      const ended = new AbortController();

      const sender: LiveSender = {
        send: (bars) => void batches.publish("bars", { bars }),
        end: () => ended.abort(),
      };

      // Read from before the watch, whose first flush may come at once.
      const pushed = batches.subscribe("bars", {
        signal: signal ? AbortSignal.any([signal, ended.signal]) : ended.signal,
      });

      try {
        if (!(await watch(sender, symbol, interval))) return;

        yield [];

        for await (const { bars } of pushed) yield bars;
      } catch (error) {
        // A symbol no longer live ends the watch, as one no stream covers does, rather than failing it.
        if (!ended.signal.aborted) throw error;
      } finally {
        unwatch(sender, symbol);
        await pushed.return();
      }
    },
  };
}
