import {
  MIN_SCHEDULED_TASK_INTERVAL_MS,
  SCHEDULED_TASK_DEFAULT_MISSED_RUN_GRACE_MINUTES,
  isCalendarScheduledTaskScheduleType,
  isValidIanaTimeZone,
  parseCronExpression,
  parseRruleExpression,
  type CronExpression,
  type RruleExpression,
  type ScheduledTaskSchedule,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

const MINUTE_MS = 60_000;
const MAX_SCHEDULE_SEARCH_DAYS = 366 * 1_050;
// 1970-01-01 is Thursday (weekday 4).
const EPOCH_WEEKDAY = 4;

function effectiveIntervalMs(everyMs: number): number {
  return Math.max(everyMs, MIN_SCHEDULED_TASK_INTERVAL_MS);
}

export function parseTimeOfDay(value: string): { hour: number; minute: number } | null {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  if (!match) return null;
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

interface CivilDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

const mod = (value: number, divisor: number) => ((value % divisor) + divisor) % divisor;

const isLeapYear = (year: number) => year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);

function daysInMonth(year: number, month: number): number {
  return [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]!;
}

/** Days since 1970-01-01 for a proleptic Gregorian date. */
function civilDayIndex(date: CivilDate): number {
  const year = date.year - (date.month <= 2 ? 1 : 0);
  const era = Math.floor(year / 400);
  const yearOfEra = year - era * 400;
  const dayOfYear =
    Math.floor((153 * (date.month + (date.month > 2 ? -3 : 9)) + 2) / 5) + date.day - 1;
  const dayOfEra =
    yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear;
  return era * 146097 + dayOfEra - 719468;
}

function civilFromDayIndex(dayIndex: number): CivilDate {
  const shifted = dayIndex + 719468;
  const era = Math.floor(shifted / 146097);
  const dayOfEra = shifted - era * 146097;
  const yearOfEra = Math.floor(
    (dayOfEra -
      Math.floor(dayOfEra / 1460) +
      Math.floor(dayOfEra / 36524) -
      Math.floor(dayOfEra / 146096)) /
      365,
  );
  let year = yearOfEra + era * 400;
  const dayOfYear =
    dayOfEra - (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100));
  const monthPrime = Math.floor((5 * dayOfYear + 2) / 153);
  const day = dayOfYear - Math.floor((153 * monthPrime + 2) / 5) + 1;
  const month = monthPrime + (monthPrime < 10 ? 3 : -9);
  if (month <= 2) year += 1;
  return { year, month, day };
}

function addCivilDays(date: CivilDate, days: number): CivilDate {
  return civilFromDayIndex(civilDayIndex(date) + days);
}

// 1970-01-01 is Thursday (weekday 4).
const civilWeekday = (date: CivilDate) => mod(civilDayIndex(date) + 4, 7);

function scheduleZone(
  timeZone: string | undefined,
  from: DateTime.DateTime,
): DateTime.TimeZone | null {
  if (timeZone !== undefined) {
    const named = DateTime.zoneMakeNamed(timeZone);
    return Option.isSome(named) ? named.value : null;
  }
  return DateTime.isZoned(from) ? from.zone : DateTime.zoneMakeLocal();
}

function localDateInZone(from: DateTime.DateTime, zone: DateTime.TimeZone): CivilDate {
  const parts = DateTime.toParts(DateTime.setZone(from, zone));
  return { year: parts.year, month: parts.month, day: parts.day };
}

function wallTime(
  zone: DateTime.TimeZone,
  date: CivilDate,
  hour: number,
  minute: number,
): DateTime.DateTime | null {
  const candidate = DateTime.makeZoned(
    { year: date.year, month: date.month, day: date.day, hour, minute, second: 0, millisecond: 0 },
    // Repeated fall-back times use the earlier instant; skipped spring-forward times shift forward.
    { timeZone: zone, adjustForTimeZone: true, disambiguation: "compatible" },
  );
  return Option.isSome(candidate) ? candidate.value : null;
}

