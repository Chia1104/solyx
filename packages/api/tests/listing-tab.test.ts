import { expect, test } from "vite-plus/test";

import { Market } from "@solyx/core/market";

import {
  ListingTab,
  listingTabs,
  shownListingTab,
} from "../src/listing-tab.ts";

test("only a market some source has estimates of shows them, and the chart stands in elsewhere", () => {
  expect(listingTabs(Market.US)).toContain(ListingTab.Estimates);
  expect(listingTabs(Market.TW)).not.toContain(ListingTab.Estimates);

  expect(shownListingTab(ListingTab.Estimates, Market.US)).toBe(
    ListingTab.Estimates
  );
  expect(shownListingTab(ListingTab.Estimates, Market.TW)).toBe(
    ListingTab.Chart
  );
  expect(shownListingTab(ListingTab.Valuation, Market.TW)).toBe(
    ListingTab.Valuation
  );
});
