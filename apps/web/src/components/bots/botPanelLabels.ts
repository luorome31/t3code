import { msg } from "gt-react";
import { isTerminalBotRunStatus, type BotAutomationRunState } from "@t3tools/client-runtime/bots";
import type {
  BotFollowUpPolicy,
  BotGroupDelivery,
  BotGroupMemberExecutionStatus,
  BotHomeFileRevision,
  BotImportFileKind,
  BotImportLayout,
  BotItemAssignee,
  BotItemStatus,
  BotSuggestionActionKind,
  BotSuggestionEvidenceKind,
  BotSuggestionSource,
  BotSuggestionStatus,
  BotToolCapability,
  BotToolPolicyMode,
  BotRunStatus,
  BotUpkeepFrequency,
  ScheduledTask,
} from "@t3tools/contracts";
import type { BotAutomationReasonCode } from "./botIntelligence.logic";

export const BOT_ITEM_STATUS_LABELS: Record<BotItemStatus, string> = {
  open: msg("Planned", { $context: "bot item status" }),
  in_progress: msg("In progress", { $context: "bot item status" }),
  waiting: msg("Waiting", { $context: "bot item status" }),
  needs_you: msg("Needs you", { $context: "bot item status" }),
  done: msg("Done", { $context: "bot item status" }),
  closed: msg("Closed", { $context: "bot item status" }),
};

export const BOT_ITEM_ASSIGNEE_LABELS: Record<BotItemAssignee, string> = {
  bot: msg("Bot", { $context: "bot item assignee" }),
  user: msg("You", { $context: "bot item assignee" }),
};

export function botItemStatusBadgeVariant(status: BotItemStatus) {
  if (status === "needs_you") return "warning" as const;
  if (status === "in_progress") return "info" as const;
  if (status === "waiting") return "outline" as const;
  if (status === "done" || status === "closed") return "success" as const;
  return "secondary" as const;
}

export const BOT_RUN_STATUS_LABELS: Record<BotRunStatus, string> = {
  queued: msg("Queued", { $context: "bot run status" }),
  running: msg("Running", { $context: "bot run status" }),
  needs_you: msg("Needs you", { $context: "bot run status" }),
  waiting: msg("Waiting", { $context: "bot run status" }),
  succeeded: msg("Succeeded", { $context: "bot run status" }),
  failed: msg("Failed", { $context: "bot run status" }),
  skipped: msg("Skipped", { $context: "bot run status" }),
  cancelled: msg("Cancelled", { $context: "bot run status" }),
};

export function botRunStatusVariant(status: BotRunStatus) {
  if (status === "failed") return "error" as const;
  if (status === "succeeded") return "success" as const;
  if (status === "running") return "info" as const;
  if (status === "needs_you") return "warning" as const;
  return isTerminalBotRunStatus(status) ? ("outline" as const) : ("secondary" as const);
}

export const BOT_GROUP_MEMBER_STATUS_LABELS: Record<BotGroupMemberExecutionStatus, string> = {
  idle: msg("Idle", { $context: "bot group member status" }),
  queued: msg("Queued", { $context: "bot group member status" }),
  running: msg("Running", { $context: "bot group member status" }),
  needs_you: msg("Needs you", { $context: "bot group member status" }),
  waiting: msg("Waiting", { $context: "bot group member status" }),
};

export function botGroupMemberStatusVariant(status: BotGroupMemberExecutionStatus) {
  if (status === "needs_you") return "warning" as const;
  if (status === "running") return "info" as const;
  if (status === "queued") return "secondary" as const;
  return "outline" as const;
}

export const BOT_GROUP_DELIVERY_LABELS: Record<
  NonNullable<BotGroupDelivery["delivery"]>,
  string
> = {
  started: msg("Started", { $context: "bot group message delivery" }),
  queued: msg("Queued", { $context: "bot group message delivery" }),
  steered: msg("Steered", { $context: "bot group message delivery" }),
  restarted: msg("Restarted", { $context: "bot group message delivery" }),
};

export const BOT_FOLLOW_UP_POLICY_LABELS: Record<BotFollowUpPolicy, string> = {
  queue: msg("Queue", { $context: "bot busy follow-up policy" }),
  steer: msg("Steer", { $context: "bot busy follow-up policy" }),
};

