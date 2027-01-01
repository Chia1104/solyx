import { expect, test, vi } from "vite-plus/test";

import { ChartIndicator } from "@solyx/api/chart-indicator";

// What was saved while the app still drew a volume ratio in a pane of its own.
const saved = JSON.stringify({
  state: { enabled: ["ma-long", "vol-ratio", "macd"], adjusted: false },
  version: 1,
});

// The store reads through `window.localStorage`, which Node lacks.
vi.stubGlobal("window", {
  localStorage: {
    getItem: () => saved,
    setItem: () => undefined,
    removeItem: () => undefined,
  },
});

const { useIndicatorStore } =
  await import("../src/modules/market/indicator-store.ts");

test("an indicator the app no longer draws is left out of what was saved, and the rest kept", () => {
  expect(useIndicatorStore.getState()).toMatchObject({
    enabled: [ChartIndicator.LongMovingAverage, ChartIndicator.Macd],
    adjusted: false,
  });
});
