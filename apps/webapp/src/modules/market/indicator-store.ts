import * as z from "zod";
import { create } from "zustand";
import { persist } from "zustand/middleware";

import { ChartIndicator } from "@solyx/api/chart-indicator";
import { isEnumValue } from "@solyx/utils/is";

import { persistOptions } from "../../app/persist.ts";

interface IndicatorState {
  enabled: ChartIndicator[];
  /** Whether charts make up for splits and what went ex, or show prices as traded. */
  adjusted: boolean;
}

interface IndicatorActions {
  setEnabled: (enabled: ChartIndicator[]) => void;
  setAdjusted: (adjusted: boolean) => void;
}

type IndicatorStore = IndicatorState & IndicatorActions;

const defaultState: IndicatorState = {
  enabled: [ChartIndicator.MovingAverage, ChartIndicator.Kd],
  adjusted: true,
};

const persistedIndicatorsSchema = z.object({
  // One the app no longer draws is left out, and the rest stay as the user switched them.
  enabled: z
    .array(z.string())
    .transform((saved) =>
      saved.filter((each) => isEnumValue(ChartIndicator, each))
    ),
  // Missing from what was saved before charts could be adjusted.
  adjusted: z.boolean().optional(),
});

export const useIndicatorStore = create<IndicatorStore>()(
  persist(
    (set) => ({
      ...defaultState,
      setEnabled: (enabled) => set({ enabled }),
      setAdjusted: (adjusted) => set({ adjusted }),
    }),
    persistOptions<IndicatorStore>(
      "chart-indicators",
      persistedIndicatorsSchema
    )
  )
);
