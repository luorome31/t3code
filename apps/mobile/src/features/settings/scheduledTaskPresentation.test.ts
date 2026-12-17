import { describe, expect, it } from "vite-plus/test";

import type { ScheduledTask } from "@t3tools/contracts";

import {
  formatNextScheduledTaskRun,
  precheckConfigSummary,
  precheckResultLabel,
  scheduledTaskScheduleLabel,
} from "./scheduledTaskPresentation";

// Node re-resolves the default zone when TZ is assigned, so a test can pin the device zone.
function useTimeZone(timeZone: string): Disposable {
  const previous = process.env.TZ;
  process.env.TZ = timeZone;
  return {
    [Symbol.dispose]: () => {
      if (previous === undefined) delete process.env.TZ;
      else process.env.TZ = previous;
    },
  };
}

describe("formatNextScheduledTaskRun", () => {
  it("names the rounded unit for a run later today", () => {
    const now = new Date(2026, 10, 3, 10, 0, 0).getTime();
    const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
    expect(formatNextScheduledTaskRun(at(59), now)).toBe("Next run in 59 minutes");
    expect(formatNextScheduledTaskRun(at(59.5), now)).toBe("Next run in 1 hour");
    expect(formatNextScheduledTaskRun(at(150), now)).toBe("Next run in 3 hours");
  });

  it("picks tomorrow from the chosen zone's calendar, not the device's", () => {
    // 23:30 UTC on November 3 is already November 4 in Tokyo but still November 3 in New York.
    const now = Date.parse("2026-11-03T23:30:00.000Z");
    const next = "2026-11-04T20:00:00.000Z";
    const timeIn = (zone: string) =>
      new Date(next).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", timeZone: zone });
    expect(formatNextScheduledTaskRun(next, now, undefined, "Asia/Tokyo")).toBe(
      `Next run tomorrow at ${timeIn("Asia/Tokyo")}`,
    );
    expect(formatNextScheduledTaskRun(next, now, undefined, "America/New_York")).toBe(
      `Next run tomorrow at ${timeIn("America/New_York")}`,
    );
  });

  it("names the weekday in the chosen zone across a DST change", () => {
    // America/New_York left DST on 2026-11-01: the run lands on Monday, November 2 at 1:30 AM EST.
    const now = Date.parse("2026-10-30T12:00:00.000Z");
    const next = "2026-11-02T06:30:00.000Z";
    const time = new Date(next).toLocaleTimeString([], {
      hour: "numeric",
      minute: "2-digit",
      timeZone: "America/New_York",
    });
    expect(formatNextScheduledTaskRun(next, now, undefined, "America/New_York")).toBe(
      `Next run next Monday at ${time}`,
    );
  });

  it("adds the year from the chosen zone's calendar, not the device's", () => {
    // Tokyo is already in 2027 for both instants, so comparing years there hides the year;
    // the chosen zone is still in 2026 at "now" and needs the 2027 in the next run's date.
    using _deviceZone = useTimeZone("Asia/Tokyo");
    const now = Date.parse("2026-12-31T20:00:00.000Z");
    const next = new Date("2027-01-09T03:00:00.000Z");
    expect(formatNextScheduledTaskRun(next.toISOString(), now, undefined, "America/New_York")).toBe(
      `Next run ${next.toLocaleDateString([], {
        month: "short",
        day: "numeric",
        year: "numeric",
        timeZone: "America/New_York",
      })} at ${next.toLocaleTimeString([], {
        hour: "numeric",
        minute: "2-digit",
        timeZone: "America/New_York",
      })}`,
    );
  });

  it("keeps the device zone's calendar without an override", () => {
    const now = new Date(2026, 10, 3, 10, 0, 0).getTime();
    const next = new Date(2026, 10, 12, 9, 30);
    expect(formatNextScheduledTaskRun(next.toISOString(), now)).toBe(
      `Next run ${next.toLocaleDateString([], { month: "short", day: "numeric" })} at ${next.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`,
    );
  });
});

describe("precheck presentation", () => {
  it("summarizes precheck configuration and run results", () => {
    expect(
      precheckConfigSummary({ command: "test -f ready", timeoutMs: 5000, maxOutputBytes: 4096 }),
    ).toBe("Precheck: test -f ready · timeout 5000 ms · max output 4096 bytes");
    expect(precheckResultLabel({ status: "succeeded", exitCode: 0 })).toBe("Precheck passed");
    expect(precheckResultLabel({ status: "skipped", exitCode: 3 })).toBe(
      "Precheck skipped (exit 3)",
    );
    expect(precheckResultLabel({ status: "skipped", exitCode: null })).toBe("Precheck skipped");
    expect(precheckResultLabel({ status: "failed", exitCode: 1 })).toBe("Precheck failed");
  });
});

describe("scheduledTaskScheduleLabel", () => {
  const task = (
    schedule: ScheduledTask["schedule"],
    nextRunAt: string | null = null,
  ): Pick<ScheduledTask, "schedule" | "nextRunAt"> => ({ schedule, nextRunAt });

  it("formats cron and RRULE schedules with their time zone", () => {
    expect(
      scheduledTaskScheduleLabel(
        task(
          { type: "cron", expression: "0 9 * * 1-5", timeZone: "America/New_York" },
          "2026-11-02T14:00:00.000Z",
        ),
        undefined,
        undefined,
        "en-US",
      ),
    ).toBe("Cron 0 9 * * 1-5 EST");
    expect(
      scheduledTaskScheduleLabel(
        task({ type: "rrule", expression: "FREQ=WEEKLY;BYDAY=MO;BYHOUR=9" }),
        "UTC",
      ),
    ).toBe("RRULE FREQ=WEEKLY;BYDAY=MO;BYHOUR=9 UTC");
  });

  it("formats interval, once, and fixed-time schedules", () => {
    expect(scheduledTaskScheduleLabel(task({ type: "interval", everyMs: 3_600_000 }), "UTC")).toBe(
      "Every hour",
    );
    const time = new Date(2024, 0, 1, 9, 30, 0, 0);
    expect(
      scheduledTaskScheduleLabel(
        task({ type: "fixed_time", timeOfDay: "09:30", weekdays: [1, 2, 3, 4, 5] }),
        "UTC",
      ),
    ).toBe(
      `Weekdays at ${time.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} UTC`,
    );
    const once = scheduledTaskScheduleLabel(
      task({ type: "once", runAt: "2026-01-02T15:04:00.000Z" }),
      undefined,
    );
    expect(once).toContain("Once,");
  });
});
