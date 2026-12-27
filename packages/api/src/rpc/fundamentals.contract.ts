import { type } from "@orpc/contract";
import * as z from "zod";

import type { EarningsValuation, PeerStanding } from "@solyx/core/fundamentals";
import { symbolRefSchema } from "@solyx/core/market";
import { TwSector } from "@solyx/core/sectors";
import type { SectorMovers } from "@solyx/core/sectors";

import type { FinancialTrends } from "../fundamentals.ts";

import { deviceOc } from "./access.ts";

export const fundamentalsContract = {
  /** `null` for a listing whose market no source covers; empty for one that files none, as a fund does. */
  trends: deviceOc
    .input(symbolRefSchema)
    .output(type<FinancialTrends | null>()),
  /** What it trades at against its trailing earnings; `null` for a listing that files no results, as a fund does, or whose market no source covers. */
  valuation: deviceOc
    .input(symbolRefSchema)
    .output(type<EarningsValuation | null>()),
  /** Its multiples against its industry's; `null` for one its exchanges class in none, or whose market lists none. */
  peers: deviceOc.input(symbolRefSchema).output(type<PeerStanding | null>()),
  /** `null` while no source lists the sector's companies. */
  sectorMovers: deviceOc
    .input(z.enum(TwSector))
    .output(type<SectorMovers | null>()),
};