export const BOT_FOLLOW_UP_POLICY_DESCRIPTIONS: Record<BotFollowUpPolicy, string> = {
  queue: msg("Wait for the current turn to finish before handling a new message."),
  steer: msg("Send a new message into the turn the bot is already running."),
};

export const BOT_AUTOMATION_TASK_STATUS_LABELS: Record<ScheduledTask["lastRunStatus"], string> = {
  never: msg("Never run", { $context: "bot automation status" }),
  running: msg("Running", { $context: "bot automation status" }),
  succeeded: msg("Succeeded", { $context: "bot automation status" }),
  failed: msg("Failed", { $context: "bot automation status" }),
  skipped: msg("Skipped", { $context: "bot automation status" }),
};

export function botAutomationTaskStatusVariant(status: ScheduledTask["lastRunStatus"]) {
  if (status === "failed") return "error" as const;
  if (status === "succeeded") return "success" as const;
  if (status === "running") return "info" as const;
  return "outline" as const;
}

export const BOT_AUTOMATION_STATUS_LABELS: Record<BotAutomationRunState, string> = {
  never: msg("Never run", { $context: "bot automation status" }),
  succeeded: msg("Succeeded", { $context: "bot automation status" }),
  failed: msg("Failed", { $context: "bot automation status" }),
  skipped: msg("Skipped", { $context: "bot automation status" }),
};

export const BOT_AUTOMATION_REASON_LABELS: Record<BotAutomationReasonCode, string> = {
  disabled: msg("This automation is turned off."),
  busy: msg("The bot is busy with another run. Try again when it finishes."),
  tool_policy: msg("The bot's tool policy does not allow this automation."),
  bots_disabled: msg("Bots are disabled in Settings."),
  no_new_conversations: msg("No new conversations since the last upkeep run."),
  proposal_required: msg("New conversations need a memory proposal. Review the proposal below."),
  not_due: msg("This automation is not due yet."),
};

export function botAutomationStatusVariant(status: BotAutomationRunState) {
  if (status === "failed") return "error" as const;
  if (status === "succeeded") return "success" as const;
  return "outline" as const;
}

export const BOT_SUGGESTION_STATUS_LABELS: Record<BotSuggestionStatus, string> = {
  new: msg("New", { $context: "bot suggestion status" }),
  dismissed: msg("Dismissed", { $context: "bot suggestion status" }),
  converted: msg("Converted", { $context: "bot suggestion status" }),
};

export const BOT_SUGGESTION_ACTION_KIND_LABELS: Record<BotSuggestionActionKind, string> = {
  create_item: msg("Create item", { $context: "bot suggestion action kind" }),
  start_thread: msg("Start thread", { $context: "bot suggestion action kind" }),
  review: msg("Review", { $context: "bot suggestion action kind" }),
  none: msg("No action", { $context: "bot suggestion action kind" }),
};

export const BOT_SUGGESTION_SOURCE_LABELS: Record<BotSuggestionSource, string> = {
  user: msg("User", { $context: "bot suggestion source" }),
  look_around: msg("Look around", { $context: "bot suggestion source" }),
  model: msg("Model", { $context: "bot suggestion source" }),
};

export const BOT_SUGGESTION_EVIDENCE_KIND_LABELS: Record<BotSuggestionEvidenceKind, string> = {
  thread: msg("Thread", { $context: "bot suggestion evidence kind" }),
  item: msg("Item", { $context: "bot suggestion evidence kind" }),
  project: msg("Project", { $context: "bot suggestion evidence kind" }),
  pull_request: msg("Pull request", { $context: "bot suggestion evidence kind" }),
  issue: msg("Issue", { $context: "bot suggestion evidence kind" }),
  note: msg("Note", { $context: "bot suggestion evidence kind" }),
};

export function botSuggestionStatusVariant(status: BotSuggestionStatus) {
  if (status === "converted") return "success" as const;
  if (status === "dismissed") return "outline" as const;
  return "info" as const;
}

