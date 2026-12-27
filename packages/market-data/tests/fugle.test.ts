import { expect, test, vi } from "vite-plus/test";

import { Interval } from "@solyx/core/candles";
import { Market } from "@solyx/core/market";
import { MINUTE_MS } from "@solyx/utils/date";

import { createFugleMarketData } from "../src/fugle.ts";

const TSMC = { market: Market.TW, symbol: "2330" };

// 2026-09-29 10:00 in Taipei, during the regular session.
const DURING_SESSION = new Date("2026-09-29T02:00:00Z");

interface Route {
  path: string;
  /** @default 200 */
  status?: number;
  /** @default { data: [] } */
  body?: unknown;
}

/** The provider at `now`, over a Fugle that answers paths with canned bodies and records every request. */
function setup(routes: Route[], now = DURING_SESSION) {
  const requests: URL[] = [];

  const fetch = async (input: string | URL | Request) => {
    const request = new Request(input);
    const url = new URL(request.url);

    requests.push(url);
    expect(request.headers.get("X-API-KEY")).toBe("test-key");

    const route = routes.find((candidate) =>
      url.pathname.endsWith(candidate.path)
    );

    return Response.json(route?.body ?? { data: [] }, {
      status: route?.status,
    });
  };

  const provider = createFugleMarketData({
    apiKey: "test-key",
    fetch,
    now: () => now,
  });

  return { provider, requests };
}

/** Requests run in parallel, so they are found by endpoint rather than by order. */
function requestTo(requests: URL[], endpoint: string): URL | undefined {
  return requests.find((url) => url.pathname.includes(`/${endpoint}/`));
}

function bar(date: string, close: number, volume: number) {
  return { date, open: close, high: close + 1, low: close - 1, close, volume };
}

test("daily bars open at Taipei midnight and keep share volume", async () => {
  const { provider } = setup([
    {
      path: "/historical/candles/2330",
      body: { data: [bar("2026-09-23", 2500, 22_817_873)] },
    },
  ]);

  const candles = await provider.getCandles({
    symbol: TSMC,
    interval: Interval.OneDay,
    from: "2026-09-01",
    to: "2026-09-24",
  });

  expect(candles).toEqual([
    {
      time: Date.parse("2026-09-22T16:00:00Z") / 1000,
      open: 2500,
      high: 2501,
      low: 2499,
      close: 2500,
      volume: 22_817_873,
    },
  ]);
});

test("a daily bar carries the exchange's reference, its close less the change", async () => {
  const { provider, requests } = setup([
    {
      path: "/historical/candles/0050",
      body: {
        data: [
          { ...bar("2026-09-21", 188.65, 1000), change: 1.15 },
          // Split one to four: the change counts from a quarter of the close before.
          { ...bar("2026-09-22", 47.5, 4000), change: 0.34 },
          // Went ex of 12.77, which leaves the reference a float would put off by a hair.
          { ...bar("2026-09-23", 35.6, 1000), change: 0.87 },
        ],
      },
    },
  ]);

  const candles = await provider.getCandles({
    symbol: { market: Market.TW, symbol: "0050" },
    interval: Interval.OneDay,
    from: "2026-09-01",
    to: "2026-09-24",
  });

  expect(candles.map((candle) => candle.reference)).toEqual([
    187.5, 47.16, 34.73,
  ]);
  expect(requestTo(requests, "historical")?.searchParams.get("fields")).toBe(
    "open,high,low,close,volume,change"
  );
});

test("a daily bar whose change is null carries no reference", async () => {
  const { provider } = setup([
    {
      path: "/historical/candles/00679B",
      body: {
        data: [
          { ...bar("2026-08-20", 26.36, 1000), change: 0.38 },
          // An ex-dividend session Fugle sent no change for.
          { ...bar("2026-08-21", 25.84, 1000), change: null },
          { ...bar("2026-08-24", 25.83, 1000), change: -0.01 },
        ],
      },
    },
  ]);

  const candles = await provider.getCandles({
    symbol: { market: Market.TW, symbol: "00679B" },
    interval: Interval.OneDay,
    from: "2026-08-01",
    to: "2026-08-24",
  });

  expect(candles.map((candle) => candle.reference)).toEqual([
    25.98,
    undefined,
    25.84,
  ]);
});

