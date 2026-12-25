import { scheduleTimeZoneLabel } from "@t3tools/client-runtime/scheduled-task-time-zone";
import type {
  ScheduledTask,
  ScheduledTaskPrecheck,
  ScheduledTaskPrecheckResult,
} from "@t3tools/contracts";
import { mSource, msg, plural, part, select } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const INTERVAL_UNITS = [
  [
    7 * DAY,
    msg("Every week"),
    ({ count }: { count: number }) =>
      msg`${plural(
        { count },
        {
          one: part`${{ count }} week`,
          other: part`${{ count }} weeks`,
        },
      )}`,
  ],
  [
    DAY,
    msg("Every day"),
    ({ count }: { count: number }) =>
      msg`${plural(
        { count },
        {
          one: part`${{ count }} day`,
          other: part`${{ count }} days`,
        },
      )}`,
  ],
  [
    HOUR,
    msg("Every hour"),
    ({ count }: { count: number }) =>
      msg`${plural(
        { count },
        {
          one: part`${{ count }} hour`,
          other: part`${{ count }} hours`,
        },
      )}`,
  ],
  [
    MINUTE,
    msg("Every minute"),
    ({ count }: { count: number }) =>
      msg`${plural(
        { count },
        {
          one: part`${{ count }} minute`,
          other: part`${{ count }} minutes`,
        },
      )}`,
  ],
  [
    1_000,
    msg("Every second"),
    ({ count }: { count: number }) =>
      msg`${plural(
        { count },
        {
          one: part`${{ count }} second`,
          other: part`${{ count }} seconds`,
        },
      )}`,
  ],
  [
    1,
    msg("Every millisecond"),
    ({ count }: { count: number }) =>
      msg`${plural(
        { count },
        {
          one: part`${{ count }} millisecond`,
          other: part`${{ count }} milliseconds`,
        },
      )}`,
  ],
] as const;

export function formatScheduledTaskInterval(
  everyMs: number,
  resolve: MessageResolver = mSource,
): string {
  let remaining = everyMs;
  const parts: string[] = [];
  for (const [size, every, amount] of INTERVAL_UNITS) {
    const count = Math.floor(remaining / size);
    if (count === 0) continue;
    if (count === 1 && remaining === everyMs && remaining === size) return resolve(every);
    parts.push(resolve(amount({ count })));
    remaining %= size;
  }
  return resolve(msg`Every ${{ duration: parts.join(" ") }}`);
}

interface CalendarDay {
  year: number;
  /** Days since the epoch, so differences stay whole days across DST shifts. */
  index: number;
}

function localCalendarDay(date: Date): CalendarDay {
  const year = date.getFullYear();
  return { year, index: Date.UTC(year, date.getMonth(), date.getDate()) / DAY };
}

const zonedDayFormatterCache = new Map<string, Intl.DateTimeFormat>();

/** The calendar day in the given zone; index differences stay whole days across DST shifts. */
function zonedCalendarDay(date: Date, timeZone: string): CalendarDay {
  let formatter = zonedDayFormatterCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
    });
    zonedDayFormatterCache.set(timeZone, formatter);
  }
  const parts = formatter.formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((entry) => entry.type === type)?.value);
  const year = part("year");
  return { year, index: Date.UTC(year, part("month") - 1, part("day")) / DAY };
}

function calendarDay(date: Date, timeZone: string | undefined): CalendarDay {
  return timeZone ? zonedCalendarDay(date, timeZone) : localCalendarDay(date);
}

const WEEKDAY_KEYS = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
] as const;

export function formatNextScheduledTaskRun(
  nextRunAt: string,
  now: number,
  resolve: MessageResolver = mSource,
  timeZone?: string,
): string {
  const next = new Date(nextRunAt);
  const current = new Date(now);
  const remaining = next.getTime() - now;
  if (!Number.isFinite(remaining)) return resolve(msg("Next run unavailable"));
  if (remaining <= 0) return resolve(msg("Next run due"));

  const nextDay = calendarDay(next, timeZone);
  const todayDay = calendarDay(current, timeZone);
  const days = nextDay.index - todayDay.index;
  if (days === 0) {
    if (remaining < MINUTE) return resolve(msg("Next run in less than a minute"));
    const minutes = Math.round(remaining / MINUTE);
    if (minutes < 60) {
      return resolve(
        msg`${plural(
          { count: minutes },
          {
            one: part`Next run in ${{ count: minutes }} minute`,
            other: part`Next run in ${{ count: minutes }} minutes`,
          },
        )}`,
      );
    }
    return resolve(
      msg`${plural(
        { count: Math.round(remaining / HOUR) },
        {
          one: part`Next run in ${{ count: Math.round(remaining / HOUR) }} hour`,
          other: part`Next run in ${{ count: Math.round(remaining / HOUR) }} hours`,
        },
      )}`,
    );
  }

  const zoneOptions = timeZone ? ({ timeZone } as const) : {};
  const time = next.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", ...zoneOptions });
  if (days === 1) return resolve(msg`Next run tomorrow at ${{ time }}`);
  if (days <= 7) {
    // 1970-01-01 was a Thursday, so an epoch-day index maps onto `getDay` indexes directly.
    const weekday = timeZone
      ? (nextDay.index + 4) % 7
      : (next.getDay() as 0 | 1 | 2 | 3 | 4 | 5 | 6);
    return resolve(
      msg`${select(
        { day: WEEKDAY_KEYS[weekday] ?? "saturday" },
        {
          sunday: part`Next run next Sunday at ${{ time }}`,
          monday: part`Next run next Monday at ${{ time }}`,
          tuesday: part`Next run next Tuesday at ${{ time }}`,
          wednesday: part`Next run next Wednesday at ${{ time }}`,
          thursday: part`Next run next Thursday at ${{ time }}`,
          friday: part`Next run next Friday at ${{ time }}`,
          other: part`Next run next Saturday at ${{ time }}`,
        },
      )}`,
    );
  }
  const date = next.toLocaleDateString([], {
    month: "short",
    day: "numeric",
    ...(nextDay.year !== todayDay.year ? { year: "numeric" as const } : {}),
    ...zoneOptions,
  });
  return resolve(msg`Next run ${{ date }} at ${{ time }}`);
}

