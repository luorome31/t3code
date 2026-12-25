import { describe, expect, it } from "@effect/vitest";
import { parseCronExpression, parseRruleExpression } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import {
  isMissedScheduledRun,
  isSameSchedule,
  nextScheduledRunAt,
  normalizeScheduledTaskSchedule,
  rezonedFixedTimeSlot,
  scheduleValidationMessage,
} from "./Schedule.ts";

describe("scheduled task schedule calculation", () => {
  it("skips to the next matching fixed-time weekday", () => {
    const next = nextScheduledRunAt(
      { type: "fixed_time", timeOfDay: "09:00", weekdays: [1, 2, 3, 4, 5] },
      DateTime.makeZonedUnsafe(
        {
          year: 2026,
          month: 7,
          day: 3,
          hour: 10,
          minute: 0,
          second: 0,
          millisecond: 0,
        },
        { timeZone: "America/Los_Angeles", adjustForTimeZone: true },
      ),
    );
    const parts = next ? DateTime.toParts(next) : null;
    expect(parts?.weekDay).toBe(1);
    expect(parts?.hour).toBe(9);
    expect(parts?.minute).toBe(0);
  });

  it("does not lose a Saturday run when a clock change skips the starting wall hour", () => {
    const next = nextScheduledRunAt(
      { type: "fixed_time", timeOfDay: "09:00", weekdays: [6] },
      // Friday at 23:30. The following Saturday has no 23:30 because the clock jumps to Sunday.
      DateTime.makeZonedUnsafe("2026-03-28T01:30:00.000Z", { timeZone: "America/Nuuk" }),
    );
    expect(next ? DateTime.formatIso(next) : null).toBe("2026-03-28T11:00:00.000Z");
  });

  it.each([
    { from: "2026-11-01T05:00:00.000Z", expected: "2026-11-01T05:30:00.000Z" },
    { from: "2026-11-01T05:31:00.000Z", expected: "2026-11-08T06:30:00.000Z" },
    { from: "2026-11-01T06:00:00.000Z", expected: "2026-11-08T06:30:00.000Z" },
  ])("schedules a repeated fall-back time once from $from", ({ from, expected }) => {
    const next = nextScheduledRunAt(
      { type: "fixed_time", timeOfDay: "01:30", weekdays: [0] },
      DateTime.makeZonedUnsafe(from, { timeZone: "America/New_York" }),
    );
    expect(next ? DateTime.formatIso(next) : null).toBe(expected);
  });

  it("keeps an interval on the cadence of the slot that was due", () => {
    const hourly = { type: "interval", everyMs: 3_600_000 } as const;
    const dueAt = DateTime.makeUnsafe("2026-07-01T09:00:00.000Z");
    const at = (iso: string) =>
      DateTime.formatIso(
        nextScheduledRunAt(hourly, DateTime.makeUnsafe(iso), dueAt) ?? DateTime.makeUnsafe(0),
      );
    // A run that started late still leads to the next whole slot.
    expect(at("2026-07-01T09:00:02.000Z")).toBe("2026-07-01T10:00:00.000Z");
    // After a long delay, slots that already passed are skipped, not run back to back.
    expect(at("2026-07-01T11:30:00.000Z")).toBe("2026-07-01T12:00:00.000Z");
    // A slot still ahead, such as one saved by an edit during the run, is kept.
    expect(at("2026-07-01T08:59:00.000Z")).toBe("2026-07-01T09:00:00.000Z");
  });

  it.each([
    // The next Monday slot, saved in UTC+8, moves an hour later for UTC+7 instead of adding a run.
    { saved: "2026-12-13T23:30:00.000Z", zone: "Asia/Bangkok", moved: "2026-12-14T00:30:00.000Z" },
    { saved: "2026-12-14T00:30:00.000Z", zone: "Asia/Shanghai", moved: "2026-12-13T23:30:00.000Z" },
    // No Monday 07:30 is near a slot saved in UTC-8, so the saved slot stands.
    { saved: "2026-12-14T15:30:00.000Z", zone: "Asia/Tokyo", moved: null },
    { saved: "2026-12-13T23:30:00.000Z", zone: "Asia/Shanghai", moved: null },
  ])("moves a slot saved at $saved to the nearest one in $zone", ({ saved, zone, moved }) => {
    const slot = rezonedFixedTimeSlot(
      { type: "fixed_time", timeOfDay: "07:30", weekdays: [1] },
      DateTime.makeUnsafe(saved),
      DateTime.makeZonedUnsafe("2026-12-12T00:00:00.000Z", { timeZone: zone }),
    );
    expect(slot ? DateTime.formatIso(slot) : null).toBe(moved);
  });

  it("does not schedule a day again when the zone moves west after that day's run", () => {
    // Monday's 07:30 ran in UTC+8; at 06:45 Monday in UTC+7 the saved slot is Tuesday's.
    const slot = rezonedFixedTimeSlot(
      { type: "fixed_time", timeOfDay: "07:30" },
      DateTime.makeUnsafe("2026-12-14T23:30:00.000Z"),
      DateTime.makeZonedUnsafe("2026-12-13T23:45:00.000Z", { timeZone: "Asia/Bangkok" }),
    );
    expect(slot ? DateTime.formatIso(slot) : null).toBe("2026-12-15T00:30:00.000Z");
  });

  it("compares schedules structurally", () => {
    expect(
      isSameSchedule(
        { type: "once", runAt: "2026-11-01T03:00:00-05:00" },
        { type: "once", runAt: "2026-11-01T08:00:00.000Z" },
      ),
    ).toBe(true);
    expect(
      isSameSchedule({ type: "interval", everyMs: 60_000 }, { type: "interval", everyMs: 60_000 }),
    ).toBe(true);
    expect(
      isSameSchedule({ type: "interval", everyMs: 60_000 }, { type: "interval", everyMs: 30_000 }),
    ).toBe(true);
    expect(
      isSameSchedule({ type: "interval", everyMs: 60_000 }, { type: "interval", everyMs: 120_000 }),
    ).toBe(false);
    expect(
      isSameSchedule(
        { type: "fixed_time", timeOfDay: "09:00", weekdays: [1, 2] },
        { type: "fixed_time", timeOfDay: "09:00", weekdays: [1, 2] },
      ),
    ).toBe(true);
    expect(
      isSameSchedule(
        { type: "fixed_time", timeOfDay: "09:00", weekdays: [5, 1] },
        { type: "fixed_time", timeOfDay: "09:00", weekdays: [1, 5, 5] },
      ),
    ).toBe(true);
    expect(
      isSameSchedule(
        { type: "fixed_time", timeOfDay: "09:00" },
        { type: "fixed_time", timeOfDay: "09:00", weekdays: [0, 1, 2, 3, 4, 5, 6] },
      ),
    ).toBe(true);
    expect(
      isSameSchedule(
        { type: "fixed_time", timeOfDay: "09:00", weekdays: [] },
        { type: "fixed_time", timeOfDay: "09:00" },
      ),
    ).toBe(true);
    expect(
      isSameSchedule(
        { type: "fixed_time", timeOfDay: "09:00", weekdays: [1, 2] },
        { type: "fixed_time", timeOfDay: "09:00", weekdays: [1, 3] },
      ),
    ).toBe(false);
    expect(
      isSameSchedule(
        { type: "fixed_time", timeOfDay: "09:00" },
        { type: "fixed_time", timeOfDay: "09:30" },
      ),
    ).toBe(false);
    expect(
      isSameSchedule(
        { type: "interval", everyMs: 60_000 },
        { type: "fixed_time", timeOfDay: "09:00" },
      ),
    ).toBe(false);
  });
});

