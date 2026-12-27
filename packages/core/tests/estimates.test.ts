import { expect, test } from "vite-plus/test";

import {
  EstimatedLine,
  aYearBefore,
  analystsIn,
  expectedOn,
  nextEstimates,
  quartersAhead,
  surprise,
} from "../src/estimates.ts";
import type { LineEstimate, QuarterEstimates } from "../src/estimates.ts";

const NONE: LineEstimate = { estimate: null, actual: null };

const quarter = (
  fiscalYear: number,
  fiscalQuarter: number,
  estimate: number,
  actual: number | null
): QuarterEstimates => ({
  fiscalYear,
  fiscalQuarter,
  released: actual !== null,
  lines: {
    [EstimatedLine.Revenue]: { estimate, actual },
    [EstimatedLine.Ebit]: NONE,
    [EstimatedLine.NetIncome]: NONE,
    [EstimatedLine.Eps]: NONE,
    [EstimatedLine.AdjustedEps]: NONE,
  },
});

test("a surprise is measured against the estimate's size, so a smaller loss than expected reads as above", () => {
  expect(surprise({ estimate: 100, actual: 110 })).toBeCloseTo(0.1);
  expect(surprise({ estimate: -0.2, actual: -0.1 })).toBeCloseTo(0.5);
  expect(surprise({ estimate: 100, actual: null })).toBeNull();
  expect(surprise({ estimate: null, actual: 100 })).toBeNull();
  expect(surprise({ estimate: 0, actual: 1 })).toBeNull();
});

test("the next quarter is the first after the last one out, against the same quarter a year before", () => {
  const next = nextEstimates([
    quarter(2026, 4, 90, 100),
    // Never marked out, though a later one is.
    { ...quarter(2027, 2, 95, null) },
    quarter(2027, 3, 110, 120),
    quarter(2027, 4, 150, null),
    quarter(2028, 1, 160, null),
  ]);

  expect(next?.quarter).toMatchObject({ fiscalYear: 2027, fiscalQuarter: 4 });
  expect(next?.onYear[EstimatedLine.Revenue]).toBeCloseTo(0.5);
  expect(next?.onYear[EstimatedLine.Eps]).toBeNull();
});

test("a quarter never marked out is not ahead once a later one is out", () => {
  const quarters = [
    quarter(2026, 3, 95, null),
    quarter(2026, 4, 90, 100),
    quarter(2027, 1, 110, null),
    quarter(2027, 2, 120, null),
  ];

  expect(quartersAhead(quarters)).toEqual(quarters.slice(2));
  expect(quartersAhead(quarters.slice(0, 2))).toEqual([]);
});

test("a quarter's day is the one its own release names, never another quarter's", () => {
  const releases = [
    { date: "2027-01-14", quarter: null },
    { date: "2027-04-29", quarter: { fiscalYear: 2027, fiscalQuarter: 2 } },
  ];

  expect(expectedOn(quarter(2027, 2, 1, null), releases)).toBe("2027-04-29");
  expect(expectedOn(quarter(2027, 1, 1, null), releases)).toBeNull();
});

test("no quarter is next once every one is out", () => {
  expect(nextEstimates([quarter(2027, 3, 110, 120)])).toBeNull();
  expect(nextEstimates([])).toBeNull();
});

test("a year before is the newest snapshot by that day, and none where they reach back less", () => {
  const snapshots = ["2025-10-01", "2025-12-19", "2025-12-26", "2026-12-23"];
  const dated = snapshots.map((date) => ({ date }));

  expect(aYearBefore(dated)).toEqual({ date: "2025-12-19" });
  expect(aYearBefore(dated.slice(2))).toBeUndefined();
  expect(aYearBefore([])).toBeUndefined();
});

test("a snapshot counts every analyst who rates the listing", () => {
  expect(
    analystsIn({
      date: "2026-12-23",
      strongBuy: 4,
      buy: 3,
      hold: 2,
      underperform: 1,
      sell: 1,
    })
  ).toBe(11);
});
