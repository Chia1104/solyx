import * as z from "zod";

import {
  MINUTE_MS,
  HOUR_MS,
  DAY_MINUTES,
  unlessAhead,
} from "@solyx/utils/date";
import { isTimeZone } from "@solyx/utils/is";

import { changeScopeSchema } from "./changes.ts";
import type { Change } from "./changes.ts";
import { exchangeDate, marketSchema } from "./market.ts";
import { holdsSecret } from "./memory.ts";
import type { TradingDays } from "./session.ts";

/** How a scheduled task recurs. */
export const ScheduleKind = {
  /** Again once a span has passed since its last run. */
  Interval: "interval",
  /** At one time of day on the task's own clock. */
  FixedTime: "fixed-time",
  /** Once something the app watches has changed since its last run. */
  OnChange: "on-change",
} as const;

export type ScheduleKind = (typeof ScheduleKind)[keyof typeof ScheduleKind];

/** No shorter, so a task cannot spend the user's model budget by the minute. */
export const MIN_INTERVAL_MINUTES = 30;

const MAX_INTERVAL_MINUTES = 7 * DAY_MINUTES;

/** A time zone as an IANA name, such as `Asia/Taipei`. */
export const timeZoneSchema = z
  .string()
  .refine(isTimeZone, "Not a time zone this computer knows");

const intervalSchema = z.object({
  kind: z.literal(ScheduleKind.Interval),
  everyMinutes: z
    .number()
    .int()
    .min(MIN_INTERVAL_MINUTES)
    .max(MAX_INTERVAL_MINUTES),
});

/** A time of day, `HH:MM` on a 24-hour clock. */
export const timeOfDaySchema = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);

const fixedTimeSchema = z.object({
  kind: z.literal(ScheduleKind.FixedTime),
  /** On the clock it is kept with. */
  time: timeOfDaySchema,
  /** Runs only where its moment falls on a day this market trades, on the exchange's calendar; `null` runs every day. */
  tradingDaysOf: marketSchema.nullable(),
});

const onChangeSchema = z.object({
  kind: z.literal(ScheduleKind.OnChange),
  /** The shortest span between two runs, however much changes. */
  atMostEveryMinutes: z
    .number()
    .int()
    .min(MIN_INTERVAL_MINUTES)
    .max(MAX_INTERVAL_MINUTES),
  scope: changeScopeSchema,
});

export const scheduleSchema = z.discriminatedUnion("kind", [
  intervalSchema,
  fixedTimeSchema,
  onChangeSchema,
]);

export type Schedule = z.infer<typeof scheduleSchema>;

/**
 * How a run nobody watches gets past a call that must ask. It names no way to let every call run:
 * that stays a choice the user makes in a conversation they are reading.
 */
export const ScheduleApproval = {
  /** Each such call waits for the user, so the run rests there until they answer. */
  Ask: "ask",
  /** One its tool's own check finds harmless runs unasked; the rest wait. */
  Auto: "auto",
} as const;

export type ScheduleApproval =
  (typeof ScheduleApproval)[keyof typeof ScheduleApproval];

export const SCHEDULE_NAME_LENGTH = 80;

export const SCHEDULE_PROMPT_LENGTH = 4_000;

/** The tool calls a task's run makes at most unless the task says otherwise. */
export const DEFAULT_SCHEDULE_CALLS = 150;

export const MAX_SCHEDULE_CALLS = 1500;

/** The least a task may hold a run's cost to, in US dollars. */
export const MIN_SCHEDULE_COST = 0.01;

/** A scheduled task as the user writes it. */
export const scheduledTaskDraftSchema = z.object({
  name: z.string().trim().min(1).max(SCHEDULE_NAME_LENGTH),
  /** What the agent is sent each time, as the user would write it; a leading `/name` asks for a skill. */
  prompt: z
    .string()
    .trim()
    .min(1)
    .max(SCHEDULE_PROMPT_LENGTH)
    .refine(
      (text) => !holdsSecret(text),
      "A scheduled task never holds a key, token, password or ID number"
    ),
  schedule: scheduleSchema,
  /** The user's own time zone as an IANA name: a fixed time reads on it, and so does the clock a run is told. */
  timeZone: timeZoneSchema,
  /** The language a run answers in, as a BCP 47 tag. */
  locale: z.string().min(1),
  approval: z.enum(ScheduleApproval),
  /**
   * The tool calls one run makes at most. Nobody watches a run, so one that keeps calling tools is
   * made to answer there with what it has.
   */
  maxToolCalls: z.number().int().min(1).max(MAX_SCHEDULE_CALLS),
  /**
   * What one run may cost in US dollars, at the prices listed for its model, before it is made to
   * answer as well; `null` for no limit. A model without prices costs nothing.
   */
  maxRunCost: z.number().min(MIN_SCHEDULE_COST).nullable(),
  enabled: z.boolean(),
});

