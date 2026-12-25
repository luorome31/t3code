import type {
  BotFollowUpPolicy,
  BotGroupDelivery,
  BotGroupMemberExecutionStatus,
  BotItemStatus,
  BotRunStatus,
  ScheduledTask,
} from "@t3tools/contracts";
import { msg, type Msg } from "gt-react-native";

export const GROUP_ITEM_STATUS_LABELS: Record<BotItemStatus, string | Msg> = {
  open: msg({ context: "bot item status" })`Planned`,
  in_progress: msg({ context: "bot item status" })`In progress`,
  waiting: msg({ context: "bot item status" })`Waiting`,
  needs_you: msg({ context: "bot item status" })`Needs you`,
  done: msg({ context: "bot item status" })`Done`,
  closed: msg({ context: "bot item status" })`Closed`,
};

export const GROUP_ITEM_ASSIGNEE_LABELS: Record<"user" | "bot", string | Msg> = {
  bot: msg({ context: "bot item assignee" })`Bot`,
  user: msg({ context: "bot item assignee" })`You`,
};

export const GROUP_RUN_STATUS_LABELS: Record<BotRunStatus, string | Msg> = {
  queued: msg({ context: "bot run status" })`Queued`,
  running: msg({ context: "bot run status" })`Running`,
  needs_you: msg({ context: "bot run status" })`Needs you`,
  waiting: msg({ context: "bot run status" })`Waiting`,
  succeeded: msg({ context: "bot run status" })`Succeeded`,
  failed: msg({ context: "bot run status" })`Failed`,
  skipped: msg({ context: "bot run status" })`Skipped`,
  cancelled: msg({ context: "bot run status" })`Cancelled`,
};

export const GROUP_MEMBER_STATUS_LABELS: Record<BotGroupMemberExecutionStatus, string | Msg> = {
  idle: msg({ context: "bot group member status" })`Idle`,
  queued: msg({ context: "bot group member status" })`Queued`,
  running: msg({ context: "bot group member status" })`Running`,
  needs_you: msg({ context: "bot group member status" })`Needs you`,
  waiting: msg({ context: "bot group member status" })`Waiting`,
};

export const GROUP_DELIVERY_LABELS: Record<NonNullable<BotGroupDelivery["delivery"]>, string | Msg> = {
  started: msg({ context: "bot group message delivery" })`Started`,
  queued: msg({ context: "bot group message delivery" })`Queued`,
  steered: msg({ context: "bot group message delivery" })`Steered`,
  restarted: msg({ context: "bot group message delivery" })`Restarted`,
};

export const GROUP_FOLLOW_UP_POLICY_LABELS: Record<BotFollowUpPolicy, string | Msg> = {
  queue: msg({ context: "bot busy follow-up policy" })`Queue`,
  steer: msg({ context: "bot busy follow-up policy" })`Steer`,
};

export const GROUP_FOLLOW_UP_POLICY_DESCRIPTIONS: Record<BotFollowUpPolicy, string | Msg> = {
  queue: msg`Wait for the current turn to finish before handling a new message.`,
  steer: msg`Send a new message into the turn the bot is already running.`,
};

export const GROUP_TASK_STATUS_LABELS: Record<ScheduledTask["lastRunStatus"], string | Msg> = {
  never: msg({ context: "bot automation status" })`Never run`,
  running: msg({ context: "bot automation status" })`Running`,
  succeeded: msg({ context: "bot automation status" })`Succeeded`,
  failed: msg({ context: "bot automation status" })`Failed`,
  skipped: msg({ context: "bot automation status" })`Skipped`,
};
