import {
  botGroupMemberExecutionStates,
  botItemSectionKey,
  isBotGroupMemberBusyStatus,
  parseBotGroupMentions,
} from "@t3tools/client-runtime/bots";
import { SCHEDULED_TASK_CLIENT_CAPABILITIES } from "@t3tools/client-runtime/scheduled-task-capabilities";
import {
  BOT_GROUP_MAX_MEMBERS,
  BOT_GROUP_NAME_MAX_CHARS,
  BOT_ITEM_BODY_MAX_CHARS,
  BOT_ITEM_SUGGESTED_REPLIES_MAX,
  BOT_ITEM_SUGGESTED_REPLY_MAX_CHARS,
  BOT_ITEM_TITLE_MAX_CHARS,
  BOT_ITEM_WAITING_REASON_MAX_CHARS,
  SCHEDULED_TASK_MAX_MISSED_RUN_GRACE_MINUTES,
  SCHEDULED_TASK_MIN_MISSED_RUN_GRACE_MINUTES,
  isValidIanaTimeZone,
  parseCronExpression,
  parseRruleExpression,
  type Bot,
  type BotFollowUpPolicy,
  type BotGroup,
  type BotGroupId,
  type BotGroupItem,
  type BotGroupItemAssignee,
  type BotGroupItemHandoff,
  type BotGroupItemUpsertInput,
  type BotGroupMember,
  type BotGroupMemberExecutionState,
  type BotGroupRoom,
  type BotGroupRoomId,
  type BotGroupRoomUpsertInput,
  type BotGroupSettingsInput,
  type BotGroupUpsertInput,
  type BotId,
  type BotItemStatus,
  type ProjectId,
  type ScheduledTask,
  type ScheduledTaskUpsertInput,
} from "@t3tools/contracts";

import {
  DEFAULT_SCHEDULE,
  precheckDraftIssues,
  precheckInputPatch,
  scheduleDraftForTask,
  scheduleFromDraft,
  type ScheduleDraft,
} from "./scheduledTaskDraft";

/** Leading space keeps the sentinel from matching a trimmed room id or name. */
export const WHOLE_GROUP_ROOM_VALUE = " whole-group";

export type BotGroupFollowUpChoice = "inherit" | BotFollowUpPolicy;

export interface BotGroupDraftState {
  readonly editingId: string | null;
  readonly name: string;
  readonly avatar?: string | undefined;
  readonly hadAvatar?: boolean | undefined;
  readonly homeProjectId: string;
  readonly memberBotIds: ReadonlyArray<BotId>;
  readonly mentionOnly: boolean;
  readonly quietByDefault: boolean;
  readonly followUpPolicy: BotGroupFollowUpChoice;
  readonly savedFollowUpPolicy: BotFollowUpPolicy | undefined;
}

export function emptyBotGroupDraft(homeProjectId: string): BotGroupDraftState {
  return {
    editingId: null,
    name: "",
    avatar: "",
    hadAvatar: false,
    homeProjectId,
    memberBotIds: [],
    mentionOnly: true,
    quietByDefault: true,
    followUpPolicy: "inherit",
    savedFollowUpPolicy: undefined,
  };
}

export function botGroupToDraft(group: BotGroup): BotGroupDraftState {
  const existingAvatar = group.avatar?.trim() ?? "";
  return {
    editingId: group.id,
    name: group.name,
    avatar: existingAvatar,
    hadAvatar: existingAvatar.length > 0,
    homeProjectId: group.homeProjectId,
    memberBotIds: [...group.memberBotIds],
    mentionOnly: group.settings.mentionOnly,
    quietByDefault: group.settings.quietByDefault,
    followUpPolicy: group.settings.followUpPolicy ?? "inherit",
    savedFollowUpPolicy: group.settings.followUpPolicy,
  };
}

export function botGroupFollowUpPolicyOptions(
  _draft?: Pick<BotGroupDraftState, "savedFollowUpPolicy">,
): ReadonlyArray<BotGroupFollowUpChoice> {
  return ["inherit", "steer", "queue"];
}

export type BotGroupDraftIssue =
  | "name_required"
  | "name_too_long"
  | "project_required"
  | "too_many_members"
  | "duplicate_members"
  | "unknown_member"
  | "duplicate_member_names"
  | "follow_up_required";

