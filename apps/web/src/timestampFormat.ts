import { type TimestampFormat } from "@t3tools/contracts/settings";
import { mSource, getLocale, msg } from "gt-react";

import { DEFAULT_LOCALE } from "./i18n/locales";
import type { MessageResolver } from "./i18n/messages";

function getTimestampFormatOptions(
  timestampFormat: TimestampFormat,
  includeSeconds: boolean,
): Intl.DateTimeFormatOptions {
  const baseOptions: Intl.DateTimeFormatOptions = {
    hour: "numeric",
    minute: "2-digit",
    ...(includeSeconds ? { second: "2-digit" } : {}),
  };

  if (timestampFormat === "locale") {
    return baseOptions;
  }

  return {
    ...baseOptions,
    hour12: timestampFormat === "12-hour",
  };
}

function resolveTimestampLocale(systemLocale: string | null | undefined): string | undefined {
  const tag = systemLocale?.trim();
  if (!tag) return undefined;

  try {
    // Reject structurally invalid tags; let ICU fall back for valid tags it lacks data for.
    Intl.DateTimeFormat.supportedLocalesOf([tag]);
    return tag;
  } catch {
    return undefined;
  }
}

function readHostSystemLocale(): string | null {
  if (typeof window === "undefined") return null;
  return window.desktopBridge?.getSystemLocale() ?? null;
}

const timestampLocale = resolveTimestampLocale(readHostSystemLocale());

const WEEKDAY_INDEXES = [0, 1, 2, 3, 4, 5, 6] as const;
type WeekdayIndex = (typeof WEEKDAY_INDEXES)[number];

type LocaleWithWeekInfo = Intl.Locale & {
  readonly weekInfo?: { readonly firstDay: number };
  getWeekInfo?: () => { readonly firstDay: number };
};

/**
 * First weekday of a locale as a `Date#getDay` index (0 is Sunday), or
 * `undefined` when the runtime has no week data, so callers keep their own
 * default.
 */
function resolveWeekStartsOn(locale: string | undefined): WeekdayIndex | undefined {
  try {
    const resolved: LocaleWithWeekInfo = new Intl.Locale(
      locale ?? Intl.DateTimeFormat().resolvedOptions().locale,
    );
    // Week info counts Monday as 1 and Sunday as 7.
    const firstDay = resolved.getWeekInfo?.().firstDay ?? resolved.weekInfo?.firstDay;
    return firstDay === undefined ? undefined : WEEKDAY_INDEXES[firstDay % 7];
  } catch {
    return undefined;
  }
}

export const weekStartsOn = resolveWeekStartsOn(timestampLocale);

// A formatter keeps the default zone it was built in, so default-zone formatters run in UTC
// on the wall-clock time, which Date reads from the current zone.
function wallClockAsUtc(date: Date): Date {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
}

const timestampFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getTimestampFormatter(
  timestampFormat: TimestampFormat,
  includeSeconds: boolean,
  timeZone = "UTC",
  locale = timestampLocale,
): Intl.DateTimeFormat {
  const cacheKey = `${timestampFormat}:${includeSeconds ? "seconds" : "minutes"}:${timeZone}:${locale ?? ""}`;
  const cachedFormatter = timestampFormatterCache.get(cacheKey);
  if (cachedFormatter) {
    return cachedFormatter;
  }

  const hourCycle =
    timestampFormat === "locale" && locale !== timestampLocale
      ? getTimestampFormatter(timestampFormat, includeSeconds).resolvedOptions().hourCycle
      : undefined;
  const formatter = new Intl.DateTimeFormat(locale, {
    ...getTimestampFormatOptions(timestampFormat, includeSeconds),
    ...(hourCycle === undefined ? {} : { hourCycle }),
    timeZone,
  });
  timestampFormatterCache.set(cacheKey, formatter);
  return formatter;
}

function formatTime(
  date: Date,
  timestampFormat: TimestampFormat,
  timeZone?: string,
  locale?: string,
): string {
  return timeZone
    ? getTimestampFormatter(timestampFormat, false, timeZone, locale).format(date)
    : getTimestampFormatter(timestampFormat, false, "UTC", locale).format(wallClockAsUtc(date));
}

export function resolveHour12(timestampFormat: TimestampFormat): boolean {
  return getTimestampFormatter(timestampFormat, false).resolvedOptions().hour12 ?? false;
}

export function parseTimestampDate(isoDate: string): Date | null {
  const date = new Date(isoDate);
  return Number.isNaN(date.getTime()) ? null : date;
}

// English keeps its ordinal day-before-month form; other UI languages use their own long date.
const monthNameFormatter = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" });
const longDateFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getLongDateFormatter(locale: string): Intl.DateTimeFormat {
  let formatter = longDateFormatterCache.get(locale);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    });
    longDateFormatterCache.set(locale, formatter);
  }
  return formatter;
}

function ordinalSuffix(day: number): string {
  const lastTwo = day % 100;
  if (lastTwo >= 11 && lastTwo <= 13) return "th";
  switch (day % 10) {
    case 1:
      return "st";
    case 2:
      return "nd";
    case 3:
      return "rd";
    default:
      return "th";
  }
}

