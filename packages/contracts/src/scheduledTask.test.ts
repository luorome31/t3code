import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";

import {
  MIN_SCHEDULED_TASK_INTERVAL_MS,
  SCHEDULED_TASK_DEFAULT_MISSED_RUN_GRACE_MINUTES,
  SCHEDULED_TASK_MAX_MISSED_RUN_GRACE_MINUTES,
  SCHEDULED_TASK_MIN_MISSED_RUN_GRACE_MINUTES,
  ScheduledTask,
  ScheduledTaskListInput,
  ScheduledTaskPrecheckInput,
  ScheduledTaskRunNowInput,
  ScheduledTaskSchedule,
  ScheduledTaskUpsertInput,
  ScheduledTaskUpsertSchedule,
  isCalendarScheduledTaskScheduleType,
} from "./scheduledTask.ts";

const decodeSchedule = Schema.decodeUnknownSync(ScheduledTaskSchedule);
const decodeUpsertSchedule = Schema.decodeUnknownSync(ScheduledTaskUpsertSchedule);
const decodeListInput = Schema.decodeUnknownSync(ScheduledTaskListInput);
const decodeTask = Schema.decodeUnknownSync(ScheduledTask);
const decodeUpsertInput = Schema.decodeUnknownSync(ScheduledTaskUpsertInput);
const decodePrecheckInput = Schema.decodeUnknownSync(ScheduledTaskPrecheckInput);
const decodeRunNowInput = Schema.decodeUnknownSync(ScheduledTaskRunNowInput);

describe("ScheduledTaskSchedule", () => {
  it("keeps legacy sub-minute persisted schedules readable", () => {
    expect(
      decodeSchedule({
        type: "interval",
        everyMs: MIN_SCHEDULED_TASK_INTERVAL_MS - 1,
      }),
    ).toEqual({
      type: "interval",
      everyMs: MIN_SCHEDULED_TASK_INTERVAL_MS - 1,
    });
  });

  it("accepts a one-time run only with an offset", () => {
    for (const runAt of ["2026-11-03T09:00Z", "2026-11-03T09:00:00.000-08:00"]) {
      expect(decodeUpsertSchedule({ type: "once", runAt })).toEqual({ type: "once", runAt });
    }
    for (const runAt of [
      "2026-11-03T09:00",
      "2026-13-03T09:00Z",
      "2026-02-30T09:00Z",
      "9999-12-31T23:30-01:00",
      "0000-01-01T00:00+00:01",
      "tomorrow",
    ]) {
      expect(() => decodeUpsertSchedule({ type: "once", runAt })).toThrow();
    }
  });
});

it.each(["literal", " ", "\t\n", "{{body.bad", "{{unknown.field}}"])(
  "rejects invalid dedupe template %s",
  (replayKey) => {
    expect(() => decodeUpsertSchedule({ type: "webhook", dedupe: { replayKey } })).toThrow();
    expect(() =>
      decodeUpsertSchedule({ type: "webhook", dedupe: { coalesceKey: replayKey } }),
    ).toThrow();
  },
);
describe("webhook filters", () => {
  const accepts = (filters: unknown) => {
    try {
      decodeUpsertSchedule({ type: "webhook", filters });
      return true;
    } catch {
      return false;
    }
  };

  it("rejects empty or unknown paths, unknown ops, and values that do not fit the op", () => {
    expect(accepts([{ path: "", op: "exists" }])).toBe(false);
    expect(accepts([{ path: "  ", op: "exists" }])).toBe(false);
    expect(accepts([{ path: "request", op: "exists" }])).toBe(false);
    expect(accepts([{ path: "header.x-github-event", op: "exists" }])).toBe(false);
    expect(accepts([{ path: "body.action", op: "in", value: "opened" }])).toBe(false);
    expect(accepts([{ path: "body.action", op: "in", value: [] }])).toBe(false);
    for (const value of ["", " opened", "opened ", "a,b"]) {
      expect(accepts([{ path: "body.action", op: "in", value: [value] }])).toBe(false);
    }
    expect(accepts([{ path: "body.label.name", op: "in", value: ["needs review"] }])).toBe(true);
    expect(accepts([{ path: "body.action", op: "equals" }])).toBe(false);
    expect(accepts([{ path: "body.action", op: "matches", value: "^opened$" }])).toBe(false);
  });
});