export function botGroupDraftIssues(
  draft: BotGroupDraftState,
  bots: ReadonlyArray<Pick<Bot, "id" | "name">>,
): ReadonlyArray<BotGroupDraftIssue> {
  const issues: Array<BotGroupDraftIssue> = [];
  const name = draft.name.trim();
  if (name.length === 0) issues.push("name_required");
  if (name.length > BOT_GROUP_NAME_MAX_CHARS) issues.push("name_too_long");
  if (draft.homeProjectId.length === 0) issues.push("project_required");
  if (draft.memberBotIds.length > BOT_GROUP_MAX_MEMBERS) issues.push("too_many_members");
  if (new Set(draft.memberBotIds).size !== draft.memberBotIds.length) {
    issues.push("duplicate_members");
  }
  const botNames = new Map(bots.map((bot) => [bot.id, bot.name.trim().toLowerCase()]));
  const seenNames = new Set<string>();
  const seenBotIds = new Set<BotId>();
  let unknown = false;
  let collision = false;
  for (const botId of draft.memberBotIds) {
    if (seenBotIds.has(botId)) continue;
    seenBotIds.add(botId);
    const botName = botNames.get(botId);
    if (botName === undefined) {
      unknown = true;
      continue;
    }
    if (seenNames.has(botName)) collision = true;
    else seenNames.add(botName);
  }
  if (unknown) issues.push("unknown_member");
  if (collision) issues.push("duplicate_member_names");
  return issues;
}

export function botGroupDraftToUpsertInput(
  draft: BotGroupDraftState,
  clientRequestId?: string,
): BotGroupUpsertInput | null {
  const name = draft.name.trim();
  if (name.length === 0 || draft.homeProjectId.length === 0) return null;
  const settings: BotGroupSettingsInput = {
    mentionOnly: draft.mentionOnly,
    quietByDefault: draft.quietByDefault,
    followUpPolicy: draft.followUpPolicy === "inherit" ? null : draft.followUpPolicy,
  };
  const avatar = (draft.avatar ?? "").trim();
  return {
    ...(draft.editingId !== null
      ? { id: draft.editingId as BotGroupId }
      : clientRequestId === undefined
        ? {}
        : { clientRequestId }),
    name,
    ...(avatar.length > 0 ? { avatar } : draft.hadAvatar ? { avatar: null } : {}),
    homeProjectId: draft.homeProjectId as ProjectId,
    memberBotIds: [...draft.memberBotIds],
    settings,
  };
}

export interface BotGroupRoomDraftState {
  readonly editingId: string | null;
  readonly name: string;
  readonly followUpPolicy: BotGroupFollowUpChoice;
}

export function emptyBotGroupRoomDraft(): BotGroupRoomDraftState {
  return { editingId: null, name: "", followUpPolicy: "inherit" };
}

export function botGroupRoomToDraft(room: BotGroupRoom): BotGroupRoomDraftState {
  return {
    editingId: room.id,
    name: room.name,
    followUpPolicy: room.settings.followUpPolicy ?? "inherit",
  };
}

export type BotGroupRoomDraftIssue = "name_required" | "name_too_long";

export function botGroupRoomDraftIssues(
  draft: BotGroupRoomDraftState,
): ReadonlyArray<BotGroupRoomDraftIssue> {
  const name = draft.name.trim();
  const issues: Array<BotGroupRoomDraftIssue> = [];
  if (name.length === 0) issues.push("name_required");
  if (name.length > BOT_GROUP_NAME_MAX_CHARS) issues.push("name_too_long");
  return issues;
}

export function botGroupRoomDraftToUpsertInput(
  draft: BotGroupRoomDraftState,
  groupId: BotGroupId,
  clientRequestId?: string,
): BotGroupRoomUpsertInput | null {
  if (botGroupRoomDraftIssues(draft).length > 0) return null;
  return {
    ...(draft.editingId !== null
      ? { id: draft.editingId as BotGroupRoomId }
      : clientRequestId === undefined
        ? {}
        : { clientRequestId }),
    groupId,
    name: draft.name.trim(),
    // Sending null resets a stored room override back to inherit.
    settings: {
      followUpPolicy: draft.followUpPolicy === "inherit" ? null : draft.followUpPolicy,
    },
  };
}