const zoned = (
  input: {
    readonly year: number;
    readonly month: number;
    readonly day: number;
    readonly hour?: number;
    readonly minute?: number;
    readonly second?: number;
  },
  timeZone: string,
) =>
  DateTime.makeZonedUnsafe(
    {
      year: input.year,
      month: input.month,
      day: input.day,
      hour: input.hour ?? 0,
      minute: input.minute ?? 0,
      second: input.second ?? 0,
      millisecond: 0,
    },
    { timeZone, adjustForTimeZone: true },
  );

const isoUtc = (value: DateTime.DateTime | null) =>
  value === null ? null : DateTime.formatIso(DateTime.toUtc(value));

describe("cron schedules", () => {
  it("validates field syntax, names, ranges, steps, and time zones", () => {
    expect(parseCronExpression("*/15 9-17 * * 1-5")?.normalized).toBe("*/15 9-17 * * 1-5");
    expect(parseCronExpression("0 9 * JAN-MAR MON-FRI")?.normalized).toBe("0 9 * JAN-MAR MON-FRI");
    expect(parseCronExpression("0 0 * * 7")?.daysOfWeek).toEqual([0]);
    expect(parseCronExpression("0 0 * * 0-7")?.daysOfWeek).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(parseCronExpression("5/10 * * * *")?.minutes).toEqual([5, 15, 25, 35, 45, 55]);
    for (const invalid of [
      "",
      "* * * *",
      "* * * * * *",
      "60 * * * *",
      "* 24 * * *",
      "* * 0 * *",
      "* * * 13 *",
      "* * * * 8",
      "*/0 * * * *",
      "1,,2 * * * *",
      "*,5 * * * *",
      "a * * * *",
    ]) {
      expect(parseCronExpression(invalid), invalid).toBeNull();
    }
    expect(
      normalizeScheduledTaskSchedule({ type: "cron", expression: "  0   9 * * MON-FRI  " }),
    ).toEqual({ type: "cron", expression: "0 9 * * MON-FRI" });
    expect(scheduleValidationMessage({ type: "cron", expression: "* * * * *" })).toBeNull();
    expect(
      scheduleValidationMessage({ type: "cron", expression: "* * * * *", timeZone: "Not/AZone" }),
    ).toContain("IANA");
    expect(scheduleValidationMessage({ type: "cron", expression: "0 0 31 2 *" })).toBe(
      "This schedule never runs.",
    );
  });

  it("computes the next run and honors month, year, and leap-day edges", () => {
    const friday = zoned({ year: 2026, month: 11, day: 6, hour: 9, minute: 7 }, "America/New_York");
    expect(
      isoUtc(
        nextScheduledRunAt(
          { type: "cron", expression: "*/15 9-17 * * 1-5", timeZone: "America/New_York" },
          friday,
        ),
      ),
    ).toBe("2026-11-06T14:15:00.000Z");
    const lateFriday = zoned(
      { year: 2026, month: 11, day: 6, hour: 17, minute: 30 },
      "America/New_York",
    );
    expect(
      isoUtc(
        nextScheduledRunAt(
          { type: "cron", expression: "0 9 * * 1-5", timeZone: "America/New_York" },
          lateFriday,
        ),
      ),
    ).toBe("2026-11-09T14:00:00.000Z");
    expect(
      isoUtc(
        nextScheduledRunAt(
          { type: "cron", expression: "0 0 29 2 *", timeZone: "UTC" },
          zoned({ year: 2026, month: 3, day: 1 }, "UTC"),
        ),
      ),
    ).toBe("2028-02-29T00:00:00.000Z");
    expect(
      isoUtc(
        nextScheduledRunAt(
          { type: "cron", expression: "0 0 31 * *", timeZone: "UTC" },
          zoned({ year: 2026, month: 4, day: 30 }, "UTC"),
        ),
      ),
    ).toBe("2026-05-31T00:00:00.000Z");
    expect(
      isoUtc(
        nextScheduledRunAt(
          { type: "cron", expression: "0 0 31 12 *", timeZone: "UTC" },
          zoned({ year: 2026, month: 12, day: 31, hour: 23 }, "UTC"),
        ),
      ),
    ).toBe("2027-12-31T00:00:00.000Z");
    // Default zone follows the zoned `from` value, like fixed_time.
    const la = zoned({ year: 2026, month: 7, day: 3, hour: 10 }, "America/Los_Angeles");
    expect(
      nextScheduledRunAt({ type: "cron", expression: "0 9 * * *" }, la)?.pipe((value) =>
        DateTime.toParts(value),
      ),
    ).toMatchObject({ hour: 9, minute: 0 });
  });

  it("uses standard OR matching when both day fields are restricted", () => {
    const base = zoned({ year: 2026, month: 7, day: 1, hour: 12 }, "UTC"); // Wednesday July 1
    // Both restricted: the 15th or any Monday; next Monday is July 6.
    expect(
      isoUtc(nextScheduledRunAt({ type: "cron", expression: "0 9 15 * 1", timeZone: "UTC" }, base)),
    ).toBe("2026-07-06T09:00:00.000Z");
    // A leading `*` on either day field requires both to match.
    expect(
      isoUtc(nextScheduledRunAt({ type: "cron", expression: "0 9 15 * *", timeZone: "UTC" }, base)),
    ).toBe("2026-07-15T09:00:00.000Z");
  });

  it("shifts a nonexistent spring-forward time forward and runs repeated fall-back time once", () => {
    const springFrom = DateTime.makeUnsafe("2026-03-08T05:00:00.000Z"); // 00:00 EST
    expect(
      isoUtc(
        nextScheduledRunAt(
          { type: "cron", expression: "30 2 * * *", timeZone: "America/New_York" },
          springFrom,
        ),
      ),
    ).toBe("2026-03-08T07:30:00.000Z"); // 03:30 EDT, after the gap
    const fallBefore = DateTime.makeUnsafe("2026-11-01T04:00:00.000Z"); // 00:00 EDT
    expect(
      isoUtc(
        nextScheduledRunAt(
          { type: "cron", expression: "30 1 * * *", timeZone: "America/New_York" },
          fallBefore,
        ),
      ),
    ).toBe("2026-11-01T05:30:00.000Z"); // 01:30 EDT, first occurrence
    const fallAfterFirst = DateTime.makeUnsafe("2026-11-01T05:31:00.000Z");
    expect(
      isoUtc(
        nextScheduledRunAt(
          { type: "cron", expression: "30 1 * * *", timeZone: "America/New_York" },
          fallAfterFirst,
        ),
      ),
    ).toBe("2026-11-02T06:30:00.000Z"); // next day, not the repeated hour
  });

  it("compares semantically equal cron schedules and time zones", () => {
    expect(
      isSameSchedule(
        { type: "cron", expression: "0 9 * * MON-FRI" },
        { type: "cron", expression: "00 09 * * 1-5" },
      ),
    ).toBe(true);
    expect(
      isSameSchedule(
        { type: "cron", expression: "0 9 * * *", timeZone: "UTC" },
        { type: "cron", expression: "0 9 * * *", timeZone: "America/New_York" },
      ),
    ).toBe(false);
    expect(
      isSameSchedule(
        { type: "cron", expression: "0 9 * * 1" },
        { type: "cron", expression: "0 9 * * 2" },
      ),
    ).toBe(false);
  });
});

