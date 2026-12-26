import type { TFunction } from "i18next";
import { expect, test, vi } from "vite-plus/test";
import * as z from "zod";

import { CHANGE_SCOPE_LIMIT, ChangeKind } from "@solyx/core/changes";
import { Market } from "@solyx/core/market";
import { ScheduleKind, scheduleSchema } from "@solyx/core/schedule";

import {
  NEW_TIMING,
  checkScope,
  scheduleOf,
  timingFieldSchemas,
} from "../src/modules/schedules/timing-fields.tsx";
import type { TimingForm } from "../src/modules/schedules/timing-fields.tsx";

// The module opens the window's port to the backend as it loads.
vi.mock("../src/app/clock.ts", () => ({ useClock: vi.fn() }));

// SAFETY: the form only looks messages up, and the key stands for each.
const t = ((key: string) => key) as TFunction;

const formSchema = z.object(timingFieldSchemas(t)).superRefine(checkScope(t));

const waiting = (scope: Partial<TimingForm>): TimingForm => ({
  ...NEW_TIMING,
  kind: ScheduleKind.OnChange,
  changeKinds: Object.values(ChangeKind),
  ...scope,
});

const listings = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    market: Market.TW,
    symbol: String(1000 + index),
  }));

const themes = (count: number) =>
  Array.from({ length: count }, (_, index) => `theme-${index}`);

test("a task may name as many listings and themes as a schedule keeps", () => {
  const form = waiting({
    everyListing: false,
    listings: listings(CHANGE_SCOPE_LIMIT),
    everyTheme: false,
    themes: themes(CHANGE_SCOPE_LIMIT),
  });

  expect(formSchema.safeParse(form).success).toBe(true);
  expect(scheduleSchema.safeParse(scheduleOf(form)).success).toBe(true);
});

test.each([
  [
    "listings",
    { everyListing: false, listings: listings(CHANGE_SCOPE_LIMIT + 1) },
  ],
  ["themes", { everyTheme: false, themes: themes(CHANGE_SCOPE_LIMIT + 1) }],
])("a task that names more %s than that is refused on them", (field, scope) => {
  const { error } = formSchema.safeParse(waiting(scope));

  expect(error?.issues).toMatchObject([
    { path: [field], message: "settings.schedules.scope.too-many" },
  ]);
});

test("a list the task does not use is not counted", () => {
  const form = waiting({
    everyListing: true,
    listings: listings(CHANGE_SCOPE_LIMIT + 1),
  });

  expect(formSchema.safeParse(form).success).toBe(true);
});