export const BOT_TOOL_CAPABILITY_LABELS: Record<BotToolCapability, string> = {
  look_around: msg("Look around", { $context: "bot tool capability" }),
  memory_upkeep: msg("Memory upkeep", { $context: "bot tool capability" }),
  skills: msg("Skills", { $context: "bot tool capability" }),
  items: msg("Items", { $context: "bot tool capability" }),
  messaging: msg("Messaging", { $context: "bot tool capability" }),
  templates: msg("Templates", { $context: "bot tool capability" }),
  suggestions: msg("Suggestions", { $context: "bot tool capability" }),
  threads: msg("Threads", { $context: "bot tool capability" }),
  tool_policy: msg("Tool policy", { $context: "bot tool capability" }),
};

export const BOT_TOOL_POLICY_MODE_LABELS: Record<BotToolPolicyMode, string> = {
  inherit: msg("Inherit", { $context: "bot tool policy mode" }),
  override: msg("Override", { $context: "bot tool policy mode" }),
};

export const BOT_UPKEEP_FREQUENCY_LABELS: Record<BotUpkeepFrequency, string> = {
  off: msg("Off", { $context: "bot upkeep frequency" }),
  daily: msg("Daily", { $context: "bot upkeep frequency" }),
  weekly: msg("Weekly", { $context: "bot upkeep frequency" }),
};

export const BOT_IMPORT_LAYOUT_LABELS: Record<BotImportLayout, string> = {
  orca: msg("Orca", { $context: "bot import layout" }),
  openclaw: msg("OpenClaw", { $context: "bot import layout" }),
  hermes: msg("Hermes", { $context: "bot import layout" }),
  generic: msg("Generic", { $context: "bot import layout" }),
  unknown: msg("Unknown", { $context: "bot import layout" }),
};

export const BOT_IMPORT_FILE_KIND_LABELS: Record<BotImportFileKind, string> = {
  soul: msg("Soul", { $context: "bot import file kind" }),
  memory: msg("Memory", { $context: "bot import file kind" }),
  skill: msg("Skill", { $context: "bot import file kind" }),
};

const BOT_IMPORT_SKIP_REASON_LABELS: Record<string, string> = {
  credential_file_skipped: msg("Credentials skipped", { $context: "bot import skip reason" }),
  symlink_skipped: msg("Symlink skipped", { $context: "bot import skip reason" }),
  not_a_file: msg("Not a file", { $context: "bot import skip reason" }),
  file_too_large: msg("File too large", { $context: "bot import skip reason" }),
  skill_limit_reached: msg("Skill limit reached", { $context: "bot import skip reason" }),
  unsupported_file_type: msg("Unsupported file type", { $context: "bot import skip reason" }),
  invalid_skill_name: msg("Invalid skill name", { $context: "bot import skip reason" }),
  invalid_content: msg("Invalid content", { $context: "bot import skip reason" }),
  invalid_skill: msg("Invalid skill", { $context: "bot import skip reason" }),
  no_supported_skill_file: msg("No supported skill file", { $context: "bot import skip reason" }),
  ambiguous_skill_folder: msg("Ambiguous skill folder", { $context: "bot import skip reason" }),
  too_large_for_bot_home: msg("Too large for bot home", { $context: "bot import skip reason" }),
  skill_too_large: msg("Skill file too large", { $context: "bot import skip reason" }),
};

export function botImportSkipReasonLabel(reason: string): string {
  return BOT_IMPORT_SKIP_REASON_LABELS[reason] ?? reason;
}

export const BOT_HOME_FILE_REVISION_SOURCE_LABELS: Record<BotHomeFileRevision["source"], string> = {
  user: msg("User", { $context: "bot home file revision source" }),
  agent: msg("Agent", { $context: "bot home file revision source" }),
};

export const WEEKDAY_SHORT = [
  msg("Su", { $context: "two-letter Sunday" }),
  msg("Mo", { $context: "two-letter Monday" }),
  msg("Tu", { $context: "two-letter Tuesday" }),
  msg("We", { $context: "two-letter Wednesday" }),
  msg("Th", { $context: "two-letter Thursday" }),
  msg("Fr", { $context: "two-letter Friday" }),
  msg("Sa", { $context: "two-letter Saturday" }),
] as const;

// Shows Monday first, matching the scheduled tasks weekday picker.
export const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;