const zonedLongDateFormatterCache = new Map<string, Intl.DateTimeFormat>();
const zonedEnglishDateFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getZonedLongDateFormatter(locale: string, timeZone: string): Intl.DateTimeFormat {
  const cacheKey = `${locale}:${timeZone}`;
  let formatter = zonedLongDateFormatterCache.get(cacheKey);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone,
    });
    zonedLongDateFormatterCache.set(cacheKey, formatter);
  }
  return formatter;
}

/** English keeps its ordinal day-before-month form; other UI languages use their own long date. */
function zonedEnglishDate(date: Date, timeZone: string): string {
  let formatter = zonedEnglishDateFormatterCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone,
    });
    zonedEnglishDateFormatterCache.set(timeZone, formatter);
  }
  const parts = formatter.formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((entry) => entry.type === type)?.value ?? "";
  const day = Number(part("day"));
  return `${day}${ordinalSuffix(day)} ${part("month")} ${part("year")}`;
}

export function formatChatTimestampTooltip(
  isoDate: string,
  timestampFormat: TimestampFormat,
  timeZone?: string,
  resolve: MessageResolver = mSource,
): string {
  const date = parseTimestampDate(isoDate);
  if (!date) return "";
  const time = formatTime(date, timestampFormat, timeZone);
  const locale = getLocale();
  if (locale !== DEFAULT_LOCALE) {
    const longDate = timeZone
      ? getZonedLongDateFormatter(locale, timeZone).format(date)
      : getLongDateFormatter(locale).format(wallClockAsUtc(date));
    return resolve(
      msg({ context: "message time, then its date" })`${{ time }}, ${{ date: longDate }}`,
    );
  }
  if (timeZone) return `${time}, ${zonedEnglishDate(date, timeZone)}`;
  const day = date.getDate();
  const month = monthNameFormatter.format(wallClockAsUtc(date));
  const year = date.getFullYear();
  return `${time}, ${day}${ordinalSuffix(day)} ${month} ${year}`;
}

export function formatFullTimestamp(
  isoDate: string,
  timestampFormat: TimestampFormat,
  timeZone?: string,
): string {
  return new Date(isoDate).toLocaleString(timestampLocale, {
    ...(timestampFormat === "locale" ? {} : { hour12: timestampFormat === "12-hour" }),
    ...(timeZone ? { timeZone } : {}),
  });
}

function isIanaTimeZone(value: string | undefined): value is string {
  if (!value) return false;
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export function formatShortTimestamp(
  isoDate: string,
  timestampFormat: TimestampFormat,
  timeZoneOrLocale?: string,
): string {
  const date = parseTimestampDate(isoDate);
  if (!date) return "";
  // Callers either pass a display time zone for an instant or a locale for a wall-clock time.
  if (isIanaTimeZone(timeZoneOrLocale)) {
    return formatTime(date, timestampFormat, timeZoneOrLocale);
  }
  return getTimestampFormatter(timestampFormat, false, "UTC", timeZoneOrLocale).format(
    wallClockAsUtc(date),
  );
}

const dateTimeFormatterCache = new Map<TimestampFormat, Intl.DateTimeFormat>();

export function formatDateTimeTimestamp(isoDate: string, timestampFormat: TimestampFormat): string {
  const date = parseTimestampDate(isoDate);
  if (!date) return "";
  let formatter = dateTimeFormatterCache.get(timestampFormat);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(timestampLocale, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "UTC",
      ...(timestampFormat === "locale" ? {} : { hour12: timestampFormat === "12-hour" }),
    });
    dateTimeFormatterCache.set(timestampFormat, formatter);
  }
  return formatter.format(wallClockAsUtc(date));
}

/** A wall-clock `H:MM` or `HH:MM` that names no date or zone, such as a daily schedule's time. */
export function formatTimeOfDay(timeOfDay: string, timestampFormat: TimestampFormat): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(timeOfDay);
  if (!match) return timeOfDay;
  // Default-zone formatters run in UTC, so the host zone cannot shift the wall time.
  return getTimestampFormatter(timestampFormat, false).format(
    Date.UTC(2000, 0, 1, Number(match[1]), Number(match[2])),
  );
}

const numericDateOptions: Intl.DateTimeFormatOptions = { month: "numeric", day: "numeric" };
const numericDateWithYearOptions: Intl.DateTimeFormatOptions = {
  ...numericDateOptions,
  year: "numeric",
};
const numericDateFormatter = new Intl.DateTimeFormat(timestampLocale, {
  ...numericDateOptions,
  timeZone: "UTC",
});
const numericDateWithYearFormatter = new Intl.DateTimeFormat(timestampLocale, {
  ...numericDateWithYearOptions,
  timeZone: "UTC",
});

interface CalendarDay {
  year: number;
  /** Days since the epoch, so differences are whole days across DST shifts. */
  index: number;
}

const zonedCalendarDayFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getZonedCalendarDayFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = zonedCalendarDayFormatterCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
    });
    zonedCalendarDayFormatterCache.set(timeZone, formatter);
  }
  return formatter;
}