describe("RRULE schedules", () => {
  it("validates the supported subset", () => {
    expect(parseRruleExpression("rrule:freq=weekly;byday=MO,WE;byhour=9")?.normalized).toBe(
      "RRULE:FREQ=WEEKLY;BYDAY=MO,WE;BYHOUR=9",
    );
    expect(parseRruleExpression("FREQ=MONTHLY;BYDAY=-1FR")?.byDay).toEqual([
      { weekday: 5, ordinal: -1 },
    ]);
    expect(
      parseRruleExpression("FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=-1,15;BYHOUR=9,17;BYMINUTE=30"),
    ).toMatchObject({ interval: 2, byMonthDay: [-1, 15], byHour: [9, 17], byMinute: [30] });
    for (const invalid of [
      "",
      "RRULE:",
      "FREQ=DAILY;COUNT=2",
      "FREQ=DAILY;UNTIL=20260101T000000Z",
      "FREQ=WEEKLY",
      "FREQ=WEEKLY;BYDAY=1MO",
      "FREQ=DAILY;BYDAY=1MO",
      "FREQ=YEARLY;BYDAY=1MO",
      "FREQ=YEARLY;BYMONTH=1;BYDAY=-1MO",
      "FREQ=DAILY;INTERVAL=0",
      "FREQ=DAILY;INTERVAL=1001",
      "FREQ=MINUTELY",
      "FREQ=DAILY;BYMONTHDAY=0",
      "FREQ=DAILY;BYMONTHDAY=32",
      "FREQ=DAILY;BYHOUR=24",
      "FREQ=DAILY;BYMINUTE=60",
      "FREQ=DAILY;WKST=XX",
      "FREQ=DAILY;FREQ=WEEKLY",
      "FREQ=DAILY;BYSETPOS=1",
    ]) {
      expect(parseRruleExpression(invalid), invalid).toBeNull();
    }
    expect(
      scheduleValidationMessage({
        type: "rrule",
        expression: "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30",
      }),
    ).toBe("This schedule never runs.");
    expect(
      scheduleValidationMessage({
        type: "rrule",
        expression: "FREQ=YEARLY;INTERVAL=200;BYMONTH=1;BYMONTHDAY=1",
      }),
    ).toBeNull();
  });

  it("computes next runs for weekly, monthly, ordinal weekday, yearly, and intervals", () => {
    const monday = zoned({ year: 2026, month: 11, day: 2, hour: 9 }, "UTC");
    expect(
      isoUtc(
        nextScheduledRunAt(
          { type: "rrule", expression: "FREQ=WEEKLY;BYDAY=MO,WE;BYHOUR=9", timeZone: "UTC" },
          monday,
        ),
      ),
    ).toBe("2026-11-04T09:00:00.000Z");
    expect(
      isoUtc(
        nextScheduledRunAt(
          { type: "rrule", expression: "FREQ=MONTHLY;BYDAY=-1FR;BYHOUR=17", timeZone: "UTC" },
          zoned({ year: 2026, month: 11, day: 1 }, "UTC"),
        ),
      ),
    ).toBe("2026-11-27T17:00:00.000Z");
    expect(
      isoUtc(
        nextScheduledRunAt(
          {
            type: "rrule",
            expression: "FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=15;BYHOUR=8",
            timeZone: "UTC",
          },
          zoned({ year: 2026, month: 1, day: 16 }, "UTC"),
        ),
      ),
    ).toBe("2026-03-15T08:00:00.000Z");
    expect(
      isoUtc(
        nextScheduledRunAt(
          {
            type: "rrule",
            expression: "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29",
            timeZone: "UTC",
          },
          zoned({ year: 2026, month: 3, day: 1 }, "UTC"),
        ),
      ),
    ).toBe("2028-02-29T00:00:00.000Z");
    expect(
      isoUtc(
        nextScheduledRunAt(
          { type: "rrule", expression: "FREQ=YEARLY;BYDAY=MO;BYHOUR=9", timeZone: "UTC" },
          zoned({ year: 2026, month: 2, day: 1, hour: 10 }, "UTC"),
        ),
      ),
    ).toBe("2026-02-02T09:00:00.000Z");
    expect(
      isoUtc(
        nextScheduledRunAt(
          { type: "rrule", expression: "FREQ=YEARLY;BYMONTHDAY=15;BYHOUR=9", timeZone: "UTC" },
          zoned({ year: 2026, month: 1, day: 16 }, "UTC"),
        ),
      ),
    ).toBe("2026-02-15T09:00:00.000Z");
    expect(
      isoUtc(
        nextScheduledRunAt(
          { type: "rrule", expression: "FREQ=YEARLY;BYHOUR=9", timeZone: "UTC" },
          zoned({ year: 2026, month: 2, day: 1 }, "UTC"),
        ),
      ),
    ).toBe("2027-01-01T09:00:00.000Z");
    const daily = nextScheduledRunAt(
      { type: "rrule", expression: "FREQ=DAILY;INTERVAL=2;BYHOUR=10", timeZone: "UTC" },
      zoned({ year: 2026, month: 11, day: 2, hour: 11 }, "UTC"),
    );
    const following = nextScheduledRunAt(
      { type: "rrule", expression: "FREQ=DAILY;INTERVAL=2;BYHOUR=10", timeZone: "UTC" },
      daily!,
    );
    expect(DateTime.toEpochMillis(following!) - DateTime.toEpochMillis(daily!)).toBe(
      2 * 86_400_000,
    );
  });

  it("handles DST and repeated times like cron", () => {
    const springFrom = DateTime.makeUnsafe("2026-03-08T05:00:00.000Z");
    expect(
      isoUtc(
        nextScheduledRunAt(
          {
            type: "rrule",
            expression: "FREQ=DAILY;BYHOUR=2;BYMINUTE=30",
            timeZone: "America/New_York",
          },
          springFrom,
        ),
      ),
    ).toBe("2026-03-08T07:30:00.000Z");
    const fallBefore = DateTime.makeUnsafe("2026-11-01T04:00:00.000Z");
    const first = nextScheduledRunAt(
      {
        type: "rrule",
        expression: "FREQ=DAILY;BYHOUR=1;BYMINUTE=30",
        timeZone: "America/New_York",
      },
      fallBefore,
    );
    expect(isoUtc(first)).toBe("2026-11-01T05:30:00.000Z");
    expect(
      isoUtc(
        nextScheduledRunAt(
          {
            type: "rrule",
            expression: "FREQ=DAILY;BYHOUR=1;BYMINUTE=30",
            timeZone: "America/New_York",
          },
          DateTime.add(first!, { minutes: 1 }),
        ),
      ),
    ).toBe("2026-11-02T06:30:00.000Z");
  });

  it("compares semantically equal RRULE schedules", () => {
    expect(
      isSameSchedule(
        { type: "rrule", expression: "RRULE:FREQ=WEEKLY;BYDAY=MO,WE;BYHOUR=9" },
        { type: "rrule", expression: "freq=weekly;byday=MO,WE;byhour=09" },
      ),
    ).toBe(true);
    expect(
      isSameSchedule(
        { type: "rrule", expression: "FREQ=DAILY;BYHOUR=9" },
        { type: "rrule", expression: "FREQ=DAILY;BYHOUR=10" },
      ),
    ).toBe(false);
  });
});

