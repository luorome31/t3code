import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  BotGroupId,
  BotGroupRoomId,
  BotId,
  CommandId,
  ForwardCompatibleArray,
  IsoDateTime,
  ProjectId,
  ScheduledTaskId,
  SecretRef,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";
import {
  OrchestrationV2Actor,
  OrchestrationV2CreationSource,
  OrchestrationV2ThreadLaunchWorkspaceStrategy,
  OrchestrationV2ThreadReference,
} from "./orchestrationV2.ts";
import { ProviderInteractionMode, RuntimeMode } from "./providerPolicy.ts";
import {
  isValidIanaTimeZone,
  LEGACY_SCHEDULED_TASK_SCHEDULE_TYPES,
  parseCronExpression,
  parseRruleExpression,
  type ScheduledTaskScheduleType,
} from "./scheduleExpression.ts";

const TimeOfDay = TrimmedNonEmptyString.check(
  Schema.isPattern(/^([01]?\d|2[0-3]):([0-5]\d)$/),
).annotate({ description: "Local time as HH:MM, such as 09:30." });

export const MIN_SCHEDULED_TASK_INTERVAL_MS = 60_000;
export const SCHEDULED_TASK_DEFAULT_MISSED_RUN_GRACE_MINUTES = 10;
export const SCHEDULED_TASK_MIN_MISSED_RUN_GRACE_MINUTES = 1;
export const SCHEDULED_TASK_MAX_MISSED_RUN_GRACE_MINUTES = 7 * 24 * 60;

export function isLegacyScheduledTaskScheduleType(type: ScheduledTaskScheduleType): boolean {
  return (LEGACY_SCHEDULED_TASK_SCHEDULE_TYPES as ReadonlyArray<string>).includes(type);
}

export function isCalendarScheduledTaskScheduleType(type: ScheduledTaskScheduleType): boolean {
  return type === "fixed_time" || type === "cron" || type === "rrule";
}

export const ScheduledTaskMissedRunGraceMinutes = Schema.Int.check(
  Schema.isBetween({
    minimum: SCHEDULED_TASK_MIN_MISSED_RUN_GRACE_MINUTES,
    maximum: SCHEDULED_TASK_MAX_MISSED_RUN_GRACE_MINUTES,
  }),
).annotate({
  description: `Minutes after a missed fixed-time, cron, or RRULE run it may still run once instead of skipping. Default ${SCHEDULED_TASK_DEFAULT_MISSED_RUN_GRACE_MINUTES}. Max ${SCHEDULED_TASK_MAX_MISSED_RUN_GRACE_MINUTES}.`,
});
export type ScheduledTaskMissedRunGraceMinutes = typeof ScheduledTaskMissedRunGraceMinutes.Type;

const ScheduledTaskIntervalMs = Schema.Int.check(Schema.isGreaterThan(0));

const ScheduledTaskIntervalSchedule = Schema.Struct({
  type: Schema.Literal("interval"),
  everyMs: ScheduledTaskIntervalMs,
});

const ScheduledTaskFixedTimeSchedule = Schema.Struct({
  type: Schema.Literal("fixed_time"),
  timeOfDay: TimeOfDay,
  weekdays: Schema.optional(
    Schema.Array(
      Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 })).annotate({
        description: "0 is Sunday.",
      }),
    ).annotate({
      description: "Default: every day.",
    }),
  ),
});

const ISO_WITH_OFFSET =
  /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

const YEAR_0000 = Date.parse("0000-01-01T00:00:00Z");
const YEAR_10000 = Date.parse("+010000-01-01T00:00:00Z");

/** Date.parse rolls impossible days like Feb 30 into the next month, so check the day too. */
function isIsoWithOffset(value: string): boolean {
  const match = ISO_WITH_OFFSET.exec(value);
  // The server stores UTC, which must stay a four-digit year to decode again.
  const time = Date.parse(value);
  if (!match || !(time >= YEAR_0000 && time < YEAR_10000)) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return days !== undefined && day >= 1 && day <= days;
}

