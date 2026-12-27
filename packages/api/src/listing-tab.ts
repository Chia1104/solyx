import * as z from "zod";

/** The views of a listing's page, kept in the URL so a link can open one. */
export const ListingTab = {
  /** Its chart, with the book beside it and `LowerView`'s panes under it. */
  Chart: "chart",
  /** Its filed statements and distributions. */
  Financials: "financials",
  Valuation: "valuation",
} as const;

export type ListingTab = (typeof ListingTab)[keyof typeof ListingTab];

export const listingTabSchema = z.enum(ListingTab);