export function botGroupMessageMentionIds(
  text: string,
  members: ReadonlyArray<Pick<BotGroupMember, "botId" | "name">>,
  explicitMentionIds: ReadonlyArray<BotId>,
): ReadonlyArray<BotId> {
  const explicit = new Set(explicitMentionIds);
  const parsed = new Set(parseBotGroupMentions(text, members));
  return members
    .map((member) => member.botId)
    .filter((botId) => explicit.has(botId) || parsed.has(botId));
}

export interface BotGroupMemberExecutionSummary {
  readonly total: number;
  readonly idle: number;
  readonly queued: number;
  readonly running: number;
  readonly needsYou: number;
  readonly waiting: number;
  readonly busy: number;
}

export function summarizeBotGroupMemberExecutionStates(
  memberBotIds: ReadonlyArray<BotId>,
  states: ReadonlyArray<BotGroupMemberExecutionState>,
): BotGroupMemberExecutionSummary {
  const resolved = botGroupMemberExecutionStates(memberBotIds, states);
  const summary = {
    total: resolved.length,
    idle: 0,
    queued: 0,
    running: 0,
    needsYou: 0,
    waiting: 0,
    busy: 0,
  };
  for (const state of resolved) {
    if (isBotGroupMemberBusyStatus(state.status)) summary.busy += 1;
    switch (state.status) {
      case "idle":
        summary.idle += 1;
        break;
      case "queued":
        summary.queued += 1;
        break;
      case "running":
        summary.running += 1;
        break;
      case "needs_you":
        summary.needsYou += 1;
        break;
      case "waiting":
        summary.waiting += 1;
        break;
    }
  }
  return summary;
}

export interface BotGroupItemDraftState {
  readonly editingId: string | null;
  readonly roomId: string;
  readonly title: string;
  readonly body: string;
  readonly status: BotItemStatus;
  readonly waitingReason: string;
  readonly suggestedRepliesText: string;
  readonly assignee: string;
}

export function botGroupItemIsWaiting(status: BotItemStatus): boolean {
  return status === "waiting" || status === "needs_you";
}

export function emptyBotGroupItemDraft(
  roomId = "",
  assignee: BotId | "user" = "user",
): BotGroupItemDraftState {
  return {
    editingId: null,
    roomId,
    title: "",
    body: "",
    status: "open",
    waitingReason: "",
    suggestedRepliesText: "",
    assignee,
  };
}

export function botGroupItemToDraft(item: BotGroupItem): BotGroupItemDraftState {
  return {
    editingId: item.id,
    roomId: item.roomId ?? "",
    title: item.title,
    body: item.body,
    status: item.status,
    waitingReason: item.waitingReason ?? "",
    suggestedRepliesText: item.suggestedReplies.join("\n"),
    assignee: item.assignee.kind === "bot" ? item.assignee.botId : "user",
  };
}

export type BotGroupItemDraftIssue =
  | "title_required"
  | "title_too_long"
  | "body_too_long"
  | "waiting_reason_required"
  | "waiting_reason_too_long"
  | "too_many_replies"
  | "reply_too_long";

