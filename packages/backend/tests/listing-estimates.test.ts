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
    expectedReleases: vi.fn<Fundamentals["expectedReleases"]>(async () => [
      { date: "2027-01-28", quarter: { fiscalYear: 2027, fiscalQuarter: 1 } },
      { date: "2027-04-29", quarter: { fiscalYear: 2027, fiscalQuarter: 2 } },
    ]),
  };

  return {
    fundamentals,
    read: () => listingEstimates(fundamentals, APPLE),
  };
}

test("estimates come with the next quarter and the day its own results are expected", async () => {
  const { read } = setup();

  expect(await read()).toMatchObject({
    currency: "USD",
    next: { quarter: { fiscalYear: 2027, fiscalQuarter: 1 } },
    expectedOn: "2027-01-28",
  });
});

test("another quarter's day is not taken for the next one's", async () => {
  const { fundamentals, read } = setup();

  fundamentals.expectedReleases.mockResolvedValue([
    { date: "2027-04-29", quarter: { fiscalYear: 2027, fiscalQuarter: 2 } },
  ]);

  expect(await read()).toMatchObject({ expectedOn: null });
});

test("estimates read without their day while the days cannot be read", async () => {
  const { fundamentals, read } = setup();

  fundamentals.expectedReleases.mockRejectedValue(new Error("over the limit"));

  expect(await read()).toMatchObject({ expectedOn: null });
});

test("a listing nobody estimates has none, whatever day its results are expected", async () => {
  const { fundamentals, read } = setup();

  fundamentals.estimates.mockResolvedValue(null);

  expect(await read()).toBeNull();
});
