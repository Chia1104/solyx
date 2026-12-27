import { noop } from "es-toolkit";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vite-plus/test";

import { Interval } from "@solyx/core/candles";
import type { Candle } from "@solyx/core/candles";
import { Market } from "@solyx/core/market";
import type {
  CandleRequest,
  MarketDataStream,
  MinuteListener,
} from "@solyx/core/market-data";

import { createLiveCandles } from "../src/modules/market/live-candles.ts";
import { createLiveStream } from "../src/modules/market/live-stream.ts";

const TSMC = { market: Market.TW, symbol: "2330" };

function minute(clock: string, close: number, date = "2026-09-29"): Candle {
  return {
    time: Date.parse(`${date}T${clock}:00+08:00`) / 1000,
    open: close,
    high: close,
    low: close,
    close,
    volume: 1000,
  };
}

function fakeStream() {
  const listeners = new Map<string, MinuteListener>();
  let closed = false;

  const stream: MarketDataStream = {
    markets: [Market.TW],
    watchMinutes(symbol, listener) {
      if (symbol.market !== Market.TW) return undefined;

      listeners.set(symbol.symbol, listener);

      return () => listeners.delete(symbol.symbol);
    },
    watchDepth: () => undefined,
    close: () => {
      closed = true;
    },
  };

  const listener = (symbol = "2330") => {
    const found = listeners.get(symbol);

    if (!found) throw new Error(`${symbol} is not watched`);

    return found;
  };

  return { stream, listeners, listener, isClosed: () => closed };
}

/** Follows TSMC as a window does, once covered, and gathers each batch after the empty first one. */
async function openWindow(
  live: ReturnType<typeof createLiveCandles>,
  interval: Interval
) {
  const window = new AbortController();
  const following = live.follow(TSMC, interval, window.signal);
  const received: Candle[][] = [];

  expect((await following.next()).value).toEqual([]);

  const reading = (async () => {
    for await (const bars of following) received.push(bars);
  })();

  async function close() {
    window.abort();
    await reading.catch(noop);
  }

  return { received, bars: () => received.flat(), close };
}

/** As long as bars wait to go out together. */
const settle = () => vi.advanceTimersByTimeAsync(250);

