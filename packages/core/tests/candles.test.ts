import { describe, expect, test } from "vite-plus/test";

import {
  Interval,
  adjustedCandles,
  alignedCloses,
  carriedCandles,
  liveBar,
  mergeCandles,
  referenceMoves,
  olderRange,
  periodStart,
  resampleDaily,
  upsertCandles,
} from "../src/candles.ts";
import type { Candle } from "../src/candles.ts";
import { Market } from "../src/market.ts";

function session(date: string, open: number, close: number): Candle {
  return {
    time: Date.parse(`${date}T00:00:00+08:00`) / 1000,
    open,
    high: Math.max(open, close) + 1,
    low: Math.min(open, close) - 1,
    close,
    volume: 1000,
  };
}

describe("periodStart", () => {
  test.each([
    { date: "2024-09-23", start: "2024-09-23" },
    { date: "2024-09-25", start: "2024-09-23" },
    { date: "2024-09-29", start: "2024-09-23" },
    { date: "2024-10-01", start: "2024-09-30" },
  ])("the week of $date opens on $start", ({ date, start }) => {
    expect(periodStart(date, Interval.OneWeek)).toBe(start);
  });

  test("a month opens on its first day", () => {
    expect(periodStart("2024-02-29", Interval.OneMonth)).toBe("2024-02-01");
  });
});

describe("olderRange", () => {
  test("ends the day before the oldest bar's session, a lookback long", () => {
    const before = session("2026-03-02", 1, 1).time;

    expect(olderRange(Market.TW, Interval.OneDay, before)).toEqual({
      from: "2024-03-01",
      to: "2026-03-01",
    });
  });

  test("an intraday page outlasts any closure, however short its lookback", () => {
    const before = Date.parse("2026-02-23T09:00:00+08:00") / 1000;

    expect(olderRange(Market.TW, Interval.OneMinute, before)).toEqual({
      from: "2026-02-01",
      to: "2026-02-22",
    });
  });
});

test("alignedCloses reads the other series' close at each bar's time", () => {
  const bars = [session("2026-03-02", 1, 1), session("2026-03-03", 1, 1)];
  const other = [session("2026-03-03", 1, 50)];

  expect(alignedCloses(bars, other)).toEqual([null, 50]);
});

test("mergeCandles spans the bars' range and sums their volume", () => {
  expect(
    mergeCandles([session("2024-09-23", 10, 12), session("2024-09-24", 12, 9)])
  ).toEqual({
    time: session("2024-09-23", 10, 12).time,
    open: 10,
    high: 13,
    low: 8,
    close: 9,
    volume: 2000,
  });
});

test("a merged bar's reference makes its close's move its sessions' moves compounded", () => {
  // Up 10% to 110, then split one to two and up 10% again from 55.
  const merged = mergeCandles([
    { ...session("2024-09-23", 100, 110), reference: 100 },
    { ...session("2024-09-24", 55, 60.5), reference: 55 },
  ]);

  expect(merged.close / (merged.reference ?? 0) - 1).toBeCloseTo(0.21);
  expect(merged.reference).toBeCloseTo(50);
});

test("a session without a reference counts from the close before it, so its period keeps the others' moves", () => {
  // Split one to four on the Monday; today's bar has no reference.
  const split = { ...session("2024-09-23", 100, 110), reference: 100 };
  const merged = mergeCandles([split, session("2024-09-24", 110, 121)]);

  expect(merged.reference).toBeCloseTo(100);

  // The first of them counts from the close its caller knows, and moves nothing told without it.
  const later = [session("2024-09-24", 400, 440), { ...split, reference: 110 }];

  expect(mergeCandles(later, 400).reference).toBeCloseTo(100);
  expect(mergeCandles(later)).not.toHaveProperty("reference");
});

test("weekly bars carry a split from earlier in a week still trading", () => {
  const weekly = resampleDaily(
    [
      { ...session("2024-09-20", 400, 400), reference: 400 },
      { ...session("2024-09-23", 100, 100), reference: 100 },
      session("2024-09-24", 100, 110),
    ],
    Interval.OneWeek,
    Market.TW
  );

  expect(carriedCandles(weekly).map((bar) => bar.close)).toEqual([
    expect.closeTo(100),
    110,
  ]);
  expect(referenceMoves(weekly)).toEqual([
    { time: weekly[1].time, ratio: expect.closeTo(0.25) },
  ]);
});