export function parsedBotGroupSuggestedReplies(text: string): ReadonlyArray<string> {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

export function botGroupItemDraftIssues(
  draft: BotGroupItemDraftState,
): ReadonlyArray<BotGroupItemDraftIssue> {
  const issues: Array<BotGroupItemDraftIssue> = [];
  const title = draft.title.trim();
  if (title.length === 0) issues.push("title_required");
  if (title.length > BOT_ITEM_TITLE_MAX_CHARS) issues.push("title_too_long");
  if (draft.body.length > BOT_ITEM_BODY_MAX_CHARS) issues.push("body_too_long");
  if (botGroupItemIsWaiting(draft.status)) {
    const waitingReason = draft.waitingReason.trim();
    if (waitingReason.length === 0) issues.push("waiting_reason_required");
    if (waitingReason.length > BOT_ITEM_WAITING_REASON_MAX_CHARS) {
      issues.push("waiting_reason_too_long");
    }
    const replies = parsedBotGroupSuggestedReplies(draft.suggestedRepliesText);
    if (replies.length > BOT_ITEM_SUGGESTED_REPLIES_MAX) issues.push("too_many_replies");
    if (replies.some((reply) => reply.length > BOT_ITEM_SUGGESTED_REPLY_MAX_CHARS)) {
      issues.push("reply_too_long");
    }
  }
  return issues;
}

function botGroupItemAssignee(assignee: string): BotGroupItemAssignee {
  return assignee === "user" ? { kind: "user" } : { kind: "bot", botId: assignee as BotId };
}

export function botGroupItemDraftToUpsertInput(
  draft: BotGroupItemDraftState,
  groupId: BotGroupId,
  clientRequestId?: string,
): BotGroupItemUpsertInput | null {
  if (botGroupItemDraftIssues(draft).length > 0) return null;
  const waiting = botGroupItemIsWaiting(draft.status);
  return {
    groupId,
    ...(draft.roomId.length > 0 ? { roomId: draft.roomId as BotGroupRoomId } : {}),
    ...(draft.editingId !== null
      ? { id: draft.editingId as BotGroupItem["id"] }
      : clientRequestId === undefined
        ? {}
        : { clientRequestId }),
    title: draft.title.trim(),
    body: draft.body,
    status: draft.status,
    ...(waiting
      ? {
          waitingReason: draft.waitingReason.trim(),
          suggestedReplies: parsedBotGroupSuggestedReplies(draft.suggestedRepliesText),
        }
      : {}),
    assignee: botGroupItemAssignee(draft.assignee),
  };
}

/** A quick status change preserving the item's other fields, or null when a reason is missing. */
export function botGroupItemStatusChangeInput(
  item: BotGroupItem,
  status: BotItemStatus,
): BotGroupItemUpsertInput | null {
  const draft: BotGroupItemDraftState = {
    ...botGroupItemToDraft(item),
    status,
  };
  if (botGroupItemIsWaiting(status) && draft.waitingReason.trim().length === 0) return null;
  return botGroupItemDraftToUpsertInput(draft, item.groupId);
}

export function botGroupItemHandoffTargets(
  item: Pick<BotGroupItem, "status" | "assignee">,
  members: ReadonlyArray<Pick<BotGroupMember, "botId">>,
): ReadonlyArray<BotGroupItemAssignee> {
  if (item.status === "done" || item.status === "closed") return [];
  const targets: Array<BotGroupItemAssignee> = [];
  if (item.assignee.kind !== "user") targets.push({ kind: "user" });
  for (const member of members) {
    if (item.assignee.kind === "bot" && item.assignee.botId === member.botId) continue;
    targets.push({ kind: "bot", botId: member.botId });
  }
  return targets;
}

export interface BotGroupItemSections {
  readonly needsYou: ReadonlyArray<BotGroupItem>;
  readonly inProgress: ReadonlyArray<BotGroupItem>;
  readonly waiting: ReadonlyArray<BotGroupItem>;
  readonly planned: ReadonlyArray<BotGroupItem>;
  readonly closed: ReadonlyArray<BotGroupItem>;
}

export function groupBotGroupItems(items: ReadonlyArray<BotGroupItem>): BotGroupItemSections {
  const sections: Record<string, Array<BotGroupItem>> = {
    needs_you: [],
    in_progress: [],
    waiting: [],
    planned: [],
    closed: [],
  };
  for (const item of items) {
    sections[botItemSectionKey(item.status)]!.push(item);
  }
  for (const section of Object.values(sections)) {
    section.sort((left, right) => {
      const updated = right.updatedAt.localeCompare(left.updatedAt);
      return updated !== 0 ? updated : left.id.localeCompare(right.id);
    });
  }
  return {
    needsYou: sections.needs_you!,
    inProgress: sections.in_progress!,
    waiting: sections.waiting!,
    planned: sections.planned!,
    closed: sections.closed!,
  };
}

export function botGroupHandoffsByItem(
  handoffs: ReadonlyArray<BotGroupItemHandoff>,
): ReadonlyMap<BotGroupItem["id"], ReadonlyArray<BotGroupItemHandoff>> {
  const byItem = new Map<BotGroupItem["id"], Array<BotGroupItemHandoff>>();
  for (const handoff of [...handoffs].sort((left, right) => {
    const created = left.createdAt.localeCompare(right.createdAt);
    return created !== 0 ? created : left.id.localeCompare(right.id);
  })) {
    const list = byItem.get(handoff.itemId);
    if (list === undefined) byItem.set(handoff.itemId, [handoff]);
    else list.push(handoff);
  }
  return byItem;
}

export type BotGroupAutomationScheduleMode = "fixed_time" | "once" | "interval" | "cron" | "rrule";

export const BOT_GROUP_AUTOMATION_SCHEDULE_MODES: ReadonlyArray<BotGroupAutomationScheduleMode> = [
  "fixed_time",
  "once",
  "interval",
  "cron",
  "rrule",
];

export interface BotGroupAutomationDraftState {
  readonly task: ScheduledTask | null;
  readonly title: string;
  readonly prompt: string;
  readonly enabled: boolean;
  readonly memberBotId: string;
  readonly roomId: string;
  readonly schedule: ScheduleDraft;
  readonly missedRunGraceMinutes: string;
}

export function emptyBotGroupAutomationDraft(
  memberBotId = "",
  roomId = "",
): BotGroupAutomationDraftState {
  return {
    task: null,
    title: "",
    prompt: "",
    enabled: true,
    memberBotId,
    roomId,
    schedule: { ...DEFAULT_SCHEDULE, mode: "interval", intervalMinutes: "60" },
    missedRunGraceMinutes: "",
  };
}

export function botGroupAutomationToDraft(task: ScheduledTask): BotGroupAutomationDraftState {
  return {
    task,
    title: task.title,
    prompt: task.prompt,
    enabled: task.enabled,
    memberBotId: task.botId ?? "",
    roomId: task.roomId ?? "",
    schedule: scheduleDraftForTask(task),
    missedRunGraceMinutes:
      task.missedRunGraceMinutes === undefined ? "" : String(task.missedRunGraceMinutes),
  };
}

export type BotGroupAutomationDraftIssue =
  | "title_required"
  | "prompt_required"
  | "member_required"
  | "room_unknown"
  | "run_time_required"
  | "interval_invalid"
  | "schedule_invalid"
  | "time_of_day_invalid"
  | "weekdays_required"
  | "cron_invalid"
  | "rrule_invalid"
  | "time_zone_invalid"
  | "precheck_command_required"
  | "precheck_command_too_long"
  | "precheck_timeout_invalid"
  | "precheck_max_output_invalid"
  | "missed_run_grace_invalid";

export function botGroupAutomationDraftIssues(
  draft: BotGroupAutomationDraftState,
  members: ReadonlyArray<Pick<BotGroupMember, "botId">>,
  rooms: ReadonlyArray<Pick<BotGroupRoom, "id">>,
): ReadonlyArray<BotGroupAutomationDraftIssue> {
  const issues: Array<BotGroupAutomationDraftIssue> = [];
  if (draft.title.trim().length === 0) issues.push("title_required");
  if (draft.prompt.trim().length === 0) issues.push("prompt_required");
  if (!members.some((member) => member.botId === draft.memberBotId)) {
    issues.push("member_required");
  }
  if (draft.roomId.length > 0 && !rooms.some((room) => room.id === draft.roomId)) {
    issues.push("room_unknown");
  }
  const schedule = draft.schedule;
  if (schedule.mode === "once") {
    if (Number.isNaN(new Date(schedule.runAt).getTime())) issues.push("run_time_required");
  } else if (schedule.mode === "interval") {
    if (scheduleFromDraft(schedule) === null) issues.push("interval_invalid");
  } else if (schedule.mode === "cron") {
    const expression = schedule.cronExpression.trim();
    if (expression.length === 0 || parseCronExpression(expression) === null) {
      issues.push("cron_invalid");
    }
    const timeZone = schedule.timeZone.trim();
    if (timeZone.length > 0 && !isValidIanaTimeZone(timeZone)) issues.push("time_zone_invalid");
  } else if (schedule.mode === "rrule") {
    const expression = schedule.rruleExpression.trim();
    if (expression.length === 0 || parseRruleExpression(expression) === null) {
      issues.push("rrule_invalid");
    }
    const timeZone = schedule.timeZone.trim();
    if (timeZone.length > 0 && !isValidIanaTimeZone(timeZone)) issues.push("time_zone_invalid");
  } else if (schedule.mode === "fixed_time") {
    if (schedule.timeOfDay.trim().length === 0) issues.push("time_of_day_invalid");
    if (new Set(schedule.weekdays).size === 0) issues.push("weekdays_required");
    else if (scheduleFromDraft(schedule) === null) issues.push("schedule_invalid");
  } else {
    issues.push("schedule_invalid");
  }
  for (const issue of precheckDraftIssues(schedule)) {
    switch (issue) {
      case "command_required":
        issues.push("precheck_command_required");
        break;
      case "command_too_long":
        issues.push("precheck_command_too_long");
        break;
      case "timeout_invalid":
        issues.push("precheck_timeout_invalid");
        break;
      case "max_output_invalid":
        issues.push("precheck_max_output_invalid");
        break;
    }
  }
  const graceText = draft.missedRunGraceMinutes.trim();
  if (
    graceText.length > 0 &&
    (schedule.mode === "fixed_time" ||
      schedule.mode === "cron" ||
      schedule.mode === "rrule" ||
      schedule.mode === "once")
  ) {
    const minutes = Number(graceText);
    if (
      !/^\d+$/.test(graceText) ||
      !Number.isInteger(minutes) ||
      minutes < SCHEDULED_TASK_MIN_MISSED_RUN_GRACE_MINUTES ||
      minutes > SCHEDULED_TASK_MAX_MISSED_RUN_GRACE_MINUTES
    ) {
      issues.push("missed_run_grace_invalid");
    }
  }
  return issues;
}

export function botGroupAutomationDraftIssue(
  draft: BotGroupAutomationDraftState,
  members: ReadonlyArray<Pick<BotGroupMember, "botId">>,
  rooms: ReadonlyArray<Pick<BotGroupRoom, "id">>,
): BotGroupAutomationDraftIssue | null {
  return botGroupAutomationDraftIssues(draft, members, rooms)[0] ?? null;
}

export function botGroupAutomationDraftToUpsertInput(
  draft: BotGroupAutomationDraftState,
  groupId: BotGroupId,
): ScheduledTaskUpsertInput | null {
  const title = draft.title.trim();
  const prompt = draft.prompt.trim();
  if (title.length === 0 || prompt.length === 0 || draft.memberBotId.length === 0) return null;
  const schedule = scheduleFromDraft(draft.schedule);
  if (schedule === null) return null;
  const precheckPatch = precheckInputPatch(draft.schedule);
  if (precheckPatch === null) return null;
  const isCalendarSchedule =
    draft.schedule.mode === "fixed_time" ||
    draft.schedule.mode === "cron" ||
    draft.schedule.mode === "rrule" ||
    draft.schedule.mode === "once";
  const graceText = draft.missedRunGraceMinutes.trim();
  let missedRunGracePatch: { readonly missedRunGraceMinutes?: number | null } = {};
  if (isCalendarSchedule) {
    if (graceText.length > 0) {
      const minutes = Number(graceText);
      if (
        !/^\d+$/.test(graceText) ||
        !Number.isInteger(minutes) ||
        minutes < SCHEDULED_TASK_MIN_MISSED_RUN_GRACE_MINUTES ||
        minutes > SCHEDULED_TASK_MAX_MISSED_RUN_GRACE_MINUTES
      ) {
        return null;
      }
      missedRunGracePatch = { missedRunGraceMinutes: minutes };
    } else if (draft.task?.missedRunGraceMinutes !== undefined) {
      missedRunGracePatch = { missedRunGraceMinutes: null };
    }
  }
  return {
    ...(draft.task === null ? {} : { id: draft.task.id, requireExisting: true }),
    title,
    prompt,
    enabled: draft.enabled,
    schedule,
    botId: draft.memberBotId as BotId,
    groupId,
    roomId: draft.roomId.length > 0 ? (draft.roomId as BotGroupRoomId) : null,
    ...precheckPatch,
    ...missedRunGracePatch,
    capabilities: SCHEDULED_TASK_CLIENT_CAPABILITIES,
    creationSource: "mobile",
  };
}
