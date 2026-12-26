import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type * as TanstackQueryUtils from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type * as TanstackQuery from "@tanstack/react-query";
import { noop } from "es-toolkit";
import { expect, test, vi } from "vite-plus/test";

import { BacktestMode } from "@solyx/api/backtests";
import type { BacktestRecord } from "@solyx/api/backtests";
import { Interval } from "@solyx/core/candles";
import { Market } from "@solyx/core/market";
import { StrategyTemplate, initialSetup } from "@solyx/core/strategy-templates";

import { BacktestHistory } from "../src/modules/backtests/backtest-history.tsx";
import { historyQuery } from "../src/modules/backtests/history-query.ts";

// Every removal has failed, as each does while the store cannot be written.
vi.mock("@tanstack/react-query", async (original) => ({
  ...(await original<typeof TanstackQuery>()),
  useMutation: () => ({
    isPending: false,
    error: new Error("database is locked"),
  }),
}));

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => noop }));

vi.mock("../src/app/clock.ts", () => ({
  useClock: () => ({ time: String }),
}));

// The module opens the window's port to the backend as it loads.
vi.mock("../src/app/rpc.ts", async () => {
  const { createTanstackQueryUtils } = await vi.importActual<
    typeof TanstackQueryUtils
  >("@orpc/tanstack-query");

  const call = vi.fn();

  return {
    client: {},
    orpc: createTanstackQueryUtils({
      backtests: { history: call, remove: call, clear: call },
    }),
  };
});

const TSMC = { market: Market.TW, symbol: "2330" };

const record: BacktestRecord = {
  id: "run",
  ranAt: 0,
  request: {
    mode: BacktestMode.Run,
    setup: {
      symbol: TSMC,
      interval: Interval.OneDay,
      years: 3,
      strategy: initialSetup(StrategyTemplate.MovingAverageCross),
      split: 2 / 3,
    },
  },
  headline: null,
};

test("a run not removed and a history not cleared each say so", () => {
  const queryClient = new QueryClient();

  queryClient.setQueryData(historyQuery().queryKey, [record]);

  const shown = renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(BacktestHistory, {
        symbol: TSMC,
        picked: [],
        onPick: noop,
      })
    )
  );

  expect(shown.split("backtests.history.remove-failed").length - 1).toBe(2);
  expect(shown).toContain("database is locked");
});