// Checked by filter, not pattern, to keep the MCP tool schema small.
const ScheduledTaskOnceSchedule = Schema.Struct({
  type: Schema.Literal("once"),
  runAt: TrimmedNonEmptyString.check(
    Schema.makeFilter(
      (value) => isIsoWithOffset(value) || "Expected an ISO date and time with an offset.",
    ),
  ),
});

const ScheduledTaskWebhookSignatureFields = {
  header: TrimmedNonEmptyString.annotate({
    description: "Header with the signature, such as x-hub-signature-256.",
  }),
  encoding: Schema.Literals(["hex", "base64"]),
  prefix: Schema.String.annotate({
    description: "Text before the digest, e.g. 'sha256='. Empty for none.",
  }),
};

export const ScheduledTaskWebhookSignature = Schema.Struct(
  ScheduledTaskWebhookSignatureFields,
).annotate({ description: "HMAC-SHA256 check on the raw body." });
export type ScheduledTaskWebhookSignature = typeof ScheduledTaskWebhookSignature.Type;

/** Matches how long the relay holds a request for an offline environment. */
export const MAX_WEBHOOK_DELIVERY_AGE_MINUTES = 24 * 60;

const WebhookMaxDeliveryAgeMinutes = Schema.Int.check(
  Schema.isBetween({ minimum: 1, maximum: MAX_WEBHOOK_DELIVERY_AGE_MINUTES }),
).annotate({
  description: "Skip requests held offline longer than this. Omit to run all.",
});

export function isWebhookDedupeTemplate(template: string): boolean {
  const placeholders = /\{\{([^{}]*)\}\}/g;
  const matches = [...template.matchAll(placeholders)];
  const remainder = template.replace(placeholders, "");
  return (
    matches.length > 0 &&
    matches.every(([, expression]) =>
      /^(?:(?:body|headers|query)(?:\.\s*[^.\s][^.]*)*|request)$/.test(expression!.trim()),
    ) &&
    !remainder.includes("{{") &&
    !remainder.includes("}}")
  );
}

const WebhookDedupeTemplate = Schema.String.check(
  Schema.makeFilter(
    (value) =>
      isWebhookDedupeTemplate(value) ||
      "Expected at least one request placeholder ({{body.<path>}}, {{headers.<name>}}, {{query.<name>}} or {{request}}), such as {{body.id}}.",
  ),
);

const ScheduledTaskWebhookDedupe = Schema.Struct({
  replayKey: Schema.optional(WebhookDedupeTemplate),
  coalesceKey: Schema.optional(WebhookDedupeTemplate),
  coalesceWindowSeconds: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 10, maximum: 3600 })),
  ),
}).annotate({
  description: "Key templates such as {{body.id}}. Window in seconds, default 120.",
});

export const MAX_WEBHOOK_FILTERS = 16;

/** Accept legacy empty or trailing dot segments so existing saved tasks stay readable. */
const LegacyWebhookFilterPath = TrimmedNonEmptyString.check(
  Schema.isPattern(/^(body|headers|query)(\.|$)/),
);

const WebhookFilterPath = TrimmedNonEmptyString.check(
  Schema.isPattern(/^(body|headers|query)(\.\s*[^.\s][^.]*)*$/),
);

/**
 * Forms edit an `in` list as comma-separated text, so a value that has no
 * comma and no surrounding whitespace survives that round trip unchanged.
 */
const WebhookFilterListValue = Schema.String.check(
  Schema.isPattern(/^[^,\s](?:[^,]*[^,\s])?$/),
).annotate({ description: "Non-empty, without commas or surrounding whitespace." });

const makeScheduledTaskWebhookFilter = (path: typeof WebhookFilterPath) =>
  Schema.Union([
    Schema.Struct({
      path,
      op: Schema.Literals(["equals", "notEquals", "startsWith"]),
      value: Schema.String,
    }),
    Schema.Struct({
      path,
      op: Schema.Literal("in"),
      value: Schema.Array(WebhookFilterListValue).check(Schema.isMinLength(1)),
    }),
    Schema.Struct({ path, op: Schema.Literal("exists") }),
  ]).annotate({
    description:
      "Path: `headers.x-event` or `body.action`. String compare. Objects pass only 'exists'. A `[]` segment matches any array item. `notEquals` passes only if no item equals.",
  });