test("minute bars convert board lots to shares and append today's session", async () => {
  const { provider, requests } = setup([
    {
      path: "/historical/candles/2330",
      body: {
        data: [
          bar("2026-09-24T13:25:00.000+08:00", 2480, 400),
          bar("2026-09-24T13:30:00.000+08:00", 2475, 2165),
        ],
      },
    },
    {
      path: "/intraday/candles/2330",
      body: {
        date: "2026-09-29",
        data: [
          bar("2026-09-29T09:00:00.000+08:00", 2475, 5651),
          bar("2026-09-29T09:05:00.000+08:00", 2485, 505),
        ],
      },
    },
  ]);

  const candles = await provider.getCandles({
    symbol: TSMC,
    interval: Interval.FiveMinutes,
    from: "2026-09-24",
    to: "2026-09-29",
  });

  expect(candles.map((candle) => candle.volume)).toEqual([
    400_000, 2_165_000, 5_651_000, 505_000,
  ]);
  expect(candles[2].time).toBe(Date.parse("2026-09-29T01:00:00Z") / 1000);
  expect(requestTo(requests, "historical")?.searchParams.get("timeframe")).toBe(
    "5"
  );
  expect(requestTo(requests, "historical")?.searchParams.get("fields")).toBe(
    "open,high,low,close,volume"
  );
  expect(requestTo(requests, "intraday")?.searchParams.get("timeframe")).toBe(
    "5"
  );
});

test.each([Interval.OneDay, Interval.FiveMinutes])(
  "the last session Fugle goes on serving while the exchange is closed is not today's, on %s bars",
  async (interval) => {
    // Saturday 2026-09-26, after the session of the 24th and a holiday on the 25th.
    const { provider } = setup(
      [
        {
          path: "/intraday/candles/2330",
          body: {
            date: "2026-09-24",
            data: [bar("2026-09-24T09:00:00.000+08:00", 2475, 5651)],
          },
        },
        {
          path: "/intraday/quote/2330",
          body: {
            date: "2026-09-24",
            openPrice: 2475,
            highPrice: 2475,
            lowPrice: 2475,
            closePrice: 2475,
            referencePrice: 2475,
          },
        },
      ],
      new Date("2026-09-26T02:00:00Z")
    );

    const candles = await provider.getCandles({
      symbol: TSMC,
      interval,
      from: "2026-09-25",
      to: "2026-09-26",
    });

    expect(candles).toEqual([]);
  }
);

test("a listing's daily bar for today is its quote, with the reference that tells what it went ex of", async () => {
  const quote = {
    date: "2026-09-29",
    openPrice: 98,
    highPrice: 101,
    lowPrice: 97,
    closePrice: 100,
    referencePrice: 99,
    previousClose: 396,
    total: { tradeValue: 1_000_000, tradeVolume: 10 },
  };

  const read = async (body: typeof quote, now?: Date) => {
    const { provider, requests } = setup(
      [
        {
          path: "/historical/candles/2330",
          body: { data: [bar("2026-09-24", 396, 1000)] },
        },
        { path: "/intraday/quote/2330", body },
      ],
      now
    );

    const candles = await provider.getCandles({
      symbol: TSMC,
      interval: Interval.OneDay,
      from: "2026-09-01",
      to: "2026-09-30",
    });

    return { candles, requests };
  };

  const { candles, requests } = await read(quote);

  expect(candles.at(-1)).toEqual({
    time: Date.parse("2026-09-28T16:00:00Z") / 1000,
    open: 98,
    high: 101,
    low: 97,
    close: 100,
    volume: 10_000,
    reference: 99,
  });
  // One request beside the history's, as the hourly bars took.
  expect(
    requests.filter(({ pathname }) => pathname.includes("/intraday/"))
  ).toHaveLength(1);

  // The day after, while Fugle still serves the last session.
  const closed = await read(quote, new Date("2026-09-30T00:00:00Z"));

  expect(closed.candles).toHaveLength(1);
});

