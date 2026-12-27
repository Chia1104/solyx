import { expect, test, vi } from "vite-plus/test";

import { EstimatedLine } from "@solyx/core/estimates";
import type { Estimates, QuarterEstimates } from "@solyx/core/estimates";
import type { Fundamentals } from "@solyx/core/fundamentals";
import { Market } from "@solyx/core/market";

import { createEstimateTools } from "../src/estimates.ts";
import { AgentToolName } from "../src/wire.ts";

import { callTool } from "./fixtures/tool.ts";

const APPLE = { market: Market.US, symbol: "AAPL" };

const quarter = (
  fiscalYear: number,
  fiscalQuarter: number,
  released: boolean,
  scale: number
): QuarterEstimates => {
  const line = (estimate: number, actual: number) => ({
    estimate: estimate * scale,
    actual: released ? actual * scale : null,
  });

  return {
    fiscalYear,
    fiscalQuarter,
    released,
    lines: {
      [EstimatedLine.Revenue]: line(100e6, 110e6),
      [EstimatedLine.Ebit]: line(40e6, 38e6),
      [EstimatedLine.NetIncome]: line(30e6, 30e6),
      [EstimatedLine.Eps]: line(1, 0.5),
      [EstimatedLine.AdjustedEps]: line(1.2, 1.5),
    },
  };
};

const ESTIMATES: Estimates = {
  currency: "USD",
  quarters: [
    quarter(2026, 1, true, 1),
    quarter(2026, 4, true, 1),
    quarter(2027, 1, false, 2),
    quarter(2027, 2, false, 3),
  ],
};

const counts = (date: string, strongBuy: number) => ({
  date,
  strongBuy,
  buy: 3,
  hold: 2,
  underperform: 1,
  sell: 0,
});

function setup() {
  const fundamentals = {
    source: () => "longbridge",
    estimates: vi.fn<Fundamentals["estimates"]>(async () => ESTIMATES),
    analystOpinion: vi.fn<Fundamentals["analystOpinion"]>(async () => ({
      ratings: [counts("2025-12-19", 2), counts("2026-12-23", 4)],
      targets: [
        { date: "2026-12-21", price: 200, mean: 250, low: 180, high: 300 },
      ],
    })),
    expectedReleases: vi.fn<Fundamentals["expectedReleases"]>(async () => [
      { date: "2027-01-28", quarter: { fiscalYear: 2027, fiscalQuarter: 1 } },
      { date: "2027-04-29", quarter: { fiscalYear: 2027, fiscalQuarter: 2 } },
    ]),
  };

  const tools = createEstimateTools({
    fundamentals,
    now: () => new Date("2026-12-27T15:00:00Z"),
  });

  return {
    fundamentals,
    read: async (symbol: { market: Market; symbol: string } = APPLE) =>
      (await callTool(tools, AgentToolName.GetEstimates, { symbol })).text,
  };
}

test("estimates read as the analysts', with the next results, how the last came out and what they rate it", async () => {
  const { read } = setup();
  const text = await read();

  expect(text).toContain(
    "US AAPL, what analysts expect, from longbridge, as_of 2026-12-27"
  );
  expect(text).toContain(
    "Next out, FY2027 Q1, expected around 2027-01-28: revenue 200 (+81.8% on the year)"
  );
  expect(text).toContain("After that, FY2027 Q2: revenue 300;");
  // Each EPS stands against its own estimate alone.
  expect(text).toContain(
    "FY2026 Q4,100,110,+10.0%,40,38,-5.0%,30,30,0.0%,1,0.5,-50.0%,1.2,1.5,+25.0%"
  );
  expect(text).toContain(
    "Ratings, 2026-12-23, 10 analysts rating it: strong buy 4, buy 3, hold 2, underperform 1, sell 0."
  );
  expect(text).toContain(
    "A year before, 2025-12-19, 8 analysts rating it: strong buy 2"
  );
  expect(text).toContain(
    "Price targets, 2026-12-21: mean 250 (+25.0% from the 200 it traded at), low 180, high 300."
  );
});

test("a quarter the source never marked out reads as past, and a small company's amounts keep their decimals", async () => {
  const { fundamentals, read } = setup();

  fundamentals.estimates.mockResolvedValue({
    currency: "USD",
    quarters: [
      quarter(2026, 3, false, 1),
      quarter(2026, 4, true, 0.01),
      quarter(2027, 1, false, 1),
    ],
  });

  const text = await read();

  expect(text).toContain("FY2026 Q3,100,n/a,n/a");
  expect(text).toContain("FY2026 Q4,1,1.1,+10.0%,0.4,0.38,-5.0%");
  expect(text).not.toContain("After that");
});

test("a market without estimates is told from a listing nobody estimates", async () => {
  const { fundamentals, read } = setup();

  expect(await read({ market: Market.TW, symbol: "2330" })).toContain(
    "No source has analysts' estimates of TW listings"
  );
  expect(fundamentals.estimates).not.toHaveBeenCalled();

  fundamentals.estimates.mockResolvedValue(null);
  fundamentals.analystOpinion.mockResolvedValue(null);

  const text = await read();

  expect(text).toContain("No analyst's estimate of its results is on file.");
  expect(text).toContain("No analyst's rating or price target is on file.");
});

test("one part that cannot be read leaves the other, and both fail the call", async () => {
  const { fundamentals, read } = setup();

  fundamentals.estimates.mockRejectedValue(new Error("over the limit"));
  fundamentals.expectedReleases.mockRejectedValue(new Error("over the limit"));

  const text = await read();

  expect(text).toContain(
    "The estimates of its results could not be read: over the limit"
  );
  expect(text).toContain("Ratings, 2026-12-23");

  fundamentals.analystOpinion.mockRejectedValue(new Error("signed out"));

  await expect(read()).rejects.toThrow(
    "US AAPL's estimates could not be read: over the limit"
  );
});