test("adjusted bars read a split and what went ex as no move, and keep the value traded", () => {
  const adjusted = adjustedCandles([
    session("2024-09-23", 200, 200),
    // Split one to four.
    { ...session("2024-09-24", 50, 50), reference: 50 },
    // Went ex of 2.
    { ...session("2024-09-25", 48, 48), reference: 48 },
    { ...session("2024-09-26", 48, 49), reference: 48 },
  ]);

  expect(adjusted.map((bar) => bar.close)).toEqual([
    200,
    200,
    expect.closeTo(200),
    expect.closeTo(49 / 0.24),
  ]);
  expect(adjusted[3].volume * adjusted[3].close).toBeCloseTo(1000 * 49);
  expect(adjusted[0]).not.toHaveProperty("reference");
  expect(adjusted[1].reference).toBe(200);
});

describe("a week or month that holds a split", () => {
  /** A session flat at `price`, which it counts its move from. */
  const flat = (date: string, price: number): Candle => ({
    ...session(date, price, price),
    reference: price,
  });

  // Split one to four on Wednesday the 25th.
  const daily = [
    flat("2024-08-30", 400),
    flat("2024-09-23", 400),
    flat("2024-09-24", 400),
    flat("2024-09-25", 100),
    flat("2024-09-26", 100),
  ];

  test.each([Interval.OneWeek, Interval.OneMonth])(
    "reads on its last session's terms on %s bars",
    (interval) => {
      const merged = resampleDaily(daily, interval, Market.TW);

      expect(merged[1]).toEqual({
        time: daily[1].time,
        open: 100,
        // The 401 of the days before is 100.25 on these terms.
        high: 101,
        low: 99,
        close: 100,
        // Two days' thousand shares are four thousand each.
        volume: 10_000,
        reference: 100,
      });
      // The period before is left as it traded, and carried by the reference alone.
      expect(merged[0].close).toBe(400);
      expect(carriedCandles(merged)[0].close).toBe(100);
    }
  );

  test("a split on its first session leaves nothing of its own to carry", () => {
    const [, week] = resampleDaily(
      [
        flat("2024-09-20", 400),
        flat("2024-09-23", 100),
        flat("2024-09-24", 100),
      ],
      Interval.OneWeek,
      Market.TW
    );

    expect(week).toMatchObject({ open: 100, volume: 2000, reference: 100 });
  });

  test("cash paid out inside it moves its prices and not its volume", () => {
    const [week] = resampleDaily(
      [flat("2024-09-23", 100), flat("2024-09-24", 95)],
      Interval.OneWeek,
      Market.TW
    );

    expect(week).toMatchObject({ open: 95, close: 95, volume: 2000 });
  });
});

test("carried bars stand on the newest one's terms, which reads as traded", () => {
  const bars = [
    session("2024-09-23", 200, 200),
    // Split one to four.
    { ...session("2024-09-24", 50, 51), reference: 50 },
    { ...session("2024-09-25", 51, 52.3), reference: 51 },
  ];

  const carried = carriedCandles(bars);

  expect(carried.map((bar) => bar.close)).toEqual([50, 51, 52.3]);
  expect(carried[0].volume).toBe(4000);
  expect(carried.slice(1)).toEqual(bars.slice(1));
  expect(carriedCandles([])).toEqual([]);
});

test("carried volume counts a split's shares and leaves what cash paid out moved as traded", () => {
  const [first, second] = carriedCandles([
    session("2024-09-23", 400, 400),
    // Split one to four.
    { ...session("2024-09-24", 100, 100), reference: 100 },
    // Went ex of 10 in cash.
    { ...session("2024-09-25", 90, 90), reference: 90 },
  ]);

  expect([first.close, first.volume]).toEqual([expect.closeTo(90), 4000]);
  expect([second.close, second.volume]).toEqual([expect.closeTo(90), 1000]);
});

test("referenceMoves names the bars that split or went ex, and no rounding", () => {
  const split = { ...session("2024-09-24", 50, 51), reference: 50 };

  expect(
    referenceMoves([
      session("2024-09-23", 200, 200),
      split,
      { ...session("2024-09-25", 51, 52), reference: 51 + 1e-9 },
      session("2024-09-26", 40, 41),
    ])
  ).toEqual([{ time: split.time, ratio: 0.25 }]);
});