export const ScheduledTaskWebhookFilter = makeScheduledTaskWebhookFilter(LegacyWebhookFilterPath);
export type ScheduledTaskWebhookFilter = typeof ScheduledTaskWebhookFilter.Type;
export type ScheduledTaskWebhookFilterOp = ScheduledTaskWebhookFilter["op"];

export const ScheduledTaskUpsertWebhookFilter = makeScheduledTaskWebhookFilter(WebhookFilterPath);

const makeScheduledTaskWebhookFilters = (filter: typeof ScheduledTaskWebhookFilter) =>
  Schema.Array(filter).check(Schema.isMaxLength(MAX_WEBHOOK_FILTERS)).annotate({
    description: "All must match. Max 16. Omitted: keep stored. [] clears.",
  });

const ScheduledTaskWebhookFilters = makeScheduledTaskWebhookFilters(ScheduledTaskWebhookFilter);
const ScheduledTaskUpsertWebhookFilters = makeScheduledTaskWebhookFilters(
  ScheduledTaskUpsertWebhookFilter,
);

const ScheduledTaskWebhookSchedule = Schema.Struct({
  type: Schema.Literal("webhook"),
  signature: Schema.NullOr(ScheduledTaskWebhookSignature),
  maxDeliveryAgeMinutes: Schema.optional(Schema.NullOr(WebhookMaxDeliveryAgeMinutes)),
  dedupe: Schema.optional(ScheduledTaskWebhookDedupe),
  filters: Schema.optional(ScheduledTaskWebhookFilters),
}).annotate({
  description: "Run on each webhook request.",
});

const ScheduledTaskUpsertWebhookSchedule = Schema.Struct({
  type: Schema.Literal("webhook"),
  signature: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        ...ScheduledTaskWebhookSignatureFields,
        secret: Schema.optional(TrimmedNonEmptyString).annotate({
          description: "Default: stored secret.",
        }),
        secretRef: Schema.optional(SecretRef).annotate({
          description: "From `request_secret`. Instead of `secret`. Spent by this save.",
        }),
      }),
    ),
  ).annotate({
    description: "Omit for URL token only.",
  }),
  maxDeliveryAgeMinutes: Schema.optional(Schema.NullOr(WebhookMaxDeliveryAgeMinutes)),
  dedupe: Schema.optional(ScheduledTaskWebhookDedupe),
  filters: Schema.optional(ScheduledTaskUpsertWebhookFilters),
}).annotate({
  description:
    "Run per webhook request. Prompt can use {{body.path}}, {{headers.name}}, {{query.name}}, {{body}}, {{request}}.",
});

const ScheduleTimeZone = TrimmedNonEmptyString.check(
  Schema.makeFilter(
    (value) =>
      isValidIanaTimeZone(value) || "Expected an IANA time zone, such as America/New_York.",
  ),
).annotate({
  description: "IANA time zone. Omit to use the server's local time zone.",
});

const ScheduledTaskCronSchedule = Schema.Struct({
  type: Schema.Literal("cron"),
  expression: TrimmedNonEmptyString.check(
    Schema.makeFilter(
      (value) =>
        parseCronExpression(value) !== null ||
        "Expected 5 fields (minute hour day-of-month month day-of-week) with ranges, lists, steps, or names.",
    ),
  ),
  timeZone: Schema.optional(ScheduleTimeZone),
}).annotate({
  description:
    "5-field cron expression: minute hour day-of-month month day-of-week. Supports *, lists, ranges, steps, JAN-DEC, SUN-SAT, and Sunday as 0 or 7. If day-of-month and day-of-week both omit a leading *, either may match; otherwise both match.",
});