describe("cron and RRULE schedules", () => {
  it("accepts valid expressions with optional IANA time zones", () => {
    expect(
      decodeUpsertSchedule({
        type: "cron",
        expression: "*/15 9-17 * * MON-FRI",
        timeZone: "America/New_York",
      }),
    ).toEqual({
      type: "cron",
      expression: "*/15 9-17 * * MON-FRI",
      timeZone: "America/New_York",
    });
    expect(
      decodeUpsertSchedule({
        type: "rrule",
        expression: "RRULE:FREQ=WEEKLY;BYDAY=MO,WE;BYHOUR=9;BYMINUTE=30",
        timeZone: "UTC",
      }),
    ).toMatchObject({ type: "rrule", timeZone: "UTC" });
  });

  it("rejects malformed expressions and invalid time zones", () => {
    for (const schedule of [
      { type: "cron", expression: "* * * *" },
      { type: "cron", expression: "61 * * * *" },
      { type: "cron", expression: "* * * * *", timeZone: "Not/AZone" },
      { type: "cron", expression: "* * * * *", timeZone: "+02:00" },
      { type: "rrule", expression: "FREQ=WEEKLY" },
      { type: "rrule", expression: "FREQ=DAILY;COUNT=2" },
      { type: "rrule", expression: "FREQ=DAILY;BYHOUR=24" },
      { type: "rrule", expression: "FREQ=DAILY", timeZone: "Not/AZone" },
    ]) {
      expect(() => decodeUpsertSchedule(schedule), JSON.stringify(schedule)).toThrow();
    }
  });
});

describe("precheck configuration", () => {
  it("accepts a command with optional bounded timeout and output size", () => {
    expect(decodePrecheckInput({ command: "npm test" })).toEqual({ command: "npm test" });
    expect(
      decodePrecheckInput({
        command: "npm test",
        timeoutMs: 300_000,
        maxOutputBytes: 65_536,
      }),
    ).toEqual({ command: "npm test", timeoutMs: 300_000, maxOutputBytes: 65_536 });
    for (const precheck of [
      { command: "" },
      { command: "npm test", timeoutMs: 1 },
      { command: "npm test", timeoutMs: 300_001 },
      { command: "npm test", maxOutputBytes: 10 },
      { command: "npm test", maxOutputBytes: 65_537 },
    ]) {
      expect(() => decodePrecheckInput(precheck), JSON.stringify(precheck)).toThrow();
    }
  });
});

