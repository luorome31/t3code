import { describe, expect, it } from "vite-plus/test";
import {
  BotGroupId,
  BotGroupRoomId,
  BotId,
  ProjectId,
  ScheduledTaskId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import {
  changeDraftProject,
  createDraft,
  editDraft,
  DEFAULT_SCHEDULE,
  hasScheduledTaskDraftChanges,
  parseCronDraft,
  parseRruleDraft,
  precheckDraftIssue,
  precheckDraftIssues,
  precheckFromDraft,
  precheckInputPatch,
  scheduleDraftForTask,
  scheduleFromDraft,
} from "./scheduledTaskDraft";

describe("scheduleDraftForTask", () => {
  it("keeps a webhook signature on save without sending a secret", () => {
    const signature = {
      header: "x-hub-signature-256",
      encoding: "hex" as const,
      prefix: "sha256=",
    };
    const saved = scheduleFromDraft(
      scheduleDraftForTask({ schedule: { type: "webhook", signature } }),
    );
    expect(saved).toEqual({ type: "webhook", signature, maxDeliveryAgeMinutes: null });
    expect(saved?.type === "webhook" && saved.signature && "secret" in saved.signature).toBe(false);
  });

  it("sends dedupe settings only when the form changes them", () => {
    const dedupe = {
      replayKey: "{{headers.delivery-id}}",
      coalesceKey: "{{body.id}}",
      coalesceWindowSeconds: 120,
    };
    const draft = scheduleDraftForTask({ schedule: { type: "webhook", signature: null, dedupe } });
    expect(scheduleFromDraft(draft)).toStrictEqual({
      type: "webhook",
      signature: null,
      maxDeliveryAgeMinutes: null,
    });
    expect(scheduleFromDraft({ ...draft, replayKey: "{{body.delivery_id}}" })).toMatchObject({
      dedupe: { ...dedupe, replayKey: "{{body.delivery_id}}" },
    });
    expect(
      scheduleFromDraft({ ...draft, replayKey: "", coalesceKey: "", coalesceWindowSeconds: "" }),
    ).toStrictEqual({ type: "webhook", signature: null, maxDeliveryAgeMinutes: null, dedupe: {} });
  });

  it("round-trips webhook filters and refuses an invalid one", () => {
    const filters = [
      { path: "headers.x-github-event", op: "equals", value: "pull_request" },
      { path: "body.label.name", op: "in", value: ["needs review", "agent:fix"] },
    ] as const;
    const draft = scheduleDraftForTask({ schedule: { type: "webhook", signature: null, filters } });
    // Untouched rows are left out, so the server keeps whatever is stored now.
    expect(scheduleFromDraft(draft)).not.toHaveProperty("filters");
    expect(scheduleFromDraft({ ...draft, filters: [] })).toMatchObject({ filters: [] });
    expect(scheduleFromDraft({ ...draft, filters: draft.filters.slice(1) })).toMatchObject({
      filters: filters.slice(1),
    });
    expect(
      scheduleFromDraft({ ...draft, filters: [{ id: "f1", path: "", op: "exists", value: "" }] }),
    ).toBeNull();
  });

  it("keeps untouched legacy filter paths when editing other fields, but rejects submitting them", () => {
    const draft = scheduleDraftForTask({
      schedule: {
        type: "webhook",
        signature: null,
        filters: [{ path: "body.action.", op: "exists" }],
      },
    });
    expect(scheduleFromDraft(draft)).not.toHaveProperty("filters");
    expect(scheduleFromDraft(draft, true)).toBeNull();
    expect(
      scheduleFromDraft({
        ...draft,
        filters: [...draft.filters, { id: "f2", path: "body.repo", op: "exists", value: "" }],
      }),
    ).toBeNull();
    expect(scheduleFromDraft({ ...draft, filters: [] })).toMatchObject({ filters: [] });
  });
});

describe("scheduleFromDraft", () => {
  it("rejects an empty day selection rather than silently scheduling every day", () => {
    expect(scheduleFromDraft({ ...DEFAULT_SCHEDULE, weekdays: [] })).toBeNull();
  });

  it.each([
    ["1.5", 90_000],
    ["2,5", 150_000],
  ])("preserves a valid %s minute interval when saving", (intervalMinutes, everyMs) => {
    expect(scheduleFromDraft({ ...DEFAULT_SCHEDULE, mode: "interval", intervalMinutes })).toEqual({
      type: "interval",
      everyMs,
    });
  });

  it.each(["0,5", ""])("rejects invalid interval minutes: %s", (intervalMinutes) => {
    expect(
      scheduleFromDraft({ ...DEFAULT_SCHEDULE, mode: "interval", intervalMinutes }),
    ).toBeNull();
  });
});

it("rejects dedupe keys without valid request placeholders", () => {
  expect(
    scheduleFromDraft({ ...DEFAULT_SCHEDULE, mode: "webhook", replayKey: "literal" }),
  ).toBeNull();
  expect(
    scheduleFromDraft({ ...DEFAULT_SCHEDULE, mode: "webhook", coalesceKey: "{{body.bad" }),
  ).toBeNull();
});

describe("cron and rrule schedule drafts", () => {
  it("round-trips cron and rrule schedules with and without a time zone", () => {
    const cronDraft = scheduleDraftForTask({
      schedule: { type: "cron", expression: "0 9 * * 1-5", timeZone: "America/New_York" },
    });
    expect(cronDraft.mode).toBe("cron");
    expect(cronDraft.cronExpression).toBe("0 9 * * 1-5");
    expect(cronDraft.timeZone).toBe("America/New_York");
    expect(scheduleFromDraft(cronDraft)).toEqual({
      type: "cron",
      expression: "0 9 * * 1-5",
      timeZone: "America/New_York",
    });
    expect(
      scheduleFromDraft({
        ...cronDraft,
        cronExpression: " 0 9 * * 1-5 \n",
        timeZone: " Europe/Berlin ",
      }),
    ).toEqual({ type: "cron", expression: "0 9 * * 1-5", timeZone: "Europe/Berlin" });
    expect(parseCronDraft({ cronExpression: "0 9 * * 1-5", timeZone: "" })).toEqual({
      type: "cron",
      expression: "0 9 * * 1-5",
    });

    const rruleDraft = scheduleDraftForTask({
      schedule: { type: "rrule", expression: "FREQ=DAILY;BYHOUR=9" },
    });
    expect(rruleDraft.mode).toBe("rrule");
    expect(rruleDraft.rruleExpression).toBe("FREQ=DAILY;BYHOUR=9");
    expect(rruleDraft.timeZone).toBe("");
    expect(scheduleFromDraft(rruleDraft)).toEqual({
      type: "rrule",
      expression: "FREQ=DAILY;BYHOUR=9",
    });
    expect(
      parseRruleDraft({
        rruleExpression: "FREQ=WEEKLY;BYDAY=MO,WE;BYHOUR=9",
        timeZone: "Europe/Berlin",
      }),
    ).toEqual({
      type: "rrule",
      expression: "FREQ=WEEKLY;BYDAY=MO,WE;BYHOUR=9",
      timeZone: "Europe/Berlin",
    });
  });

  it("rejects invalid expressions and time zones", () => {
    expect(
      scheduleFromDraft({ ...DEFAULT_SCHEDULE, mode: "cron", cronExpression: " " }),
    ).toBeNull();
    expect(parseCronDraft({ cronExpression: "0 9 * *", timeZone: "" })).toBeNull();
    expect(parseCronDraft({ cronExpression: "0 9 * * 1-5", timeZone: "Mars/Olympus" })).toBeNull();
    expect(
      scheduleFromDraft({
        ...DEFAULT_SCHEDULE,
        mode: "rrule",
        rruleExpression: "FREQ=WEEKLY",
      }),
    ).toBeNull();
    expect(parseRruleDraft({ rruleExpression: "FREQ=WEEKLY", timeZone: "Not/AZone" })).toBeNull();
  });
});

describe("scheduled task precheck drafts", () => {
  const task = {
    schedule: { type: "fixed_time" as const, timeOfDay: "09:00" },
    precheck: { command: "test -f ready", timeoutMs: 5000, maxOutputBytes: 4096 },
  };

  it("round-trips a stored precheck through the editor draft", () => {
    const draft = scheduleDraftForTask(task);
    expect(draft.precheckEnabled).toBe(true);
    expect(draft.precheckCommand).toBe("test -f ready");
    expect(draft.precheckTimeoutMs).toBe("5000");
    expect(draft.precheckMaxOutputBytes).toBe("4096");
    expect(draft.savedPrecheck).toEqual(task.precheck);
    expect(precheckInputPatch(draft)).toEqual({
      precheck: { command: "test -f ready", timeoutMs: 5000, maxOutputBytes: 4096 },
    });
    expect(precheckInputPatch({ ...draft, precheckEnabled: false })).toEqual({ precheck: null });
    expect(precheckInputPatch({ ...draft, precheckCommand: "test -f go" })).toEqual({
      precheck: { command: "test -f go", timeoutMs: 5000, maxOutputBytes: 4096 },
    });
    expect(scheduleDraftForTask({ schedule: task.schedule })).toMatchObject({
      precheckEnabled: false,
      precheckCommand: "",
      precheckTimeoutMs: "",
      precheckMaxOutputBytes: "",
      savedPrecheck: null,
    });
  });

  it("validates command, timeout, and output limits", () => {
    expect(precheckDraftIssue({ ...DEFAULT_SCHEDULE, precheckEnabled: true })).toBe(
      "command_required",
    );
    expect(
      precheckDraftIssues({
        ...DEFAULT_SCHEDULE,
        precheckEnabled: true,
        precheckCommand: "",
        precheckTimeoutMs: "abc",
        precheckMaxOutputBytes: "xyz",
      }),
    ).toEqual(["command_required", "timeout_invalid", "max_output_invalid"]);
    expect(
      precheckDraftIssues({
        ...DEFAULT_SCHEDULE,
        precheckEnabled: true,
        precheckCommand: "a".repeat(4001),
        precheckTimeoutMs: "99",
      }),
    ).toEqual(["command_too_long", "timeout_invalid"]);
    expect(
      precheckDraftIssue({
        ...DEFAULT_SCHEDULE,
        precheckEnabled: true,
        precheckCommand: "a".repeat(4001),
      }),
    ).toBe("command_too_long");
    for (const timeout of ["99", "300001", "1.5", "abc", "-100"]) {
      expect(
        precheckDraftIssue({
          ...DEFAULT_SCHEDULE,
          precheckEnabled: true,
          precheckCommand: "test -f ready",
          precheckTimeoutMs: timeout,
        }),
      ).toBe("timeout_invalid");
    }
    for (const output of ["255", "65537", "1.5", "abc"]) {
      expect(
        precheckDraftIssue({
          ...DEFAULT_SCHEDULE,
          precheckEnabled: true,
          precheckCommand: "test -f ready",
          precheckTimeoutMs: "10000",
          precheckMaxOutputBytes: output,
        }),
      ).toBe("max_output_invalid");
    }
    expect(
      precheckDraftIssue({
        ...DEFAULT_SCHEDULE,
        precheckEnabled: true,
        precheckCommand: "test -f ready",
        precheckTimeoutMs: "100",
        precheckMaxOutputBytes: "65536",
      }),
    ).toBeNull();
    expect(
      precheckDraftIssue({
        ...DEFAULT_SCHEDULE,
        precheckEnabled: false,
        precheckCommand: "",
        precheckTimeoutMs: "not-a-number",
      }),
    ).toBeNull();
  });

  it("omits, clears, or sets precheck fields on upsert", () => {
    expect(precheckInputPatch(DEFAULT_SCHEDULE)).toEqual({});
    expect(
      precheckFromDraft({ ...DEFAULT_SCHEDULE, precheckEnabled: true, precheckCommand: " " }),
    ).toBeNull();
    expect(
      precheckInputPatch({
        ...DEFAULT_SCHEDULE,
        precheckEnabled: true,
        precheckCommand: " test -f ready ",
      }),
    ).toEqual({ precheck: { command: "test -f ready" } });
    expect(
      precheckInputPatch({
        ...DEFAULT_SCHEDULE,
        precheckEnabled: true,
        precheckCommand: "test -f ready",
        precheckTimeoutMs: "5000",
        precheckMaxOutputBytes: "4096",
      }),
    ).toEqual({
      precheck: { command: "test -f ready", timeoutMs: 5000, maxOutputBytes: 4096 },
    });
    expect(
      precheckInputPatch({
        ...DEFAULT_SCHEDULE,
        precheckEnabled: false,
        savedPrecheck: task.precheck,
      }),
    ).toEqual({ precheck: null });
  });

  it("counts cron, rrule, time zone, and precheck changes in the draft signature", () => {
    const initial = createDraft(ProjectId.make("project"), null);
    const changed = (patch: Partial<typeof initial.schedule>) => ({
      ...initial,
      schedule: { ...initial.schedule, ...patch },
    });
    expect(hasScheduledTaskDraftChanges(initial, changed({ mode: "cron" }))).toBe(true);
    expect(hasScheduledTaskDraftChanges(initial, changed({ cronExpression: "0 9 * * *" }))).toBe(
      true,
    );
    expect(hasScheduledTaskDraftChanges(initial, changed({ rruleExpression: "FREQ=DAILY" }))).toBe(
      true,
    );
    expect(hasScheduledTaskDraftChanges(initial, changed({ timeZone: "UTC" }))).toBe(true);
    expect(hasScheduledTaskDraftChanges(initial, changed({ precheckEnabled: true }))).toBe(true);
    expect(hasScheduledTaskDraftChanges(initial, changed({ precheckCommand: "true" }))).toBe(true);
    expect(hasScheduledTaskDraftChanges(initial, changed({ precheckTimeoutMs: "5000" }))).toBe(
      true,
    );
    expect(hasScheduledTaskDraftChanges(initial, changed({ precheckMaxOutputBytes: "4096" }))).toBe(
      true,
    );
    expect(hasScheduledTaskDraftChanges(initial, initial)).toBe(false);
  });
});

describe("scheduled task worktree base", () => {
  const rootTask = {
    id: ScheduledTaskId.make("task"),
    title: "Review issues",
    prompt: "Review open issues",
    enabled: true,
    schedule: { type: "interval", everyMs: 60_000 },
    projectId: ProjectId.make("project"),
    threadId: null,
    sendMode: "queue",
    workspaceStrategy: { type: "root" },
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    createdBy: "user",
    creationSource: "mobile",
    createdAt: "2026-09-17T00:00:00.000Z",
    updatedAt: "2026-09-17T00:00:00.000Z",
    nextRunAt: null,
    lastRunAt: null,
    lastRunStatus: "never",
    lastRunError: null,
    runCount: 0,
  } satisfies ScheduledTask;

  it("clears the old project's base branch and checkout when the project changes", () => {
    const other = ProjectId.make("other");
    const worktree = editDraft({
      ...rootTask,
      workspaceStrategy: { type: "worktree", baseRef: "release", startFromOrigin: false },
    });
    expect(changeDraftProject(worktree, rootTask.projectId)).toBe(worktree);
    expect(changeDraftProject(worktree, other)).toMatchObject({
      projectId: other,
      workspace: "worktree",
      baseRef: "",
      startFromOrigin: false,
    });
    const checkout = editDraft({
      ...rootTask,
      workspaceStrategy: { type: "existing_worktree", worktreePath: "/work/project-a" },
    });
    const movedCheckout = changeDraftProject(checkout, other);
    expect(movedCheckout).toMatchObject({ workspace: "existing_worktree", checkoutPath: "" });
    expect(changeDraftProject(movedCheckout, rootTask.projectId).checkoutPath).toBe(
      "/work/project-a",
    );
    const bound = editDraft({
      ...rootTask,
      threadId: ThreadId.make("thread-bound"),
      threadMode: "continue",
    });
    const moved = changeDraftProject(bound, other);
    expect(moved.threadId).toBeNull();
    expect(changeDraftProject(moved, rootTask.projectId).threadId).toBe("thread-bound");
  });

  it("keeps bot group binding on the draft so group tasks stay scoped when edited", () => {
    const groupId = BotGroupId.make("group-a");
    const roomId = BotGroupRoomId.make("room-a");
    const botId = BotId.make("ada");
    const draft = editDraft({ ...rootTask, groupId, roomId, botId });
    expect(draft.groupId).toBe(groupId);
    expect(draft.roomId).toBe(roomId);
    expect(draft.botId).toBe(botId);
    expect(hasScheduledTaskDraftChanges(draft, { ...draft, groupId: null })).toBe(true);
  });
});