const ScheduledTaskRruleSchedule = Schema.Struct({
  type: Schema.Literal("rrule"),
  expression: TrimmedNonEmptyString.check(
    Schema.makeFilter(
      (value) =>
        parseRruleExpression(value) !== null ||
        "Expected RRULE FREQ=DAILY|WEEKLY|MONTHLY|YEARLY with INTERVAL, BYMONTH, BYMONTHDAY, BYDAY, BYHOUR, BYMINUTE, or WKST.",
    ),
  ),
  timeZone: Schema.optional(ScheduleTimeZone),
}).annotate({
  description:
    "RFC 5545 RRULE subset: FREQ (DAILY, WEEKLY, MONTHLY, YEARLY), INTERVAL, BYMONTH, BYMONTHDAY (negative counts from month end), BYDAY (ordinal only for MONTHLY), BYHOUR, BYMINUTE, WKST. WEEKLY needs BYDAY. Intervals count from the 1970 calendar anchor. Optional RRULE: prefix is accepted.",
});

/** Accept legacy sub-minute schedules so users can still manage them. */
export const ScheduledTaskSchedule = Schema.Union([
  ScheduledTaskIntervalSchedule,
  ScheduledTaskFixedTimeSchedule,
  ScheduledTaskOnceSchedule,
  ScheduledTaskWebhookSchedule,
  ScheduledTaskCronSchedule,
  ScheduledTaskRruleSchedule,
]);
export type ScheduledTaskSchedule = typeof ScheduledTaskSchedule.Type;

export const ScheduledTaskUpsertSchedule = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("interval"),
    everyMs: ScheduledTaskIntervalMs.check(
      Schema.isGreaterThanOrEqualTo(MIN_SCHEDULED_TASK_INTERVAL_MS),
    ).annotate({
      description: "Min 60000.",
    }),
  }),
  ScheduledTaskFixedTimeSchedule,
  ScheduledTaskOnceSchedule,
  ScheduledTaskUpsertWebhookSchedule,
  ScheduledTaskCronSchedule,
  ScheduledTaskRruleSchedule,
]);
export type ScheduledTaskUpsertSchedule = typeof ScheduledTaskUpsertSchedule.Type;

export const ScheduledTaskRunStatus = Schema.Literals([
  "never",
  "running",
  "succeeded",
  "failed",
  "skipped",
]);
export type ScheduledTaskRunStatus = typeof ScheduledTaskRunStatus.Type;

export const ScheduledTaskSendMode = Schema.Literals(["queue", "auto"]);
export type ScheduledTaskSendMode = typeof ScheduledTaskSendMode.Type;

export const ScheduledTaskWebhookEndpoint = Schema.Struct({
  path: TrimmedNonEmptyString,
  url: Schema.NullOr(TrimmedNonEmptyString),
  hasSecret: Schema.Boolean,
});
export type ScheduledTaskWebhookEndpoint = typeof ScheduledTaskWebhookEndpoint.Type;

/**
 * Where runs go. One-thread modes launch their thread on the first run and keep it; `fresh_session`
 * starts each later run in a new provider session there.
 */
export const ScheduledTaskThreadMode = Schema.Literals(["new_thread", "continue", "fresh_session"]);
export type ScheduledTaskThreadMode = typeof ScheduledTaskThreadMode.Type;

/** Servers before thread modes omit it; their bound tasks continue the conversation. */
export function scheduledTaskThreadMode(
  task: Pick<ScheduledTask, "threadId" | "threadMode">,
): ScheduledTaskThreadMode {
  return task.threadMode ?? (task.threadId === null ? "new_thread" : "continue");
}

export const SCHEDULED_TASK_PRECHECK_COMMAND_MAX_CHARS = 4_000;
export const SCHEDULED_TASK_PRECHECK_DEFAULT_TIMEOUT_MS = 10_000;
export const SCHEDULED_TASK_PRECHECK_MAX_TIMEOUT_MS = 300_000;
export const SCHEDULED_TASK_PRECHECK_MIN_TIMEOUT_MS = 100;
export const SCHEDULED_TASK_PRECHECK_DEFAULT_MAX_OUTPUT_BYTES = 16_384;
export const SCHEDULED_TASK_PRECHECK_MAX_OUTPUT_BYTES = 65_536;
export const SCHEDULED_TASK_PRECHECK_MIN_OUTPUT_BYTES = 256;

