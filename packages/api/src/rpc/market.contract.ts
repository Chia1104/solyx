import { asyncIteratorObject, type } from "@orpc/contract";
import * as z from "zod";

import { intervalSchema } from "@solyx/core/candles";
import type { Candle } from "@solyx/core/candles";
import { marketSchema, symbolRefSchema } from "@solyx/core/market";
import type { Market } from "@solyx/core/market";
import type { Listing, ListingSearch } from "@solyx/core/market-data";
import type { SessionQuote } from "@solyx/core/quote";
import type { PriceBand } from "@solyx/core/risk";
import {
  MAX_ROTATION_LISTINGS,
  rotationAgainstSchema,
} from "@solyx/core/rotation";
import type {
  ListingHistory,
  RotationHistory,
  SectorHistory,
} from "@solyx/core/rotation";
import type { SectorQuote } from "@solyx/core/sectors";
import type { Session } from "@solyx/core/session";

import type { CandleSet, DepthState, ListingRotationView } from "../market.ts";

import { deviceOc } from "./access.ts";
import { changesContract } from "./changes.ts";

const seriesSchema = z.object({
  symbol: symbolRefSchema,
  interval: intervalSchema,
});

export const marketContract = {
  sessions: deviceOc.output(type<Record<Market, Session>>()),
  /** The UTC seconds at which the regular session of a day, `YYYY-MM-DD` on the exchange's calendar, opens and closes, early closes among them. */
  sessionHours: deviceOc
    .input(z.object({ market: marketSchema, date: z.iso.date() }))
    .output(type<{ open: number; close: number }>()),
  /** `null` when no source covers the market or the source does not list the symbol. */
  listing: deviceOc.input(symbolRefSchema).output(type<Listing | null>()),
  /**
   * Listings whose code or name matches `query`, best first, in `market` or in every market where
   * it is `null`, with the markets whose listings could not be read. US listings are found once
   * their source is signed in; signed out, the US is not counted unread.
   */
  search: deviceOc
    .input(
      z.object({
        query: z.string().trim().min(1).max(40),
        market: marketSchema.nullable(),
      })
    )
    .output(type<ListingSearch>()),
  /**
   * Bars oldest first: the interval's lookback window, or with `before` the page of history
   * before the bar opening then, which is empty once the source has nothing older.
   */
  candles: deviceOc
    .input(seriesSchema.extend({ before: z.number().optional() }))
    .output(type<CandleSet>()),
  /**
   * The newest session's five-minute line against the close before it; `null` when no source
   * covers the market or the source has no bars for the symbol. It takes no stream slot.
   */
  quote: deviceOc.input(symbolRefSchema).output(type<SessionQuote | null>()),
  /**
   * Every sector index's session so far in the market, Taiwan's exchange's or the US's sector
   * funds, one request each; `null` when no source covers the market.
   */
  sectors: deviceOc
    .input(z.object({ market: marketSchema }))
    .output(type<SectorQuote[] | null>()),
  /**
   * Every Taiwan sector index's rotation against the TAIEX across the sessions it may be played
   * back over, daily-bar requests each: once, or over the newest year and then whole where the
   * older years must come from the source. `null` when no source covers Taiwan.
   */
  rotations: deviceOc
    .input(
      z.object({
        /** A TWSE listing or index to read the sectors against in the TAIEX's place; rejects one that does not qualify. */
        benchmark: symbolRefSchema.optional(),
      })
    )
    .output(asyncIteratorObject(type<RotationHistory<SectorHistory> | null>())),
  /** Each listing's rotation on adjusted bars across the sessions it may be played back over, read as the sectors' are; rejects while no source covers a market. */
  listingRotations: deviceOc
    .input(
      z.object({
        symbols: z.array(symbolRefSchema).max(MAX_ROTATION_LISTINGS),
        benchmark: symbolRefSchema.optional(),
        against: rotationAgainstSchema.optional(),
      })
    )
    .output(asyncIteratorObject(type<RotationHistory<ListingHistory>>())),
  /** One listing against its market's index and, for a TWSE company in an industry with an index, against that index too. */
  listingRotation: deviceOc
    .input(symbolRefSchema)
    .output(type<ListingRotationView>()),
  /**
   * Today's bars of the series as they form, a batch at a time, each bar replacing the one with
   * the same time: an empty batch first once a live stream covers the symbol, and none, with the
   * end at once, when none does. The symbol is watched until the window stops reading.
   */
  liveCandles: deviceOc
    .input(seriesSchema)
    .output(asyncIteratorObject(type<Candle[]>())),
  /**
   * The listing's depth as it changes: where it stands first, `null` when no source covers the
   * market or the source keeps no book for the symbol, then each change, pushed by the live stream
   * where it takes the symbol and read every few seconds through the regular session where not. A
   * source that cannot be read says why, and is read again until it answers.
   */
  depth: deviceOc
    .input(symbolRefSchema)
    .output(asyncIteratorObject(type<DepthState>())),
  /**
   * The prices the listing may trade between in the session an order placed now goes to; `null`
   * where it trades without limits or the exchange's list for that session is not out or not read.
   */
  band: deviceOc.input(symbolRefSchema).output(type<PriceBand | null>()),
  /** Where some market's bars come from changed, by the settings page or a hand edit: load and watch again. */
  sourceChanges: changesContract,
};
