import type { Interval } from "@solyx/core/candles";
import type { SymbolRef } from "@solyx/core/market";

import { ListingTab } from "./listing-tab.ts";

const page = ({ market, symbol }: SymbolRef) =>
  `#/symbol/${market}/${encodeURIComponent(symbol)}`;

/** A listing's page in the router's hash, its chart on `interval`, which the agent's replies link to. */
export const symbolLink = (symbol: SymbolRef, interval: Interval) =>
  `${page(symbol)}?interval=${interval}`;

/** A listing's page on its research. */
export const researchLink = (symbol: SymbolRef) =>
  `${page(symbol)}?tab=${ListingTab.Research}`;