const ScheduledTaskPrecheckCommand = TrimmedNonEmptyString.check(
  Schema.isMaxLength(SCHEDULED_TASK_PRECHECK_COMMAND_MAX_CHARS),
);
const ScheduledTaskPrecheckTimeoutMs = Schema.Int.check(
  Schema.isBetween({
    minimum: SCHEDULED_TASK_PRECHECK_MIN_TIMEOUT_MS,
    maximum: SCHEDULED_TASK_PRECHECK_MAX_TIMEOUT_MS,
  }),
).annotate({
  description: `Default ${SCHEDULED_TASK_PRECHECK_DEFAULT_TIMEOUT_MS}ms. Max ${SCHEDULED_TASK_PRECHECK_MAX_TIMEOUT_MS}ms.`,
});
const ScheduledTaskPrecheckMaxOutputBytes = Schema.Int.check(
  Schema.isBetween({
    minimum: SCHEDULED_TASK_PRECHECK_MIN_OUTPUT_BYTES,
    maximum: SCHEDULED_TASK_PRECHECK_MAX_OUTPUT_BYTES,
  }),
).annotate({
  description: `Default ${SCHEDULED_TASK_PRECHECK_DEFAULT_MAX_OUTPUT_BYTES} bytes. Max ${SCHEDULED_TASK_PRECHECK_MAX_OUTPUT_BYTES} bytes.`,
});

/** Precheck configured for saving; omitted timeout and size use defaults. */
export const ScheduledTaskPrecheckInput = Schema.Struct({
  command: ScheduledTaskPrecheckCommand,
  timeoutMs: Schema.optional(ScheduledTaskPrecheckTimeoutMs),
  maxOutputBytes: Schema.optional(ScheduledTaskPrecheckMaxOutputBytes),
});
export type ScheduledTaskPrecheckInput = typeof ScheduledTaskPrecheckInput.Type;

export const ScheduledTaskPrecheck = Schema.Struct({
  command: ScheduledTaskPrecheckCommand,
  timeoutMs: ScheduledTaskPrecheckTimeoutMs,
  maxOutputBytes: ScheduledTaskPrecheckMaxOutputBytes,
});
export type ScheduledTaskPrecheck = typeof ScheduledTaskPrecheck.Type;

export const ScheduledTaskPrecheckResultStatus = Schema.Literals([
  "succeeded",
  "skipped",
  "failed",
]);
export type ScheduledTaskPrecheckResultStatus = typeof ScheduledTaskPrecheckResultStatus.Type;

export const ScheduledTaskPrecheckResult = Schema.Struct({
  status: ScheduledTaskPrecheckResultStatus,
  exitCode: Schema.NullOr(Schema.Int),
  output: Schema.String.annotate({
    description:
      "Bounded stdout text. On success it is framed as untrusted data before the prompt.",
  }),
  outputTruncated: Schema.Boolean,
  error: Schema.NullOr(Schema.String),
  ranAt: IsoDateTime,
});
export type ScheduledTaskPrecheckResult = typeof ScheduledTaskPrecheckResult.Type;

/** The mode a run sends with. Only a continuing conversation has a turn to join; the rest queue. */
export function scheduledTaskEffectiveSendMode(
  task: Pick<ScheduledTask, "threadId" | "threadMode" | "sendMode">,
): ScheduledTaskSendMode {
  return scheduledTaskThreadMode(task) === "continue" ? task.sendMode : "queue";
}

