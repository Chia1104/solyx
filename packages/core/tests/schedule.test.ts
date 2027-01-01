import { expect, test } from "vite-plus/test";

import { DAY_MS, HOUR_MS } from "@solyx/utils/date";

import { EVERY_CHANGE } from "../src/changes.ts";
import { Market } from "../src/market.ts";
import {
  FIXED_TIME_GRACE_MS,
  ScheduleApproval,
  ScheduleKind,
  collectionDue,
  collectionPlanSchema,
  isDue,
  missedRun,
  nextCollection,
  nextRun,
  scheduledTaskDraftSchema,
} from "../src/schedule.ts";
import type { Schedule, Timed } from "../src/schedule.ts";
import { weekdays } from "../src/session.ts";

const taipei = (time: string) => Date.parse(`${time}+08:00`);

// 2026-10-08 is a Thursday.
const SAVED = taipei("2026-10-08T07:00:00");

const everyDay: Schedule = {
  kind: ScheduleKind.FixedTime,
  time: "08:30",
  tradingDaysOf: null,
};

const onTradingDays: Schedule = { ...everyDay, tradingDaysOf: Market.TW };

function task(schedule: Schedule, patch: Partial<Timed> = {}): Timed {
  return {
    schedule,
    timeZone: "Asia/Taipei",
    updatedAt: SAVED,
    lastRun: null,
    ...patch,
  };
}

const ran = (at: number) => ({
  at,
  sessionId: "1",
  failure: null,
  changes: [],
});

// Every weekday trades, and nothing the app watches has changed.
const QUIET = { trades: weekdays, changed: false };

test("an interval is due once its span has passed since the task was saved or last ran", () => {
  const hourly = task({ kind: ScheduleKind.Interval, everyMinutes: 60 });

  expect(isDue(hourly, SAVED + HOUR_MS - 1, QUIET)).toBe(false);
  expect(isDue(hourly, SAVED + HOUR_MS, QUIET)).toBe(true);
  expect(nextRun(hourly, SAVED, QUIET)).toBe(SAVED + HOUR_MS);

  const again = { ...hourly, lastRun: ran(SAVED + HOUR_MS) };

  expect(isDue(again, SAVED + 1.5 * HOUR_MS, QUIET)).toBe(false);
  expect(nextRun(again, SAVED + 1.5 * HOUR_MS, QUIET)).toBe(
    SAVED + 2 * HOUR_MS
  );
});

test("a time kept by a clock since set back holds nothing up", () => {
  const month = 30 * DAY_MS;
  const hourly = task({ kind: ScheduleKind.Interval, everyMinutes: 60 });

  // Last run a month ahead, so it counts from when it was saved.
  const ranAhead = { ...hourly, lastRun: ran(SAVED + month) };

  expect(isDue(ranAhead, SAVED + HOUR_MS - 1, QUIET)).toBe(false);
  expect(isDue(ranAhead, SAVED + HOUR_MS, QUIET)).toBe(true);

  // Saved ahead too, so it is due now, and once run counts from that run.
  const savedAhead = { ...ranAhead, updatedAt: SAVED + month };

  expect(nextRun(savedAhead, SAVED, QUIET)).toBe(SAVED);
  expect(
    nextRun({ ...savedAhead, lastRun: ran(SAVED) }, SAVED + 1, QUIET)
  ).toBe(SAVED + HOUR_MS);

  const plan = {
    schedule: { kind: ScheduleKind.Interval, everyMinutes: 60 },
    timeZone: "Asia/Taipei",
  } as const;

  expect(collectionDue(plan, SAVED + month, SAVED, weekdays)).toBe(true);
  expect(nextCollection(plan, SAVED + month, SAVED, weekdays)).toBe(SAVED);
});

test("a clock corrected by minutes runs a time of day once", () => {
  const moment = taipei("2026-10-08T08:30:00");
  const done = task(everyDay, { lastRun: ran(moment + 20_000) });

  expect(isDue(done, moment + 10_000, QUIET)).toBe(false);
});

test("a time of day is due from its moment on the task's clock, once a day", () => {
  const daily = task(everyDay);

  expect(isDue(daily, taipei("2026-10-08T08:29:00"), QUIET)).toBe(false);
  expect(nextRun(daily, taipei("2026-10-08T08:29:00"), QUIET)).toBe(
    taipei("2026-10-08T08:30:00")
  );
  expect(isDue(daily, taipei("2026-10-08T08:30:00"), QUIET)).toBe(true);

  const done = { ...daily, lastRun: ran(taipei("2026-10-08T08:31:00")) };

  expect(isDue(done, taipei("2026-10-08T15:00:00"), QUIET)).toBe(false);
  expect(nextRun(done, taipei("2026-10-08T15:00:00"), QUIET)).toBe(
    taipei("2026-10-09T08:30:00")
  );
});