test("an index's daily bar for today is built from the session's hourly bars", async () => {
  const { provider, requests } = setup([
    {
      path: "/historical/candles/IX0028",
      body: { data: [bar("2026-09-24", 2475, 14_557_662)] },
    },
    {
      path: "/intraday/quote/IX0028",
      body: { date: "2026-09-29", closePrice: 2490, previousClose: 2475 },
    },
    {
      path: "/intraday/candles/IX0028",
      body: {
        date: "2026-09-29",
        data: [
          {
            date: "2026-09-29T09:00:00.000+08:00",
            open: 2475,
            high: 2490,
            low: 2470,
            close: 2480,
            volume: 7000,
          },
          {
            date: "2026-09-29T10:00:00.000+08:00",
            open: 2480,
            high: 2495,
            low: 2465,
            close: 2490,
            volume: 3000,
          },
        ],
      },
    },
  ]);

  const candles = await provider.getCandles({
    symbol: { market: Market.TW, symbol: "IX0028" },
    interval: Interval.OneDay,
    from: "2026-09-01",
    to: "2026-09-29",
  });

  expect(candles.at(-1)).toEqual({
    time: Date.parse("2026-09-28T16:00:00Z") / 1000,
    open: 2475,
    high: 2495,
    low: 2465,
    close: 2490,
    volume: 10_000_000,
  });
  expect(
    requestTo(requests, "intraday/candles")?.searchParams.get("timeframe")
  ).toBe("60");
});

test("today's bars already in the history are not repeated", async () => {
  const { provider } = setup([
    {
      path: "/historical/candles/2330",
      body: {
        data: [bar("2026-09-29T09:00:00.000+08:00", 2475, 5651)],
      },
    },
    {
      path: "/intraday/candles/2330",
      body: {
        date: "2026-09-29",
        data: [
          bar("2026-09-29T09:00:00.000+08:00", 2475, 5651),
          bar("2026-09-29T09:05:00.000+08:00", 2485, 505),
        ],
      },
    },
  ]);

  const candles = await provider.getCandles({
    symbol: TSMC,
    interval: Interval.FiveMinutes,
    from: "2026-09-28",
    to: "2026-09-29",
  });

  expect(candles).toHaveLength(2);
});

test("a range that starts today asks only for the session", async () => {
  const { provider, requests } = setup([
    {
      path: "/intraday/candles/2330",
      body: {
        date: "2026-09-29",
        data: [bar("2026-09-29T09:00:00.000+08:00", 2475, 5651)],
      },
    },
  ]);

  await provider.getCandles({
    symbol: TSMC,
    interval: Interval.FiveMinutes,
    from: "2026-09-29",
    to: "2026-09-29",
  });

  expect(requests.map((url) => url.pathname)).toEqual([
    "/marketdata/v1.0/stock/intraday/candles/2330",
  ]);
});

test("ranges of a year or more are split into shorter requests", async () => {
  const { provider, requests } = setup([]);

  await provider.getCandles({
    symbol: TSMC,
    interval: Interval.OneDay,
    from: "2024-01-01",
    to: "2025-12-31",
  });

  const ranges = requests
    .map((url) => [url.searchParams.get("from"), url.searchParams.get("to")])
    .toSorted(([left], [right]) => String(left).localeCompare(String(right)));

  expect(ranges).toEqual([
    ["2024-01-01", "2024-12-25"],
    ["2024-12-26", "2025-12-20"],
    ["2025-12-21", "2025-12-31"],
  ]);
});