function calendarDay(date: Date, timeZone: string | undefined): CalendarDay {
  if (!timeZone) {
    const year = date.getFullYear();
    return { year, index: Date.UTC(year, date.getMonth(), date.getDate()) / 86_400_000 };
  }
  const parts = getZonedCalendarDayFormatter(timeZone).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((entry) => entry.type === type)?.value);
  const year = part("year");
  return { year, index: Date.UTC(year, part("month") - 1, part("day")) / 86_400_000 };
}

const zonedNumericDateFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getZonedNumericDateFormatter(sameYear: boolean, timeZone: string): Intl.DateTimeFormat {
  const cacheKey = `${sameYear ? "numericDate" : "numericDateYear"}:${timeZone}`;
  let formatter = zonedNumericDateFormatterCache.get(cacheKey);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(timestampLocale, {
      ...(sameYear ? numericDateOptions : numericDateWithYearOptions),
      timeZone,
    });
    zonedNumericDateFormatterCache.set(cacheKey, formatter);
  }
  return formatter;
}

function formatNumericDate(date: Date, sameYear: boolean, timeZone: string | undefined): string {
  if (!timeZone) {
    return (sameYear ? numericDateFormatter : numericDateWithYearFormatter).format(
      wallClockAsUtc(date),
    );
  }
  return getZonedNumericDateFormatter(sameYear, timeZone).format(date);
}

export function formatDayAwareTimestamp(
  isoDate: string,
  timestampFormat: TimestampFormat,
  nowMs: number = Date.now(),
  timeZone?: string,
  resolve: MessageResolver = mSource,
): string {
  const date = parseTimestampDate(isoDate);
  if (!date) return "";
  const time = formatTime(date, timestampFormat, timeZone);

  const today = calendarDay(new Date(nowMs), timeZone);
  const messageDay = calendarDay(date, timeZone);
  const dayDiff = today.index - messageDay.index;

  if (dayDiff <= 0) return time;
  if (dayDiff === 1) return resolve(msg`yesterday at ${{ time }}`);
  return `${formatNumericDate(date, messageDay.year === today.year, timeZone)} ${time}`;
}

/** `timeZone` overrides the system's current zone. */
export function formatUpcomingTimestamp(
  isoDate: string,
  timestampFormat: TimestampFormat,
  nowMs: number = Date.now(),
  timeZone?: string,
  resolve: MessageResolver = mSource,
): string {
  const date = parseTimestampDate(isoDate);
  if (!date) return "";
  const time = formatTime(date, timestampFormat, timeZone);

  const today = calendarDay(new Date(nowMs), timeZone);
  const targetDay = calendarDay(date, timeZone);
  const dayDiff = targetDay.index - today.index;

  if (dayDiff < 0) {
    return formatDayAwareTimestamp(isoDate, timestampFormat, nowMs, timeZone, resolve);
  }
  if (dayDiff === 0) return time;
  if (dayDiff === 1) return resolve(msg`tomorrow at ${{ time }}`);
  return `${formatNumericDate(date, targetDay.year === today.year, timeZone)} ${time}`;
}

/** Calendar-day index of an ISO date in the given zone, for grouping rows that share a day. */
export function calendarDayIndex(isoDate: string, timeZone?: string): number | null {
  const date = parseTimestampDate(isoDate);
  if (!date) return null;
  return calendarDay(date, timeZone).index;
}

const dayHeaderOptions: Intl.DateTimeFormatOptions = {
  month: "short",
  day: "numeric",
  year: "numeric",
};
const dayHeaderFormatter = new Intl.DateTimeFormat(undefined, {
  ...dayHeaderOptions,
  timeZone: "UTC",
});
const zonedDayHeaderFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getZonedDayHeaderFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = zonedDayHeaderFormatterCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(undefined, { ...dayHeaderOptions, timeZone });
    zonedDayHeaderFormatterCache.set(timeZone, formatter);
  }
  return formatter;
}

/** A grouped day's short month-day-year header, in the zone the row times render in. */
export function formatDayHeader(isoDate: string, timeZone?: string): string {
  const date = parseTimestampDate(isoDate);
  if (!date) return "";
  return timeZone
    ? getZonedDayHeaderFormatter(timeZone).format(date)
    : dayHeaderFormatter.format(wallClockAsUtc(date));
}

/** Kept for fork callers; upstream moved the relative-time helpers to `@t3tools/client-runtime/relative-time`. */
export function formatRelativeTimeLabel(
  isoDate: string,
  nowMs: number = Date.now(),
  resolve: MessageResolver = mSource,
): string {
  const date = parseTimestampDate(isoDate);
  if (!date) return "";
  const elapsedMs = Math.max(0, nowMs - date.getTime());
  const seconds = Math.floor(elapsedMs / 1000);
  if (seconds < 60) return resolve(msg`just now`);
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return resolve(msg`${minutes}m ago`);
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return resolve(msg`${hours}h ago`);
  return resolve(msg`${Math.floor(hours / 24)}d ago`);
}