test("a time of day dropped after the grace is told as missed until the task runs again", () => {
  const daily = task(everyDay);
  const moment = taipei("2026-10-08T08:30:00");
  const dropped = moment + FIXED_TIME_GRACE_MS + 1;

  expect(missedRun(daily, moment + FIXED_TIME_GRACE_MS, weekdays)).toBe(null);
  expect(missedRun(daily, dropped, weekdays)).toBe(moment);
  expect(
    missedRun({ ...daily, lastRun: ran(moment + 1) }, dropped, weekdays)
  ).toBe(null);
  // Saved after its time, so it never owed that run.
  expect(
    missedRun({ ...daily, updatedAt: moment + 1 }, dropped, weekdays)
  ).toBe(null);

  // On a Sunday the last trading day's is the one missed.
  expect(
    missedRun(task(onTradingDays), taipei("2026-10-11T15:00:00"), weekdays)
  ).toBe(taipei("2026-10-09T08:30:00"));
  expect(
    missedRun(
      task({ kind: ScheduleKind.Interval, everyMinutes: 60 }),
      dropped,
      weekdays
    )
  ).toBe(null);
});

test("a time the app slept through is made up for within the grace, and dropped after it", () => {
  const daily = task(everyDay);
  const moment = taipei("2026-10-08T08:30:00");

  expect(isDue(daily, moment + FIXED_TIME_GRACE_MS, QUIET)).toBe(true);
  expect(isDue(daily, moment + FIXED_TIME_GRACE_MS + 1, QUIET)).toBe(false);

  // Days later only the newest time counts, so one run makes up for them all.
  expect(isDue(daily, taipei("2026-10-12T09:00:00"), QUIET)).toBe(true);
  expect(
    isDue(
      { ...daily, lastRun: ran(taipei("2026-10-12T09:00:00")) },
      taipei("2026-10-12T09:01:00"),
      QUIET
    )
  ).toBe(false);
});

test("a task saved after today's time waits for tomorrow's", () => {
  const late = task(everyDay, { updatedAt: taipei("2026-10-08T09:00:00") });

  expect(isDue(late, taipei("2026-10-08T09:01:00"), QUIET)).toBe(false);
  expect(isDue(late, taipei("2026-10-09T08:30:00"), QUIET)).toBe(true);
});

test("a time kept to a market's trading days skips the days it is closed", () => {
  const saturday = taipei("2026-10-10T08:30:00");

  const briefing = task(onTradingDays, {
    lastRun: ran(saturday - 23 * HOUR_MS),
  });

  expect(isDue(briefing, saturday + HOUR_MS, QUIET)).toBe(false);
  expect(nextRun(briefing, saturday + HOUR_MS, QUIET)).toBe(
    taipei("2026-10-12T08:30:00")
  );

  // The exchange's own calendar decides, not the weekday.
  const closedMonday = Object.assign(
    (date: string) => weekdays(date) && date !== "2026-10-12",
    { closesEarly: () => false }
  );

  expect(
    nextRun(briefing, saturday + HOUR_MS, {
      trades: closedMonday,
      changed: false,
    })
  ).toBe(taipei("2026-10-13T08:30:00"));
  expect(
    isDue(task(everyDay), saturday + HOUR_MS, {
      trades: closedMonday,
      changed: false,
    })
  ).toBe(true);
});

test("a trading day is read on the exchange's calendar, whatever clock the task keeps", () => {
  // 20:30 on Sunday in New York is Monday morning in Taipei.
  const evening = task(
    { ...onTradingDays, time: "20:30" },
    {
      timeZone: "America/New_York",
      updatedAt: Date.parse("2026-10-11T12:00:00-04:00"),
    }
  );

  expect(isDue(evening, Date.parse("2026-10-11T20:30:00-04:00"), QUIET)).toBe(
    true
  );
  // Friday evening there is Saturday in Taipei.
  expect(
    isDue(
      { ...evening, updatedAt: Date.parse("2026-10-09T12:00:00-04:00") },
      Date.parse("2026-10-09T20:30:00-04:00"),
      QUIET
    )
  ).toBe(false);
});