export type ScheduledTaskDraft = z.infer<typeof scheduledTaskDraftSchema>;

/** What became of a task's run. */
export interface ScheduledRun {
  /** Epoch ms it was started at. */
  at: number;
  /** The conversation it runs in; `null` when it could not start. */
  sessionId: string | null;
  /** Why it could not start; `null` when it did. */
  failure: string | null;
  /** What changed since the run before, which it was started for; none where the clock alone times it. */
  changes: Change[];
}

/** A message the agent is sent on its own while the app runs, each time in a conversation of its own. */
export interface ScheduledTask extends ScheduledTaskDraft {
  id: string;
  /** Epoch ms. */
  createdAt: number;
  /** Epoch ms it was last saved, which its next run counts from when that is later than its last run. */
  updatedAt: number;
  lastRun: ScheduledRun | null;
}

/** Where scheduled tasks persist. */
export interface ScheduleStore {
  /** Oldest first. */
  list(): ScheduledTask[];
  get(id: string): ScheduledTask | undefined;
  /** Keeps a new task, or replaces the one of its id. */
  save(task: ScheduledTask): void;
  remove(id: string): void;
}

/**
 * How late a fixed time still runs. A desktop app is often closed at the time, so the run is made
 * up for as it opens, but one half a day late says little about that morning.
 */
export const FIXED_TIME_GRACE_MS = 12 * HOUR_MS;

// Far enough to step over an exchange's longest closure.
const SEARCHED_DAYS = 31;

type FixedTime = z.infer<typeof fixedTimeSchema>;

/** What decides when a task runs. */
export type Timed = Pick<
  ScheduledTask,
  "schedule" | "timeZone" | "updatedAt" | "lastRun"
>;

/**
 * The schedule's first moment after `at`, looking forward, or its last at or before it, looking
 * back; `null` when none of the days searched has one.
 */
function fixedTime(
  { time, tradingDaysOf }: FixedTime,
  timeZone: string,
  at: number,
  direction: 1 | -1,
  trades: TradingDays
): number | null {
  const plainTime = Temporal.PlainTime.from(time);

  const from = Temporal.Instant.fromEpochMilliseconds(at)
    .toZonedDateTimeISO(timeZone)
    .toPlainDate();

  for (let days = 0; days <= SEARCHED_DAYS; days++) {
    const moment = from
      .add({ days: days * direction })
      .toZonedDateTime({ timeZone, plainTime }).epochMilliseconds;

    if (
      (direction === 1 ? moment > at : moment <= at) &&
      (tradingDaysOf === null ||
        trades(exchangeDate(tradingDaysOf, new Date(moment))))
    ) {
      return moment;
    }
  }

  return null;
}

/**
 * The moment a task's next run counts from at `now`: when it last ran, or was saved if that is
 * later. Where a clock since set back kept both, it is the longest span a schedule takes ago, so
 * the task is due and looks no further back for what changed.
 */
export const countedFrom = (
  { updatedAt, lastRun }: Pick<Timed, "updatedAt" | "lastRun">,
  now: number
) =>
  Math.max(
    unlessAhead(updatedAt, now) ?? 0,
    unlessAhead(lastRun?.at ?? 0, now) ?? 0
  ) || now - MAX_INTERVAL_MINUTES * MINUTE_MS;

/** What a task's time depends on beyond the clock. */
export interface Occasion {
  /** The days the schedule's market trades; read only by a time of day that names one. */
  trades: TradingDays;
  /** Whether what the app watches has changed since `countedFrom`; read only by a task that waits on it. */
  changed: boolean;
}

/**
 * Whether the task owes a run at `now`: its span has passed, its time of day has come since it
 * last ran or was saved and is not yet `FIXED_TIME_GRACE_MS` old, or something changed and its
 * shortest span has passed. Earlier times the app slept through are dropped rather than made up
 * one by one.
 */
