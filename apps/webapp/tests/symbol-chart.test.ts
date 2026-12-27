import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type * as TanstackQueryUtils from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { noop } from "es-toolkit";
import { expect, test, vi } from "vite-plus/test";

import { Interval } from "@solyx/core/candles";
import type { Candle } from "@solyx/core/candles";
import { Market } from "@solyx/core/market";

import { candlesQuery } from "../src/modules/market/candles-query.ts";
import { ChartKind } from "../src/modules/market/chart-kind.ts";
import { SymbolChart } from "../src/modules/market/symbol-chart.tsx";

const { candles } = vi.hoisted(() => ({ candles: vi.fn() }));

// The module opens the window's port to the backend as it loads.
vi.mock("../src/app/rpc.ts", async () => {
  const { createTanstackQueryUtils } = await vi.importActual<
    typeof TanstackQueryUtils
  >("@orpc/tanstack-query");

  return {
    client: {},
    orpc: createTanstackQueryUtils({ market: { candles } }),
  };
});

vi.mock("../src/modules/settings/settings-query.ts", () => ({
  useMarketSources: () => ({ data: { [Market.TW]: { ready: true } } }),
}));

// Both draw on a canvas.
vi.mock("../src/modules/market/price-chart.tsx", () => ({
  PriceChart: ({ candles }: { candles: Candle[] }) =>
    `${candles.length} bars drawn at ${candles.map(({ close }) => close).join(", ")}`,
}));

vi.mock("../src/modules/market/session-chart.tsx", () => ({
  SessionChart: () => null,
}));

const TSMC = { market: Market.TW, symbol: "2330" };

const page = (time: number) => ({
  symbol: TSMC,
  interval: Interval.FiveMinutes,
  candles: [{ time, open: 1, high: 1, low: 1, close: 1, volume: 1 }],
});

function setup() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, retryOnMount: false, staleTime: Infinity },
    },
  });

  /** Reads the chart's bars as many pages back, and shows what it then draws, in the catalog's keys. */
  const read = async (
    pages: number,
    {
      interval = Interval.FiveMinutes,
      adjusted = true,
    }: { interval?: Interval; adjusted?: boolean } = {}
  ) => {
    await queryClient
      .infiniteQuery({
        ...candlesQuery(TSMC, interval),
        staleTime: 0,
        pages,
      })
      .catch(noop);

    return renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(SymbolChart, {
          symbol: TSMC,
          interval,
          kind: ChartKind.Candles,
          adjusted,
          reference: null,
        })
      )
    );
  };

  return { read };
}

test("bars already read stay on the chart through a read that fails, which says so", async () => {
  const { read } = setup();

  candles.mockResolvedValueOnce(page(600));

  const drawn = await read(1);

  expect(drawn).toContain("1 bars drawn");
  expect(drawn).not.toContain("chart.refresh-failed");

  candles.mockRejectedValueOnce(new Error("Fugle did not answer"));

  const failed = await read(1);

  expect(failed).toContain("1 bars drawn");
  expect(failed).toContain("chart.refresh-failed");
  expect(failed).not.toContain("common.load-failed");
});

test("a chart whose first read fails shows why in its place", async () => {
  const { read } = setup();

  candles.mockRejectedValueOnce(new Error("Fugle did not answer"));

  const failed = await read(1);

  expect(failed).toContain("common.load-failed");
  expect(failed).toContain("Fugle did not answer");
});

test("a chart carries prices from before a split onto today's terms, or shows them as traded", async () => {
  const { read } = setup();
  const day = { open: 1, high: 1, low: 1, volume: 1 };

  candles.mockResolvedValue({
    symbol: TSMC,
    interval: Interval.OneDay,
    candles: [
      { ...day, time: 86_400, close: 200 },
      // Split one to four.
      { ...day, time: 172_800, close: 51, reference: 50 },
    ],
  });

  const daily = { interval: Interval.OneDay };

  expect(await read(1, daily)).toContain("drawn at 50, 51");
  expect(await read(1, { ...daily, adjusted: false })).toContain(
    "drawn at 200, 51"
  );
});