test("unexpected payloads are rejected at the boundary", async () => {
  const { provider } = setup([
    {
      path: "/historical/candles/2330",
      body: { data: [{ ...bar("2026-09-24", 2475, 1000), close: "2475" }] },
    },
  ]);

  await expect(
    provider.getCandles({
      symbol: TSMC,
      interval: Interval.OneDay,
      from: "2026-09-01",
      to: "2026-09-24",
    })
  ).rejects.toThrow(/"close"/);
});

test("symbols Fugle does not list have no candles", async () => {
  const { provider } = setup([
    {
      path: "/historical/candles/ZZZZ",
      status: 404,
    },
    {
      path: "/intraday/quote/ZZZZ",
      status: 404,
    },
  ]);

  const candles = await provider.getCandles({
    symbol: { market: Market.TW, symbol: "ZZZZ" },
    interval: Interval.OneDay,
    from: "2026-09-01",
    to: "2026-09-29",
  });

  expect(candles).toEqual([]);
});

test.each([
  { status: 401, message: "Unauthorized" },
  { status: 403, message: "Forbidden resource" },
  { status: 429, message: "Rate limit exceeded" },
])(
  "a refusal names Fugle and its reason: $status",
  async ({ status, message }) => {
    vi.useFakeTimers({ now: DURING_SESSION });

    try {
      const { provider } = setup([
        {
          path: "/intraday/quote/2330",
          status,
          body: { statusCode: status, message },
        },
      ]);

      const refusal = expect(provider.getQuote(TSMC)).rejects.toThrow(
        `Fugle answered ${status}: ${message}`
      );

      await vi.advanceTimersByTimeAsync(MINUTE_MS);
      await refusal;
    } finally {
      vi.useRealTimers();
    }
  }
);

test("a range without sessions still returns today's bars", async () => {
  const { provider } = setup([
    {
      path: "/historical/candles/2330",
      status: 404,
    },
    {
      path: "/intraday/candles/2330",
      body: {
        date: "2026-09-29",
        data: [bar("2026-09-29T09:00:00.000+08:00", 2475, 5651)],
      },
    },
  ]);

  // The weekend of 2026-09-26 has no sessions, which Fugle answers with 404.
  const candles = await provider.getCandles({
    symbol: TSMC,
    interval: Interval.FiveMinutes,
    from: "2026-09-26",
    to: "2026-09-29",
  });

  expect(candles.map((candle) => candle.close)).toEqual([2475]);
});

test("history requests past the plan's budget wait for the window to slide", async () => {
  vi.useFakeTimers({ now: DURING_SESSION });

  try {
    const { provider, requests } = setup([]);

    const loads = Array.from({ length: 61 }, () =>
      provider.getCandles({
        symbol: TSMC,
        interval: Interval.OneDay,
        from: "2026-09-01",
        to: "2026-09-24",
      })
    );

    await vi.advanceTimersByTimeAsync(0);

    expect(requests).toHaveLength(60);

    await vi.advanceTimersByTimeAsync(MINUTE_MS);

    expect(requests).toHaveLength(61);

    await Promise.all(loads);
  } finally {
    vi.useRealTimers();
  }
});

test("a request sent again counts against the plan's budget", async () => {
  vi.useFakeTimers({ now: DURING_SESSION });

  try {
    const { provider, requests } = setup([
      { path: "/historical/candles/2330", status: 503 },
    ]);

    const loads = Promise.allSettled(
      Array.from({ length: 30 }, () =>
        provider.getCandles({
          symbol: TSMC,
          interval: Interval.OneDay,
          from: "2026-09-01",
          to: "2026-09-24",
        })
      )
    );

    // Long enough for every retry, were it not for the budget of 60 a minute.
    await vi.advanceTimersByTimeAsync(MINUTE_MS / 2);

    expect(requests).toHaveLength(60);

    await vi.advanceTimersByTimeAsync(MINUTE_MS);
    await loads;

    expect(requests).toHaveLength(90);
  } finally {
    vi.useRealTimers();
  }
});