export const ScheduledTask = Schema.Struct({
  id: ScheduledTaskId,
  title: TrimmedNonEmptyString,
  prompt: TrimmedNonEmptyString,
  enabled: Schema.Boolean,
  schedule: ScheduledTaskSchedule,
  projectId: ProjectId,
  botId: Schema.optional(Schema.NullOr(BotId)),
  groupId: Schema.optional(BotGroupId),
  roomId: Schema.optional(BotGroupRoomId),
  inheritsBotDefaults: Schema.optional(Schema.Boolean),
  threadId: Schema.NullOr(ThreadId),
  threadMode: Schema.optional(ScheduledTaskThreadMode),
  // Older servers omit it; they always queue.
  sendMode: ScheduledTaskSendMode.pipe(
    Schema.withDecodingDefault(Effect.succeed("queue" as const)),
  ),
  workspaceStrategy: OrchestrationV2ThreadLaunchWorkspaceStrategy,
  modelSelection: ModelSelection,
  runtimeMode: RuntimeMode,
  interactionMode: ProviderInteractionMode,
  createdBy: OrchestrationV2Actor,
  creationSource: OrchestrationV2CreationSource,
  /** The thread whose agent scheduled it, when a person did not. */
  createdFrom: Schema.optional(OrchestrationV2ThreadReference),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  nextRunAt: Schema.NullOr(IsoDateTime),
  lastRunAt: Schema.NullOr(IsoDateTime),
  lastRunStatus: ScheduledTaskRunStatus,
  lastRunError: Schema.NullOr(Schema.String),
  /** The last run's message still waits in the thread queue, so the agent has not read it. */
  lastRunQueued: Schema.optional(Schema.Boolean),
  /** The last run was sent and its turn has not ended, so its status is not final yet. */
  lastRunInProgress: Schema.optional(Schema.Boolean),
  runCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  /** Shell command run before each scheduled run; the run starts only if it exits 0. */
  gateScript: Schema.optional(TrimmedNonEmptyString),
  webhook: Schema.optional(ScheduledTaskWebhookEndpoint),
  precheck: Schema.optional(ScheduledTaskPrecheck),
  lastPrecheck: Schema.optional(ScheduledTaskPrecheckResult),
  missedRunGraceMinutes: Schema.optional(ScheduledTaskMissedRunGraceMinutes),
  /** Why the task cannot run regardless of `enabled`, such as a managed policy refusing webhooks. */
  blockedByPolicy: Schema.optionalKey(Schema.String),
});
export type ScheduledTask = typeof ScheduledTask.Type;

/** The last run's status, or `queued` while its accepted message still waits behind a turn. */
export const reportedScheduledRunStatus = (
  task: Pick<ScheduledTask, "lastRunStatus" | "lastRunQueued" | "lastRunInProgress">,
): ScheduledTaskRunStatus | "queued" =>
  task.lastRunStatus !== "succeeded"
    ? task.lastRunStatus
    : task.lastRunQueued === true
      ? "queued"
      : task.lastRunInProgress === true
        ? "running"
        : "succeeded";

/**
 * Optional client capabilities. Older clients send `{}` and receive only
 * legacy-safe tasks: unknown schedule types are omitted and new run statuses
 * are adapted. New clients opt in to what they can decode.
 */
export const ScheduledTaskListCapability = TrimmedNonEmptyString.annotate({
  description:
    "Client capability, such as cron, rrule, or precheck. Unknown capabilities are ignored.",
});
export type ScheduledTaskListCapability = typeof ScheduledTaskListCapability.Type;

const ScheduledTaskCapabilities = Schema.optional(
  Schema.Array(ScheduledTaskListCapability).annotate({
    description: "Schedule types and fields the client can decode. Omit for legacy compatibility.",
  }),
);

export const ScheduledTaskListInput = Schema.Struct({
  capabilities: ScheduledTaskCapabilities,
  groupId: Schema.optional(BotGroupId),
  roomId: Schema.optional(BotGroupRoomId),
});
export type ScheduledTaskListInput = typeof ScheduledTaskListInput.Type;

export const ScheduledTaskListResult = Schema.Struct({
  tasks: ForwardCompatibleArray(ScheduledTask),
  /** The server's IANA zone for fixed-time schedules. Absent from older servers. */
  timeZone: Schema.optional(TrimmedNonEmptyString),
});
export type ScheduledTaskListResult = typeof ScheduledTaskListResult.Type;

