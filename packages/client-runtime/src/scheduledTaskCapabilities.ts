import type {
  ExecutionEnvironmentCapabilities,
  ScheduledTaskListCapability,
} from "@t3tools/contracts";

/**
 * Capabilities this client can decode. Sent on scheduled task list/subscribe and
 * mutation inputs so the server returns cron/RRULE tasks and keeps precheck skip
 * outcomes instead of adapting them to legacy-safe shapes.
 */
export const SCHEDULED_TASK_CLIENT_CAPABILITIES: ReadonlyArray<ScheduledTaskListCapability> = [
  "cron",
  "rrule",
  "precheck",
];

/** Whether the environment saves scheduled task prechecks; absent or false on legacy servers. */
export function scheduledTaskPrecheckSupported(
  capabilities: Pick<ExecutionEnvironmentCapabilities, "scheduledTaskPrecheck"> | null | undefined,
): boolean {
  return capabilities?.scheduledTaskPrecheck === true;
}

/** Whether the environment saves per-task missed-run grace minutes; absent or false on legacy servers. */
export function scheduledTaskMissedRunGraceSupported(
  capabilities:
    | Pick<ExecutionEnvironmentCapabilities, "scheduledTaskMissedRunGrace">
    | null
    | undefined,
): boolean {
  return capabilities?.scheduledTaskMissedRunGrace === true;
}

/** Whether the environment honors `skipPrecheck` on manual `runNow`; absent or false on legacy servers. */
export function scheduledTaskSkipPrecheckSupported(
  capabilities:
    | Pick<ExecutionEnvironmentCapabilities, "scheduledTaskSkipPrecheck">
    | null
    | undefined,
): boolean {
  return capabilities?.scheduledTaskSkipPrecheck === true;
}
