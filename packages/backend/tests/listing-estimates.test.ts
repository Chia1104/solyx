import { expect, test, vi } from "vite-plus/test";

import { EstimatedLine } from "@solyx/core/estimates";
import type { Estimates, LineEstimate } from "@solyx/core/estimates";
import type { Fundamentals } from "@solyx/core/fundamentals";
import { Market } from "@solyx/core/market";

import { listingEstimates } from "../src/modules/fundamentals/listing-estimates.ts";

const APPLE = { market: Market.US, symbol: "AAPL" };

const LINE: LineEstimate = { estimate: 10, actual: null };

const ESTIMATES: Estimates = {
  currency: "USD",
  quarters: [
    {
      fiscalYear: 2027,
      fiscalQuarter: 1,
      released: false,
      lines: {
        [EstimatedLine.Revenue]: LINE,
        [EstimatedLine.Ebit]: LINE,
        [EstimatedLine.NetIncome]: LINE,
        [EstimatedLine.Eps]: LINE,
        [EstimatedLine.AdjustedEps]: LINE,
      },
    },
  ],
};

function setup() {
  const fundamentals = {
    estimates: vi.fn<Fundamentals["estimates"]>(async () => ESTIMATES),
    reportDates: vi.fn<Fundamentals["reportDates"]>(async () => [
      "2026-10-29",
      "2027-01-28",
    ]),
  };

  return {
    fundamentals,
    read: () =>
      // Still the 27th in New York.
      listingEstimates(fundamentals, APPLE, new Date("2026-12-28T02:00:00Z")),
  };
}

test("estimates come with the next quarter and the first expected day still ahead", async () => {
  const { read } = setup();

  expect(await read()).toMatchObject({
    currency: "USD",
    next: { quarter: { fiscalYear: 2027, fiscalQuarter: 1 } },
    expectedOn: "2027-01-28",
  });
});

test("estimates read without their day while the days cannot be read", async () => {
  const { fundamentals, read } = setup();

  fundamentals.reportDates.mockRejectedValue(new Error("over the limit"));

  expect(await read()).toMatchObject({ expectedOn: null });
});

test("a listing nobody estimates has none, whatever day its results are expected", async () => {
  const { fundamentals, read } = setup();

  fundamentals.estimates.mockResolvedValue(null);

  expect(await read()).toBeNull();
});