function nextCalendarRunAt(input: {
  readonly zone: DateTime.TimeZone;
  readonly from: DateTime.DateTime;
  readonly matchesDay: (date: CivilDate) => boolean;
  readonly hours: ReadonlyArray<number>;
  readonly minutes: ReadonlyArray<number>;
}): DateTime.DateTime | null {
  const fromMs = DateTime.toEpochMillis(input.from);
  let date = localDateInZone(input.from, input.zone);
  for (let offset = 0; offset <= MAX_SCHEDULE_SEARCH_DAYS; offset += 1) {
    if (offset > 0) date = addCivilDays(date, 1);
    if (!input.matchesDay(date)) continue;
    let best: DateTime.DateTime | null = null;
    let bestMs = Number.POSITIVE_INFINITY;
    for (const hour of input.hours) {
      for (const minute of input.minutes) {
        const candidate = wallTime(input.zone, date, hour, minute);
        if (candidate === null) continue;
        const ms = DateTime.toEpochMillis(candidate);
        if (ms <= fromMs || ms >= bestMs) continue;
        best = candidate;
        bestMs = ms;
      }
    }
    if (best !== null) return best;
  }
  return null;
}

function matchesCronDay(expression: CronExpression, date: CivilDate): boolean {
  if (!expression.months.includes(date.month)) return false;
  const dayOfMonth = expression.daysOfMonth.includes(date.day);
  const dayOfWeek = expression.daysOfWeek.includes(civilWeekday(date));
  // Standard cron day rule: if either field starts with `*`, both must match;
  // when both fields are restricted, either matching day passes.
  return expression.dayOfMonthStar || expression.dayOfWeekStar
    ? dayOfMonth && dayOfWeek
    : dayOfMonth || dayOfWeek;
}

function monthDayMatches(byMonthDay: ReadonlyArray<number>, date: CivilDate): boolean {
  const total = daysInMonth(date.year, date.month);
  return byMonthDay.some((value) =>
    value > 0 ? value === date.day : total + 1 + value === date.day,
  );
}

function ordinalWeekdayMatches(
  date: CivilDate,
  weekday: number,
  ordinal: number | undefined,
): boolean {
  if (civilWeekday(date) !== weekday) return false;
  if (ordinal === undefined) return true;
  const total = daysInMonth(date.year, date.month);
  if (ordinal > 0) {
    const first = 1 + mod(weekday - civilWeekday({ ...date, day: 1 }), 7);
    return date.day === first + (ordinal - 1) * 7 && date.day <= total;
  }
  const last = total - mod(civilWeekday({ ...date, day: total }) - weekday, 7);
  return date.day === last - (-ordinal - 1) * 7 && date.day >= 1;
}

function matchesMonthRules(date: CivilDate, expression: RruleExpression): boolean {
  if (expression.byMonthDay === null && expression.byDay === null) return date.day === 1;
  if (expression.byMonthDay !== null && !monthDayMatches(expression.byMonthDay, date)) {
    return false;
  }
  if (
    expression.byDay !== null &&
    !expression.byDay.some((rule) => ordinalWeekdayMatches(date, rule.weekday, rule.ordinal))
  ) {
    return false;
  }
  return true;
}

function matchesRruleDay(expression: RruleExpression, date: CivilDate): boolean {
  const yearlyDefaultsToJanuaryFirst =
    expression.freq === "YEARLY" && expression.byMonthDay === null && expression.byDay === null;
  const allowedMonths = expression.byMonth ?? (yearlyDefaultsToJanuaryFirst ? [1] : null);
  if (allowedMonths !== null && !allowedMonths.includes(date.month)) return false;
  const weekday = civilWeekday(date);
  const dayIndex = civilDayIndex(date);
  switch (expression.freq) {
    case "DAILY":
      if (mod(dayIndex, expression.interval) !== 0) return false;
      if (expression.byMonthDay !== null && !monthDayMatches(expression.byMonthDay, date)) {
        return false;
      }
      if (expression.byDay !== null && !expression.byDay.some((rule) => rule.weekday === weekday)) {
        return false;
      }
      return true;
    case "WEEKLY": {
      const weekStartDayIndex = dayIndex - mod(weekday - expression.weekStart, 7);
      const anchorWeekStart = -mod(EPOCH_WEEKDAY - expression.weekStart, 7);
      if (mod(Math.round((weekStartDayIndex - anchorWeekStart) / 7), expression.interval) !== 0) {
        return false;
      }
      if (expression.byDay === null || !expression.byDay.some((rule) => rule.weekday === weekday)) {
        return false;
      }
      return expression.byMonthDay === null || monthDayMatches(expression.byMonthDay, date);
    }
    case "MONTHLY": {
      const monthIndex = (date.year - 1970) * 12 + (date.month - 1);
      return mod(monthIndex, expression.interval) === 0 && matchesMonthRules(date, expression);
    }
    case "YEARLY":
      return (
        mod(date.year - 1970, expression.interval) === 0 && matchesMonthRules(date, expression)
      );
  }
}

