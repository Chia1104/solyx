import { expect, test, vi } from "vite-plus/test";

import { RankedFigure } from "@solyx/core/company";
import type { IndustryStanding } from "@solyx/core/company";
import type { Fundamentals } from "@solyx/core/fundamentals";
import { Market } from "@solyx/core/market";
import type { SymbolRef } from "@solyx/core/market";

import { createCompanyTools } from "../src/company.ts";
import { AgentToolName } from "../src/wire.ts";

import { callTool } from "./fixtures/tool.ts";

const APPLE = { market: Market.US, symbol: "AAPL" };

const STANDING: IndustryStanding = {
  industry: "Hardware",
  companies: 32,
  ranks: [
    { figure: RankedFigure.MarketValue, value: 3e12, place: 1, of: 32 },
    { figure: RankedFigure.DividendYield, value: null, place: null, of: 9 },
  ],
  revenueMonth: null,
  session: {
    date: "2026-12-24",
    percent: 0.0123,
    up: 20,
    down: 10,
    flat: 2,
    bands: [],
  },
  peers: [
    {
      symbol: "AAPL",
      name: "Example Fruit",
      marketValue: 3e12,
      place: 1,
      percent: -0.01,
    },
  ],
};

function setup() {
  const fundamentals = {
    profile: vi.fn<Fundamentals["profile"]>(async () => ({
      name: "Example Fruit Inc.",
      description: "It sells phones.",
      founded: "1976",
      listedOn: null,
      employees: 164_000,
      address: null,
      website: "https://www.example.com/",
      officers: [{ name: "Jo Doe", title: "CEO" }],
      asOf: "2026-12-27",
    })),
    revenueMix: vi.fn<Fundamentals["revenueMix"]>(async () => ({
      currency: "USD",
      periodEnd: "2026-09-30",
      reportedOn: "2026-11-02",
      revenue: 100e6,
      segments: [
        { name: "Phones", revenue: 80e6, share: 0.8, onYear: 0.1 },
        { name: "Other", revenue: 20e6, share: 0.2, onYear: null },
      ],
      regions: [],
      quarters: [
        {
          periodEnd: "2026-06-30",
          parts: [{ name: "Phones", revenue: 70e6, share: 1 }],
        },
      ],
    })),
  };

  const industry = vi.fn<
    (symbol: SymbolRef) => Promise<IndustryStanding | null>
  >(async () => STANDING);

  const tools = createCompanyTools({ fundamentals, industry });

  return {
    fundamentals,
    industry,
    read: async (symbol: SymbolRef = APPLE) =>
      (await callTool(tools, AgentToolName.GetCompany, { symbol })).text,
  };
}

test("a company reads with each part's date, what its revenue comes from and its place in its industry", async () => {
  const text = await setup().read();

  expect(text).toContain(
    "Profile, as_of 2026-12-27: Example Fruit Inc.; founded 1976; 164000 employees; https://www.example.com/."
  );
  expect(text).toContain(
    "Its business, in the source's words: It sells phones."
  );
  expect(text).toContain("Run by: Jo Doe (CEO).");
  expect(text).toContain(
    "Revenue mix of the quarter to 2026-09-30, reported 2026-11-02, in USD millions, 100 in all:"
  );
  expect(text).toContain("Phones: 80, 80.0% of the whole, +10.0% on the year");
  expect(text).toContain("Other: 20, 20.0% of the whole, n/a on the year");
  expect(text).toContain("No split by region is on file.");
  expect(text).toContain("2026-06-30: Phones 70");
  expect(text).toContain("market value: 3000000 USD millions, 1 of 32");
  expect(text).toContain(
    "dividend yield: none to rank, of the 9 that have one"
  );
  expect(text).toContain(
    "The industry on 2026-12-24: +1.23% by market value; 20 up, 10 down, 2 unchanged."
  );
  expect(text).toContain("1. AAPL Example Fruit: 3000000, -1.00%");
});

test("a market without revenue mixes is told from a company that breaks its revenue into none", async () => {
  const { fundamentals, read } = setup();

  expect(await read({ market: Market.TW, symbol: "2330" })).toContain(
    "No source here has the revenue mix of TW companies."
  );
  expect(fundamentals.revenueMix).not.toHaveBeenCalled();

  fundamentals.revenueMix.mockResolvedValue(null);

  expect(await read()).toContain(
    "The company breaks its revenue into no parts on file."
  );
});

test("a listing on file as no company is told so, and not that it is a fund", async () => {
  const { fundamentals, industry, read } = setup();

  fundamentals.profile.mockResolvedValue(null);
  industry.mockResolvedValue(null);

  expect(await read()).toContain("No company is on file under US AAPL");
});

test("one part that cannot be read leaves the others, and the call fails without its profile and industry", async () => {
  const { fundamentals, industry, read } = setup();

  industry.mockRejectedValue(new Error("over the limit"));

  const text = await read();

  expect(text).toContain("Its industry could not be read: over the limit");
  expect(text).toContain("Phones: 80");

  fundamentals.profile.mockRejectedValue(new Error("signed out"));

  await expect(read()).rejects.toThrow(
    "US AAPL's company data could not be read: signed out"
  );
});
