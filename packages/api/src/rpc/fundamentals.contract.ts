import { type } from "@orpc/contract";
import * as z from "zod";

import type { AnalystOpinion } from "@solyx/core/estimates";
import type {
  BalanceSheetMetrics,
  CashFlowMetrics,
  EarningsValuation,
  PeerStanding,
} from "@solyx/core/fundamentals";
import { symbolRefSchema } from "@solyx/core/market";
import { TwSector } from "@solyx/core/sectors";
import type { SectorMovers } from "@solyx/core/sectors";

import type {
  FinancialTrends,
  ListingDistributions,
  ListingEstimates,
} from "../fundamentals.ts";

import { deviceOc } from "./access.ts";

export const fundamentalsContract = {
  /** `null` for a listing whose market no source covers; empty for one that files none, as a fund does. */
  trends: deviceOc
    .input(symbolRefSchema)
    .output(type<FinancialTrends | null>()),
  /** Its newest quarters' balance sheets, oldest first; none for a listing that files none, as a fund does. */
  balanceSheets: deviceOc
    .input(symbolRefSchema)
    .output(type<BalanceSheetMetrics[]>()),
  /** Its newest quarters' cash flows, oldest first; none for a listing that files none. */
  cashFlows: deviceOc.input(symbolRefSchema).output(type<CashFlowMetrics[]>()),
  distributions: deviceOc
    .input(symbolRefSchema)
    .output(type<ListingDistributions>()),
  /** `null` for a listing no analyst estimates, as a fund, or whose market no source has estimates of. */
  estimates: deviceOc
    .input(symbolRefSchema)
    .output(type<ListingEstimates | null>()),
  /** `null` for a listing no analyst rates, as a fund, or whose market no source has ratings of. */
  analystOpinion: deviceOc
    .input(symbolRefSchema)
    .output(type<AnalystOpinion | null>()),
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