function nextCronRunAt(
  expression: CronExpression,
  timeZone: string | undefined,
  from: DateTime.DateTime,
): DateTime.DateTime | null {
  const zone = scheduleZone(timeZone, from);
  if (zone === null) return null;
  return nextCalendarRunAt({
    zone,
    from,
    matchesDay: (date) => matchesCronDay(expression, date),
    hours: expression.hours,
    minutes: expression.minutes,
  });
}

function nextRruleRunAt(
  expression: RruleExpression,
  timeZone: string | undefined,
  from: DateTime.DateTime,
): DateTime.DateTime | null {
  const zone = scheduleZone(timeZone, from);
  if (zone === null) return null;
  return nextCalendarRunAt({
    zone,
    from,
    matchesDay: (date) => matchesRruleDay(expression, date),
    hours: expression.byHour,
    minutes: expression.byMinute,
  });
}

export function nextScheduledRunAt(
  schedule: ScheduledTaskSchedule,
  from: DateTime.DateTime,
  intervalDueAt?: DateTime.DateTime,
): DateTime.DateTime | null {
  if (schedule.type === "webhook") return null;
  if (schedule.type === "once") {
    const runAt = DateTime.make(schedule.runAt);
    return Option.isSome(runAt) &&
      DateTime.toEpochMillis(runAt.value) > DateTime.toEpochMillis(from)
      ? runAt.value
      : null;
  }
  if (schedule.type === "interval") {
    // Intervals advance elapsed time, including across daylight-saving changes.
    const interval = effectiveIntervalMs(schedule.everyMs);
    if (intervalDueAt === undefined) return DateTime.addDuration(from, interval);
    // Count from the slot that was due, so a late poll or a slow dispatch does not push
    // every later occurrence back; slots that already passed are skipped.
    const elapsed = DateTime.toEpochMillis(from) - DateTime.toEpochMillis(intervalDueAt);
    if (elapsed < 0) return intervalDueAt;
    return DateTime.addDuration(from, interval - (elapsed % interval));
  }
  if (schedule.type === "cron") {
    const expression = parseCronExpression(schedule.expression);
    return expression === null ? null : nextCronRunAt(expression, schedule.timeZone, from);
  }
  if (schedule.type === "rrule") {
    const expression = parseRruleExpression(schedule.expression);
    return expression === null ? null : nextRruleRunAt(expression, schedule.timeZone, from);
  }

  const time = parseTimeOfDay(schedule.timeOfDay);
  if (time === null) return null;
  const weekdays =
    schedule.weekdays && schedule.weekdays.length > 0 ? new Set(schedule.weekdays) : null;
  const fromWeekday = DateTime.toParts(from).weekDay;
  for (let offset = -1; offset <= 7; offset += 1) {
    if (weekdays !== null && !weekdays.has((fromWeekday + offset + 7) % 7)) continue;
    // Set day and time together so the zone resolves once, for the final wall time: an
    // intermediate time in a DST gap could shift the weekday, and keeping the offset of
    // `from` would pick the repeated fall-back hour twice.
    const candidate = DateTime.mutate(from, (date) => {
      date.setUTCDate(date.getUTCDate() + offset);
      date.setUTCHours(time.hour, time.minute, 0, 0);
    });
    if (DateTime.toEpochMillis(candidate) <= DateTime.toEpochMillis(from)) continue;
    return candidate;
  }
  return null;
}

/** Canonicalizes cron/rrule expressions. Returns null for an invalid expression. */
export function normalizeScheduledTaskSchedule(
  schedule: ScheduledTaskSchedule,
): ScheduledTaskSchedule | null {
  if (schedule.type === "cron") {
    const expression = parseCronExpression(schedule.expression);
    if (expression === null) return null;
    return {
      type: "cron",
      expression: expression.normalized,
      ...(schedule.timeZone === undefined ? {} : { timeZone: schedule.timeZone.trim() }),
    };
  }
  if (schedule.type === "rrule") {
    const expression = parseRruleExpression(schedule.expression);
    if (expression === null) return null;
    return {
      type: "rrule",
      expression: expression.normalized,
      ...(schedule.timeZone === undefined ? {} : { timeZone: schedule.timeZone.trim() }),
    };
  }
  return schedule;
}

const REFERENCE_FROM = DateTime.makeZonedUnsafe(
  { year: 2000, month: 1, day: 1, hour: 0, minute: 0, second: 0, millisecond: 0 },
  { timeZone: "UTC", adjustForTimeZone: true },
);

