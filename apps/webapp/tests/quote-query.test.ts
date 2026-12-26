import type * as TanstackQueryUtils from "@orpc/tanstack-query";
import {
  QueryClient,
  QueryObserver,
  environmentManager,
} from "@tanstack/react-query";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { Market } from "@solyx/core/market";
import { Session } from "@solyx/core/session";
import { MINUTE_MS } from "@solyx/utils/date";

import { bandQuery } from "../src/modules/market/band-query.ts";
import { followQuotes } from "../src/modules/market/quote-query.ts";

const { market } = vi.hoisted(() => ({
  market: {
    band: vi.fn(),
    sessions: vi.fn(),
    quote: vi.fn(),
    sectors: vi.fn(),
    rotations: vi.fn(),
    listingRotation: vi.fn(),
    listingRotations: vi.fn(),
  },
}));

// The module opens the window's port to the backend as it loads.
vi.mock("../src/app/rpc.ts", async () => {
  const { createTanstackQueryUtils } = await vi.importActual<
    typeof TanstackQueryUtils
  >("@orpc/tanstack-query");

  return { orpc: createTanstackQueryUtils({ market }) };
});

const TSMC = { market: Market.TW, symbol: "2330" };

const sessions = (tw: Session) => ({
  [Market.TW]: tw,
  [Market.US]: Session.Closed,
});

// Queries poll only where they take themselves to be in a window.
environmentManager.setIsServer(() => false);

beforeEach(() => {
  vi.useFakeTimers();
  market.band.mockReset().mockResolvedValue({ low: 900, high: 1100 });
  market.sessions.mockReset().mockResolvedValue(sessions(Session.Regular));
});

afterEach(() => {
  vi.useRealTimers();
});

/** Two places showing the listing's limits in a window that follows them. */
async function show() {
  const queryClient = new QueryClient();

  followQuotes(queryClient);

  for (let place = 0; place < 2; place += 1) {
    new QueryObserver(queryClient, bandQuery(TSMC)).subscribe(() => undefined);
  }

  await vi.advanceTimersByTimeAsync(100);
}

test("price limits on show are read again every ten minutes, once however many places show them", async () => {
  await show();
  expect(market.band).toHaveBeenCalledTimes(1);

  await vi.advanceTimersByTimeAsync(10 * MINUTE_MS);
  expect(market.band).toHaveBeenCalledTimes(2);
});

test("a close reads them again at once, since an order then goes to the next session", async () => {
  await show();
  market.sessions.mockResolvedValue(sessions(Session.Closed));

  await vi.advanceTimersByTimeAsync(MINUTE_MS);
  expect(market.band).toHaveBeenCalledTimes(2);
});
