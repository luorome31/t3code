/**
 * Pure validation and parsing for schedule expressions shared by contracts and
 * the server's next-run computation. Parsing only; no timezone conversion here.
 */

export const SCHEDULED_TASK_SCHEDULE_TYPES = [
  "interval",
  "fixed_time",
  "once",
  "webhook",
  "cron",
  "rrule",
] as const;
export type ScheduledTaskScheduleType = (typeof SCHEDULED_TASK_SCHEDULE_TYPES)[number];

export const LEGACY_SCHEDULED_TASK_SCHEDULE_TYPES = [
  "interval",
  "fixed_time",
  "once",
  "webhook",
] as const satisfies ReadonlyArray<ScheduledTaskScheduleType>;

export function isValidIanaTimeZone(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 100) return false;
  if (trimmed.startsWith("+") || trimmed.startsWith("-")) return false;
  try {
    const formatter = new Intl.DateTimeFormat("en-US", { timeZone: trimmed });
    return formatter.resolvedOptions().timeZone.length > 0;
  } catch {
    return false;
  }
}

export interface CronExpression {
  readonly normalized: string;
  readonly minutes: ReadonlyArray<number>;
  readonly hours: ReadonlyArray<number>;
  readonly daysOfMonth: ReadonlyArray<number>;
  readonly months: ReadonlyArray<number>;
  /** Sunday is 0 through Saturday 6; both 0 and 7 in input mean Sunday. */
  readonly daysOfWeek: ReadonlyArray<number>;
  /** Whether the day-of-month field starts with `*` (standard cron day matching). */
  readonly dayOfMonthStar: boolean;
  /** Whether the day-of-week field starts with `*` (standard cron day matching). */
  readonly dayOfWeekStar: boolean;
}

const CRON_MONTH_NAMES: Readonly<Record<string, number>> = {
  JAN: 1,
  FEB: 2,
  MAR: 3,
  APR: 4,
  MAY: 5,
  JUN: 6,
  JUL: 7,
  AUG: 8,
  SEP: 9,
  OCT: 10,
  NOV: 11,
  DEC: 12,
};

const CRON_DAY_NAMES: Readonly<Record<string, number>> = {
  SUN: 0,
  MON: 1,
  TUE: 2,
  WED: 3,
  THU: 4,
  FRI: 5,
  SAT: 6,
};

interface CronFieldSpec {
  readonly min: number;
  readonly max: number;
  readonly names?: Readonly<Record<string, number>>;
  readonly sundaySeven?: boolean;
}

function parseCronField(
  raw: string,
  spec: CronFieldSpec,
): {
  readonly values: ReadonlyArray<number>;
  readonly star: boolean;
  readonly normalized: string;
} | null {
  const field = raw.trim();
  if (field.length === 0) return null;
  if (field.startsWith("*") && !/^\*(?:\/\d+)?$/.test(field)) return null;
  const rawTokens = field.split(",");
  if (rawTokens.some((token) => token.length === 0)) return null;
  const values = new Set<number>();
  const normalizedTokens: Array<string> = [];
  for (const token of rawTokens) {
    const parts = token.split("/");
    if (parts.length > 2) return null;
    const base = parts[0];
    const stepText = parts[1];
    if (base === undefined || base.length === 0) return null;
    let step = 1;
    if (stepText !== undefined) {
      if (!/^\d+$/.test(stepText)) return null;
      step = Number(stepText);
      if (!Number.isInteger(step) || step < 1 || step > 1000) return null;
    }
    const parseValue = (text: string): number | null => {
      if (text.length === 0) return null;
      const named = spec.names?.[text.toUpperCase()];
      if (named !== undefined) return named;
      if (!/^\d+$/.test(text)) return null;
      const value = Number(text);
      return Number.isInteger(value) ? value : null;
    };
    let start: number;
    let end: number;
    if (base === "*") {
      start = spec.min;
      end = spec.max;
    } else {
      const range = base.split("-");
      if (range.length > 2) return null;
      const first = parseValue(range[0]!);
      if (first === null) return null;
      if (range.length === 1) {
        start = first;
        end = stepText === undefined ? first : spec.max;
      } else {
        const second = parseValue(range[1]!);
        if (second === null || first > second) return null;
        start = first;
        end = second;
      }
    }
    if (start < spec.min || end > spec.max) return null;
    for (let value = start; value <= end; value += step) {
      values.add(spec.sundaySeven === true && value === 7 ? 0 : value);
    }
    normalizedTokens.push(token.toUpperCase());
  }
  if (values.size === 0) return null;
  return {
    values: [...values].sort((left, right) => left - right),
    star: field.startsWith("*"),
    normalized: normalizedTokens.join(","),
  };
}