/** Syntax and satisfiability checks for schedule variants whose expressions can be impossible. */
export function scheduleValidationMessage(schedule: ScheduledTaskSchedule): string | null {
  if (schedule.type !== "cron" && schedule.type !== "rrule") return null;
  if (schedule.timeZone !== undefined && !isValidIanaTimeZone(schedule.timeZone)) {
    return "Expected an IANA time zone, such as America/New_York.";
  }
  const parsed =
    schedule.type === "cron"
      ? parseCronExpression(schedule.expression)
      : parseRruleExpression(schedule.expression);
  if (parsed === null) {
    return schedule.type === "cron"
      ? "Expected a valid 5-field cron expression."
      : "Expected a supported RRULE expression.";
  }
  try {
    if (nextScheduledRunAt(schedule, REFERENCE_FROM) === null) {
      return "This schedule never runs.";
    }
  } catch {
    return "This schedule cannot be calculated.";
  }
  return null;
}

const sameNumberList = (left: ReadonlyArray<number>, right: ReadonlyArray<number>) =>
  left.length === right.length && left.every((value, index) => value === right[index]);

const sameTimeZone = (left: string | undefined, right: string | undefined) =>
  left === undefined || right === undefined ? left === right : left.trim() === right.trim();

function sameCronExpression(
  left: Extract<ScheduledTaskSchedule, { type: "cron" }>,
  right: Extract<ScheduledTaskSchedule, { type: "cron" }>,
): boolean {
  if (!sameTimeZone(left.timeZone, right.timeZone)) return false;
  const a = parseCronExpression(left.expression);
  const b = parseCronExpression(right.expression);
  if (a === null || b === null) return left.expression === right.expression;
  return (
    sameNumberList(a.minutes, b.minutes) &&
    sameNumberList(a.hours, b.hours) &&
    sameNumberList(a.daysOfMonth, b.daysOfMonth) &&
    sameNumberList(a.months, b.months) &&
    sameNumberList(a.daysOfWeek, b.daysOfWeek) &&
    a.dayOfMonthStar === b.dayOfMonthStar &&
    a.dayOfWeekStar === b.dayOfWeekStar
  );
}

function sameRruleExpression(
  left: Extract<ScheduledTaskSchedule, { type: "rrule" }>,
  right: Extract<ScheduledTaskSchedule, { type: "rrule" }>,
): boolean {
  if (!sameTimeZone(left.timeZone, right.timeZone)) return false;
  const a = parseRruleExpression(left.expression);
  const b = parseRruleExpression(right.expression);
  if (a === null || b === null) return left.expression === right.expression;
  const sameNullableList = (
    leftList: ReadonlyArray<number> | null,
    rightList: ReadonlyArray<number> | null,
  ) =>
    leftList === null || rightList === null
      ? leftList === rightList
      : sameNumberList(leftList, rightList);
  const sameByDay = (
    leftDays: ReadonlyArray<{ readonly ordinal?: number; readonly weekday: number }> | null,
    rightDays: ReadonlyArray<{ readonly ordinal?: number; readonly weekday: number }> | null,
  ) =>
    leftDays === null || rightDays === null
      ? leftDays === rightDays
      : leftDays.length === rightDays.length &&
        leftDays.every(
          (day, index) =>
            day.weekday === rightDays[index]!.weekday && day.ordinal === rightDays[index]!.ordinal,
        );
  return (
    a.freq === b.freq &&
    a.interval === b.interval &&
    sameNullableList(a.byMonth, b.byMonth) &&
    sameNullableList(a.byMonthDay, b.byMonthDay) &&
    sameByDay(a.byDay, b.byDay) &&
    sameNumberList(a.byHour, b.byHour) &&
    sameNumberList(a.byMinute, b.byMinute) &&
    a.weekStart === b.weekStart
  );
}

const HALF_DAY_MS = 12 * 60 * MINUTE_MS;
// The widest gap between two zones, from UTC-12 to UTC+14.
const MAX_ZONE_SHIFT_MS = 26 * 60 * MINUTE_MS;

/**
 * Where a fixed-time slot saved in another time zone belongs in the zone of `now`: the
 * scheduled time nearest to it, so the runs before and after stay about half a day away or
 * more. Null when the slot already fits this zone, or when it should stand because the
 * nearest time has passed or is another occurrence.
 */
