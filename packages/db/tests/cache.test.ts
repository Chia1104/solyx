import { cp, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

import { describe, expect, test } from "vite-plus/test";

import { Interval } from "@solyx/core/candles";
import { Market } from "@solyx/core/market";
import { shiftDate, DAY_MS } from "@solyx/utils/date";

import { openCache } from "../src/cache.ts";
import type { CandleSeriesKey } from "../src/cache.ts";

import { testDatabase } from "./database.ts";

const MIGRATIONS = fileURLToPath(
  new URL("../migrations/cache", import.meta.url)
);

const DAILY: CandleSeriesKey = {
  source: "fugle",
  market: Market.TW,
  symbol: "2330",
  interval: Interval.OneDay,
};

function session(date: string, close = 100) {
  return {
    date,
    candle: {
      time: Date.parse(`${date}T00:00:00+08:00`) / 1000,
      open: close,
      high: close,
      low: close,
      close,
      volume: 1000,
    },
  };
}

const { pathOf, open, close, reopen } = testDatabase("cache", (path) =>
  openCache(path, MIGRATIONS)
);

describe("openCache", () => {
  test("a file holding a schema the migrations do not know is rebuilt", () => {
    const file = pathOf();
    const stale = new DatabaseSync(file);

    stale.exec("CREATE TABLE candle_series (id INTEGER, leftover TEXT);");
    stale.close();
    open();
    close();

    const reopened = new DatabaseSync(file);

    const columns = reopened
      .prepare("SELECT name FROM pragma_table_info('candle_series')")
      .all()
      .map((column) => column.name);

    reopened.close();

    expect(columns).not.toContain("leftover");
    expect(columns).toContain("covered_to");
  });

  test("a file that is not a database is replaced", async () => {
    await writeFile(pathOf(), "not a database");

    const { candles: store } = open();

    store.store(DAILY, [session("2026-09-24")], {
      from: "2026-09-24",
      to: "2026-09-24",
    });

    expect(store.read(DAILY, "2026-09-01", "2026-09-30")).toHaveLength(1);
  });

  test("daily bars stored without references are dropped, to be fetched again with them", async () => {
    // The migrations up to the one that added the reference.
    const before = pathOf("migrations");
    const names = (await readdir(MIGRATIONS)).toSorted();

    for (const name of names.slice(
      0,
      names.indexOf("20261018140745_candle_reference")
    )) {
      await cp(join(MIGRATIONS, name), join(before, name), { recursive: true });
    }

    openCache(pathOf(), before).close();

    // Written as SQL, since the repository writes the reference those migrations lack.
    const client = new DatabaseSync(pathOf());
    const minutes = { ...DAILY, interval: Interval.OneMinute };
    const { time } = session("2026-09-24").candle;

    for (const [id, interval] of [
      [1, DAILY.interval],
      [2, minutes.interval],
    ] as const) {
      client
        .prepare(
          "INSERT INTO candle_series VALUES (?, 'fugle', 'TW', '2330', ?, '2026-09-24', '2026-09-24')"
        )
        .run(id, interval);
      client
        .prepare(
          "INSERT INTO candles VALUES (?, ?, '2026-09-24', 100, 100, 100, 100, 1000)"
        )
        .run(id, time);
    }

    client.close();

    const cache = open();

    expect(cache.candles.coverage(DAILY)).toBeUndefined();
    expect(cache.candles.read(DAILY, "2026-09-01", "2026-09-30")).toEqual([]);
    expect(
      cache.candles.read(minutes, "2026-09-24", "2026-09-24")
    ).toHaveLength(1);
  });

  test("a Taiwan daily series holding a bar without its reference is dropped, to be fetched again with it", async () => {
    // The migrations before the one that drops them.
    const before = pathOf("migrations");

    await cp(MIGRATIONS, before, {
      recursive: true,
      filter: (path) => !path.includes("refetch_unreferenced_candles"),
    });

    const old = openCache(pathOf(), before);
    const span = { from: "2026-09-23", to: "2026-09-24" };
    const whole = { ...DAILY, symbol: "2317" };
    const american = { ...DAILY, source: "longbridge", market: Market.US };

    const referenced = ({ date, candle }: ReturnType<typeof session>) => ({
      date,
      candle: { ...candle, reference: 100 },
    });

    const first = referenced(session("2026-09-23"));
    const second = session("2026-09-24");

    old.candles.store(DAILY, [first, second], span);
    old.candles.store(whole, [first, referenced(second)], span);
    old.candles.store(american, [first, second], span);
    old.close();

    const { candles: store } = open();

    expect(store.coverage(DAILY)).toBeUndefined();
    expect(store.read(DAILY, span.from, span.to)).toEqual([]);
    expect(store.read(whole, span.from, span.to)).toHaveLength(2);
    expect(store.read(american, span.from, span.to)).toHaveLength(2);
  });

  test("Longbridge's statements kept without the day whose shares they count are dropped, and no other answer", async () => {
    // The migrations before the one that drops them.
    const before = pathOf("migrations");

    await cp(MIGRATIONS, before, {
      recursive: true,
      filter: (path) => !path.includes("refetch_us_statements"),
    });

    const old = openCache(pathOf(), before);
    const kept = { askedAt: Date.now(), answer: [] };

    old.answers("fundamentals:statements").write("longbridge:US:NVDA", kept);
    old.answers("fundamentals:statements").write("finmind:TW:2330", kept);
    old.answers("fundamentals:dividends").write("longbridge:US:NVDA", kept);
    old.close();

    const { answers } = open();
    const statements = answers("fundamentals:statements");

    expect(statements.read("longbridge:US:NVDA")).toBeUndefined();
    expect(statements.read("finmind:TW:2330")).toEqual(kept);
    expect(
      answers("fundamentals:dividends").read("longbridge:US:NVDA")
    ).toEqual(kept);
  });

  test("bars outlive the connection", () => {
    const first = open();

    first.candles.store(DAILY, [session("2026-09-24")], {
      from: "2026-09-01",
      to: "2026-09-24",
    });

    const second = reopen();

    expect(second.candles.coverage(DAILY)).toEqual({
      from: "2026-09-01",
      to: "2026-09-24",
    });
    expect(second.candles.read(DAILY, "2026-09-01", "2026-09-30")).toEqual([
      session("2026-09-24").candle,
    ]);
  });
});

describe("candle store", () => {
  test("coverage only widens when bars are stored", () => {
    const { candles: store } = open();

    store.store(DAILY, [], { from: "2026-09-10", to: "2026-09-20" });
    store.store(DAILY, [], { from: "2026-09-15", to: "2026-09-18" });
    store.store(DAILY, [], { from: "2026-09-01", to: "2026-09-24" });

    expect(store.coverage(DAILY)).toEqual({
      from: "2026-09-01",
      to: "2026-09-24",
    });
  });

  test("a bar keeps the exchange's reference, and one without it reads with none", () => {
    const { candles: store } = open();
    const ex = session("2026-09-24", 96);

    store.store(
      DAILY,
      [
        session("2026-09-23"),
        { ...ex, candle: { ...ex.candle, reference: 96 } },
      ],
      { from: "2026-09-23", to: "2026-09-24" }
    );

    expect(store.read(DAILY, "2026-09-23", "2026-09-24")).toEqual([
      session("2026-09-23").candle,
      { ...ex.candle, reference: 96 },
    ]);
    expect(store.read(DAILY, "2026-09-23", "2026-09-23")[0]).not.toHaveProperty(
      "reference"
    );
  });

  test("storing a bar again replaces it", () => {
    const { candles: store } = open();
    const coverage = { from: "2026-09-24", to: "2026-09-24" };

    store.store(DAILY, [session("2026-09-24", 100)], coverage);
    store.store(DAILY, [session("2026-09-24", 105)], coverage);

    expect(
      store.read(DAILY, "2026-09-24", "2026-09-24").map((bar) => bar.close)
    ).toEqual([105]);
  });

  test("trimming drops older bars and narrows coverage", () => {
    const { candles: store } = open();

    store.store(DAILY, [session("2026-09-23"), session("2026-09-24")], {
      from: "2026-09-23",
      to: "2026-09-24",
    });
    store.trim(DAILY, "2026-09-24");

    expect(store.coverage(DAILY)?.from).toBe("2026-09-24");
    expect(store.read(DAILY, "2026-09-01", "2026-09-30")).toHaveLength(1);
  });

  test("removing a series deletes its bars", () => {
    const { candles: store } = open();

    store.store(DAILY, [session("2026-09-24")], {
      from: "2026-09-24",
      to: "2026-09-24",
    });
    store.remove(DAILY);

    expect(store.coverage(DAILY)).toBeUndefined();
    expect(store.read(DAILY, "2026-09-01", "2026-09-30")).toEqual([]);
  });

  test.each<Partial<CandleSeriesKey>>([
    { source: "other" },
    { market: Market.US },
    { symbol: "2317" },
    { interval: Interval.OneMinute },
  ])("a series is kept apart from one with %o", (difference) => {
    const { candles: store } = open();
    const other = { ...DAILY, ...difference };

    store.store(DAILY, [session("2026-09-24")], {
      from: "2026-09-24",
      to: "2026-09-24",
    });

    expect(store.coverage(other)).toBeUndefined();
    expect(store.read(other, "2026-09-01", "2026-09-30")).toEqual([]);
  });
});

describe("cache usage", () => {
  test("bars are counted per source", () => {
    const cache = open();
    const other = { ...DAILY, source: "fubon", symbol: "2317" };

    cache.candles.store(DAILY, [session("2026-09-23"), session("2026-09-24")], {
      from: "2026-09-23",
      to: "2026-09-24",
    });
    cache.candles.store(other, [session("2026-09-24")], {
      from: "2026-09-24",
      to: "2026-09-24",
    });

    const usage = cache.usage();

    expect(usage.bytes).toBeGreaterThan(0);
    expect(usage.sources).toEqual([
      { source: "fubon", series: 1, bars: 1 },
      { source: "fugle", series: 1, bars: 2 },
    ]);
  });

  test("clearing drops every bar and shrinks the file", () => {
    const cache = open();

    const dates = Array.from({ length: 2000 }, (_, day) =>
      shiftDate("2020-01-01", day)
    );

    cache.candles.store(
      DAILY,
      dates.map((date) => session(date)),
      { from: dates[0], to: dates.at(-1) ?? dates[0] }
    );

    const before = cache.usage().bytes;

    cache.clear();

    expect(cache.usage()).toEqual({
      bytes: expect.any(Number),
      sources: [],
    });
    expect(cache.usage().bytes).toBeLessThan(before);
    expect(cache.candles.coverage(DAILY)).toBeUndefined();
  });
});

describe("kept answers", () => {
  test("an answer outlives the connection under its scope and key", () => {
    const cache = open();
    const askedAt = Date.now();

    cache.answers<string[]>("days").write("TW", {
      askedAt,
      answer: ["2026-10-07"],
    });

    expect(reopen().answers<string[]>("days").read("TW")).toEqual({
      askedAt,
      answer: ["2026-10-07"],
    });
  });

  test("writing a key again replaces its answer", () => {
    const days = open().answers<number>("days");

    days.write("TW", { askedAt: 1, answer: 1 });
    days.write("TW", { askedAt: 2, answer: 2 });

    expect(days.read("TW")).toEqual({ askedAt: 2, answer: 2 });
  });

  test("scopes keep their answers apart", () => {
    const cache = open();

    cache.answers<number>("a").write("key", { askedAt: 1, answer: 1 });
    cache.answers<number>("b").write("key", { askedAt: 1, answer: 2 });

    expect(cache.answers<number>("a").read("key")?.answer).toBe(1);
    expect(cache.answers<number>("b").read("key")?.answer).toBe(2);
  });

  test("an answer a week old is dropped as the file opens", () => {
    const cache = open();
    const now = Date.now();

    cache.answers<number>("a").write("old", {
      askedAt: now - 8 * DAY_MS,
      answer: 1,
    });
    cache.answers<number>("a").write("recent", {
      askedAt: now - DAY_MS,
      answer: 2,
    });

    const reopened = reopen();

    expect(reopened.answers<number>("a").read("old")).toBeUndefined();
    expect(reopened.answers<number>("a").read("recent")?.answer).toBe(2);
  });

  test("clearing drops every answer", () => {
    const cache = open();

    cache.answers<number>("a").write("key", { askedAt: 1, answer: 1 });
    cache.clear();

    expect(cache.answers<number>("a").read("key")).toBeUndefined();
  });
});
