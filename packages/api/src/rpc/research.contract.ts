import { type } from "@orpc/contract";
import * as z from "zod";

import { symbolRefSchema } from "@solyx/core/market";
import type { Report, RevisionSummary, StanceSpell } from "@solyx/core/report";
import type { Coverage, ReportEntry } from "@solyx/core/research";

import { deviceOc } from "./access.ts";
import { changesContract } from "./changes.ts";

export const researchContract = {
  /** A listing's report and forecasts; reading settles the forecasts whose horizon has closed. */
  coverage: deviceOc.input(symbolRefSchema).output(type<Coverage>()),
  /** Every listing's report in force, the newest revised first. */
  entries: deviceOc.output(type<ReportEntry[]>()),
  /** How the stance a listing's report holds has done since it was taken, `null` where that cannot be told yet. */
  standing: deviceOc.input(symbolRefSchema).output(type<StanceSpell | null>()),
  /** Every revision of a listing's report, oldest first, each with what it changed. */
  revisions: deviceOc.input(symbolRefSchema).output(type<RevisionSummary[]>()),
  /** A listing's report as one revision kept it; `null` where it has none of that number. */
  revision: deviceOc
    .input(z.object({ symbol: symbolRefSchema, revision: z.int().positive() }))
    .output(type<Report | null>()),
  /** A report was revised, its falsifiers read against the news, a forecast made or settled, an exchange's day turned or its regular session opened or closed, or all of it cleared. */
  changes: changesContract,
};
