import { scheduleTimeZoneLabel } from "@t3tools/client-runtime/scheduled-task-time-zone";
import type {
  ScheduledTask,
  ScheduledTaskPrecheck,
  ScheduledTaskPrecheckResult,
} from "@t3tools/contracts";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const INTERVAL_UNITS = [
  [7 * DAY, msg("Every week"), msg("{count, plural, one {{count} week} other {{count} weeks}}")],
  [DAY, msg("Every day"), msg("{count, plural, one {{count} day} other {{count} days}}")],
  [HOUR, msg("Every hour"), msg("{count, plural, one {{count} hour} other {{count} hours}}")],
  [
    MINUTE,
    msg("Every minute"),
    msg("{count, plural, one {{count} minute} other {{count} minutes}}"),
  ],
  [
    1_000,
    msg("Every second"),
    msg("{count, plural, one {{count} second} other {{count} seconds}}"),
  ],
  [
    1,
    msg("Every millisecond"),
    msg("{count, plural, one {{count} millisecond} other {{count} milliseconds}}"),
  ],
] as const;

export function formatScheduledTaskInterval(everyMs: number, resolve: MessageResolver = m): string {
  let remaining = everyMs;
  const parts: string[] = [];
  for (const [size, every, amount] of INTERVAL_UNITS) {
    const count = Math.floor(remaining / size);
    if (count === 0) continue;
    if (count === 1 && remaining === everyMs && remaining === size) return resolve(every);
    parts.push(resolve(amount, { count }));
    remaining %= size;
  }
  return resolve(msg("Every {duration}", { duration: parts.join(" ") }));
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
  resolve: MessageResolver = m,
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
        msg(
          "{count, plural, one {Next run in {count} minute} other {Next run in {count} minutes}}",
          { count: minutes },
        ),
      );
    }
    return resolve(
      msg("{count, plural, one {Next run in {count} hour} other {Next run in {count} hours}}", {
        count: Math.round(remaining / HOUR),
      }),
    );
  }

  const zoneOptions = timeZone ? ({ timeZone } as const) : {};
  const time = next.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", ...zoneOptions });
  if (days === 1) return resolve(msg("Next run tomorrow at {time}", { time }));
  if (days <= 7) {
    // 1970-01-01 was a Thursday, so an epoch-day index maps onto `getDay` indexes directly.
    const weekday = timeZone
      ? (nextDay.index + 4) % 7
      : (next.getDay() as 0 | 1 | 2 | 3 | 4 | 5 | 6);
    return resolve(
      msg(
        "{day, select, sunday {Next run next Sunday at {time}} monday {Next run next Monday at {time}} tuesday {Next run next Tuesday at {time}} wednesday {Next run next Wednesday at {time}} thursday {Next run next Thursday at {time}} friday {Next run next Friday at {time}} other {Next run next Saturday at {time}}}",
        { day: WEEKDAY_KEYS[weekday] ?? "saturday", time },
      ),
    );
  }
  const date = next.toLocaleDateString([], {
    month: "short",
    day: "numeric",
    ...(nextDay.year !== todayDay.year ? { year: "numeric" as const } : {}),
    ...zoneOptions,
  });
  return resolve(msg("Next run {date} at {time}", { date, time }));
}

export function precheckConfigSummary(
  precheck: ScheduledTaskPrecheck,
  resolve: MessageResolver = m,
): string {
  return resolve(
    msg("Precheck: {command} · timeout {timeoutMs} ms · max output {maxOutputBytes} bytes", {
      command: precheck.command,
      timeoutMs: precheck.timeoutMs,
      maxOutputBytes: precheck.maxOutputBytes,
    }),
  );
}

export function precheckResultLabel(
  result: Pick<ScheduledTaskPrecheckResult, "status" | "exitCode">,
  resolve: MessageResolver = m,
): string {
  if (result.status === "succeeded") return resolve(msg("Precheck passed"));
  if (result.status === "skipped") {
    return result.exitCode === null
      ? resolve(msg("Precheck skipped"))
      : resolve(msg("Precheck skipped (exit {code})", { code: result.exitCode }));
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
  resolve: MessageResolver = m,
  locale: string = "en",
): string {
  if (task.schedule.type === "webhook") return resolve(msg("On webhook"));
  if (task.schedule.type === "once") {
    const runAt = new Date(task.schedule.runAt);
    return resolve(
      msg("Once, {date} at {time}", { date: formatRunAtDate(runAt), time: formatRunAtTime(runAt) }),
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
        ? resolve(msg("Cron {expression}", { expression }))
        : resolve(msg("Cron {expression} {zone}", { expression, zone }));
    }
    return zone === undefined
      ? resolve(msg("RRULE {expression}", { expression }))
      : resolve(msg("RRULE {expression} {zone}", { expression, zone }));
  }
  const days = task.schedule.weekdays?.length
    ? repeatLabel(task.schedule.weekdays, resolve, locale)
    : resolve(msg("Every day"));
  const zone = scheduleTimeZoneLabel(timeZone, task.nextRunAt);
  const time = formatTime(task.schedule.timeOfDay);
  return zone === undefined
    ? resolve(msg("{days} at {time}", { days, time }))
    : resolve(msg("{days} at {time} {zone}", { days, time, zone }));
}

export function scheduledTaskWeekdayLabels(locale: string): ReadonlyArray<{
  readonly index: number;
  readonly label: string;
}> {
  return SCHEDULE_DAYS.map(({ index }) => ({ index, label: weekdayLabel(index, locale) }));
}