test("a draft refuses what cannot run: a span too short, a time that is none, a scope that names nothing, a zone unknown, a key", () => {
  const draft = {
    name: "Morning brief",
    prompt: "/watchlist-upkeep",
    schedule: everyDay,
    timeZone: "Asia/Taipei",
    locale: "zh-TW",
    approval: ScheduleApproval.Ask,
    maxToolCalls: 150,
    maxRunCost: null,
    enabled: true,
  };

  const refused = [
    { ...draft, schedule: { kind: ScheduleKind.Interval, everyMinutes: 5 } },
    { ...draft, schedule: { ...everyDay, time: "24:00" } },
    ...[{ kinds: [] }, { listings: [] }, { themes: [] }].map((scope) => ({
      ...draft,
      schedule: {
        kind: ScheduleKind.OnChange,
        atMostEveryMinutes: 60,
        scope: { ...EVERY_CHANGE, ...scope },
      },
    })),
    { ...draft, timeZone: "Mars/Olympus" },
    { ...draft, approval: "bypass" },
    { ...draft, maxToolCalls: 0 },
    { ...draft, maxToolCalls: 2.5 },
    { ...draft, maxToolCalls: 1501 },
    { ...draft, maxRunCost: 0 },
    { ...draft, prompt: "Read it with sk-abcdefghijklmnopqrstuvwxyz first." },
  ];

  expect(scheduledTaskDraftSchema.safeParse(draft).success).toBe(true);
  expect(
    refused.map((each) => scheduledTaskDraftSchema.safeParse(each).success)
  ).toEqual(refused.map(() => false));
});

test("a task that waits on a change runs only once something changed, and no sooner than its shortest span", () => {
  const upkeep = task({
    kind: ScheduleKind.OnChange,
    atMostEveryMinutes: 60,
    scope: EVERY_CHANGE,
  });

  const changed = { trades: weekdays, changed: true };

  expect(isDue(upkeep, SAVED + 2 * HOUR_MS, QUIET)).toBe(false);
  expect(nextRun(upkeep, SAVED + 2 * HOUR_MS, QUIET)).toBe(null);
  expect(isDue(upkeep, SAVED + HOUR_MS - 1, changed)).toBe(false);
  expect(isDue(upkeep, SAVED + HOUR_MS, changed)).toBe(true);
  expect(nextRun(upkeep, SAVED + HOUR_MS, changed)).toBe(SAVED + HOUR_MS);
});

test("a collection is due at once when never made, then once its span has passed since whoever collected last", () => {
  const plan = {
    schedule: { kind: ScheduleKind.Interval, everyMinutes: 180 } as const,
    timeZone: "Asia/Taipei",
  };

  expect(collectionDue(plan, null, SAVED, weekdays)).toBe(true);
  expect(nextCollection(plan, null, SAVED, weekdays)).toBe(SAVED);
  expect(collectionDue(plan, SAVED, SAVED + 3 * HOUR_MS - 1, weekdays)).toBe(
    false
  );
  expect(nextCollection(plan, SAVED, SAVED + HOUR_MS, weekdays)).toBe(
    SAVED + 3 * HOUR_MS
  );
  expect(collectionDue(plan, SAVED, SAVED + 3 * HOUR_MS, weekdays)).toBe(true);
});

test("a collection at a time of day is due once that time has come since it was last made, however long ago", () => {
  const plan = {
    schedule: {
      kind: ScheduleKind.FixedTime,
      time: "08:00",
      tradingDaysOf: Market.TW,
    } as const,
    timeZone: "Asia/Taipei",
  };

  const thursday = taipei("2026-10-08T08:00:00");

  expect(collectionDue(plan, thursday - HOUR_MS, thursday - 1, weekdays)).toBe(
    false
  );
  expect(collectionDue(plan, thursday - HOUR_MS, thursday, weekdays)).toBe(
    true
  );
  // The app opens in the evening: the morning's collection is still made.
  expect(
    collectionDue(plan, thursday - HOUR_MS, thursday + 13 * HOUR_MS, weekdays)
  ).toBe(true);
  // Collected since, by the agent or by this pass, so not again today or over the weekend.
  expect(
    collectionDue(plan, thursday + HOUR_MS, thursday + 13 * HOUR_MS, weekdays)
  ).toBe(false);
  expect(
    collectionDue(
      plan,
      taipei("2026-10-09T08:05:00"),
      taipei("2026-10-11T20:00:00"),
      weekdays
    )
  ).toBe(false);
  expect(
    nextCollection(
      plan,
      taipei("2026-10-09T08:05:00"),
      taipei("2026-10-10T09:00:00"),
      weekdays
    )
  ).toBe(taipei("2026-10-12T08:00:00"));
});

test("a collection never waits on a change", () => {
  const plan = { enabled: true, timeZone: "Asia/Taipei" };

  expect(
    collectionPlanSchema.safeParse({
      ...plan,
      schedule: { kind: ScheduleKind.Interval, everyMinutes: 60 },
    }).success
  ).toBe(true);
  expect(
    collectionPlanSchema.safeParse({
      ...plan,
      schedule: {
        kind: ScheduleKind.OnChange,
        atMostEveryMinutes: 60,
        scope: EVERY_CHANGE,
      },
    }).success
  ).toBe(false);
});