describe("resampleDaily", () => {
  const daily = [
    session("2024-09-26", 10, 11),
    session("2024-09-27", 11, 12),
    session("2024-09-30", 12, 13),
    session("2024-10-01", 13, 14),
  ];

  test("weeks open with their first session", () => {
    const weeks = resampleDaily(daily, Interval.OneWeek, Market.TW);

    expect(weeks.map((week) => [week.time, week.open, week.close])).toEqual([
      [daily[0].time, 10, 12],
      [daily[2].time, 12, 14],
    ]);
  });

  test("months follow the exchange calendar", () => {
    const months = resampleDaily(daily, Interval.OneMonth, Market.TW);

    expect(months.map((month) => [month.time, month.volume])).toEqual([
      [daily[0].time, 3000],
      [daily[3].time, 1000],
    ]);
  });
});

function minute(clock: string, close: number, volume = 100): Candle {
  return {
    time: Date.parse(`2026-09-29T${clock}:00+08:00`) / 1000,
    open: close,
    high: close,
    low: close,
    close,
    volume,
  };
}

describe("liveBar", () => {
  // No trades between the 13:25 call auction and the 13:30 close, as on a real session.
  const minutes = [
    minute("09:00", 10),
    minute("09:04", 12),
    minute("09:05", 11),
    minute("13:24", 13),
    minute("13:30", 14, 500),
  ];

  test("five-minute bars align to the clock", () => {
    expect(
      liveBar(minutes, minute("09:04", 0).time, Interval.FiveMinutes, Market.TW)
    ).toEqual({
      ...mergeCandles(minutes.slice(0, 2)),
      time: minute("09:00", 0).time,
    });
  });

  test("the closing auction opens its own five-minute bar", () => {
    expect(
      liveBar(minutes, minute("13:30", 0).time, Interval.FiveMinutes, Market.TW)
    ).toEqual(minute("13:30", 14, 500));
  });

  test("the last hourly bar includes the closing auction", () => {
    const bar = liveBar(
      minutes,
      minute("13:30", 0).time,
      Interval.OneHour,
      Market.TW
    );

    expect(bar?.time).toBe(minute("13:00", 0).time);
    expect(bar?.volume).toBe(600);
  });

  test("the daily bar spans the session and opens at midnight", () => {
    expect(
      liveBar(minutes, minute("13:30", 0).time, Interval.OneDay, Market.TW)
    ).toEqual({
      ...mergeCandles(minutes),
      time: Date.parse("2026-09-29T00:00:00+08:00") / 1000,
    });
  });

  test("a week still trading reads on today's terms, whichever session of it split", () => {
    const flat = { ...session("2026-09-28", 56, 56), reference: 56 };
    const today = { ...session("2026-09-29", 14, 14), reference: 14 };

    const week = liveBar(
      minutes,
      minute("13:30", 0).time,
      Interval.OneWeek,
      Market.TW,
      [flat, today]
    );

    // Monday's 56 and its thousand shares, on Tuesday's split of one to four.
    expect(week?.open).toBe(14);
    expect(week?.volume).toBe(4000 + mergeCandles(minutes).volume);
  });

  test("weekly bars add the week's earlier sessions", () => {
    const monday = session("2026-09-28", 9, 9);

    const week = liveBar(
      minutes,
      minute("13:30", 0).time,
      Interval.OneWeek,
      Market.TW,
      [monday]
    );

    expect(week?.time).toBe(monday.time);
    expect(week?.open).toBe(9);
    expect(week?.close).toBe(14);
    expect(week?.volume).toBe(1000 + 900);
  });
});

describe("upsertCandles", () => {
  const bars = [minute("09:00", 1), minute("09:01", 2)];

  test("replaces the bar with the same time", () => {
    expect(upsertCandles(bars, [minute("09:01", 3)])).toEqual([
      bars[0],
      minute("09:01", 3),
    ]);
  });

  test("appends newer bars and inserts missing ones in order", () => {
    expect(
      upsertCandles(bars, [minute("09:03", 4), minute("08:59", 0)]).map(
        (bar) => bar.close
      )
    ).toEqual([0, 1, 2, 4]);
  });

  test("leaves the input untouched", () => {
    upsertCandles(bars, [minute("09:01", 3)]);

    expect(bars[1].close).toBe(2);
  });
});
