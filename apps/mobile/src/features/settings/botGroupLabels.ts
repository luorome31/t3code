import type {
  BotFollowUpPolicy,
  BotGroupDelivery,
  BotGroupMemberExecutionStatus,
  BotItemStatus,
  BotRunStatus,
  ScheduledTask,
} from "@t3tools/contracts";
import { msg } from "gt-react-native";

export const GROUP_ITEM_STATUS_LABELS: Record<BotItemStatus, string> = {
  open: msg("Planned", { $context: "bot item status" }),
  in_progress: msg("In progress", { $context: "bot item status" }),
  waiting: msg("Waiting", { $context: "bot item status" }),
  needs_you: msg("Needs you", { $context: "bot item status" }),
  done: msg("Done", { $context: "bot item status" }),
  closed: msg("Closed", { $context: "bot item status" }),
};

export const GROUP_ITEM_ASSIGNEE_LABELS: Record<"user" | "bot", string> = {
  bot: msg("Bot", { $context: "bot item assignee" }),
  user: msg("You", { $context: "bot item assignee" }),
};

export const GROUP_RUN_STATUS_LABELS: Record<BotRunStatus, string> = {
  queued: msg("Queued", { $context: "bot run status" }),
  running: msg("Running", { $context: "bot run status" }),
  needs_you: msg("Needs you", { $context: "bot run status" }),
  waiting: msg("Waiting", { $context: "bot run status" }),
  succeeded: msg("Succeeded", { $context: "bot run status" }),
  failed: msg("Failed", { $context: "bot run status" }),
  skipped: msg("Skipped", { $context: "bot run status" }),
  cancelled: msg("Cancelled", { $context: "bot run status" }),
};

export const GROUP_MEMBER_STATUS_LABELS: Record<BotGroupMemberExecutionStatus, string> = {
  idle: msg("Idle", { $context: "bot group member status" }),
  queued: msg("Queued", { $context: "bot group member status" }),
  running: msg("Running", { $context: "bot group member status" }),
  needs_you: msg("Needs you", { $context: "bot group member status" }),
  waiting: msg("Waiting", { $context: "bot group member status" }),
};

export const GROUP_DELIVERY_LABELS: Record<NonNullable<BotGroupDelivery["delivery"]>, string> = {
  started: msg("Started", { $context: "bot group message delivery" }),
  queued: msg("Queued", { $context: "bot group message delivery" }),
  steered: msg("Steered", { $context: "bot group message delivery" }),
  restarted: msg("Restarted", { $context: "bot group message delivery" }),
};

export const GROUP_FOLLOW_UP_POLICY_LABELS: Record<BotFollowUpPolicy, string> = {
  queue: msg("Queue", { $context: "bot busy follow-up policy" }),
  steer: msg("Steer", { $context: "bot busy follow-up policy" }),
};

export const GROUP_FOLLOW_UP_POLICY_DESCRIPTIONS: Record<BotFollowUpPolicy, string> = {
  queue: msg("Wait for the current turn to finish before handling a new message."),
  steer: msg("Send a new message into the turn the bot is already running."),
};

export const GROUP_TASK_STATUS_LABELS: Record<ScheduledTask["lastRunStatus"], string> = {
  never: msg("Never run", { $context: "bot automation status" }),
  running: msg("Running", { $context: "bot automation status" }),
  succeeded: msg("Succeeded", { $context: "bot automation status" }),
  failed: msg("Failed", { $context: "bot automation status" }),
  skipped: msg("Skipped", { $context: "bot automation status" }),
};