function setup(
  today = "2026-09-29",
  daily: () => Promise<Candle[]> = async () => [
    minute("00:00", 90, "2026-09-28"),
  ]
) {
  const streams = [fakeStream()];
  const began = Date.now();
  const elapsed = () => Date.now() - began;
  const dailyRequests: CandleRequest[] = [];

  const stream = createLiveStream(async () => streams.at(-1)?.stream);

  const live = createLiveCandles({
    stream,
    dailyCandles: async (request) => {
      dailyRequests.push(request);

      return daily();
    },
    now: () => new Date(Date.parse(`${today}T10:00:00+08:00`) + elapsed()),
  });

  return {
    live,
    restart: () => stream.restart(),
    streams,
    dailyRequests,
    stream: () => streams[0],
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("createLiveCandles", () => {
  test("pushes the watched interval's bars, coalescing a minute's updates", async () => {
    const { live, stream } = setup();
    const window = await openWindow(live, Interval.FiveMinutes);

    stream()
      .listener()
      .onSession([minute("09:00", 10), minute("09:01", 12)]);
    await settle();

    expect(window.bars()).toEqual([
      { ...minute("09:00", 10), high: 12, close: 12, volume: 2000 },
    ]);

    window.received.length = 0;
    stream().listener().onMinute(minute("09:04", 13));
    stream().listener().onMinute(minute("09:04", 14));
    stream().listener().onMinute(minute("09:05", 15));
    await settle();

    // The first push after a quiet spell goes out at once; the burst after it is one batch
    // holding the 09:00 bar's final state, then the new 09:05 bar.
    expect(window.received).toHaveLength(2);
    expect(window.received[1].map(({ time, close }) => [time, close])).toEqual([
      [minute("09:00", 0).time, 14],
      [minute("09:05", 0).time, 15],
    ]);
  });

  test("each window gets the interval it watches", async () => {
    const { live, stream } = setup();
    const intraday = await openWindow(live, Interval.OneMinute);
    const daily = await openWindow(live, Interval.OneDay);

    stream()
      .listener()
      .onSession([minute("09:00", 10), minute("09:01", 12)]);
    await settle();

    expect(intraday.bars()).toHaveLength(2);
    expect(daily.bars()).toEqual([
      {
        time: Date.parse("2026-09-29T00:00:00+08:00") / 1000,
        open: 10,
        high: 12,
        low: 10,
        close: 12,
        volume: 2000,
      },
    ]);
  });

  test("a new watch gets the whole session without resending it to the others", async () => {
    const { live, stream } = setup();
    const first = await openWindow(live, Interval.OneMinute);

    stream()
      .listener()
      .onSession([minute("09:00", 10), minute("09:01", 12)]);
    await settle();

    const second = await openWindow(live, Interval.OneMinute);

    await settle();

    expect(first.bars()).toHaveLength(2);
    expect(second.bars()).toHaveLength(2);
  });

  test("an earlier session is not pushed, since history already holds it", async () => {
    const { live, stream } = setup("2026-09-30");
    const window = await openWindow(live, Interval.OneMinute);

    stream()
      .listener()
      .onSession([minute("13:30", 10, "2026-09-29")]);
    await settle();

    expect(window.received).toEqual([]);
  });

  test("weekly bars start from the week's closed sessions", async () => {
    const { live, stream, dailyRequests } = setup();
    const window = await openWindow(live, Interval.OneWeek);

    stream()
      .listener()
      .onSession([minute("09:00", 10)]);
    await settle();

    expect(dailyRequests).toEqual([
      {
        symbol: TSMC,
        interval: Interval.OneDay,
        // The session before the week is among them, whose close the week's move counts from.
        from: "2026-09-07",
        to: "2026-09-29",
      },
    ]);
    expect(window.bars().at(-1)).toMatchObject({
      time: minute("00:00", 0, "2026-09-28").time,
      open: 90,
      close: 10,
      volume: 2000,
    });
  });

  // Friday closed at 400 and Monday split one to four; Tuesday trades from Monday's close.
  const acrossSplit = [
    { ...minute("00:00", 400, "2026-09-25"), reference: 400 },
    { ...minute("00:00", 100, "2026-09-28"), reference: 100 },
  ];

  const today = { ...minute("00:00", 100), reference: 95 };

  test("today's daily and longer bars carry the reference its source serves", async () => {
    const { live, stream } = setup("2026-09-29", async () => [
      ...acrossSplit,
      today,
    ]);

    const daily = await openWindow(live, Interval.OneDay);
    const weekly = await openWindow(live, Interval.OneWeek);

    stream()
      .listener()
      .onSession([minute("09:00", 96)]);
    await settle();

    expect(daily.bars().at(-1)).toMatchObject({ close: 96, reference: 95 });
    // The split's quarter of Friday's close, then what went ex on Tuesday.
    expect(weekly.bars().at(-1)?.reference).toBeCloseTo(95);
  });

  test("a session its source does not serve yet is asked for again until it is", async () => {
    const answers = [acrossSplit, [...acrossSplit, today]];

    const { live, stream, dailyRequests } = setup(
      "2026-09-29",
      async () => answers.shift() ?? []
    );

    const window = await openWindow(live, Interval.OneDay);

    stream()
      .listener()
      .onSession([minute("09:00", 96)]);
    await settle();

    expect(window.bars().at(-1)).not.toHaveProperty("reference");

    await vi.advanceTimersByTimeAsync(60_000);
    stream().listener().onMinute(minute("09:01", 97));
    await settle();

    expect(window.bars().at(-1)).toMatchObject({ close: 97, reference: 95 });

    await vi.advanceTimersByTimeAsync(60_000);
    stream().listener().onMinute(minute("09:02", 98));
    await settle();

    expect(dailyRequests).toHaveLength(2);
  });

  test("a daily bar goes on without its reference while its source cannot be read", async () => {
    const { live, stream } = setup("2026-09-29", async () => {
      throw new Error("over the limit");
    });

    const daily = await openWindow(live, Interval.OneDay);
    const weekly = await openWindow(live, Interval.OneWeek);

    stream()
      .listener()
      .onSession([minute("09:00", 96)]);
    await settle();

    expect(daily.bars().at(-1)).toMatchObject({ close: 96 });
    // Without the week's earlier sessions its bar would be wrong.
    expect(weekly.received).toEqual([]);
  });

  test("a symbol stays live until its last watch ends", async () => {
    const { live, stream } = setup();
    const first = await openWindow(live, Interval.OneMinute);
    const second = await openWindow(live, Interval.OneDay);

    await first.close();

    expect(stream().listeners.has("2330")).toBe(true);

    await second.close();

    expect(stream().listeners.has("2330")).toBe(false);
  });

  test("following yields an empty batch once covered, then the bars, and lets go as it stops", async () => {
    const { live, stream } = setup();
    const following = live.follow(TSMC, Interval.OneMinute);

    await expect(following.next()).resolves.toEqual({
      done: false,
      value: [],
    });

    stream()
      .listener()
      .onSession([minute("09:00", 10)]);
    await settle();

    await expect(following.next()).resolves.toEqual({
      done: false,
      value: [minute("09:00", 10)],
    });

    await following.return(undefined);

    expect(stream().listeners.has("2330")).toBe(false);
  });

  test("following a symbol no stream takes ends at once", async () => {
    const { live } = setup();

    await expect(
      live
        .follow({ market: Market.US, symbol: "AAPL" }, Interval.OneMinute)
        .next()
    ).resolves.toEqual({ done: true, value: undefined });
  });

  test("without a stream nothing is live", async () => {
    const live = createLiveCandles({
      stream: createLiveStream(async () => undefined),
      dailyCandles: async () => [],
    });

    expect((await live.follow(TSMC, Interval.OneMinute).next()).done).toBe(
      true
    );
  });

  test("a restart while the stream opens closes the stale stream and watches on the new one", async () => {
    const stale = fakeStream();
    const current = fakeStream();
    let answer: (stream: MarketDataStream) => void = () => undefined;
    let opened = 0;

    const held = new Promise<MarketDataStream>((resolve) => {
      answer = resolve;
    });

    const stream = createLiveStream(async () => {
      opened += 1;

      return opened === 1 ? held : current.stream;
    });

    const live = createLiveCandles({ stream, dailyCandles: async () => [] });
    const watching = live.follow(TSMC, Interval.OneMinute).next();

    await stream.restart();
    answer(stale.stream);

    expect((await watching).value).toEqual([]);
    expect(stale.isClosed()).toBe(true);
    expect(stale.listeners.size).toBe(0);
    expect(current.listeners.has("2330")).toBe(true);
  });

  test("a stream that failed to open is opened again by the next watch", async () => {
    const { stream } = fakeStream();
    let opened = 0;

    const live = createLiveCandles({
      stream: createLiveStream(async () => {
        opened += 1;

        if (opened === 1) throw new Error("offline");

        return stream;
      }),
      dailyCandles: async () => [],
    });

    await expect(live.follow(TSMC, Interval.OneMinute).next()).rejects.toThrow(
      "offline"
    );
    expect((await live.follow(TSMC, Interval.OneMinute).next()).value).toEqual(
      []
    );
  });

  test("a symbol the restarted stream refuses ends the watches that followed it", async () => {
    const { live, restart, streams } = setup();
    const following = live.follow(TSMC, Interval.OneMinute);

    expect((await following.next()).value).toEqual([]);

    const refusing = fakeStream();

    refusing.stream.watchMinutes = () => undefined;
    streams.push(refusing);

    const next = following.next();

    await restart();

    expect(await next).toEqual({ done: true, value: undefined });
  });

  test("a restart watches every symbol again on a new stream", async () => {
    const { live, restart, streams } = setup();

    await openWindow(live, Interval.OneMinute);
    streams.push(fakeStream());
    await restart();

    expect(streams[0].isClosed()).toBe(true);
    expect(streams[0].listeners.has("2330")).toBe(false);
    expect(streams[1].listeners.has("2330")).toBe(true);
  });

  test("restarts that overlap watch a symbol once on the stream they end on", async () => {
    const { live, restart, streams } = setup();

    await openWindow(live, Interval.OneMinute);

    const next = fakeStream();
    const watchMinutes = vi.spyOn(next.stream, "watchMinutes");

    streams.push(next);
    await Promise.all([restart(), restart()]);

    expect(watchMinutes).toHaveBeenCalledOnce();
  });
});
