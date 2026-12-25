import { msg, type Msg } from "gt-react";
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

export const BOT_ITEM_STATUS_LABELS: Record<BotItemStatus, string | Msg> = {
  open: msg({ context: "bot item status" })`Planned`,
  in_progress: msg({ context: "bot item status" })`In progress`,
  waiting: msg({ context: "bot item status" })`Waiting`,
  needs_you: msg({ context: "bot item status" })`Needs you`,
  done: msg({ context: "bot item status" })`Done`,
  closed: msg({ context: "bot item status" })`Closed`,
};

export const BOT_ITEM_ASSIGNEE_LABELS: Record<BotItemAssignee, string | Msg> = {
  bot: msg({ context: "bot item assignee" })`Bot`,
  user: msg({ context: "bot item assignee" })`You`,
};

export function botItemStatusBadgeVariant(status: BotItemStatus) {
  if (status === "needs_you") return "warning" as const;
  if (status === "in_progress") return "info" as const;
  if (status === "waiting") return "outline" as const;
  if (status === "done" || status === "closed") return "success" as const;
  return "secondary" as const;
}

export const BOT_RUN_STATUS_LABELS: Record<BotRunStatus, string | Msg> = {
  queued: msg({ context: "bot run status" })`Queued`,
  running: msg({ context: "bot run status" })`Running`,
  needs_you: msg({ context: "bot run status" })`Needs you`,
  waiting: msg({ context: "bot run status" })`Waiting`,
  succeeded: msg({ context: "bot run status" })`Succeeded`,
  failed: msg({ context: "bot run status" })`Failed`,
  skipped: msg({ context: "bot run status" })`Skipped`,
  cancelled: msg({ context: "bot run status" })`Cancelled`,
};

export function botRunStatusVariant(status: BotRunStatus) {
  if (status === "failed") return "error" as const;
  if (status === "succeeded") return "success" as const;
  if (status === "running") return "info" as const;
  if (status === "needs_you") return "warning" as const;
  return isTerminalBotRunStatus(status) ? ("outline" as const) : ("secondary" as const);
}

export const BOT_GROUP_MEMBER_STATUS_LABELS: Record<BotGroupMemberExecutionStatus, string | Msg> = {
  idle: msg({ context: "bot group member status" })`Idle`,
  queued: msg({ context: "bot group member status" })`Queued`,
  running: msg({ context: "bot group member status" })`Running`,
  needs_you: msg({ context: "bot group member status" })`Needs you`,
  waiting: msg({ context: "bot group member status" })`Waiting`,
};

export function botGroupMemberStatusVariant(status: BotGroupMemberExecutionStatus) {
  if (status === "needs_you") return "warning" as const;
  if (status === "running") return "info" as const;
  if (status === "queued") return "secondary" as const;
  return "outline" as const;
}

export const BOT_GROUP_DELIVERY_LABELS: Record<
  NonNullable<BotGroupDelivery["delivery"]>,
  string | Msg
> = {
  started: msg({ context: "bot group message delivery" })`Started`,
  queued: msg({ context: "bot group message delivery" })`Queued`,
  steered: msg({ context: "bot group message delivery" })`Steered`,
  restarted: msg({ context: "bot group message delivery" })`Restarted`,
};

export const BOT_FOLLOW_UP_POLICY_LABELS: Record<BotFollowUpPolicy, string | Msg> = {
  queue: msg({ context: "bot busy follow-up policy" })`Queue`,
  steer: msg({ context: "bot busy follow-up policy" })`Steer`,
};

export const BOT_FOLLOW_UP_POLICY_DESCRIPTIONS: Record<BotFollowUpPolicy, string | Msg> = {
  queue: msg`Wait for the current turn to finish before handling a new message.`,
  steer: msg`Send a new message into the turn the bot is already running.`,
};

