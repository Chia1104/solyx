import { sumBy } from "es-toolkit";
import { describe, expect, test } from "vite-plus/test";

import { Interval } from "../src/candles.ts";
import type { Candle } from "../src/candles.ts";
import { sma } from "../src/indicators.ts";
import {
  LineSide,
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
} from "../src/levels.ts";
import { Market } from "../src/market.ts";

function bar(low: number, high: number, close: number, volume = 1): Candle {
  return { time: 0, open: close, high, low, close, volume };
}

/** Daily bars closing from `from` by `step` a session, each a point either side of its close. */
function trend(sessions: number, from: number, step: number): Candle[] {
  return Array.from({ length: sessions }, (_, i) => {
    const close = from + i * step;

    return bar(close - 1, close + 1, close);
  });
}

describe("yearRange", () => {
  const on = (date: string, low: number, high: number): Candle => ({
    ...bar(low, high, low),
    time: Date.parse(`${date}T00:00:00+08:00`) / 1000,
  });

  test("reads the 52 weeks to the newest bar, however many sessions they hold", () => {
    const daily = [
      on("2025-03-02", 1, 1000),
      on("2025-03-03", 90, 110),
      // More sessions than a year line averages still fall within the year.
      ...trend(250, 100, 1).map((candle) => ({
        ...candle,
        time: on("2025-06-02", 0, 0).time,
      })),
      on("2026-03-02", 200, 210),
    ];

    expect(yearRange(Market.TW, daily)).toEqual({ low: 90, high: 350 });
  });

  test("has none without bars", () => {
    expect(yearRange(Market.TW, [])).toBeNull();
  });
});

describe("volumeProfile", () => {
  test("keeps every share, in contiguous slices from the lowest low to the highest high", () => {
    const daily = trend(PROFILE_SESSIONS + 10, 100, 1);
    const profile = volumeProfile(daily);
    const read = daily.slice(-PROFILE_SESSIONS);

    expect(sumBy(profile, (slice) => slice.volume)).toBeCloseTo(
      sumBy(read, (candle) => candle.volume)
    );
    expect(profile[0].low).toBe(Math.min(...read.map((c) => c.low)));
    expect(profile.at(-1)?.high).toBe(Math.max(...read.map((c) => c.high)));

    for (let i = 1; i < profile.length; i++) {
      expect(profile[i].low).toBeCloseTo(profile[i - 1].high);
    }
  });

  test("puts a bar that traded at one price in the slice holding it", () => {
    const profile = volumeProfile([
      bar(0, 30, 15, 30),
      bar(25.5, 25.5, 25.5, 70),
    ]);

    expect(pointOfControl(profile)).toEqual({ low: 25, high: 26, volume: 71 });
  });
});

describe("priceZones", () => {
  const roles = (daily: Candle[]) =>
    priceZones(daily).map(({ kind, role }) => `${kind} ${role}`);

  test("rings the quarter and half-year lines and the densest trading under the close", () => {
    const daily = trend(200, 100, 1);
    const closes = daily.map((candle) => candle.close);
    const quarter = sma(closes, 60).at(-1) ?? 0;
    const halfYear = sma(closes, 120).at(-1) ?? 0;

    const zones = priceZones(daily);
    const zone = (kind: ZoneKind) => zones.find((each) => each.kind === kind);

    expect(zones).toHaveLength(3);
    expect(zones.map((each) => each.high)).toEqual(
      zones.map((each) => each.high).toSorted((a, b) => b - a)
    );
    expect(new Set(zones.map(({ role }) => role))).toEqual(
      new Set([ZoneRole.Support])
    );
    expect(zone(ZoneKind.QuarterLine)?.low).toBeCloseTo(quarter * 0.98);
    expect(zone(ZoneKind.QuarterLine)?.high).toBeCloseTo(quarter * 1.02);
    expect(zone(ZoneKind.HalfYearLine)?.low).toBeCloseTo(halfYear * 0.97);
    expect(zone(ZoneKind.HalfYearLine)?.high).toBeCloseTo(halfYear * 1.03);
    expect(zone(ZoneKind.Volume)?.high).toBeLessThanOrEqual(closes.at(-1) ?? 0);
  });

  test("reads the same zones over the close as resistance", () => {
    expect(roles(trend(200, 400, -1))).toEqual([
      "volume resistance",
      "half-year-line resistance",
      "quarter-line resistance",
    ]);
  });

  test("tells a line's zone the close is inside apart", () => {
    const daily = [...trend(130, 100, 0), bar(100, 102, 101)];

    expect(roles(daily)).toContain("quarter-line tested");
    expect(roles(daily)).toContain("half-year-line tested");
  });

  test("leaves out the thin trading just under a high", () => {
    const daily = [
      ...Array.from({ length: 119 }, () => bar(100, 110, 105, 1000)),
      bar(105, 140, 120, 1),
    ];

    expect(roles(daily)).not.toContain("volume resistance");
    expect(roles(daily)).toContain("volume support");
  });
});