export function rezonedFixedTimeSlot(
  schedule: ScheduledTaskSchedule,
  slot: DateTime.DateTime,
  now: DateTime.Zoned,
): DateTime.DateTime | null {
  if (schedule.type !== "fixed_time") return null;
  const slotMs = DateTime.toEpochMillis(slot);
  const nearest = nextScheduledRunAt(
    schedule,
    DateTime.setZone(DateTime.makeUnsafe(slotMs - HALF_DAY_MS), now.zone),
  );
  if (nearest === null) return null;
  const nearestMs = DateTime.toEpochMillis(nearest);
  return nearestMs !== slotMs &&
    nearestMs > DateTime.toEpochMillis(now) &&
    nearestMs - slotMs <= MAX_ZONE_SHIFT_MS
    ? nearest
    : null;
}

function weekdayKey(weekdays: ReadonlyArray<number> | undefined): string {
  const unique = [...new Set(weekdays ?? [])].toSorted((x, y) => x - y);
  if (unique.length === 0 || unique.length === 7) return "daily";
  return unique.join(",");
}

export function isSameSchedule(a: ScheduledTaskSchedule, b: ScheduledTaskSchedule): boolean {
  if (a.type === "cron") return b.type === "cron" && sameCronExpression(a, b);
  if (b.type === "cron") return false;
  if (a.type === "rrule") return b.type === "rrule" && sameRruleExpression(a, b);
  if (b.type === "rrule") return false;
  if (a.type === "interval") {
    return (
      b.type === "interval" && effectiveIntervalMs(a.everyMs) === effectiveIntervalMs(b.everyMs)
    );
  }
  if (a.type === "webhook") return b.type === "webhook";
  if (a.type === "once") return b.type === "once" && Date.parse(a.runAt) === Date.parse(b.runAt);
  if (b.type !== "fixed_time") return false;
  // Compare parsed times so padded-hour edits do not reschedule pending runs.
  const aTime = parseTimeOfDay(a.timeOfDay);
  const bTime = parseTimeOfDay(b.timeOfDay);
  return (
    aTime !== null &&
    bTime !== null &&
    aTime.hour === bTime.hour &&
    aTime.minute === bTime.minute &&
    weekdayKey(a.weekdays) === weekdayKey(b.weekdays)
  );
}

/**
 * Whether a calendar schedule (fixed time, cron, or RRULE) was missed by more
 * than the grace window. Callers skip that occurrence and reschedule instead of
 * catching up; a run within the grace window still runs once.
 */
export function isMissedScheduledRun(
  schedule: ScheduledTaskSchedule,
  dueAt: DateTime.DateTime,
  now: DateTime.DateTime,
  missedRunGraceMinutes?: number,
): boolean {
  if (!isCalendarScheduledTaskScheduleType(schedule.type)) {
    return false;
  }
  const graceMinutes = missedRunGraceMinutes ?? SCHEDULED_TASK_DEFAULT_MISSED_RUN_GRACE_MINUTES;
  return DateTime.toEpochMillis(now) - DateTime.toEpochMillis(dueAt) > graceMinutes * MINUTE_MS;
}

const MISSED_FIXED_TIME_GRACE_MS = 10 * MINUTE_MS;

export function isMissedFixedTimeRun(
  schedule: ScheduledTaskSchedule,
  dueAt: DateTime.DateTime,
  now: DateTime.DateTime,
): boolean {
  if (schedule.type !== "fixed_time") return false;
  return DateTime.toEpochMillis(now) - DateTime.toEpochMillis(dueAt) > MISSED_FIXED_TIME_GRACE_MS;
}

/**
 * The fixed-time slot that `now` is no more than the grace period past, if any. A server
 * back after missing one slot can still be on time for a later one.
 */
export function currentFixedTimeSlot(
  schedule: ScheduledTaskSchedule,
  now: DateTime.DateTime,
  missedRunGraceMinutes?: number,
): DateTime.DateTime | null {
  if (schedule.type !== "fixed_time") return null;
  const graceMs =
    (missedRunGraceMinutes ?? SCHEDULED_TASK_DEFAULT_MISSED_RUN_GRACE_MINUTES) * MINUTE_MS;
  // The search starts after `from`, so start just before the earliest slot still on time.
  const slot = nextScheduledRunAt(schedule, DateTime.subtract(now, { milliseconds: graceMs + 1 }));
  return slot !== null && DateTime.toEpochMillis(slot) <= DateTime.toEpochMillis(now) ? slot : null;
}
