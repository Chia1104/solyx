import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { noop } from "es-toolkit";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { BacktestSetup } from "@solyx/api/backtests";
import { defaultCosts } from "@solyx/core/backtest";
import type { BacktestMetrics } from "@solyx/core/backtest";
import { Interval } from "@solyx/core/candles";
import { Market } from "@solyx/core/market";
import { StrategyTemplate, initialSetup } from "@solyx/core/strategy-templates";

import { BacktestReport } from "../src/modules/backtests/backtest-report.tsx";

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-26T02:00:00Z") });
});

afterEach(() => {
  vi.useRealTimers();
});

const AAPL = { market: Market.US, symbol: "AAPL" };

const metrics = (from: string): BacktestMetrics => ({
  from,
  to: "2026-12-24",
  totalReturn: 0.1,
  annualReturn: null,
  maxDrawdown: 0.05,
  sharpe: 1,
  trades: 3,
  winRate: 0.5,
  payoffRatio: 1,
  exposure: 0.5,
  buyAndHold: 0.05,
  buyAndHoldDrawdown: 0.05,
  pValue: 0.01,
});

/** What a run of few trades over `years` shows where its bars began at `from`, in the catalog's keys. */
function shown(years: number, from: string) {
  const setup: BacktestSetup = {
    symbol: AAPL,
    interval: Interval.OneDay,
    years,
    strategy: initialSetup(StrategyTemplate.MovingAverageCross),
    split: 2 / 3,
  };

  return renderToStaticMarkup(
    createElement(BacktestReport, {
      setup,
      result: {
        interval: setup.interval,
        bars: 1000,
        capital: 1_000_000,
        costs: defaultCosts(AAPL),
        all: metrics(from),
        inSample: metrics(from),
        outOfSample: metrics("2025-09-01"),
        trades: [],
        equity: [],
        holding: [],
        lookAhead: null,
      },
      onReadLonger: noop,
    })
  );
}

test("a run of few trades that read all it asked for offers to read further back", () => {
  const report = shown(3, "2023-12-26");

  expect(report).toContain("backtests.report.warnings.read-longer");
  expect(report).not.toContain("backtests.report.no-earlier");
});

test("a run whose bars began later than it asked says so and offers no more years", () => {
  const report = shown(5, "2022-12-29");

  expect(report).toContain("backtests.report.no-earlier");
  expect(report).not.toContain("backtests.report.warnings.read-longer");
});