test("a listing is named from the intraday ticker", async () => {
  const { provider, requests } = setup([
    {
      path: "/intraday/ticker/2330",
      body: {
        date: "2026-09-29",
        type: "EQUITY",
        symbol: "2330",
        name: "台積電",
        referencePrice: 2475,
      },
    },
  ]);

  expect(await provider.getListing(TSMC)).toEqual({
    name: "台積電",
    englishName: null,
  });
  expect(requests).toHaveLength(1);
});

test("a symbol Fugle does not list has no listing", async () => {
  const { provider } = setup([
    {
      path: "/intraday/ticker/9999",
      status: 404,
    },
  ]);

  expect(
    await provider.getListing({ market: Market.TW, symbol: "9999" })
  ).toBeNull();
});

test("an index is quoted against its last close, with the value traded so far", async () => {
  const { provider, requests } = setup([
    {
      path: "/intraday/quote/IX0028",
      body: {
        date: "2026-09-29",
        type: "INDEX",
        symbol: "IX0028",
        name: "半導體類指數",
        previousClose: 1200.5,
        closePrice: 1212.25,
        change: 11.75,
        changePercent: 0.98,
        total: { tradeValue: 182030000000, tradeVolume: 410000 },
      },
    },
  ]);

  expect(
    await provider.getQuote({ market: Market.TW, symbol: "IX0028" })
  ).toEqual({
    date: "2026-09-29",
    last: 1212.25,
    reference: 1200.5,
    tradeValue: 182030000000,
  });
  expect(requests).toHaveLength(1);
});

test("a stock is quoted against its reference price, which ex-dividend days lower", async () => {
  const { provider } = setup([
    {
      path: "/intraday/quote/2330",
      body: {
        date: "2026-09-29",
        referencePrice: 2460,
        previousClose: 2475,
        closePrice: 2480,
        total: { tradeValue: 31019803000 },
      },
    },
  ]);

  expect((await provider.getQuote(TSMC))?.reference).toBe(2460);
});

test("a symbol without trades or a listing has no quote", async () => {
  const { provider } = setup([
    {
      path: "/intraday/quote/2330",
      body: { date: "2026-09-29", referencePrice: 2475 },
    },
    {
      path: "/intraday/quote/9999",
      status: 404,
    },
  ]);

  expect(await provider.getQuote(TSMC)).toBeNull();
  expect(
    await provider.getQuote({ market: Market.TW, symbol: "9999" })
  ).toBeNull();
});

test("depth counts the book and the volume in shares, and is null before the open's trial or for an index", async () => {
  const { provider } = setup([
    {
      path: "/intraday/quote/2330",
      body: {
        date: "2026-09-29",
        referencePrice: 2460,
        previousClose: 2475,
        openPrice: 2470,
        highPrice: 2470,
        lowPrice: 2470,
        lastPrice: 2470,
        bids: [{ price: 2465, size: 12 }],
        asks: [],
        total: {
          tradeValue: 2_470_000,
          tradeVolume: 1,
          tradeVolumeAtBid: 0,
          tradeVolumeAtAsk: 1,
        },
        isTrial: true,
        lastUpdated: 1_790_643_000_000_000,
      },
    },
    {
      path: "/intraday/quote/IX0028",
      body: {
        date: "2026-09-29",
        type: "INDEX",
        previousClose: 1200.5,
        closePrice: 1212.25,
        lastUpdated: 1_790_643_000_000_000,
      },
    },
  ]);

  expect(await provider.getDepth(TSMC)).toEqual({
    date: "2026-09-29",
    time: 1_790_643_000_000,
    reference: 2460,
    open: 2470,
    high: 2470,
    low: 2470,
    last: null,
    average: null,
    volume: 1000,
    volumeAtBid: 0,
    volumeAtAsk: 1000,
    bids: [{ price: 2465, shares: 12_000 }],
    asks: [],
    trial: true,
  });
  expect(
    await provider.getDepth({ market: Market.TW, symbol: "IX0028" })
  ).toBeNull();
});