describe("calendar missed-run semantics", () => {
  it("treats calendar schedules late by more than the grace window as missed", () => {
    const due = DateTime.makeUnsafe("2026-11-02T09:00:00.000Z");
    const exactDefault = DateTime.makeUnsafe("2026-11-02T09:10:00.000Z");
    const within = DateTime.makeUnsafe("2026-11-02T09:05:00.000Z");
    const late = DateTime.makeUnsafe("2026-11-02T09:11:00.000Z");
    const cron = { type: "cron" as const, expression: "0 9 * * *", timeZone: "UTC" };
    const rrule = { type: "rrule" as const, expression: "FREQ=DAILY;BYHOUR=9", timeZone: "UTC" };
    const fixed = { type: "fixed_time" as const, timeOfDay: "09:00" };
    expect(isMissedScheduledRun(cron, due, within)).toBe(false);
    expect(isMissedScheduledRun(cron, due, exactDefault)).toBe(false);
    expect(isMissedScheduledRun(cron, due, late)).toBe(true);
    expect(isMissedScheduledRun(rrule, due, late)).toBe(true);
    expect(isMissedScheduledRun(fixed, due, late)).toBe(true);
    expect(isMissedScheduledRun({ type: "interval", everyMs: 60_000 }, due, late)).toBe(false);
  });

  it("honors per-task missedRunGraceMinutes including custom short/long windows and DST instants", () => {
    const due = DateTime.makeUnsafe("2026-11-02T09:00:00.000Z");
    const fiveMinLate = DateTime.makeUnsafe("2026-11-02T09:05:00.000Z");
    const thirtyMinLate = DateTime.makeUnsafe("2026-11-02T09:30:00.000Z");
    const sixtyOneMinLate = DateTime.makeUnsafe("2026-11-02T10:01:00.000Z");
    const cron = { type: "cron" as const, expression: "0 9 * * *", timeZone: "UTC" };
    const rrule = {
      type: "rrule" as const,
      expression: "FREQ=DAILY;BYHOUR=1;BYMINUTE=30",
      timeZone: "America/New_York",
    };

    expect(isMissedScheduledRun(cron, due, fiveMinLate, 2)).toBe(true);
    expect(isMissedScheduledRun(cron, due, fiveMinLate, 5)).toBe(false);
    expect(isMissedScheduledRun(cron, due, thirtyMinLate, 60)).toBe(false);
    expect(isMissedScheduledRun(cron, due, sixtyOneMinLate, 60)).toBe(true);
    expect(
      isMissedScheduledRun({ type: "interval", everyMs: 60_000 }, due, sixtyOneMinLate, 1),
    ).toBe(false);

    // Fall-back day in America/New_York: 01:30 EDT is 05:30Z; 01:45 EST is 06:45Z (75 real minutes later).
    const fallDue = DateTime.makeUnsafe("2026-11-01T05:30:00.000Z");
    const fallNow = DateTime.makeUnsafe("2026-11-01T06:45:00.000Z");
    expect(isMissedScheduledRun(rrule, fallDue, fallNow, 60)).toBe(true);
    expect(isMissedScheduledRun(rrule, fallDue, fallNow, 90)).toBe(false);
  });
});