export const BOT_AUTOMATION_TASK_STATUS_LABELS: Record<ScheduledTask["lastRunStatus"], string | Msg> = {
  never: msg({ context: "bot automation status" })`Never run`,
  running: msg({ context: "bot automation status" })`Running`,
  succeeded: msg({ context: "bot automation status" })`Succeeded`,
  failed: msg({ context: "bot automation status" })`Failed`,
  skipped: msg({ context: "bot automation status" })`Skipped`,
};

export function botAutomationTaskStatusVariant(status: ScheduledTask["lastRunStatus"]) {
  if (status === "failed") return "error" as const;
  if (status === "succeeded") return "success" as const;
  if (status === "running") return "info" as const;
  return "outline" as const;
}

export const BOT_AUTOMATION_STATUS_LABELS: Record<BotAutomationRunState, string | Msg> = {
  never: msg({ context: "bot automation status" })`Never run`,
  succeeded: msg({ context: "bot automation status" })`Succeeded`,
  failed: msg({ context: "bot automation status" })`Failed`,
  skipped: msg({ context: "bot automation status" })`Skipped`,
};

export const BOT_AUTOMATION_REASON_LABELS: Record<BotAutomationReasonCode, string | Msg> = {
  disabled: msg`This automation is turned off.`,
  busy: msg`The bot is busy with another run. Try again when it finishes.`,
  tool_policy: msg`The bot's tool policy does not allow this automation.`,
  bots_disabled: msg`Bots are disabled in Settings.`,
  no_new_conversations: msg`No new conversations since the last upkeep run.`,
  proposal_required: msg`New conversations need a memory proposal. Review the proposal below.`,
  not_due: msg`This automation is not due yet.`,
};

export function botAutomationStatusVariant(status: BotAutomationRunState) {
  if (status === "failed") return "error" as const;
  if (status === "succeeded") return "success" as const;
  return "outline" as const;
}

export const BOT_SUGGESTION_STATUS_LABELS: Record<BotSuggestionStatus, string | Msg> = {
  new: msg({ context: "bot suggestion status" })`New`,
  dismissed: msg({ context: "bot suggestion status" })`Dismissed`,
  converted: msg({ context: "bot suggestion status" })`Converted`,
};

export const BOT_SUGGESTION_ACTION_KIND_LABELS: Record<BotSuggestionActionKind, string | Msg> = {
  create_item: msg({ context: "bot suggestion action kind" })`Create item`,
  start_thread: msg({ context: "bot suggestion action kind" })`Start thread`,
  review: msg({ context: "bot suggestion action kind" })`Review`,
  none: msg({ context: "bot suggestion action kind" })`No action`,
};

export const BOT_SUGGESTION_SOURCE_LABELS: Record<BotSuggestionSource, string | Msg> = {
  user: msg({ context: "bot suggestion source" })`User`,
  look_around: msg({ context: "bot suggestion source" })`Look around`,
  model: msg({ context: "bot suggestion source" })`Model`,
};

export const BOT_SUGGESTION_EVIDENCE_KIND_LABELS: Record<BotSuggestionEvidenceKind, string | Msg> = {
  thread: msg({ context: "bot suggestion evidence kind" })`Thread`,
  item: msg({ context: "bot suggestion evidence kind" })`Item`,
  project: msg({ context: "bot suggestion evidence kind" })`Project`,
  pull_request: msg({ context: "bot suggestion evidence kind" })`Pull request`,
  issue: msg({ context: "bot suggestion evidence kind" })`Issue`,
  note: msg({ context: "bot suggestion evidence kind" })`Note`,
};

export function botSuggestionStatusVariant(status: BotSuggestionStatus) {
  if (status === "converted") return "success" as const;
  if (status === "dismissed") return "outline" as const;
  return "info" as const;
}

export const BOT_TOOL_CAPABILITY_LABELS: Record<BotToolCapability, string | Msg> = {
  look_around: msg({ context: "bot tool capability" })`Look around`,
  memory_upkeep: msg({ context: "bot tool capability" })`Memory upkeep`,
  skills: msg({ context: "bot tool capability" })`Skills`,
  items: msg({ context: "bot tool capability" })`Items`,
  messaging: msg({ context: "bot tool capability" })`Messaging`,
  templates: msg({ context: "bot tool capability" })`Templates`,
  suggestions: msg({ context: "bot tool capability" })`Suggestions`,
  threads: msg({ context: "bot tool capability" })`Threads`,
  tool_policy: msg({ context: "bot tool capability" })`Tool policy`,
};