describe("scheduled task compatibility", () => {
  const legacyTask = {
    id: "task-old",
    title: "Old task",
    prompt: "Run it",
    enabled: true,
    schedule: { type: "fixed_time", timeOfDay: "09:00", weekdays: [1, 2, 3, 4, 5] },
    projectId: "project-1",
    botId: null,
    threadId: null,
    workspaceStrategy: { type: "root" },
    modelSelection: { instanceId: "codex", model: "gpt-5" },
    runtimeMode: "full-access",
    interactionMode: "default",
    createdBy: "user",
    creationSource: "web",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    nextRunAt: null,
    lastRunAt: null,
    lastRunStatus: "never",
    lastRunError: null,
    runCount: 0,
  };

  it("decodes old persisted task records without new fields", () => {
    expect(decodeTask(legacyTask)).toEqual({ ...legacyTask, sendMode: "queue" });
    expect(decodeTask({ ...legacyTask, lastRunStatus: "skipped" }).lastRunStatus).toBe("skipped");
  });

  it("keeps old clients able to send an empty list input", () => {
    expect(decodeListInput({})).toEqual({});
    expect(decodeListInput({ capabilities: ["cron", "rrule", "precheck"] })).toEqual({
      capabilities: ["cron", "rrule", "precheck"],
    });
    expect(decodeListInput({ capabilities: ["groups"] })).toEqual({ capabilities: ["groups"] });
  });

  it("keeps precheck optional on upsert so old clients can re-save tasks", () => {
    const decoded = decodeUpsertInput({
      title: "Old client save",
      prompt: "Run it",
      enabled: true,
      schedule: { type: "interval", everyMs: 60_000 },
    });
    expect(decoded.precheck).toBeUndefined();
    const configured = decodeUpsertInput({
      title: "New save",
      prompt: "Run it",
      enabled: true,
      schedule: { type: "cron", expression: "0 9 * * 1-5", timeZone: "UTC" },
      precheck: { command: "npm test", timeoutMs: 5_000 },
    });
    expect(configured.precheck).toEqual({ command: "npm test", timeoutMs: 5_000 });
    const cleared = decodeUpsertInput({
      title: "Clear precheck",
      prompt: "Run it",
      enabled: true,
      schedule: { type: "interval", everyMs: 60_000 },
      precheck: null,
    });
    expect(cleared.precheck).toBeNull();
  });

  it("supports optional missedRunGraceMinutes with bounds, legacy preservation, and explicit clear", () => {
    expect(SCHEDULED_TASK_DEFAULT_MISSED_RUN_GRACE_MINUTES).toBe(10);
    expect(isCalendarScheduledTaskScheduleType("fixed_time")).toBe(true);
    expect(isCalendarScheduledTaskScheduleType("cron")).toBe(true);
    expect(isCalendarScheduledTaskScheduleType("rrule")).toBe(true);
    expect(isCalendarScheduledTaskScheduleType("interval")).toBe(false);
    expect(isCalendarScheduledTaskScheduleType("once")).toBe(false);
    expect(isCalendarScheduledTaskScheduleType("webhook")).toBe(false);

    expect(decodeTask(legacyTask).missedRunGraceMinutes).toBeUndefined();
    expect(decodeTask({ ...legacyTask, missedRunGraceMinutes: 45 }).missedRunGraceMinutes).toBe(45);

    const omitted = decodeUpsertInput({
      title: "Old client save",
      prompt: "Run it",
      enabled: true,
      schedule: { type: "fixed_time", timeOfDay: "09:00" },
    });
    expect(omitted.missedRunGraceMinutes).toBeUndefined();

    const setMin = decodeUpsertInput({
      title: "Tight grace",
      prompt: "Run it",
      enabled: true,
      schedule: { type: "cron", expression: "0 9 * * *", timeZone: "UTC" },
      missedRunGraceMinutes: SCHEDULED_TASK_MIN_MISSED_RUN_GRACE_MINUTES,
    });
    expect(setMin.missedRunGraceMinutes).toBe(SCHEDULED_TASK_MIN_MISSED_RUN_GRACE_MINUTES);

    const setMax = decodeUpsertInput({
      title: "Long grace",
      prompt: "Run it",
      enabled: true,
      schedule: { type: "rrule", expression: "FREQ=DAILY;BYHOUR=9", timeZone: "UTC" },
      missedRunGraceMinutes: SCHEDULED_TASK_MAX_MISSED_RUN_GRACE_MINUTES,
    });
    expect(setMax.missedRunGraceMinutes).toBe(SCHEDULED_TASK_MAX_MISSED_RUN_GRACE_MINUTES);

    const cleared = decodeUpsertInput({
      title: "Clear grace",
      prompt: "Run it",
      enabled: true,
      schedule: { type: "fixed_time", timeOfDay: "09:00" },
      missedRunGraceMinutes: null,
    });
    expect(cleared.missedRunGraceMinutes).toBeNull();

    for (const invalid of [0, -5, 1.5, SCHEDULED_TASK_MAX_MISSED_RUN_GRACE_MINUTES + 1, "10"]) {
      expect(
        () =>
          decodeUpsertInput({
            title: "Invalid grace",
            prompt: "Run it",
            enabled: true,
            schedule: { type: "fixed_time", timeOfDay: "09:00" },
            missedRunGraceMinutes: invalid,
          }),
        JSON.stringify(invalid),
      ).toThrow();
    }
  });

  it("accepts optional skipPrecheck on manual run-now inputs", () => {
    expect(decodeRunNowInput({ id: "task-1" })).toEqual({ id: "task-1" });
    expect(decodeRunNowInput({ id: "task-1", skipPrecheck: false })).toEqual({
      id: "task-1",
      skipPrecheck: false,
    });
    expect(decodeRunNowInput({ id: "task-1", skipPrecheck: true })).toEqual({
      id: "task-1",
      skipPrecheck: true,
    });
    expect(() => decodeRunNowInput({ id: "task-1", skipPrecheck: "yes" })).toThrow();
  });
});