export const ScheduledTaskUpsertInput = Schema.Struct({
  id: Schema.optional(ScheduledTaskId),
  requireExisting: Schema.optional(Schema.Boolean).annotate({
    description:
      "Reject the save if the task no longer exists, for edits based on an earlier read.",
  }),
  commandId: Schema.optional(CommandId),
  title: TrimmedNonEmptyString,
  prompt: TrimmedNonEmptyString,
  enabled: Schema.Boolean,
  schedule: ScheduledTaskUpsertSchedule,
  projectId: Schema.optional(ProjectId),
  botId: Schema.optional(Schema.NullOr(BotId)),
  groupId: Schema.optional(Schema.NullOr(BotGroupId)).annotate({
    description:
      "Run as a bot group member. Requires botId in the group and a member bot; runs in the bot's own thread.",
  }),
  roomId: Schema.optional(Schema.NullOr(BotGroupRoomId)).annotate({
    description: "Group room context for the run. Must belong to groupId.",
  }),
  /** Omitted or null: keep the stored thread, which a first run may have bound since the form opened. */
  threadId: Schema.optional(Schema.NullOr(ThreadId)),
  /** True with no `threadId`: the user cleared the thread, so the next run starts one. */
  unbindThread: Schema.optional(Schema.Boolean),
  /** Omitted: keep the stored mode, or derive it from `threadId` for a new or rebound task. */
  threadMode: Schema.optional(ScheduledTaskThreadMode),
  workspaceStrategy: Schema.optional(OrchestrationV2ThreadLaunchWorkspaceStrategy),
  modelSelection: Schema.optional(ModelSelection),
  runtimeMode: Schema.optional(RuntimeMode),
  interactionMode: Schema.optional(ProviderInteractionMode),
  sendMode: Schema.optional(ScheduledTaskSendMode),
  /** Omitted: keep the stored command, or none for a new task. Null clears it. */
  gateScript: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  precheck: Schema.optional(Schema.NullOr(ScheduledTaskPrecheckInput)).annotate({
    description:
      "Command run in the project root before dispatch. Omit to keep stored; null clears.",
  }),
  missedRunGraceMinutes: Schema.optional(
    Schema.NullOr(ScheduledTaskMissedRunGraceMinutes),
  ).annotate({
    description: `Minutes after a missed fixed-time, cron, or RRULE run it may still run once. Default ${SCHEDULED_TASK_DEFAULT_MISSED_RUN_GRACE_MINUTES}. Omit to keep stored; null clears back to default.`,
  }),
  capabilities: ScheduledTaskCapabilities,
  createdBy: Schema.optional(OrchestrationV2Actor),
  creationSource: Schema.optional(OrchestrationV2CreationSource),
  /** Kept from the save that creates the task; later saves do not change it. */
  createdFrom: Schema.optional(OrchestrationV2ThreadReference),
});
export type ScheduledTaskUpsertInput = typeof ScheduledTaskUpsertInput.Type;

export const ScheduledTaskSetEnabledInput = Schema.Struct({
  id: ScheduledTaskId,
  enabled: Schema.Boolean,
  capabilities: ScheduledTaskCapabilities,
});
export type ScheduledTaskSetEnabledInput = typeof ScheduledTaskSetEnabledInput.Type;

export const ScheduledTaskDeleteInput = Schema.Struct({
  id: ScheduledTaskId,
});
export type ScheduledTaskDeleteInput = typeof ScheduledTaskDeleteInput.Type;

export const ScheduledTaskRunNowInput = Schema.Struct({
  id: ScheduledTaskId,
  skipPrecheck: Schema.optional(Schema.Boolean).annotate({
    description: "Skip the task's precheck command for this manual run only. Defaults to false.",
  }),
  capabilities: ScheduledTaskCapabilities,
});
export type ScheduledTaskRunNowInput = typeof ScheduledTaskRunNowInput.Type;

export const ScheduledTaskRotateWebhookTokenInput = Schema.Struct({
  id: ScheduledTaskId,
  capabilities: ScheduledTaskCapabilities,
});
export type ScheduledTaskRotateWebhookTokenInput = typeof ScheduledTaskRotateWebhookTokenInput.Type;

export const ScheduledTaskWebhookDeliveryId = TrimmedNonEmptyString.pipe(
  Schema.brand("ScheduledTaskWebhookDeliveryId"),
);
export type ScheduledTaskWebhookDeliveryId = typeof ScheduledTaskWebhookDeliveryId.Type;