export const BOT_TOOL_POLICY_MODE_LABELS: Record<BotToolPolicyMode, string | Msg> = {
  inherit: msg({ context: "bot tool policy mode" })`Inherit`,
  override: msg({ context: "bot tool policy mode" })`Override`,
};

export const BOT_UPKEEP_FREQUENCY_LABELS: Record<BotUpkeepFrequency, string | Msg> = {
  off: msg({ context: "bot upkeep frequency" })`Off`,
  daily: msg({ context: "bot upkeep frequency" })`Daily`,
  weekly: msg({ context: "bot upkeep frequency" })`Weekly`,
};

export const BOT_IMPORT_LAYOUT_LABELS: Record<BotImportLayout, string | Msg> = {
  orca: msg({ context: "bot import layout" })`Orca`,
  openclaw: msg({ context: "bot import layout" })`OpenClaw`,
  hermes: msg({ context: "bot import layout" })`Hermes`,
  generic: msg({ context: "bot import layout" })`Generic`,
  unknown: msg({ context: "bot import layout" })`Unknown`,
};

export const BOT_IMPORT_FILE_KIND_LABELS: Record<BotImportFileKind, string | Msg> = {
  soul: msg({ context: "bot import file kind" })`Soul`,
  memory: msg({ context: "bot import file kind" })`Memory`,
  skill: msg({ context: "bot import file kind" })`Skill`,
};

const BOT_IMPORT_SKIP_REASON_LABELS: Record<string, string | Msg> = {
  credential_file_skipped: msg({ context: "bot import skip reason" })`Credentials skipped`,
  symlink_skipped: msg({ context: "bot import skip reason" })`Symlink skipped`,
  not_a_file: msg({ context: "bot import skip reason" })`Not a file`,
  file_too_large: msg({ context: "bot import skip reason" })`File too large`,
  skill_limit_reached: msg({ context: "bot import skip reason" })`Skill limit reached`,
  unsupported_file_type: msg({ context: "bot import skip reason" })`Unsupported file type`,
  invalid_skill_name: msg({ context: "bot import skip reason" })`Invalid skill name`,
  invalid_content: msg({ context: "bot import skip reason" })`Invalid content`,
  invalid_skill: msg({ context: "bot import skip reason" })`Invalid skill`,
  no_supported_skill_file: msg({ context: "bot import skip reason" })`No supported skill file`,
  ambiguous_skill_folder: msg({ context: "bot import skip reason" })`Ambiguous skill folder`,
  too_large_for_bot_home: msg({ context: "bot import skip reason" })`Too large for bot home`,
  skill_too_large: msg({ context: "bot import skip reason" })`Skill file too large`,
};

export function botImportSkipReasonLabel(reason: string): string | Msg {
  return BOT_IMPORT_SKIP_REASON_LABELS[reason] ?? reason;
}

export const BOT_HOME_FILE_REVISION_SOURCE_LABELS: Record<BotHomeFileRevision["source"], string | Msg> = {
  user: msg({ context: "bot home file revision source" })`User`,
  agent: msg({ context: "bot home file revision source" })`Agent`,
};

export const WEEKDAY_SHORT = [
  msg({ context: "two-letter Sunday" })`Su`,
  msg({ context: "two-letter Monday" })`Mo`,
  msg({ context: "two-letter Tuesday" })`Tu`,
  msg({ context: "two-letter Wednesday" })`We`,
  msg({ context: "two-letter Thursday" })`Th`,
  msg({ context: "two-letter Friday" })`Fr`,
  msg({ context: "two-letter Saturday" })`Sa`,
] as const;

// Shows Monday first, matching the scheduled tasks weekday picker.
export const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;
