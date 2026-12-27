import { expect, test, vi } from "vite-plus/test";

import type { IndustryMember } from "@solyx/core/company";
import type { Fundamentals } from "@solyx/core/fundamentals";
import { Market } from "@solyx/core/market";

import { listingIndustry } from "../src/modules/fundamentals/listing-industry.ts";
import type { MarketDataModule } from "../src/modules/market/market-data.ts";

const SESSION = { date: "2026-12-24", close: 100, change: 1 };

const member = (symbol: string): IndustryMember => ({
  symbol,
  name: symbol,
  shares: 10,
  session: null,
  dividends: null,
  figures: {},
});

function setup(members: IndustryMember[] | null, sessionsListed = false) {
  const fundamentals = {
    industry: vi.fn<Fundamentals["industry"]>(
      async () =>
        members && {
          name: "Chips",
          members,
          sessionsListed,
          revenueMonth: null,
        }
    ),
  };

  const marketData = {
    sessions: vi.fn<MarketDataModule["sessions"]>(
      async () => new Map([["AMD", SESSION]])
    ),
  };

  return {
    marketData,
    read: (market: Market, symbol: string) =>
      listingIndustry({ fundamentals, marketData }, { market, symbol }),
  };
}

test("an industry whose source lists no sessions takes them from the market's quotes", async () => {
  const { marketData, read } = setup([member("AMD"), member("NVDA")]);

  expect(await read(Market.US, "NVDA")).toMatchObject({
    companies: 2,
    session: { date: "2026-12-24", up: 1 },
    peers: [{ symbol: "AMD", marketValue: 1000, place: 1 }],
  });
  expect(marketData.sessions).toHaveBeenCalledExactlyOnceWith(Market.US, [
    "AMD",
    "NVDA",
  ]);
});

test("one whose exchanges list its sessions asks for no quote even while their lists hold none, nor does a listing classed in none", async () => {
  const listed = setup([{ ...member("2330"), session: SESSION }], true);

  expect(await listed.read(Market.TW, "2330")).toMatchObject({ companies: 1 });
  expect(listed.marketData.sessions).not.toHaveBeenCalled();

  const empty = setup([member("2330")], true);

  expect(await empty.read(Market.TW, "2330")).toMatchObject({ session: null });
  expect(empty.marketData.sessions).not.toHaveBeenCalled();

  const fund = setup(null);

  expect(await fund.read(Market.TW, "0050")).toBeNull();
  expect(fund.marketData.sessions).not.toHaveBeenCalled();
});
