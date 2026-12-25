import { type } from "@orpc/contract";
import * as z from "zod";

import { symbolRefSchema } from "@solyx/core/market";
import type { SymbolRef } from "@solyx/core/market";

import { deviceOc } from "./access.ts";
import { changesContract } from "./changes.ts";

export const watchlistContract = {
  /** Watched listings in the user's order. */
  list: deviceOc.output(type<SymbolRef[]>()),
  add: deviceOc.input(symbolRefSchema).output(type<void>()),
  remove: deviceOc.input(symbolRefSchema).output(type<void>()),
  /** Moves a watched listing to `index` among the others. */
  move: deviceOc
    .input(
      z.object({
        symbol: symbolRefSchema,
        index: z.number().int().nonnegative(),
      })
    )
    .output(type<void>()),
  /** A listing was added, removed or moved, by any window or the agent, or all were cleared. */
  changes: changesContract,
};
