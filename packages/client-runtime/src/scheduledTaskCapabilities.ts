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
