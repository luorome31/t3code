import type { ScheduledTaskPrecheck, ScheduledTaskPrecheckResult } from "@t3tools/contracts";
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