describe("readLine", () => {
  const read = (closes: number[]) =>
    readLine(
      closes,
      closes.map(() => 10)
    );

  test("marks a cross on the bar that made it once three closes held", () => {
    expect(read([11, 9, 8, 9, 12, 10, 13]).crosses).toEqual([
      { index: 1, side: LineSide.Below },
      { index: 4, side: LineSide.Above },
    ]);
  });

  test("passes over closes that go back before they held", () => {
    expect(read([11, 9, 9, 11, 9, 12])).toEqual({
      crosses: [],
      run: { side: LineSide.Above, closes: 1, held: true },
    });
  });

  test("tells a cross that has yet to hold by the closes past the line so far", () => {
    expect(read([11, 12, 9, 9])).toEqual({
      crosses: [],
      run: { side: LineSide.Below, closes: 2, held: false },
    });
  });

  test("starts on the side of the first close the line has a value for", () => {
    expect(readLine([20, 9, 9, 9], [null, 10, 10, 10])).toEqual({
      crosses: [],
      run: { side: LineSide.Below, closes: 3, held: true },
    });
    expect(readLine([20], [null])).toEqual({ crosses: [], run: null });
  });
});

/** A five-minute bar opening at `time` on a Taipei date, a point either side of its close. */
function fiveMinutes(date: string, time: string, close: number): Candle {
  return {
    ...bar(close - 1, close + 1, close),
    time: Date.parse(`${date}T${time}:00+08:00`) / 1000,
  };
}

describe("previousSession", () => {
  test("reads the high, low and close of the session before the newest", () => {
    const bars = [
      fiveMinutes("2026-03-02", "09:00", 100),
      fiveMinutes("2026-03-02", "13:25", 110),
      fiveMinutes("2026-03-03", "09:00", 120),
    ];

    expect(previousSession(Market.TW, bars)).toEqual({
      low: 99,
      high: 111,
      close: 110,
    });
  });

  test("has none while the bars hold one session", () => {
    expect(
      previousSession(Market.TW, [fiveMinutes("2026-03-03", "09:00", 120)])
    ).toBeNull();
  });
});

describe("openingRange", () => {
  const session = (until: string) =>
    ["09:00", "09:05", "09:25", "09:30", "10:00"]
      .filter((time) => time <= until)
      .map((time, i) => fiveMinutes("2026-03-03", time, 100 + i * 10));

  test("spans the newest session's first half hour once it has passed", () => {
    expect(
      openingRange(Market.TW, Interval.FiveMinutes, session("10:00"))
    ).toEqual({
      low: 99,
      high: 121,
    });
  });

  test("waits for the half hour to pass", () => {
    expect(
      openingRange(Market.TW, Interval.FiveMinutes, session("09:25"))
    ).toBeNull();
  });

  test("has none on bars longer than the half hour", () => {
    expect(
      openingRange(Market.TW, Interval.OneHour, session("10:00"))
    ).toBeNull();
  });
});