/**
 * Parses a 5-field cron expression: minute hour day-of-month month day-of-week.
 * Supports `*`, lists, ranges, steps, and JAN-DEC / SUN-SAT names.
 */
export function parseCronExpression(value: string): CronExpression | null {
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 128) return null;
  const fields = trimmed.split(/\s+/);
  if (fields.length !== 5) return null;
  const minutes = parseCronField(fields[0]!, { min: 0, max: 59 });
  const hours = parseCronField(fields[1]!, { min: 0, max: 23 });
  const daysOfMonth = parseCronField(fields[2]!, { min: 1, max: 31 });
  const months = parseCronField(fields[3]!, {
    min: 1,
    max: 12,
    names: CRON_MONTH_NAMES,
  });
  const daysOfWeek = parseCronField(fields[4]!, {
    min: 0,
    max: 7,
    names: CRON_DAY_NAMES,
    sundaySeven: true,
  });
  if (
    minutes === null ||
    hours === null ||
    daysOfMonth === null ||
    months === null ||
    daysOfWeek === null
  ) {
    return null;
  }
  return {
    normalized: [
      minutes.normalized,
      hours.normalized,
      daysOfMonth.normalized,
      months.normalized,
      daysOfWeek.normalized,
    ].join(" "),
    minutes: minutes.values,
    hours: hours.values,
    daysOfMonth: daysOfMonth.values,
    months: months.values,
    daysOfWeek: daysOfWeek.values,
    dayOfMonthStar: daysOfMonth.star,
    dayOfWeekStar: daysOfWeek.star,
  };
}

export type RruleFrequency = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";

export interface RruleByDay {
  /** Positive or negative occurrence within the month for MONTHLY/YEARLY. */
  readonly ordinal?: number;
  /** Sunday 0 through Saturday 6. */
  readonly weekday: number;
}

export interface RruleExpression {
  readonly normalized: string;
  readonly freq: RruleFrequency;
  readonly interval: number;
  readonly byMonth: ReadonlyArray<number> | null;
  readonly byMonthDay: ReadonlyArray<number> | null;
  readonly byDay: ReadonlyArray<RruleByDay> | null;
  readonly byHour: ReadonlyArray<number>;
  readonly byMinute: ReadonlyArray<number>;
  /** Week start, Sunday 0 through Saturday 6. Defaults to Monday 1. */
  readonly weekStart: number;
}

const RRULE_DAY_CODES: Readonly<Record<string, number>> = {
  SU: 0,
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
};
const RRULE_DAY_NAMES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;
const RRULE_FREQUENCIES: ReadonlyArray<RruleFrequency> = ["DAILY", "WEEKLY", "MONTHLY", "YEARLY"];
const RRULE_KEYS = new Set([
  "FREQ",
  "INTERVAL",
  "BYMONTH",
  "BYMONTHDAY",
  "BYDAY",
  "BYHOUR",
  "BYMINUTE",
  "WKST",
]);

function parseRruleNumberList(
  text: string,
  min: number,
  max: number,
  allowNegative: boolean,
): ReadonlyArray<number> | null {
  if (text.length === 0) return null;
  const values = new Set<number>();
  for (const token of text.split(",")) {
    if (token.length === 0) return null;
    if (!/^[+-]?\d+$/.test(token)) return null;
    const value = Number(token);
    if (!Number.isInteger(value)) return null;
    if (allowNegative) {
      if (value === 0) return null;
      if (value < 0) {
        if (value < min) return null;
      } else if (value > max) {
        return null;
      }
    } else if (value < min || value > max) {
      return null;
    }
    values.add(value);
  }
  if (values.size === 0) return null;
  return [...values].sort((left, right) => left - right);
}

function parseRruleByDay(text: string): ReadonlyArray<RruleByDay> | null {
  if (text.length === 0) return null;
  const days: Array<RruleByDay> = [];
  for (const token of text.split(",")) {
    const match = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(token);
    if (!match) return null;
    const weekday = RRULE_DAY_CODES[match[2]!];
    if (weekday === undefined) return null;
    if (match[1] === undefined) {
      days.push({ weekday });
      continue;
    }
    const ordinal = Number(match[1]);
    if (!Number.isInteger(ordinal) || ordinal === 0 || Math.abs(ordinal) > 53) return null;
    days.push({ ordinal, weekday });
  }
  if (days.length === 0) return null;
  return [...days].sort((left, right) => {
    const weekday = left.weekday - right.weekday;
    return weekday !== 0 ? weekday : (left.ordinal ?? 0) - (right.ordinal ?? 0);
  });
}