export function isDue(
  task: Timed,
  now: number,
  { trades, changed }: Occasion
): boolean {
  const { schedule, timeZone } = task;
  const from = countedFrom(task, now);

  switch (schedule.kind) {
    case ScheduleKind.Interval:
      return now - from >= schedule.everyMinutes * MINUTE_MS;
    case ScheduleKind.OnChange:
      return changed && now - from >= schedule.atMostEveryMinutes * MINUTE_MS;
    case ScheduleKind.FixedTime: {
      const latest = fixedTime(schedule, timeZone, now, -1, trades);

      return (
        latest !== null && latest > from && now - latest <= FIXED_TIME_GRACE_MS
      );
    }
  }
}

/**
 * When the task next runs while the app stays open, in epoch ms: `now` for one already due, and
 * `null` for a time of day with no day to fall on within the days searched, or for a task that
 * waits on a change, which no clock tells.
 */
export function nextRun(
  task: Timed,
  now: number,
  occasion: Occasion
): number | null {
  if (isDue(task, now, occasion)) return now;

  const { schedule, timeZone } = task;

  switch (schedule.kind) {
    case ScheduleKind.Interval:
      return countedFrom(task, now) + schedule.everyMinutes * MINUTE_MS;
    case ScheduleKind.OnChange:
      return null;
    case ScheduleKind.FixedTime:
      return fixedTime(schedule, timeZone, now, 1, occasion.trades);
  }
}

/**
 * The latest time of day a task was dropped at since it last ran or was saved, in epoch ms, with
 * any before it: the app was closed then, or a run still going held it back, for longer than
 * `FIXED_TIME_GRACE_MS`. `null` where it owes none, and for a task no time of day sets.
 */
export function missedRun(
  task: Timed,
  now: number,
  trades: TradingDays
): number | null {
  const { schedule, timeZone } = task;

  if (schedule.kind !== ScheduleKind.FixedTime) return null;

  const latest = fixedTime(schedule, timeZone, now, -1, trades);

  return latest !== null &&
    latest > countedFrom(task, now) &&
    now - latest > FIXED_TIME_GRACE_MS
    ? latest
    : null;
}

/** What the app collects on its own while it runs, with no model and no conversation. */
export const CollectionJob = {
  /** The news of each listing the user holds or watches. */
  News: "news",
  /** The news each theme's queries find. */
  Themes: "themes",
} as const;

export type CollectionJob = (typeof CollectionJob)[keyof typeof CollectionJob];

/** When a collection recurs: every so often or at a time of day, never on a change, which is what collecting finds. */
export const collectionScheduleSchema = z.discriminatedUnion("kind", [
  intervalSchema,
  fixedTimeSchema,
]);

/** When one of the app's own collections runs. */
export const collectionPlanSchema = z.object({
  enabled: z.boolean(),
  schedule: collectionScheduleSchema,
  /** The clock a time of day reads on, as an IANA name. */
  timeZone: timeZoneSchema,
});

export type CollectionPlan = z.infer<typeof collectionPlanSchema>;

type Collected = Pick<CollectionPlan, "schedule" | "timeZone">;

/**
 * Whether something collected on a plan is due at `now`, having last been collected at `last`,
 * both epoch ms: at once when it never was or only a clock since set back says when, once its span
 * has passed, or once its time of day has come since. A time long gone still counts, unlike a
 * task's: what is collected reaches back days, so a late collection loses little, and whoever
 * collected meanwhile, the agent among them, counts.
 */
export function collectionDue(
  { schedule, timeZone }: Collected,
  last: number | null,
  now: number,
  trades: TradingDays
): boolean {
  if (last === null || unlessAhead(last, now) === null) return true;

  if (schedule.kind === ScheduleKind.Interval) {
    return now - last >= schedule.everyMinutes * MINUTE_MS;
  }

  const latest = fixedTime(schedule, timeZone, now, -1, trades);

  return latest !== null && latest > last;
}

/**
 * When something collected on a plan is next due while the app stays open, in epoch ms: `now` for
 * one already due, and `null` for a time of day with no day to fall on within the days searched.
 */
export function nextCollection(
  plan: Collected,
  last: number | null,
  now: number,
  trades: TradingDays
): number | null {
  if (last === null || collectionDue(plan, last, now, trades)) return now;

  const { schedule, timeZone } = plan;

  return schedule.kind === ScheduleKind.Interval
    ? last + schedule.everyMinutes * MINUTE_MS
    : fixedTime(schedule, timeZone, now, 1, trades);
}
