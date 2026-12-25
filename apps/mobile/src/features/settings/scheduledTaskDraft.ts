import type {
  BotGroupId,
  BotGroupRoomId,
  BotId,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import {
  isValidIanaTimeZone,
  parseCronExpression,
  parseRruleExpression,
} from "@t3tools/contracts/scheduleExpression";
import {
  SCHEDULED_TASK_PRECHECK_COMMAND_MAX_CHARS,
  SCHEDULED_TASK_PRECHECK_MAX_OUTPUT_BYTES,
  SCHEDULED_TASK_PRECHECK_MAX_TIMEOUT_MS,
  SCHEDULED_TASK_PRECHECK_MIN_OUTPUT_BYTES,
  SCHEDULED_TASK_PRECHECK_MIN_TIMEOUT_MS,
  isWebhookDedupeTemplate,
  scheduledTaskThreadMode,
  type ScheduledTask,
  type ScheduledTaskPrecheck,
  type ScheduledTaskPrecheckInput,
  type ScheduledTaskSendMode,
  type ScheduledTaskThreadMode,
  type ScheduledTaskUpsertSchedule,
  type ScheduledTaskWebhookSignature,
} from "@t3tools/contracts/scheduledTask";

import {
  parseMaxDeliveryAge,
  parseWebhookFilterDrafts,
  webhookDedupeDraft,
  webhookDedupeDraftChanged,
  webhookFilterDrafts,
  webhookFilterDraftsChanged,
  type WebhookDedupeDraft,
  type WebhookFilterDraft,
} from "@t3tools/client-runtime/scheduled-task-webhook";

export { scheduledTaskDefaultModel } from "@t3tools/client-runtime/scheduled-task-model";

export type ScheduleDraft = WebhookDedupeDraft & {
  readonly mode: "fixed_time" | "once" | "interval" | "webhook" | "cron" | "rrule";
  readonly timeOfDay: string;
  /** ISO time for a one-time run. Empty until the user picks the "Once" mode. */
  readonly runAt: string;
  readonly weekdays: ReadonlyArray<number>;
  readonly intervalMinutes: string;
  readonly cronExpression: string;
  readonly rruleExpression: string;
  /** IANA time zone for cron and RRULE schedules; empty uses the server time zone. */
  readonly timeZone: string;
  readonly signature: ScheduledTaskWebhookSignature | null;
  readonly maxDeliveryAgeMinutes: string;
  readonly filters: ReadonlyArray<WebhookFilterDraft>;
  /** The filter rows the form opened with. */
  readonly savedFilters: ReadonlyArray<WebhookFilterDraft>;
  readonly precheckEnabled: boolean;
  readonly precheckCommand: string;
  readonly precheckTimeoutMs: string;
  readonly precheckMaxOutputBytes: string;
  /** The stored precheck when the form opened, for clear-on-disable semantics. */
  readonly savedPrecheck: ScheduledTaskPrecheck | null;
};

export const DEFAULT_SCHEDULE: ScheduleDraft = {
  mode: "fixed_time",
  timeOfDay: "09:00",
  runAt: "",
  weekdays: [1, 2, 3, 4, 5],
  intervalMinutes: "15",
  cronExpression: "",
  rruleExpression: "",
  timeZone: "",
  signature: null,
  maxDeliveryAgeMinutes: "",
  replayKey: "",
  coalesceKey: "",
  coalesceWindowSeconds: "",
  filters: [],
  savedFilters: [],
  precheckEnabled: false,
  precheckCommand: "",
  precheckTimeoutMs: "",
  precheckMaxOutputBytes: "",
  savedPrecheck: null,
};

function precheckDraftForTask(task: Pick<ScheduledTask, "precheck">) {
  const precheck = task.precheck ?? null;
  return {
    precheckEnabled: precheck !== null,
    precheckCommand: precheck?.command ?? "",
    precheckTimeoutMs: precheck === null ? "" : String(precheck.timeoutMs),
    precheckMaxOutputBytes: precheck === null ? "" : String(precheck.maxOutputBytes),
    savedPrecheck: precheck,
  } satisfies Pick<
    ScheduleDraft,
    | "precheckEnabled"
    | "precheckCommand"
    | "precheckTimeoutMs"
    | "precheckMaxOutputBytes"
    | "savedPrecheck"
  >;
}

export function scheduleDraftForTask(
  task: Pick<ScheduledTask, "schedule" | "precheck">,
): ScheduleDraft {
  const precheck = precheckDraftForTask(task);
  switch (task.schedule.type) {
    case "fixed_time":
      return {
        ...DEFAULT_SCHEDULE,
        ...precheck,
        timeOfDay: task.schedule.timeOfDay,
        weekdays: task.schedule.weekdays?.length
          ? [...new Set(task.schedule.weekdays)].sort((a, b) => a - b)
          : [0, 1, 2, 3, 4, 5, 6],
      };
    case "once":
      return { ...DEFAULT_SCHEDULE, ...precheck, mode: "once", runAt: task.schedule.runAt };
    case "interval":
      return {
        ...DEFAULT_SCHEDULE,
        ...precheck,
        mode: "interval",
        intervalMinutes: String(Math.max(1, task.schedule.everyMs / 60_000)),
      };
    case "webhook":
      return {
        ...DEFAULT_SCHEDULE,
        ...precheck,
        mode: "webhook",
        signature: task.schedule.signature,
        ...webhookDedupeDraft(task.schedule.dedupe),
        maxDeliveryAgeMinutes:
          task.schedule.maxDeliveryAgeMinutes == null
            ? ""
            : String(task.schedule.maxDeliveryAgeMinutes),
        filters: webhookFilterDrafts(task.schedule.filters),
        savedFilters: webhookFilterDrafts(task.schedule.filters),
      };
    case "cron":
      return {
        ...DEFAULT_SCHEDULE,
        ...precheck,
        mode: "cron",
        cronExpression: task.schedule.expression,
        timeZone: task.schedule.timeZone ?? "",
      };
    case "rrule":
      return {
        ...DEFAULT_SCHEDULE,
        ...precheck,
        mode: "rrule",
        rruleExpression: task.schedule.expression,
        timeZone: task.schedule.timeZone ?? "",
      };
  }
}

export function parseIntervalMinutes(value: string): number {
  return Number(value.trim().replace(",", "."));
}

export function parseCronDraft(draft: Pick<ScheduleDraft, "cronExpression" | "timeZone">) {
  const expression = draft.cronExpression.trim();
  const timeZone = draft.timeZone.trim();
  if (expression.length === 0 || parseCronExpression(expression) === null) return null;
  if (timeZone.length > 0 && !isValidIanaTimeZone(timeZone)) return null;
  return { type: "cron" as const, expression, ...(timeZone.length > 0 ? { timeZone } : {}) };
}

export function parseRruleDraft(draft: Pick<ScheduleDraft, "rruleExpression" | "timeZone">) {
  const expression = draft.rruleExpression.trim();
  const timeZone = draft.timeZone.trim();
  if (expression.length === 0 || parseRruleExpression(expression) === null) return null;
  if (timeZone.length > 0 && !isValidIanaTimeZone(timeZone)) return null;
  return { type: "rrule" as const, expression, ...(timeZone.length > 0 ? { timeZone } : {}) };
}

export type PrecheckDraftIssue =
  | "command_required"
  | "command_too_long"
  | "timeout_invalid"
  | "max_output_invalid";

export function precheckDraftIssues(schedule: ScheduleDraft): ReadonlyArray<PrecheckDraftIssue> {
  if (!schedule.precheckEnabled) return [];
  const issues: PrecheckDraftIssue[] = [];
  const command = schedule.precheckCommand.trim();
  if (command.length === 0) {
    issues.push("command_required");
  } else if (command.length > SCHEDULED_TASK_PRECHECK_COMMAND_MAX_CHARS) {
    issues.push("command_too_long");
  }
  const timeoutText = schedule.precheckTimeoutMs.trim();
  if (timeoutText.length > 0) {
    const timeout = Number(timeoutText);
    if (
      !/^\d+$/.test(timeoutText) ||
      !Number.isInteger(timeout) ||
      timeout < SCHEDULED_TASK_PRECHECK_MIN_TIMEOUT_MS ||
      timeout > SCHEDULED_TASK_PRECHECK_MAX_TIMEOUT_MS
    ) {
      issues.push("timeout_invalid");
    }
  }
  const outputText = schedule.precheckMaxOutputBytes.trim();
  if (outputText.length > 0) {
    const output = Number(outputText);
    if (
      !/^\d+$/.test(outputText) ||
      !Number.isInteger(output) ||
      output < SCHEDULED_TASK_PRECHECK_MIN_OUTPUT_BYTES ||
      output > SCHEDULED_TASK_PRECHECK_MAX_OUTPUT_BYTES
    ) {
      issues.push("max_output_invalid");
    }
  }
  return issues;
}

export function precheckDraftIssue(schedule: ScheduleDraft): PrecheckDraftIssue | null {
  return precheckDraftIssues(schedule)[0] ?? null;
}

export type PrecheckDraftResult =
  | { readonly kind: "omitted" }
  | { readonly kind: "clear" }
  | { readonly kind: "set"; readonly precheck: ScheduledTaskPrecheckInput };

export function precheckFromDraft(schedule: ScheduleDraft): PrecheckDraftResult | null {
  if (precheckDraftIssue(schedule) !== null) return null;
  if (!schedule.precheckEnabled) {
    return schedule.savedPrecheck === null ? { kind: "omitted" } : { kind: "clear" };
  }
  const timeoutText = schedule.precheckTimeoutMs.trim();
  const outputText = schedule.precheckMaxOutputBytes.trim();
  return {
    kind: "set",
    precheck: {
      command: schedule.precheckCommand.trim(),
      ...(timeoutText.length === 0 ? {} : { timeoutMs: Number(timeoutText) }),
      ...(outputText.length === 0 ? {} : { maxOutputBytes: Number(outputText) }),
    },
  };
}

/** The `precheck` property to spread into a task upsert, or null when invalid. */
export function precheckInputPatch(
  schedule: ScheduleDraft,
): { readonly precheck?: ScheduledTaskPrecheckInput | null } | null {
  const result = precheckFromDraft(schedule);
  if (result === null) return null;
  if (result.kind === "omitted") return {};
  if (result.kind === "clear") return { precheck: null };
  return { precheck: result.precheck };
}

export function scheduleFromDraft(
  draft: ScheduleDraft,
  sendWebhookSettings = false,
): ScheduledTaskUpsertSchedule | null {
  if (draft.mode === "cron") return parseCronDraft(draft);
  if (draft.mode === "rrule") return parseRruleDraft(draft);
  if (draft.mode === "webhook") {
    const maxDeliveryAgeMinutes = parseMaxDeliveryAge(draft.maxDeliveryAgeMinutes);
    if (maxDeliveryAgeMinutes === undefined) return null;
    const replayKey = draft.replayKey.trim();
    const coalesceKey = draft.coalesceKey.trim();
    if ([replayKey, coalesceKey].some((key) => key && !isWebhookDedupeTemplate(key))) return null;
    const coalesceWindowSeconds = draft.coalesceWindowSeconds?.trim()
      ? Number(draft.coalesceWindowSeconds)
      : undefined;
    if (
      coalesceWindowSeconds !== undefined &&
      (!Number.isInteger(coalesceWindowSeconds) ||
        coalesceWindowSeconds < 10 ||
        coalesceWindowSeconds > 3600)
    )
      return null;
    const sendFilters =
      sendWebhookSettings || webhookFilterDraftsChanged(draft.savedFilters, draft.filters);
    const parsedFilters = sendFilters ? parseWebhookFilterDrafts(draft.filters) : null;
    if (parsedFilters !== null && !("filters" in parsedFilters)) return null;
    // No secret is sent, so the server keeps the stored one.
    return {
      type: "webhook",
      signature:
        draft.signature === null
          ? null
          : {
              header: draft.signature.header,
              encoding: draft.signature.encoding,
              prefix: draft.signature.prefix,
            },
      maxDeliveryAgeMinutes,
      ...(sendWebhookSettings || webhookDedupeDraftChanged(draft)
        ? {
            dedupe: {
              ...(replayKey ? { replayKey } : {}),
              ...(coalesceKey ? { coalesceKey } : {}),
              ...(coalesceWindowSeconds === undefined ? {} : { coalesceWindowSeconds }),
            },
          }
        : {}),
      // Only edited filters are sent; the server keeps the stored ones otherwise.
      ...(parsedFilters !== null ? { filters: parsedFilters.filters } : {}),
    };
  }
  if (draft.mode === "once") {
    const runAt = new Date(draft.runAt);
    return Number.isNaN(runAt.getTime()) ? null : { type: "once", runAt: runAt.toISOString() };
  }
  if (draft.mode === "interval") {
    const minutes = parseIntervalMinutes(draft.intervalMinutes);
    const everyMs = Math.round(minutes * 60_000);
    return minutes >= 1 && Number.isSafeInteger(everyMs) ? { type: "interval", everyMs } : null;
  }
  const weekdays = [...new Set(draft.weekdays)].sort((a, b) => a - b);
  if (
    !/^([01]?\d|2[0-3]):[0-5]\d$/.test(draft.timeOfDay) ||
    weekdays.length === 0 ||
    weekdays.some((day) => !Number.isInteger(day) || day < 0 || day > 6)
  ) {
    return null;
  }
  return {
    type: "fixed_time",
    timeOfDay: draft.timeOfDay,
    ...(weekdays.length === 7 ? {} : { weekdays }),
  };
}

type Workspace = "worktree" | "root" | "existing_worktree";
export type ScheduledTaskDraft = {
  readonly task: ScheduledTask | null;
  readonly title: string;
  readonly prompt: string;
  readonly projectId: ProjectId | null;
  readonly threadId: ThreadId | null;
  readonly modelSelection: ModelSelection | null;
  readonly modelSelectionIsExplicit: boolean;
  readonly schedule: ScheduleDraft;
  readonly threadMode: ScheduledTaskThreadMode;
  readonly workspace: Workspace;
  readonly baseRef: string;
  readonly checkoutPath: string;
  readonly enabled: boolean;
  readonly startFromOrigin: boolean;
  readonly runtimeMode: RuntimeMode;
  readonly groupId?: BotGroupId | null;
  readonly roomId?: BotGroupRoomId | null;
  readonly botId?: BotId | null;
  readonly sendMode: ScheduledTaskSendMode;
  readonly gateScript: string;
};

function draftSignature(draft: ScheduledTaskDraft): string {
  return JSON.stringify([
    draft.title,
    draft.prompt,
    draft.projectId,
    draft.groupId ?? null,
    draft.roomId ?? null,
    draft.botId ?? null,
    draft.threadId,
    draft.modelSelection?.instanceId,
    draft.modelSelection?.model,
    [...(draft.modelSelection?.options ?? [])]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((option) => [option.id, option.value]),
    draft.schedule.mode,
    draft.schedule.timeOfDay,
    draft.schedule.runAt,
    [...draft.schedule.weekdays].sort((a, b) => a - b),
    draft.schedule.intervalMinutes,
    draft.schedule.cronExpression,
    draft.schedule.rruleExpression,
    draft.schedule.timeZone,
    draft.schedule.maxDeliveryAgeMinutes,
    draft.schedule.replayKey,
    draft.schedule.coalesceKey,
    draft.schedule.coalesceWindowSeconds,
    draft.schedule.filters.map(({ path, op, value }) => [path, op, value]),
    draft.schedule.precheckEnabled,
    draft.schedule.precheckCommand,
    draft.schedule.precheckTimeoutMs,
    draft.schedule.precheckMaxOutputBytes,
    draft.threadMode,
    draft.workspace,
    draft.baseRef,
    draft.checkoutPath,
    draft.enabled,
    draft.startFromOrigin,
    draft.runtimeMode,
    draft.sendMode,
    draft.gateScript,
  ]);
}

export function hasScheduledTaskDraftChanges(
  initial: ScheduledTaskDraft,
  current: ScheduledTaskDraft,
): boolean {
  return draftSignature(initial) !== draftSignature(current);
}

/** Leaves the thread but keeps the mode. Matches MCP: new threads stay out of the shared checkout. */
export function unbindDraftFromThread(draft: ScheduledTaskDraft): ScheduledTaskDraft {
  if (draft.threadId === null) return draft;
  return {
    ...draft,
    threadId: null,
    ...(draft.workspace === "root"
      ? { workspace: "worktree" as const, startFromOrigin: true }
      : {}),
  };
}

function workspaceDraft(strategy: ScheduledTask["workspaceStrategy"]) {
  return {
    workspace: strategy.type,
    baseRef: strategy.type === "worktree" ? strategy.baseRef : "",
    checkoutPath: strategy.type === "existing_worktree" ? strategy.worktreePath : "",
    startFromOrigin: strategy.type === "worktree" ? (strategy.startFromOrigin ?? false) : true,
  } satisfies Partial<ScheduledTaskDraft>;
}

/** Back in the task's own project, its saved thread and workspace return; a read-only picker can't offer them. */
export function changeDraftProject(
  draft: ScheduledTaskDraft,
  projectId: ProjectId,
): ScheduledTaskDraft {
  if (projectId === draft.projectId) return draft;
  const saved = draft.task;
  if (saved && projectId === saved.projectId) {
    const restored = {
      ...draft,
      ...workspaceDraft(saved.workspaceStrategy),
      projectId,
      threadId: saved.threadId,
    };
    return draft.threadMode === "new_thread" ? unbindDraftFromThread(restored) : restored;
  }
  return { ...unbindDraftFromThread(draft), projectId, baseRef: "", checkoutPath: "" };
}

export function createDraft(
  projectId: ProjectId | null,
  modelSelection: ModelSelection | null,
): ScheduledTaskDraft {
  return {
    task: null,
    title: "",
    prompt: "",
    projectId,
    threadId: null,
    modelSelection,
    modelSelectionIsExplicit: false,
    schedule: DEFAULT_SCHEDULE,
    threadMode: "new_thread",
    workspace: "worktree",
    baseRef: "",
    checkoutPath: "",
    enabled: true,
    startFromOrigin: true,
    runtimeMode: "full-access",
    sendMode: "queue",
    gateScript: "",
  };
}

export function editDraft(task: ScheduledTask): ScheduledTaskDraft {
  return {
    task,
    title: task.title,
    prompt: task.prompt,
    projectId: task.projectId,
    groupId: task.groupId ?? null,
    roomId: task.roomId ?? null,
    botId: task.botId ?? null,
    threadId: task.threadId,
    modelSelection: task.modelSelection,
    modelSelectionIsExplicit: true,
    schedule: scheduleDraftForTask(task),
    threadMode: scheduledTaskThreadMode(task),
    ...workspaceDraft(task.workspaceStrategy),
    enabled: task.enabled,
    runtimeMode: task.runtimeMode,
    sendMode: task.sendMode,
    gateScript: task.gateScript ?? "",
  };
}