export const ScheduledTaskWebhookDeliveryOutcome = Schema.Literals([
  "accepted",
  "dispatch_failed",
  "skipped",
  "duplicate",
  "coalesced",
  "rejected_signature",
  "disabled",
  "rate_limited",
  "expired",
  "filtered",
]);
export type ScheduledTaskWebhookDeliveryOutcome = typeof ScheduledTaskWebhookDeliveryOutcome.Type;

export const ScheduledTaskWebhookDeliverySummary = Schema.Struct({
  id: ScheduledTaskWebhookDeliveryId,
  taskId: ScheduledTaskId,
  receivedAt: IsoDateTime,
  method: TrimmedNonEmptyString,
  contentType: Schema.NullOr(Schema.String),
  bodyBytes: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  // Any string, so an outcome added later doesn't break a client's whole list.
  outcome: Schema.Union([ScheduledTaskWebhookDeliveryOutcome, Schema.String]),
  signatureVerified: Schema.Boolean,
  pendingWindow: Schema.optional(Schema.Boolean),
  missingFields: Schema.Array(Schema.String),
  error: Schema.NullOr(Schema.String),
});
export type ScheduledTaskWebhookDeliverySummary = typeof ScheduledTaskWebhookDeliverySummary.Type;

export const ScheduledTaskWebhookDelivery = Schema.Struct({
  ...ScheduledTaskWebhookDeliverySummary.fields,
  query: Schema.String,
  headers: Schema.Record(Schema.String, Schema.String),
  body: Schema.String,
  bodyTruncated: Schema.Boolean,
  renderedPrompt: Schema.NullOr(Schema.String),
});
export type ScheduledTaskWebhookDelivery = typeof ScheduledTaskWebhookDelivery.Type;

export const ScheduledTaskListWebhookDeliveriesInput = Schema.Struct({
  id: ScheduledTaskId,
  /**
   * Sent by clients that decode any outcome. Shipped clients decode a closed
   * list and fail on the whole response, so without it the server leaves out
   * rows with outcomes they don't know.
   */
  acceptAnyOutcome: Schema.optional(Schema.Boolean),
});
export type ScheduledTaskListWebhookDeliveriesInput =
  typeof ScheduledTaskListWebhookDeliveriesInput.Type;

export const ScheduledTaskListWebhookDeliveriesResult = Schema.Struct({
  deliveries: Schema.Array(ScheduledTaskWebhookDeliverySummary),
});
export type ScheduledTaskListWebhookDeliveriesResult =
  typeof ScheduledTaskListWebhookDeliveriesResult.Type;

export const ScheduledTaskGetWebhookDeliveryInput = Schema.Struct({
  id: ScheduledTaskId,
  deliveryId: ScheduledTaskWebhookDeliveryId,
  acceptAnyOutcome: Schema.optional(Schema.Boolean),
});
export type ScheduledTaskGetWebhookDeliveryInput = typeof ScheduledTaskGetWebhookDeliveryInput.Type;

export const ScheduledTaskGetWebhookDeliveryResult = Schema.Struct({
  delivery: ScheduledTaskWebhookDelivery,
});
export type ScheduledTaskGetWebhookDeliveryResult =
  typeof ScheduledTaskGetWebhookDeliveryResult.Type;

export const ScheduledTaskMutationResult = Schema.Struct({
  task: ScheduledTask,
});
export type ScheduledTaskMutationResult = typeof ScheduledTaskMutationResult.Type;

export const ScheduledTaskDeleteResult = Schema.Struct({
  id: ScheduledTaskId,
});
export type ScheduledTaskDeleteResult = typeof ScheduledTaskDeleteResult.Type;

export const ScheduledTaskRunNowResult = Schema.Struct({
  task: ScheduledTask,
});
export type ScheduledTaskRunNowResult = typeof ScheduledTaskRunNowResult.Type;

export class ScheduledTaskError extends Schema.TaggedError<ScheduledTaskError>()(
  "ScheduledTaskError",
  {
    message: Schema.String,
    taskId: Schema.optional(ScheduledTaskId),
    cause: Schema.optional(Schema.Defect()),
  },
) {}
