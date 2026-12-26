import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { expect, test, vi } from "vite-plus/test";

import type { WalkForwardSetup } from "@solyx/api/backtests";
import type { BacktestMetrics } from "@solyx/core/backtest";
import { Interval } from "@solyx/core/candles";
import { Market } from "@solyx/core/market";
import { StrategyTemplate } from "@solyx/core/strategy-templates";

import { WalkReport } from "../src/modules/backtests/walk-report.tsx";

// Both draw on the page, the palette as its module loads.
vi.mock("../src/app/theme.ts", () => ({
  usePaletteColors: () => ({ muted: "#888888", accent: "#0000ff" }),
}));

vi.mock("../src/modules/backtests/equity-chart.tsx", () => ({
  EquityChart: () => null,
}));

const setup: WalkForwardSetup = {
  symbol: { market: Market.TW, symbol: "2330" },
  interval: Interval.OneDay,
  years: 1,
  strategy: {
    template: StrategyTemplate.MovingAverageCross,
    params: { fast: 10, slow: 30 },
  },
  rows: { param: "fast", from: 5, to: 10, step: 5 },
  columns: { param: "slow", from: 20, to: 30, step: 10 },
};

const outOfSample: BacktestMetrics = {
  from: "2026-04-01",
  to: "2026-06-30",
  totalReturn: 0.1,
  annualReturn: null,
  maxDrawdown: 0.05,
  sharpe: 1,
  trades: 30,
  winRate: 0.5,
  payoffRatio: 1,
  exposure: 0.5,
  buyAndHold: 0.05,
  buyAndHoldDrawdown: 0.05,
  pValue: 0.01,
};

/** What a walk forward's report shows, in the catalog's keys. */
const shown = (trainSharpe: number | null, efficiency: number | null) =>
  renderToStaticMarkup(
    createElement(WalkReport, {
      setup,
      walk: {
        interval: Interval.OneDay,
        bars: 120,
        capital: 1_000_000,
        windows: [
          {
            train: { from: "2026-01-05", to: "2026-03-31" },
            test: { from: "2026-04-01", to: "2026-06-30" },
            cell: trainSharpe === null ? null : 0,
            trainSharpe,
          },
        ],
        outOfSample,
        efficiency,
        equity: [],
        holding: [],
        lookAhead: null,
      },
    })
  );

test("a walk forward says why its efficiency is low or missing", () => {
  expect(shown(1, 1)).not.toMatch(/walk\.(fitted|lost-in-training|no-picks)/);
  expect(shown(4, 0.25)).toContain("backtests.walk.fitted");
  expect(shown(null, null)).toContain("backtests.walk.no-picks");

  const lost = shown(-0.5, null);

  expect(lost).toContain("backtests.walk.lost-in-training");
  expect(lost).not.toContain("backtests.walk.no-picks");
});
