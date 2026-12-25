import { type } from "@orpc/contract";

import type { ListingFlows, MarketFlows } from "@solyx/core/flows";
import { marketSchema, symbolRefSchema } from "@solyx/core/market";

import { deviceOc } from "./access.ts";

export const flowsContract = {
  /** Who traded a listing over the last year of sessions, oldest first. */
  listing: deviceOc.input(symbolRefSchema).output(type<ListingFlows>()),
  /** Who traded the whole market and its index future over the same sessions. */
  market: deviceOc.input(marketSchema).output(type<MarketFlows>()),
};