/**
 * Parses the supported RFC 5545 RRULE subset: FREQ (DAILY, WEEKLY, MONTHLY,
 * YEARLY), INTERVAL, BYMONTH, BYMONTHDAY, BYDAY (ordinal only for MONTHLY),
 * BYHOUR, BYMINUTE, and WKST. An optional `RRULE:` prefix is accepted.
 */
export function parseRruleExpression(value: string): RruleExpression | null {
  let text = value.trim();
  if (text.length === 0 || text.length > 512) return null;
  if (/^RRULE:/i.test(text)) text = text.slice(6).trim();
  if (text.length === 0) return null;
  const fields = new Map<string, string>();
  for (const part of text.split(";")) {
    const separator = part.indexOf("=");
    if (separator <= 0 || separator === part.length - 1) return null;
    const key = part.slice(0, separator).trim().toUpperCase();
    const fieldValue = part
      .slice(separator + 1)
      .trim()
      .toUpperCase();
    if (!RRULE_KEYS.has(key) || fields.has(key) || fieldValue.length === 0) return null;
    if (/\s/.test(fieldValue)) return null;
    fields.set(key, fieldValue);
  }
  const freqText = fields.get("FREQ");
  if (freqText === undefined || !RRULE_FREQUENCIES.includes(freqText as RruleFrequency)) {
    return null;
  }
  const freq = freqText as RruleFrequency;
  let interval = 1;
  const intervalText = fields.get("INTERVAL");
  if (intervalText !== undefined) {
    if (!/^\d+$/.test(intervalText)) return null;
    interval = Number(intervalText);
    if (!Number.isInteger(interval) || interval < 1 || interval > 1000) return null;
  }
  const byMonthText = fields.get("BYMONTH");
  const byMonth =
    byMonthText === undefined ? null : parseRruleNumberList(byMonthText, 1, 12, false);
  if (byMonthText !== undefined && byMonth === null) return null;
  const byMonthDayText = fields.get("BYMONTHDAY");
  const byMonthDay =
    byMonthDayText === undefined ? null : parseRruleNumberList(byMonthDayText, -31, 31, true);
  if (byMonthDayText !== undefined && byMonthDay === null) return null;
  const byDayText = fields.get("BYDAY");
  const byDay = byDayText === undefined ? null : parseRruleByDay(byDayText);
  if (byDayText !== undefined && byDay === null) return null;
  if (byDay !== null && freq !== "MONTHLY" && byDay.some((day) => day.ordinal !== undefined)) {
    return null;
  }
  if (freq === "WEEKLY" && byDay === null) return null;
  const byHourText = fields.get("BYHOUR");
  const byHour =
    byHourText === undefined ? ([0] as const) : parseRruleNumberList(byHourText, 0, 23, false);
  if (byHour === null) return null;
  const byMinuteText = fields.get("BYMINUTE");
  const byMinute =
    byMinuteText === undefined ? ([0] as const) : parseRruleNumberList(byMinuteText, 0, 59, false);
  if (byMinute === null) return null;
  const weekStartText = fields.get("WKST");
  let weekStart = 1;
  if (weekStartText !== undefined) {
    const day = RRULE_DAY_CODES[weekStartText];
    if (day === undefined) return null;
    weekStart = day;
  }
  const normalizedParts = [`FREQ=${freq}`];
  if (interval !== 1) normalizedParts.push(`INTERVAL=${interval}`);
  if (byMonth !== null) normalizedParts.push(`BYMONTH=${byMonth.join(",")}`);
  if (byMonthDay !== null) normalizedParts.push(`BYMONTHDAY=${byMonthDay.join(",")}`);
  if (byDay !== null) {
    normalizedParts.push(
      `BYDAY=${byDay
        .map(
          (day) => `${day.ordinal === undefined ? "" : day.ordinal}${RRULE_DAY_NAMES[day.weekday]}`,
        )
        .join(",")}`,
    );
  }
  if (byHourText !== undefined) normalizedParts.push(`BYHOUR=${byHour.join(",")}`);
  if (byMinuteText !== undefined) normalizedParts.push(`BYMINUTE=${byMinute.join(",")}`);
  if (weekStartText !== undefined) normalizedParts.push(`WKST=${RRULE_DAY_NAMES[weekStart]}`);
  return {
    normalized: `RRULE:${normalizedParts.join(";")}`,
    freq,
    interval,
    byMonth,
    byMonthDay,
    byDay,
    byHour,
    byMinute,
    weekStart,
  };
}
