import { expect, test } from "vite-plus/test";

import { twTickSize } from "@solyx/core/rules/tw";

import {
  LISTINGS,
  candlesFor,
  sessionChange,
} from "../src/components/workspace/listings.ts";
import { Ask, turnFor } from "../src/components/workspace/script.ts";

const onTick = (price: number, code: string) => {
  const steps = price / twTickSize(price, code);

  return Math.abs(steps - Math.round(steps)) < 1e-6;
};

test.each(LISTINGS)(
  "$code's bars end at its quote, on its ticks",
  (listing) => {
    const candles = candlesFor(listing);

    expect(candlesFor(listing)).toEqual(candles);
    expect(candles.at(-1)?.close).toBe(listing.last);
    expect(sessionChange(candles).ratio).toBeCloseTo(listing.change, 3);

    for (const bar of candles) {
      expect(bar.low).toBeLessThanOrEqual(Math.min(bar.open, bar.close));
      expect(bar.high).toBeGreaterThanOrEqual(Math.max(bar.open, bar.close));

      for (const price of [bar.open, bar.high, bar.low, bar.close]) {
        expect(onTick(price, listing.code)).toBe(true);
      }
    }
  }
);

test.each(LISTINGS)(
  "$code's proposal sits on the tick within the day's limits",
  (listing) => {
    const { proposal } = turnFor(Ask.Proposal, listing, candlesFor(listing));

    expect(onTick(proposal?.price ?? Number.NaN, listing.code)).toBe(true);
    expect(proposal?.price).toBeGreaterThan(listing.last * 0.9);
    expect(proposal?.price).toBeLessThanOrEqual(listing.last * 1.1);
  }
);
