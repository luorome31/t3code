import {
  botGroupMemberExecutionStates,
  botItemSectionKey,
  isBotGroupMemberBusyStatus,
  parseBotGroupMentions,
} from "@t3tools/client-runtime/bots";
import {
  BOT_GROUP_MAX_MEMBERS,
  BOT_GROUP_NAME_MAX_CHARS,
  BOT_ITEM_BODY_MAX_CHARS,
  BOT_ITEM_SUGGESTED_REPLIES_MAX,
  BOT_ITEM_SUGGESTED_REPLY_MAX_CHARS,
  BOT_ITEM_TITLE_MAX_CHARS,
  BOT_ITEM_WAITING_REASON_MAX_CHARS,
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
} from "@t3tools/contracts";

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

/** Groups can always reset their follow-up policy back to inherit (`null`). */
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
  | "duplicate_member_names";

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
    ...(draft.followUpPolicy === "inherit"
      ? draft.savedFollowUpPolicy !== undefined
        ? { followUpPolicy: null }
        : {}
      : { followUpPolicy: draft.followUpPolicy }),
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
    // Sending `followUpPolicy: null` clears a stored room override back to inherit.
    settings:
      draft.followUpPolicy === "inherit"
        ? draft.editingId !== null
          ? { followUpPolicy: null }
          : {}
        : { followUpPolicy: draft.followUpPolicy },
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