export function precheckConfigSummary(
  precheck: ScheduledTaskPrecheck,
  resolve: MessageResolver = mSource,
): string {
  return resolve(
    msg`Precheck: ${{ command: precheck.command }} · timeout ${{ timeoutMs: precheck.timeoutMs }} ms · max output ${{ maxOutputBytes: precheck.maxOutputBytes }} bytes`,
  );
}

export function precheckResultLabel(
  result: Pick<ScheduledTaskPrecheckResult, "status" | "exitCode">,
  resolve: MessageResolver = mSource,
): string {
  if (result.status === "succeeded") return resolve(msg("Precheck passed"));
  if (result.status === "skipped") {
    return result.exitCode === null
      ? resolve(msg("Precheck skipped"))
      : resolve(msg`Precheck skipped (exit ${{ code: result.exitCode }})`);
  }
  return resolve(msg("Precheck failed"));
}

const SCHEDULE_DAYS = [1, 2, 3, 4, 5, 6, 0].map((index) => ({ index }));

// 2024-01-07 was a Sunday, so day index 0 to 6 maps onto Sunday to Saturday.
function weekdayLabel(index: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(
    Date.UTC(2024, 0, 7 + index),
  );
}

function isWeekdays(weekdays: ReadonlyArray<number>): boolean {
  const days = new Set(weekdays);
  return days.size === 5 && [1, 2, 3, 4, 5].every((day) => days.has(day));
}

function formatTime(value: string): string {
  const [hours, minutes] = value.split(":").map(Number);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return value;
  const time = new Date();
  time.setHours(hours ?? 9, minutes ?? 0, 0, 0);
  return time.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function formatRunAtDate(value: Date): string {
  return value.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
}

function formatRunAtTime(value: Date): string {
  return value.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function repeatLabel(
  weekdays: ReadonlyArray<number>,
  resolve: MessageResolver,
  locale: string,
): string {
  const days = new Set(weekdays);
  if (days.size === 7) return resolve(msg("Every day"));
  if (isWeekdays(weekdays)) return resolve(msg("Weekdays"));
  return (
    SCHEDULE_DAYS.filter((day) => days.has(day.index))
      .map((day) => weekdayLabel(day.index, locale))
      .join(", ") || resolve(msg("Choose days"))
  );
}

export function scheduledTaskScheduleLabel(
  task: Pick<ScheduledTask, "schedule" | "nextRunAt">,
  timeZone: string | undefined,
  resolve: MessageResolver = mSource,
  locale: string = "en",
): string {
  if (task.schedule.type === "webhook") return resolve(msg("On webhook"));
  if (task.schedule.type === "once") {
    const runAt = new Date(task.schedule.runAt);
    return resolve(
      msg`Once, ${{ date: formatRunAtDate(runAt) }} at ${{ time: formatRunAtTime(runAt) }}`,
    );
  }
  if (task.schedule.type === "interval") {
    return formatScheduledTaskInterval(task.schedule.everyMs, resolve);
  }
  if (task.schedule.type === "cron" || task.schedule.type === "rrule") {
    const zone = scheduleTimeZoneLabel(task.schedule.timeZone ?? timeZone, task.nextRunAt);
    const expression = task.schedule.expression;
    if (task.schedule.type === "cron") {
      return zone === undefined
        ? resolve(msg`Cron ${{ expression }}`)
        : resolve(msg`Cron ${{ expression }} ${{ zone }}`);
    }
    return zone === undefined
      ? resolve(msg`RRULE ${{ expression }}`)
      : resolve(msg`RRULE ${{ expression }} ${{ zone }}`);
  }
  const days = task.schedule.weekdays?.length
    ? repeatLabel(task.schedule.weekdays, resolve, locale)
    : resolve(msg("Every day"));
  const zone = scheduleTimeZoneLabel(timeZone, task.nextRunAt);
  const time = formatTime(task.schedule.timeOfDay);
  return zone === undefined
    ? resolve(msg`${{ days }} at ${{ time }}`)
    : resolve(msg`${{ days }} at ${{ time }} ${{ zone }}`);
}

export function scheduledTaskWeekdayLabels(locale: string): ReadonlyArray<{
  readonly index: number;
  readonly label: string;
}> {
  return SCHEDULE_DAYS.map(({ index }) => ({ index, label: weekdayLabel(index, locale) }));
}
