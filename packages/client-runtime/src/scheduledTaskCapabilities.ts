import type { ScheduledTaskListCapability } from "@t3tools/contracts";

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
