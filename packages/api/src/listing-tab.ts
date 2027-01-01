import * as z from "zod";

import { ESTIMATED_MARKETS } from "@solyx/core/estimates";
import type { Market } from "@solyx/core/market";

/** The views of a listing's page, kept in the URL so a link can open one. */
export const ListingTab = {
  /** Its chart, with the book beside it and `LowerView`'s panes under it. */
  Chart: "chart",
  /** What the agent holds of it: its report, its forecasts and the report's earlier revisions. */
  Research: "research",
  /** Its filed statements and distributions. */
  Financials: "financials",
  Valuation: "valuation",
  /** What analysts estimate of it, in a market a source has estimates of. */
  Estimates: "estimates",
  /** What the company is, what its revenue comes from and where it stands in its industry. */
  Company: "company",
} as const;

export type ListingTab = (typeof ListingTab)[keyof typeof ListingTab];

export const listingTabSchema = z.enum(ListingTab);

/** The tabs a listing of `market` has. */
export const listingTabs = (market: Market): ListingTab[] =>
  Object.values(ListingTab).filter(
    (tab) => tab !== ListingTab.Estimates || ESTIMATED_MARKETS.has(market)
  );

/** The tab a listing of `market` shows where its address names `tab`, which it may not have: the chart then. */
export const shownListingTab = (tab: ListingTab, market: Market): ListingTab =>
  listingTabs(market).includes(tab) ? tab : ListingTab.Chart;
