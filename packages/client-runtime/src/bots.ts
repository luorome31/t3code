import {
  BOT_MEMORY_MAX_CHARS,
  BOT_SOUL_MAX_CHARS,
  botCoversProject,
  canHandoffBotItemBetween,
  type Bot,
  type BotAutomationRunStatus,
  type BotFollowUpPolicy,
  type BotGroup,
  type BotGroupId,
  type BotGroupItem,
  type BotGroupItemReplyInput,
  type BotGroupMember,
  type BotGroupMemberExecutionState,
  type BotGroupMemberExecutionStatus,
  type BotGroupRoom,
  type BotGroupRoomId,
  type BotHandoff,
  type BotHandoffId,
  type BotHandoffStatus,
  type BotHomeFileKind,
  type BotHomeFileRevision,
  type BotId,
  type BotItem,
  type BotItemAssignee,
  type BotItemHandoffInput,
  type BotItemId,
  type BotItemReplyInput,
  type BotItemReplyRecord,
  type BotItemStatus,
  type BotItemUpsertInput,
  type BotLookAroundCadence,
  type BotLookAroundConfig,
  type BotRun,
  type BotRunId,
  type BotRunStatus,
  type BotSkillSummary,
  type BotSuggestion,
  type BotSuggestionEvidence,
  type BotSuggestionStatus,
  type BotThreadAssociation,
  type BotThreadKind,
  type BotToolCapability,
  type BotToolPolicy,
  type BotUpkeepConfig,
  type BotUpkeepFrequency,
  type BotUpsertInput,
  type EffectiveBotToolPolicy,
  type ProjectId,
  type ProviderApprovalDecision,
  type ProviderUserInputAnswers,
  type RuntimeRequestId,
  type ThreadId,
} from "@t3tools/contracts";
import { mFallback, msg } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";

export { botCoversProject, canHandoffBotItemBetween };
export * from "./botAvatars.ts";

export interface BotThreadEntry<TThread> {
  readonly association: BotThreadAssociation;
  readonly thread: TThread | null;
}

export interface BotThreadGroups<TThread> {
  readonly home: ReadonlyArray<BotThreadEntry<TThread>>;
  readonly workers: ReadonlyArray<BotThreadEntry<TThread>>;
}

/** Matches a bot's thread associations with the threads loaded for its environment. */
export function selectBotThreads<TThread extends { readonly id: ThreadId }>(
  botId: BotId,
  associations: ReadonlyArray<BotThreadAssociation>,
  threads: ReadonlyArray<TThread>,
): BotThreadGroups<TThread> {
  const threadsById = new Map(threads.map((thread) => [thread.id, thread] as const));
  const home: BotThreadEntry<TThread>[] = [];
  const workers: BotThreadEntry<TThread>[] = [];
  for (const association of associations) {
    if (association.botId !== botId) continue;
    const entry = { association, thread: threadsById.get(association.threadId) ?? null };
    if (association.kind === "home") home.push(entry);
    else workers.push(entry);
  }
  const byRecentAssociation = (left: BotThreadEntry<TThread>, right: BotThreadEntry<TThread>) =>
    right.association.updatedAt.localeCompare(left.association.updatedAt);
  home.sort(byRecentAssociation);
  workers.sort(
    (left, right) =>
      Number(left.association.kind === "scheduled") -
        Number(right.association.kind === "scheduled") || byRecentAssociation(left, right),
  );
  return { home, workers };
}

/** The bot that owns a thread, or null when no bot is associated with it. */
export function botForThread(
  associations: ReadonlyArray<BotThreadAssociation>,
  threadId: ThreadId,
): BotId | null {
  return associations.find((association) => association.threadId === threadId)?.botId ?? null;
}

const BOT_HOME_FILE_LIMITS: Readonly<Record<BotHomeFileKind, number>> = {
  soul: BOT_SOUL_MAX_CHARS,
  memory: BOT_MEMORY_MAX_CHARS,
};

/** Limits count code points, matching the server's `Array.from(content).length` check. */
export function botHomeFileCharCount(content: string): number {
  return Array.from(content).length;
}

export function botHomeFileMaxChars(kind: BotHomeFileKind): number {
  return BOT_HOME_FILE_LIMITS[kind];
}

export function isBotHomeFileOverLimit(kind: BotHomeFileKind, content: string): boolean {
  return botHomeFileCharCount(content) > BOT_HOME_FILE_LIMITS[kind];
}

export type BotHomeSectionKey = "needs_you" | "in_progress" | "waiting" | "planned" | "closed";

export interface BotHomeSections {
  readonly needsYou: ReadonlyArray<BotItem>;
  readonly inProgress: ReadonlyArray<BotItem>;
  readonly waiting: ReadonlyArray<BotItem>;
  readonly planned: ReadonlyArray<BotItem>;
  readonly closed: ReadonlyArray<BotItem>;
}

export interface BotItemCounts {
  readonly total: number;
  readonly open: number;
  readonly needsYou: number;
  readonly waiting: number;
  readonly inProgress: number;
  readonly closed: number;
}

export function botItemSectionKey(status: BotItemStatus): BotHomeSectionKey {
  switch (status) {
    case "needs_you":
      return "needs_you";
    case "in_progress":
      return "in_progress";
    case "waiting":
      return "waiting";
    case "open":
      return "planned";
    case "done":
    case "closed":
      return "closed";
  }
}

export function botItemIsTerminal(item: Pick<BotItem, "status">): boolean {
  return item.status === "done" || item.status === "closed";
}

export function botItemHasLiveRuntimeRequest(
  item: Pick<BotItem | BotGroupItem, "runtimeRequestId" | "requestState">,
): boolean {
  return (
    item.runtimeRequestId !== undefined &&
    (item.requestState === undefined || item.requestState === "pending")
  );
}

export function botItemHasStaleRuntimeRequest(
  item: Pick<BotItem | BotGroupItem, "runtimeRequestId" | "requestState">,
): boolean {
  return (
    item.runtimeRequestId !== undefined &&
    (item.requestState === "stale" || item.requestState === "cancelled")
  );
}

export function botItemCanResume(
  item: Pick<BotItem | BotGroupItem, "status" | "runtimeRequestId" | "requestState">,
): boolean {
  return !botItemIsTerminal(item) && !botItemHasLiveRuntimeRequest(item);
}

export function botItemCanReply(item: Pick<BotItem | BotGroupItem, "status">): boolean {
  return !botItemIsTerminal(item);
}

export function botItemTargetThreadId(
  item: Pick<BotItem, "runtimeRequestThreadId" | "workerThreadId" | "sourceThreadId">,
  bot?: Pick<Bot, "homeThreadId"> | null,
): ThreadId | null {
  return (
    item.runtimeRequestThreadId ??
    item.workerThreadId ??
    item.sourceThreadId ??
    bot?.homeThreadId ??
    null
  );
}

export type BotInboxNeedsYouEntry =
  | {
      readonly scope: "personal";
      readonly item: BotItem;
      readonly bot: Bot | null;
      readonly group: null;
      readonly threadId: ThreadId | null;
      readonly hasLiveRuntimeRequest: boolean;
      readonly isStale: boolean;
      readonly dedupeKey: string;
    }
  | {
      readonly scope: "group";
      readonly item: BotGroupItem;
      readonly bot: null;
      readonly group: BotGroup | null;
      readonly threadId: ThreadId | null;
      readonly hasLiveRuntimeRequest: boolean;
      readonly isStale: boolean;
      readonly dedupeKey: string;
    };

/**
 * Projects personal and group `needs_you` items newest-first for the Inbox,
 * deduplicating live native requests already represented by pending thread
 * requests while surfacing stale and manual `needs_you` items.
 */
export function selectBotInboxNeedsYouItems(input: {
  readonly bots: ReadonlyArray<Bot>;
  readonly items: ReadonlyArray<BotItem>;
  readonly groupItems?: ReadonlyArray<BotGroupItem> | undefined;
  readonly groups?: ReadonlyArray<BotGroup> | undefined;
  readonly nativePendingThreadIds?: ReadonlySet<ThreadId> | undefined;
  readonly nativePendingRequestIds?: ReadonlySet<RuntimeRequestId> | undefined;
}): ReadonlyArray<BotInboxNeedsYouEntry> {
  const botsById = new Map(input.bots.map((bot) => [bot.id, bot] as const));
  const groupsById = new Map((input.groups ?? []).map((group) => [group.id, group] as const));
  const entries: BotInboxNeedsYouEntry[] = [];

  const isRepresentedNatively = (
    item: Pick<BotItem | BotGroupItem, "runtimeRequestId" | "requestState">,
    threadId: ThreadId | null,
  ): boolean => {
    if (!botItemHasLiveRuntimeRequest(item)) return false;
    if (
      item.runtimeRequestId !== undefined &&
      input.nativePendingRequestIds?.has(item.runtimeRequestId) === true
    ) {
      return true;
    }
    return threadId !== null && input.nativePendingThreadIds?.has(threadId) === true;
  };

  for (const item of input.items) {
    if (item.status !== "needs_you") continue;
    const bot = botsById.get(item.botId) ?? null;
    const threadId = botItemTargetThreadId(item, bot);
    if (isRepresentedNatively(item, threadId)) continue;
    entries.push({
      scope: "personal",
      item,
      bot,
      group: null,
      threadId,
      hasLiveRuntimeRequest: botItemHasLiveRuntimeRequest(item),
      isStale: botItemHasStaleRuntimeRequest(item),
      dedupeKey: `bot-item:${item.id}`,
    });
  }

  for (const item of input.groupItems ?? []) {
    if (item.status !== "needs_you") continue;
    const group = groupsById.get(item.groupId) ?? null;
    const threadId = item.runtimeRequestThreadId ?? item.sourceThreadId ?? null;
    if (isRepresentedNatively(item, threadId)) continue;
    entries.push({
      scope: "group",
      item,
      bot: null,
      group,
      threadId,
      hasLiveRuntimeRequest: botItemHasLiveRuntimeRequest(item),
      isStale: botItemHasStaleRuntimeRequest(item),
      dedupeKey: `bot-group-item:${item.id}`,
    });
  }

  entries.sort((left, right) => {
    const updated = right.item.updatedAt.localeCompare(left.item.updatedAt);
    return updated !== 0 ? updated : left.dedupeKey.localeCompare(right.dedupeKey);
  });
  return entries;
}

/**
 * Threads carrying non-native or stale `needs_you` items so quiet-thread
 * filters un-suppress them without duplicating live native request alerts.
 */
export function botNeedsYouThreadIds(
  items: ReadonlyArray<
    Pick<
      BotItem,
      | "botId"
      | "status"
      | "runtimeRequestId"
      | "requestState"
      | "runtimeRequestThreadId"
      | "workerThreadId"
      | "sourceThreadId"
    >
  >,
  bots?: ReadonlyArray<Pick<Bot, "id" | "homeThreadId">>,
): ReadonlySet<ThreadId> {
  const botsById = bots ? new Map(bots.map((bot) => [bot.id, bot] as const)) : null;
  const threadIds = new Set<ThreadId>();
  for (const item of items) {
    if (item.status !== "needs_you") continue;
    if (botItemHasLiveRuntimeRequest(item)) continue;
    const threadId = botItemTargetThreadId(item, botsById?.get(item.botId) ?? null);
    if (threadId !== null) threadIds.add(threadId);
  }
  return threadIds;
}

function botItemIsWaiting(item: Pick<BotItem, "status">): boolean {
  return item.status === "waiting" || item.status === "needs_you";
}

export function botItemsForBot(
  items: ReadonlyArray<BotItem>,
  botId: BotId,
): ReadonlyArray<BotItem> {
  return items.filter((item) => item.botId === botId);
}

function compareBotItems(left: BotItem, right: BotItem): number {
  const updated = right.updatedAt.localeCompare(left.updatedAt);
  return updated !== 0 ? updated : left.id.localeCompare(right.id);
}

/** Splits a bot's items into the Home sections, newest activity first within each section. */
export function groupBotItems(items: ReadonlyArray<BotItem>): BotHomeSections {
  const sections: Record<BotHomeSectionKey, BotItem[]> = {
    needs_you: [],
    in_progress: [],
    waiting: [],
    planned: [],
    closed: [],
  };
  for (const item of items) {
    sections[botItemSectionKey(item.status)].push(item);
  }
  for (const section of Object.values(sections)) section.sort(compareBotItems);
  return {
    needsYou: sections.needs_you,
    inProgress: sections.in_progress,
    waiting: sections.waiting,
    planned: sections.planned,
    closed: sections.closed,
  };
}

export function countBotItems(items: ReadonlyArray<BotItem>): BotItemCounts {
  let open = 0;
  let needsYou = 0;
  let waiting = 0;
  let inProgress = 0;
  let closed = 0;
  for (const item of items) {
    switch (botItemSectionKey(item.status)) {
      case "closed":
        closed += 1;
        break;
      case "needs_you":
        needsYou += 1;
        open += 1;
        break;
      case "waiting":
        waiting += 1;
        open += 1;
        break;
      case "in_progress":
        inProgress += 1;
        open += 1;
        break;
      case "planned":
        open += 1;
        break;
    }
  }
  return { total: items.length, open, needsYou, waiting, inProgress, closed };
}

export function botItemSuggestedReplies(item: Pick<BotItem, "status" | "suggestedReplies">) {
  return botItemIsWaiting({ status: item.status }) ? item.suggestedReplies : [];
}

export function botItemStatusTransitions(status: BotItemStatus): ReadonlyArray<BotItemStatus> {
  switch (status) {
    case "open":
      return ["in_progress"];
    case "in_progress":
      return ["waiting", "needs_you", "done", "closed"];
    case "waiting":
    case "needs_you":
      return ["in_progress", "closed"];
    case "done":
    case "closed":
      return ["open", "in_progress"];
  }
}

type BotItemStatusSource = Pick<
  BotItem,
  | "id"
  | "botId"
  | "title"
  | "body"
  | "status"
  | "waitingReason"
  | "suggestedReplies"
  | "sourceThreadId"
>;

/**
 * Builds a status-change upsert while preserving the item's existing fields.
 * Returns null when a waiting status has no waiting reason to save.
 */
export function botItemStatusChangeInput(
  item: BotItemStatusSource,
  status: BotItemStatus,
  options: {
    readonly waitingReason?: string | undefined;
    readonly suggestedReplies?: ReadonlyArray<string> | undefined;
  } = {},
): BotItemUpsertInput | null {
  const waiting = status === "waiting" || status === "needs_you";
  const waitingReason = (options.waitingReason ?? item.waitingReason ?? "").trim();
  if (waiting && waitingReason.length === 0) return null;
  const suggestedReplies = (
    options.suggestedReplies ??
    (botItemIsWaiting(item) && item.suggestedReplies.length > 0 ? item.suggestedReplies : [])
  )
    .map((reply) => reply.trim())
    .filter((reply) => reply.length > 0);
  return {
    botId: item.botId,
    id: item.id,
    title: item.title,
    body: item.body,
    status,
    ...(item.sourceThreadId === undefined ? {} : { sourceThreadId: item.sourceThreadId }),
    ...(waiting ? { waitingReason, suggestedReplies } : {}),
  };
}

export function botItemReplyInput(
  itemId: BotItem["id"],
  text: string,
  clientRequestId?: string,
): BotItemReplyInput {
  const trimmed = text.trim();
  return {
    itemId,
    text: trimmed,
    ...(clientRequestId === undefined ? {} : { clientRequestId }),
  };
}

export function botItemApprovalReplyInput(
  itemId: BotItem["id"],
  decision: ProviderApprovalDecision,
  options: {
    readonly text?: string | undefined;
    readonly clientRequestId?: string | undefined;
  } = {},
): BotItemReplyInput {
  const trimmed = options.text?.trim();
  return {
    itemId,
    decision,
    ...(trimmed !== undefined && trimmed.length > 0 ? { text: trimmed } : {}),
    ...(options.clientRequestId === undefined ? {} : { clientRequestId: options.clientRequestId }),
  };
}

export function botItemUserInputReplyInput(
  itemId: BotItem["id"],
  answers: ProviderUserInputAnswers,
  options: { readonly clientRequestId?: string | undefined } = {},
): BotItemReplyInput {
  return {
    itemId,
    answers,
    ...(options.clientRequestId === undefined ? {} : { clientRequestId: options.clientRequestId }),
  };
}

export function botItemResumeInput(
  itemId: BotItem["id"],
  options: {
    readonly text?: string | undefined;
    readonly clientRequestId?: string | undefined;
  } = {},
): BotItemReplyInput {
  const trimmed = options.text?.trim();
  return {
    itemId,
    resume: true,
    ...(trimmed !== undefined && trimmed.length > 0 ? { text: trimmed } : {}),
    ...(options.clientRequestId === undefined ? {} : { clientRequestId: options.clientRequestId }),
  };
}

export function botGroupItemReplyInput(
  itemId: BotGroupItem["id"],
  text: string,
  clientRequestId?: string,
): BotGroupItemReplyInput {
  const trimmed = text.trim();
  return {
    itemId,
    text: trimmed,
    ...(clientRequestId === undefined ? {} : { clientRequestId }),
  };
}

export function botGroupItemApprovalReplyInput(
  itemId: BotGroupItem["id"],
  decision: ProviderApprovalDecision,
  options: {
    readonly text?: string | undefined;
    readonly clientRequestId?: string | undefined;
  } = {},
): BotGroupItemReplyInput {
  const trimmed = options.text?.trim();
  return {
    itemId,
    decision,
    ...(trimmed !== undefined && trimmed.length > 0 ? { text: trimmed } : {}),
    ...(options.clientRequestId === undefined ? {} : { clientRequestId: options.clientRequestId }),
  };
}

export function botGroupItemUserInputReplyInput(
  itemId: BotGroupItem["id"],
  answers: ProviderUserInputAnswers,
  options: { readonly clientRequestId?: string | undefined } = {},
): BotGroupItemReplyInput {
  return {
    itemId,
    answers,
    ...(options.clientRequestId === undefined ? {} : { clientRequestId: options.clientRequestId }),
  };
}

export function botGroupItemResumeInput(
  itemId: BotGroupItem["id"],
  options: {
    readonly text?: string | undefined;
    readonly clientRequestId?: string | undefined;
  } = {},
): BotGroupItemReplyInput {
  const trimmed = options.text?.trim();
  return {
    itemId,
    resume: true,
    ...(trimmed !== undefined && trimmed.length > 0 ? { text: trimmed } : {}),
    ...(options.clientRequestId === undefined ? {} : { clientRequestId: options.clientRequestId }),
  };
}

export function botItemHandoffTargets(
  item: Pick<BotItem, "status" | "assignee">,
): ReadonlyArray<BotItemAssignee> {
  if (botItemIsTerminal(item)) return [];
  return [item.assignee === "bot" ? "user" : "bot"];
}

export function botItemHandoffBotTargets(
  item: Pick<BotItem, "botId" | "status">,
  bots: ReadonlyArray<Bot>,
  effectiveProjectId?: ProjectId,
): ReadonlyArray<Bot> {
  if (botItemIsTerminal(item)) return [];
  const owner = bots.find((candidate) => candidate.id === item.botId);
  if (!owner) return [];
  return bots
    .filter((candidate) => canHandoffBotItemBetween(owner, candidate, effectiveProjectId))
    .sort((left, right) => left.name.localeCompare(right.name));
}

export function botItemHandoffInput(
  itemId: BotItem["id"],
  to: BotItemAssignee,
  note?: string,
  clientRequestId?: string,
  targetBotId?: BotId,
): BotItemHandoffInput {
  const trimmed = note?.trim();
  return {
    itemId,
    to,
    ...(trimmed !== undefined && trimmed.length > 0 ? { note: trimmed } : {}),
    ...(clientRequestId === undefined ? {} : { clientRequestId }),
    ...(to === "bot" && targetBotId !== undefined ? { targetBotId } : {}),
  };
}

export function isTerminalBotRunStatus(status: BotRunStatus): boolean {
  return (
    status === "succeeded" || status === "failed" || status === "skipped" || status === "cancelled"
  );
}

export function isActiveBotRunStatus(status: BotRunStatus): boolean {
  return !isTerminalBotRunStatus(status);
}

/** Newest run first, matching the server's list order across live updates. */
export function orderBotRuns(runs: ReadonlyArray<BotRun>): ReadonlyArray<BotRun> {
  return [...runs].sort((left, right) => {
    const started = right.startedAt.localeCompare(left.startedAt);
    return started !== 0 ? started : right.id.localeCompare(left.id);
  });
}

const DEFAULT_BOT_FOLLOW_UP_POLICY: BotFollowUpPolicy = "steer";

export function resolveBotFollowUpPolicy(bot: Pick<Bot, "followUpPolicy">): BotFollowUpPolicy {
  return bot.followUpPolicy ?? DEFAULT_BOT_FOLLOW_UP_POLICY;
}

export interface BotUpdateOverrides {
  readonly name?: Bot["name"];
  readonly purpose?: Bot["purpose"];
  readonly homeProjectId?: Bot["homeProjectId"];
  readonly managedProjectIds?: ReadonlyArray<ProjectId> | null;
  readonly allProjects?: boolean | null;
  readonly modelSelection?: Bot["modelSelection"];
  readonly runtimeMode?: Bot["runtimeMode"];
  readonly interactionMode?: Bot["interactionMode"];
  readonly workspaceStrategy?: Bot["workspaceStrategy"];
  readonly followUpPolicy?: BotFollowUpPolicy;
  readonly settings?: Bot["settings"];
}

/** Upserts an existing bot while keeping every field the caller did not change. */
export function botUpdateInput(
  bot: Bot,
  overrides: BotUpdateOverrides = {},
  options: { readonly clientRequestId?: string } = {},
): BotUpsertInput {
  const followUpPolicy = overrides.followUpPolicy ?? bot.followUpPolicy;
  const settings = overrides.settings ?? bot.settings;
  const managedProjectIds =
    overrides.managedProjectIds !== undefined ? overrides.managedProjectIds : bot.managedProjectIds;
  const allProjects = overrides.allProjects !== undefined ? overrides.allProjects : bot.allProjects;
  return {
    id: bot.id,
    requireExisting: true,
    ...(options.clientRequestId === undefined ? {} : { clientRequestId: options.clientRequestId }),
    name: overrides.name ?? bot.name,
    purpose: overrides.purpose ?? bot.purpose,
    homeProjectId: overrides.homeProjectId ?? bot.homeProjectId,
    ...(managedProjectIds === undefined ? {} : { managedProjectIds }),
    ...(allProjects === undefined ? {} : { allProjects }),
    modelSelection: overrides.modelSelection ?? bot.modelSelection,
    runtimeMode: overrides.runtimeMode ?? bot.runtimeMode,
    interactionMode: overrides.interactionMode ?? bot.interactionMode,
    workspaceStrategy: overrides.workspaceStrategy ?? bot.workspaceStrategy,
    ...(followUpPolicy === undefined ? {} : { followUpPolicy }),
    ...(settings === undefined ? {} : { settings }),
  };
}

/** Filters bots for a mention picker; name and id matches rank ahead of substring matches. */
export function matchBotMentionCandidates<TBot extends Pick<Bot, "id" | "name">>(
  bots: ReadonlyArray<TBot>,
  query: string,
): ReadonlyArray<TBot> {
  const normalized = query.trim().toLowerCase().replace(/^@/, "");
  if (normalized.length === 0) {
    return [...bots].sort((left, right) => left.name.localeCompare(right.name));
  }
  const ranked: Array<{ readonly bot: TBot; readonly rank: number }> = [];
  for (const bot of bots) {
    const name = bot.name.toLowerCase();
    const id = bot.id.toLowerCase();
    const rank =
      name === normalized || id === normalized
        ? 0
        : name.startsWith(normalized)
          ? 1
          : id.startsWith(normalized)
            ? 2
            : name.includes(normalized) || id.includes(normalized)
              ? 3
              : -1;
    if (rank >= 0) ranked.push({ bot, rank });
  }
  return ranked
    .sort((left, right) => left.rank - right.rank || left.bot.name.localeCompare(right.bot.name))
    .map(({ bot }) => bot);
}

function isQuietBotThreadKind(kind: BotThreadKind): boolean {
  return kind !== "home";
}

function associationIsQuiet(association: BotThreadAssociation): boolean {
  return association.quiet ?? isQuietBotThreadKind(association.kind);
}

export function isQuietBotThread(
  associations: ReadonlyArray<BotThreadAssociation>,
  threadId: ThreadId,
): boolean {
  return associations.some(
    (association) => association.threadId === threadId && associationIsQuiet(association),
  );
}

/** Automated, mention, scheduled, and quiet group threads stay quiet unless they need the user. */
export function quietBotThreadIds(
  associations: ReadonlyArray<BotThreadAssociation>,
): ReadonlySet<ThreadId> {
  return new Set(
    associations
      .filter((association) => associationIsQuiet(association))
      .map((association) => association.threadId),
  );
}

/** Every thread owned by any bot (`home`, `worker`, and `scheduled`). */
export function allBotOwnedThreadIds(
  associations: ReadonlyArray<Pick<BotThreadAssociation, "threadId">>,
): ReadonlySet<ThreadId> {
  return new Set(associations.map((association) => association.threadId));
}

/** Bot worker threads launched from a source thread (mentions), newest first. */
export function selectBotThreadsFromSource(
  associations: ReadonlyArray<BotThreadAssociation>,
  sourceThreadId: ThreadId,
): ReadonlyArray<BotThreadAssociation> {
  return [...associations]
    .filter(
      (association) => association.sourceThreadId === sourceThreadId && association.kind !== "home",
    )
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

/** Newest update first, matching the server's suggestion list order. */
export function orderBotSuggestions(
  suggestions: ReadonlyArray<BotSuggestion>,
): ReadonlyArray<BotSuggestion> {
  return [...suggestions].sort((left, right) => {
    const updated = right.updatedAt.localeCompare(left.updatedAt);
    return updated !== 0 ? updated : left.id.localeCompare(right.id);
  });
}

export function groupBotSuggestions(
  suggestions: ReadonlyArray<BotSuggestion>,
): Readonly<Record<BotSuggestionStatus, ReadonlyArray<BotSuggestion>>> {
  const groups: Record<BotSuggestionStatus, BotSuggestion[]> = {
    new: [],
    dismissed: [],
    converted: [],
  };
  for (const suggestion of orderBotSuggestions(suggestions)) {
    groups[suggestion.status].push(suggestion);
  }
  return groups;
}

export function filterBotSuggestions(
  suggestions: ReadonlyArray<BotSuggestion>,
  filter: {
    readonly botId?: BotId;
    readonly status?: BotSuggestionStatus;
  } = {},
): ReadonlyArray<BotSuggestion> {
  return orderBotSuggestions(
    suggestions.filter(
      (suggestion) =>
        (filter.botId === undefined || suggestion.botId === filter.botId) &&
        (filter.status === undefined || suggestion.status === filter.status),
    ),
  );
}

export function botSuggestionIsActionable(suggestion: Pick<BotSuggestion, "status">): boolean {
  return suggestion.status === "new";
}

/** The server accepts conversion of an already converted suggestion as an idempotent read. */
export function botSuggestionCanConvert(suggestion: Pick<BotSuggestion, "status">): boolean {
  return suggestion.status !== "dismissed";
}

export function botSuggestionCanDismiss(suggestion: Pick<BotSuggestion, "status">): boolean {
  return suggestion.status === "new";
}

export function botSuggestionEvidenceLabel(
  evidence: Pick<BotSuggestionEvidence, "kind" | "label">,
): string {
  const label = evidence.label.trim();
  return label.length > 0 ? label : evidence.kind;
}

export type BotSuggestionConvertedTarget =
  | { readonly kind: "item"; readonly itemId: NonNullable<BotSuggestion["convertedItemId"]> }
  | { readonly kind: "thread"; readonly threadId: NonNullable<BotSuggestion["convertedThreadId"]> };

export function botSuggestionConvertedTarget(
  suggestion: Pick<BotSuggestion, "convertedItemId" | "convertedThreadId">,
): BotSuggestionConvertedTarget | null {
  if (suggestion.convertedItemId !== undefined) {
    return { kind: "item", itemId: suggestion.convertedItemId };
  }
  if (suggestion.convertedThreadId !== undefined) {
    return { kind: "thread", threadId: suggestion.convertedThreadId };
  }
  return null;
}

export function orderBotWeekdays(weekdays: ReadonlyArray<number>): ReadonlyArray<number> {
  return [...new Set(weekdays.filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))].sort(
    (left, right) => left - right,
  );
}

/** Formats an hour as the 24-hour `HH:00` used by look-around hours and upkeep times. */
export function formatBotHour(hour: number): string {
  return `${String(hour).padStart(2, "0")}:00`;
}

export type BotLookAroundCadenceIssue = "no_weekdays" | "end_before_start";

export function botLookAroundCadenceIssue(
  cadence: Pick<BotLookAroundCadence, "weekdays" | "startHour" | "endHour">,
): BotLookAroundCadenceIssue | null {
  if (cadence.endHour < cadence.startHour) return "end_before_start";
  if (cadence.weekdays.length === 0) return "no_weekdays";
  return null;
}

export interface BotLookAroundCadenceSummary {
  readonly weekdays: ReadonlyArray<number>;
  readonly weekdayCount: number;
  readonly startTime: string;
  readonly endTime: string;
  readonly intervalHours: number;
  readonly allDays: boolean;
  readonly workdays: boolean;
}

export function summarizeBotLookAroundCadence(
  cadence: BotLookAroundCadence,
): BotLookAroundCadenceSummary {
  const weekdays = orderBotWeekdays(cadence.weekdays);
  return {
    weekdays,
    weekdayCount: weekdays.length,
    startTime: formatBotHour(cadence.startHour),
    endTime: formatBotHour(cadence.endHour),
    intervalHours: cadence.intervalHours,
    allDays: weekdays.length === 7,
    workdays: weekdays.length === 5 && weekdays.every((day) => day >= 1 && day <= 5),
  };
}

export function botLookAroundIsActive(config: Pick<BotLookAroundConfig, "enabled">): boolean {
  return config.enabled;
}

/** The server treats weekly upkeep without a weekday as Monday. */
export function resolveBotUpkeepWeekday(config: Pick<BotUpkeepConfig, "weekday">): number {
  return config.weekday ?? 1;
}

export function botUpkeepIsActive(config: Pick<BotUpkeepConfig, "enabled" | "frequency">): boolean {
  return config.enabled && config.frequency !== "off";
}

export interface BotUpkeepScheduleSummary {
  readonly frequency: BotUpkeepFrequency;
  readonly time: string;
  readonly weekday: number | null;
}

export function summarizeBotUpkeepSchedule(config: BotUpkeepConfig): BotUpkeepScheduleSummary {
  return {
    frequency: config.frequency,
    time: formatBotHour(config.hour),
    weekday: config.frequency === "weekly" ? resolveBotUpkeepWeekday(config) : null,
  };
}

export type BotAutomationRunState = BotAutomationRunStatus | "never";

export interface BotAutomationLastRun {
  readonly status: BotAutomationRunState;
  readonly at: string | null;
  readonly reason: string | null;
}

export function botAutomationLastRun(status: {
  readonly lastStatus?: BotAutomationRunStatus | undefined;
  readonly lastRunAt?: string | undefined;
  readonly lastReason?: string | undefined;
}): BotAutomationLastRun {
  return {
    status: status.lastStatus ?? "never",
    at: status.lastRunAt ?? null,
    reason: status.lastReason ?? null,
  };
}

export const BOT_TOOL_CAPABILITIES: ReadonlyArray<BotToolCapability> = [
  "look_around",
  "memory_upkeep",
  "skills",
  "items",
  "messaging",
  "templates",
  "suggestions",
  "threads",
  "tool_policy",
];

export function filterBotSkills<TSkill extends Pick<BotSkillSummary, "name" | "description">>(
  skills: ReadonlyArray<TSkill>,
  query: string,
): ReadonlyArray<TSkill> {
  const normalized = query.trim().toLowerCase();
  const ranked: Array<{ readonly skill: TSkill; readonly rank: number }> = [];
  for (const skill of skills) {
    const name = skill.name.toLowerCase();
    const description = skill.description?.toLowerCase() ?? "";
    const rank =
      normalized.length === 0
        ? 0
        : name === normalized
          ? 0
          : name.startsWith(normalized)
            ? 1
            : name.includes(normalized)
              ? 2
              : description.includes(normalized)
                ? 3
                : -1;
    if (rank >= 0) ranked.push({ skill, rank });
  }
  return ranked
    .sort(
      (left, right) => left.rank - right.rank || left.skill.name.localeCompare(right.skill.name),
    )
    .map(({ skill }) => skill);
}

export function botToolPolicyAllowsCapability(
  policy: {
    readonly allowedCapabilities?: ReadonlyArray<BotToolCapability> | undefined;
    readonly deniedCapabilities?: ReadonlyArray<BotToolCapability> | undefined;
  },
  capability: BotToolCapability,
): boolean {
  if (policy.deniedCapabilities?.includes(capability) === true) return false;
  return (
    policy.allowedCapabilities === undefined || policy.allowedCapabilities.includes(capability)
  );
}

export interface BotToolPolicySummary {
  readonly readOnly: boolean;
  readonly allowedCapabilities: ReadonlyArray<BotToolCapability>;
  readonly deniedCapabilities: ReadonlyArray<BotToolCapability>;
  readonly allowsAllCapabilities: boolean;
  readonly restrictsTools: boolean;
  readonly restrictsMcpServers: boolean;
}

export function summarizeBotToolPolicy(
  policy: BotToolPolicy | EffectiveBotToolPolicy,
): BotToolPolicySummary {
  const deniedCapabilities = [...(policy.deniedCapabilities ?? [])];
  const denied = new Set(deniedCapabilities);
  const requested = policy.allowedCapabilities ?? BOT_TOOL_CAPABILITIES;
  const allowedCapabilities = BOT_TOOL_CAPABILITIES.filter(
    (capability) => requested.includes(capability) && !denied.has(capability),
  );
  return {
    readOnly: policy.readOnly === true,
    allowedCapabilities,
    deniedCapabilities,
    allowsAllCapabilities: allowedCapabilities.length === BOT_TOOL_CAPABILITIES.length,
    restrictsTools: policy.allowedTools !== undefined,
    restrictsMcpServers: policy.allowedMcpServers !== undefined,
  };
}

export function botGroupsForBot<TGroup extends Pick<BotGroup, "memberBotIds">>(
  groups: ReadonlyArray<TGroup>,
  botId: BotId,
): ReadonlyArray<TGroup> {
  return groups.filter((group) => group.memberBotIds.includes(botId));
}

export function botGroupRoomsForGroup<TRoom extends Pick<BotGroupRoom, "groupId">>(
  rooms: ReadonlyArray<TRoom>,
  groupId: BotGroupId,
): ReadonlyArray<TRoom> {
  return rooms.filter((room) => room.groupId === groupId);
}

export function botGroupRoomViewsForGroup<
  TView extends { readonly room: Pick<BotGroupRoom, "groupId"> },
>(views: ReadonlyArray<TView>, groupId: BotGroupId): ReadonlyArray<TView> {
  return views.filter((view) => view.room.groupId === groupId);
}

export function botGroupItemsForGroup<TItem extends Pick<BotGroupItem, "groupId">>(
  items: ReadonlyArray<TItem>,
  groupId: BotGroupId,
): ReadonlyArray<TItem> {
  return items.filter((item) => item.groupId === groupId);
}

/** Group-scoped items apply to every room; room-scoped items only to their room. */
export function botGroupItemsForRoom<TItem extends Pick<BotGroupItem, "roomId">>(
  items: ReadonlyArray<TItem>,
  roomId: BotGroupRoomId,
): ReadonlyArray<TItem> {
  return items.filter((item) => item.roomId === undefined || item.roomId === roomId);
}

export function botGroupItemsAssignedToBot<TItem extends Pick<BotGroupItem, "assignee">>(
  items: ReadonlyArray<TItem>,
  botId: BotId,
): ReadonlyArray<TItem> {
  return items.filter((item) => item.assignee.kind === "bot" && item.assignee.botId === botId);
}

export function botGroupMemberNameMap(
  members: ReadonlyArray<Pick<BotGroupMember, "botId" | "name">>,
  additionalBots: ReadonlyArray<Pick<Bot, "id" | "name">> = [],
): ReadonlyMap<BotId, string> {
  const names = new Map<BotId, string>();
  for (const bot of additionalBots) names.set(bot.id, bot.name);
  for (const member of members) names.set(member.botId, member.name);
  return names;
}

export function resolveBotGroupMemberName(
  botId: BotId,
  members: ReadonlyArray<Pick<BotGroupMember, "botId" | "name">>,
  additionalBots: ReadonlyArray<Pick<Bot, "id" | "name">> = [],
): string {
  return botGroupMemberNameMap(members, additionalBots).get(botId) ?? botId;
}

export const BOT_GROUP_MEMBER_EXECUTION_STATUSES: ReadonlyArray<BotGroupMemberExecutionStatus> = [
  "idle",
  "queued",
  "running",
  "needs_you",
  "waiting",
];

/** Keeps the newest state per bot when merged updates repeat a member. */
export function indexBotGroupMemberExecutionStates(
  states: ReadonlyArray<BotGroupMemberExecutionState>,
): ReadonlyMap<BotId, BotGroupMemberExecutionState> {
  const byBot = new Map<BotId, BotGroupMemberExecutionState>();
  for (const state of states) {
    const existing = byBot.get(state.botId);
    if (
      existing === undefined ||
      (state.updatedAt ?? "").localeCompare(existing.updatedAt ?? "") >= 0
    ) {
      byBot.set(state.botId, state);
    }
  }
  return byBot;
}

export function botGroupMemberExecutionStates(
  memberBotIds: ReadonlyArray<BotId>,
  states: ReadonlyArray<BotGroupMemberExecutionState>,
): ReadonlyArray<BotGroupMemberExecutionState> {
  const byBot = indexBotGroupMemberExecutionStates(states);
  return memberBotIds.map((botId) => byBot.get(botId) ?? { botId, status: "idle" });
}

export function isBotGroupMemberBusyStatus(status: BotGroupMemberExecutionStatus): boolean {
  return status !== "idle";
}

/** Ranks group member names for a mention picker, mirroring `matchBotMentionCandidates`. */
export function matchBotGroupMemberMentionCandidates<
  TMember extends Pick<BotGroupMember, "botId" | "name">,
>(members: ReadonlyArray<TMember>, query: string): ReadonlyArray<TMember> {
  const normalized = query.trim().toLowerCase().replace(/^@/, "");
  if (normalized.length === 0) {
    return [...members].sort((left, right) => left.name.localeCompare(right.name));
  }
  const ranked: Array<{ readonly member: TMember; readonly rank: number }> = [];
  for (const member of members) {
    const name = member.name.toLowerCase();
    const botId = member.botId.toLowerCase();
    const rank =
      name === normalized || botId === normalized
        ? 0
        : name.startsWith(normalized)
          ? 1
          : botId.startsWith(normalized)
            ? 2
            : name.includes(normalized) || botId.includes(normalized)
              ? 3
              : -1;
    if (rank >= 0) ranked.push({ member, rank });
  }
  return ranked
    .sort(
      (left, right) => left.rank - right.rank || left.member.name.localeCompare(right.member.name),
    )
    .map(({ member }) => member);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const BOT_GROUP_ALL_MENTION_PATTERN = /(^|[^A-Za-z0-9_.-])@(?:all|everyone)(?![A-Za-z0-9_.-])/i;

export function parseBotGroupAllMention(text: string): boolean {
  return BOT_GROUP_ALL_MENTION_PATTERN.test(text);
}

/** Mirrors the server's @name / @slug parsing so composer previews match the members a send triggers. */
export function parseBotGroupMentions(
  text: string,
  members: ReadonlyArray<
    Pick<BotGroupMember, "botId" | "name"> & { readonly slug?: string | undefined }
  >,
): ReadonlyArray<BotId> {
  const tokens: Array<{ readonly botId: BotId; readonly token: string }> = [];
  for (const member of members) {
    const name = member.name.trim();
    if (name.length > 0) {
      tokens.push({ botId: member.botId, token: name });
    }
    const slug = member.slug?.trim();
    if (slug && slug.length > 0 && slug.toLowerCase() !== name.toLowerCase()) {
      tokens.push({ botId: member.botId, token: slug });
    }
  }
  tokens.sort((left, right) => right.token.length - left.token.length);
  const matched: Array<{
    readonly botId: BotId;
    readonly start: number;
    readonly end: number;
  }> = [];
  for (const entry of tokens) {
    const pattern = new RegExp(
      `(^|[^A-Za-z0-9_.-])@${escapeRegExp(entry.token)}(?![A-Za-z0-9_.-])`,
      "gi",
    );
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
      const start = match.index + match[1]!.length;
      const end = start + 1 + entry.token.length;
      if (matched.some((existing) => start < existing.end && end > existing.start)) continue;
      matched.push({ botId: entry.botId, start, end });
    }
  }
  const ids = new Set(matched.map((entry) => entry.botId));
  return members.map((member) => member.botId).filter((botId) => ids.has(botId));
}

export type BotDecisionTimelineRevisionInput = Pick<
  BotHomeFileRevision,
  "revision" | "content" | "createdAt" | "threadId"
> & {
  readonly source: string;
  readonly runId?: BotRunId | undefined;
  readonly bytes?: number | undefined;
};

export type BotDecisionTimelineEntry =
  | {
      readonly id: string;
      readonly kind: "decision";
      readonly itemId: BotItemId;
      readonly itemTitle: string;
      readonly prompt?: string | undefined;
      readonly replyText: string;
      readonly answeredRuntimeRequest: boolean;
      readonly resolvedRuntimeRequestId?: RuntimeRequestId | undefined;
      readonly threadId: ThreadId | null;
      readonly createdAt: string;
    }
  | {
      readonly id: string;
      readonly kind: "memory" | "soul";
      readonly revision: number;
      readonly source: string;
      readonly threadId?: ThreadId | undefined;
      readonly runId?: BotRunId | undefined;
      readonly bytes: number;
      readonly createdAt: string;
    }
  | {
      readonly id: string;
      readonly kind: "handoff";
      readonly handoffId: BotHandoffId;
      readonly itemId: BotItemId;
      readonly itemTitle: string;
      readonly fromLabel: string;
      readonly toLabel: string;
      readonly note?: string | undefined;
      readonly status?: BotHandoffStatus | undefined;
      readonly targetThreadId?: ThreadId | undefined;
      readonly createdAt: string;
    };

/** Hermes-compatible UTF-8 byte counter (no TextEncoder dependency). */
function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function resolveHandoffParticipantLabel(
  assignee: BotItemAssignee,
  botId: BotId | undefined,
  botNamesById?: ReadonlyMap<BotId, string>,
): string {
  if (assignee === "user") return "user";
  if (botId !== undefined) return botNamesById?.get(botId) ?? botId;
  return "bot";
}

/**
 * Produces a newest-first ledger of collaboration milestones with a bot:
 * user decisions/replies, memory/soul revisions, and item handoffs.
 */
export function buildBotDecisionTimeline(input: {
  readonly items: ReadonlyArray<BotItem>;
  readonly replies?: ReadonlyArray<BotItemReplyRecord> | undefined;
  readonly handoffs?: ReadonlyArray<BotHandoff> | undefined;
  readonly memoryRevisions?: ReadonlyArray<BotDecisionTimelineRevisionInput> | undefined;
  readonly soulRevisions?: ReadonlyArray<BotDecisionTimelineRevisionInput> | undefined;
  readonly botNamesById?: ReadonlyMap<BotId, string> | undefined;
}): ReadonlyArray<BotDecisionTimelineEntry> {
  const itemsById = new Map(input.items.map((item) => [item.id, item] as const));
  const entries: BotDecisionTimelineEntry[] = [];

  for (const reply of input.replies ?? []) {
    const item = itemsById.get(reply.itemId);
    const prompt = item?.requestPrompt ?? item?.waitingReason;
    entries.push({
      id: `decision:${reply.id}`,
      kind: "decision",
      itemId: reply.itemId,
      itemTitle: item?.title ?? reply.itemId,
      ...(prompt === undefined ? {} : { prompt }),
      replyText: reply.text,
      answeredRuntimeRequest: reply.resolvedRuntimeRequestId !== undefined,
      ...(reply.resolvedRuntimeRequestId === undefined
        ? {}
        : { resolvedRuntimeRequestId: reply.resolvedRuntimeRequestId }),
      threadId: item === undefined ? null : botItemTargetThreadId(item),
      createdAt: reply.createdAt,
    });
  }

  for (const revision of input.memoryRevisions ?? []) {
    entries.push({
      id: `memory:${revision.revision}:${revision.createdAt}`,
      kind: "memory",
      revision: revision.revision,
      source: revision.source,
      ...(revision.threadId === undefined ? {} : { threadId: revision.threadId }),
      ...(revision.runId === undefined ? {} : { runId: revision.runId }),
      bytes: revision.bytes ?? utf8ByteLength(revision.content),
      createdAt: revision.createdAt,
    });
  }

  for (const revision of input.soulRevisions ?? []) {
    entries.push({
      id: `soul:${revision.revision}:${revision.createdAt}`,
      kind: "soul",
      revision: revision.revision,
      source: revision.source,
      ...(revision.threadId === undefined ? {} : { threadId: revision.threadId }),
      ...(revision.runId === undefined ? {} : { runId: revision.runId }),
      bytes: revision.bytes ?? utf8ByteLength(revision.content),
      createdAt: revision.createdAt,
    });
  }

  for (const handoff of input.handoffs ?? []) {
    const item = itemsById.get(handoff.itemId);
    const fromBotId = handoff.from === "bot" ? (handoff.fromBotId ?? handoff.botId) : undefined;
    const toBotId = handoff.to === "bot" ? (handoff.targetBotId ?? handoff.botId) : undefined;
    entries.push({
      id: `handoff:${handoff.id}`,
      kind: "handoff",
      handoffId: handoff.id,
      itemId: handoff.itemId,
      itemTitle: item?.title ?? handoff.itemId,
      fromLabel: resolveHandoffParticipantLabel(handoff.from, fromBotId, input.botNamesById),
      toLabel: resolveHandoffParticipantLabel(handoff.to, toBotId, input.botNamesById),
      ...(handoff.note === undefined ? {} : { note: handoff.note }),
      ...(handoff.status === undefined ? {} : { status: handoff.status }),
      ...(handoff.targetThreadId === undefined ? {} : { targetThreadId: handoff.targetThreadId }),
      createdAt: handoff.createdAt,
    });
  }

  return [...entries].sort((left, right) => {
    const created = right.createdAt.localeCompare(left.createdAt);
    return created !== 0 ? created : right.id.localeCompare(left.id);
  });
}

export type BotItemActivityKind =
  | "created"
  | "worker_started"
  | "worker_completed"
  | "worker_failed"
  | "handoff"
  | "request_waiting"
  | "decision";

export interface BotItemActivityEntry {
  readonly id: string;
  readonly kind: BotItemActivityKind;
  readonly timestamp: string;
  readonly actorLabel?: string | undefined;
  readonly summary: string;
  readonly detail?: string | undefined;
  readonly threadId?: ThreadId | undefined;
  readonly runId?: BotRunId | undefined;
}

const BOT_ITEM_ACTIVITY_KIND_ORDER: Readonly<Record<BotItemActivityKind, number>> = {
  created: 0,
  worker_started: 1,
  handoff: 2,
  worker_completed: 3,
  worker_failed: 3,
  decision: 4,
  request_waiting: 5,
};

function resolveActivityActorLabel(
  assignee: BotItemAssignee,
  botId: BotId | undefined,
  ownerBotId: BotId,
  resolve: MFunctionType,
  botName?: string,
  botNamesById?: ReadonlyMap<BotId, string>,
): string {
  if (assignee === "user") return resolve(msg("You", { $context: "bot activity actor" }));
  if (botId !== undefined) {
    return (
      botNamesById?.get(botId) ??
      (botId === ownerBotId && botName !== undefined ? botName : undefined) ??
      botId
    );
  }
  return botName ?? resolve(msg("Bot", { $context: "bot activity actor" }));
}

/**
 * Produces a chronological (oldest-first) activity & decisions timeline for a single BotItem,
 * combining creation, linked worker runs, handoffs, waiting requests, and user decision replies.
 */
export function buildBotItemActivityTimeline(input: {
  readonly item: BotItem;
  readonly replies?: ReadonlyArray<BotItemReplyRecord> | undefined;
  readonly handoffs?: ReadonlyArray<BotHandoff> | undefined;
  readonly runs?: ReadonlyArray<BotRun> | undefined;
  readonly botName?: string | undefined;
  readonly botNamesById?: ReadonlyMap<BotId, string> | undefined;
  readonly resolve?: MFunctionType | undefined;
}): ReadonlyArray<BotItemActivityEntry> {
  const { item } = input;
  const resolve = input.resolve ?? mFallback;
  const ownerLabel = input.botName ?? input.botNamesById?.get(item.botId);
  const entries: BotItemActivityEntry[] = [
    {
      id: `created:${item.id}`,
      kind: "created",
      timestamp: item.createdAt,
      ...(ownerLabel === undefined ? {} : { actorLabel: ownerLabel }),
      summary: resolve(msg("Created item")),
      ...(item.sourceThreadId === undefined ? {} : { threadId: item.sourceThreadId }),
    },
  ];

  for (const run of input.runs ?? []) {
    const matchesItem =
      run.itemId === item.id ||
      (run.itemId === undefined &&
        item.workerThreadId !== undefined &&
        run.threadId === item.workerThreadId &&
        run.botId === item.botId);
    if (!matchesItem) continue;

    const runActor = input.botNamesById?.get(run.botId) ?? ownerLabel;
    entries.push({
      id: `run-started:${run.id}`,
      kind: "worker_started",
      timestamp: run.startedAt,
      ...(runActor === undefined ? {} : { actorLabel: runActor }),
      summary: resolve(msg("Started worker")),
      ...(run.threadId === undefined ? {} : { threadId: run.threadId }),
      runId: run.id,
    });

    if (run.status === "succeeded") {
      entries.push({
        id: `run-completed:${run.id}`,
        kind: "worker_completed",
        timestamp: run.finishedAt ?? run.startedAt,
        ...(runActor === undefined ? {} : { actorLabel: runActor }),
        summary: resolve(msg("Worker finished")),
        ...(run.threadId === undefined ? {} : { threadId: run.threadId }),
        runId: run.id,
      });
    } else if (run.status === "failed" || run.status === "cancelled") {
      const errorDetail = run.error?.trim();
      entries.push({
        id: `run-failed:${run.id}`,
        kind: "worker_failed",
        timestamp: run.finishedAt ?? run.startedAt,
        ...(runActor === undefined ? {} : { actorLabel: runActor }),
        summary:
          run.status === "cancelled"
            ? resolve(msg("Worker cancelled"))
            : resolve(msg("Worker failed")),
        ...(errorDetail !== undefined && errorDetail.length > 0 ? { detail: errorDetail } : {}),
        ...(run.threadId === undefined ? {} : { threadId: run.threadId }),
        runId: run.id,
      });
    }
  }

  for (const handoff of input.handoffs ?? []) {
    if (handoff.itemId !== item.id) continue;
    const fromBotId = handoff.from === "bot" ? (handoff.fromBotId ?? handoff.botId) : undefined;
    const toBotId = handoff.to === "bot" ? (handoff.targetBotId ?? handoff.botId) : undefined;
    const fromLabel = resolveActivityActorLabel(
      handoff.from,
      fromBotId,
      item.botId,
      resolve,
      input.botName,
      input.botNamesById,
    );
    const toLabel = resolveActivityActorLabel(
      handoff.to,
      toBotId,
      item.botId,
      resolve,
      input.botName,
      input.botNamesById,
    );
    entries.push({
      id: `handoff:${handoff.id}`,
      kind: "handoff",
      timestamp: handoff.createdAt,
      actorLabel: fromLabel,
      summary: resolve(msg("Handed off to {target}", { target: toLabel })),
      ...(handoff.note === undefined ? {} : { detail: handoff.note }),
      ...(handoff.targetThreadId === undefined ? {} : { threadId: handoff.targetThreadId }),
    });
  }

  const itemThreadId = botItemTargetThreadId(item) ?? undefined;
  for (const reply of input.replies ?? []) {
    if (reply.itemId !== item.id) continue;
    const replyText = reply.text.trim();
    entries.push({
      id: `decision:${reply.id}`,
      kind: "decision",
      timestamp: reply.createdAt,
      actorLabel: resolve(msg("You", { $context: "bot activity actor" })),
      summary:
        reply.resolvedRuntimeRequestId !== undefined
          ? resolve(msg("Approved / Answered"))
          : resolve(msg("Decision reply")),
      ...(replyText.length > 0 ? { detail: replyText } : {}),
      ...(itemThreadId === undefined ? {} : { threadId: itemThreadId }),
    });
  }

  if (item.status === "needs_you" || item.status === "waiting") {
    const waitingDetail = item.requestPrompt ?? item.waitingReason;
    const waitingThreadId = item.runtimeRequestThreadId ?? item.workerThreadId;
    entries.push({
      id: `request-waiting:${item.id}`,
      kind: "request_waiting",
      timestamp: item.updatedAt,
      ...(ownerLabel === undefined ? {} : { actorLabel: ownerLabel }),
      summary:
        item.status === "needs_you"
          ? item.requestKind === "approval"
            ? resolve(msg("Waiting for approval"))
            : resolve(msg("Waiting for your input"))
          : resolve(msg("Waiting", { $context: "bot item status" })),
      ...(waitingDetail === undefined ? {} : { detail: waitingDetail }),
      ...(waitingThreadId === undefined ? {} : { threadId: waitingThreadId }),
    });
  }

  return [...entries].sort((left, right) => {
    const timeOrder = left.timestamp.localeCompare(right.timestamp);
    if (timeOrder !== 0) return timeOrder;
    const kindOrder =
      BOT_ITEM_ACTIVITY_KIND_ORDER[left.kind] - BOT_ITEM_ACTIVITY_KIND_ORDER[right.kind];
    return kindOrder !== 0 ? kindOrder : left.id.localeCompare(right.id);
  });
}

export type BotFolderEntryId = "soul" | "memory" | `skill:${string}` | "decisions" | "config";
export type BotFolderEntryKind = "soul" | "memory" | "skill" | "decisions" | "config";

export interface BotFolderEntry {
  readonly id: BotFolderEntryId;
  readonly kind: BotFolderEntryKind;
  readonly path: string;
  readonly title: string;
  readonly revision?: number | undefined;
  readonly byteLength?: number | undefined;
  readonly skillName?: string | undefined;
  readonly count?: number | undefined;
}

export function isBotFolderEntryId(value: string): value is BotFolderEntryId {
  return (
    value === "soul" ||
    value === "memory" ||
    value === "decisions" ||
    value === "config" ||
    (value.startsWith("skill:") && value.length > "skill:".length)
  );
}

/**
 * Produces the ordered virtual folder entries shown in a Bot's Files inspector:
 * SOUL.md, MEMORY.md, sorted skills/<name>/SKILL.md, Decisions & activity log, and Bot configuration.
 */
export function buildBotFolderEntries(input: {
  readonly soul?: { readonly content: string; readonly revision: number } | null | undefined;
  readonly memory?: { readonly content: string; readonly revision: number } | null | undefined;
  readonly skills?:
    | ReadonlyArray<{
        readonly name: string;
        readonly sizeBytes?: number | undefined;
        readonly updatedAt?: string | undefined;
      }>
    | undefined;
  readonly decisionCount?: number | undefined;
  readonly resolve?: MFunctionType | undefined;
}): ReadonlyArray<BotFolderEntry> {
  const resolve = input.resolve ?? mFallback;
  const entries: BotFolderEntry[] = [
    {
      id: "soul",
      kind: "soul",
      path: "SOUL.md",
      // oxlint-disable-next-line t3code/no-untranslated-copy -- virtual filename
      title: "SOUL.md",
      ...(input.soul != null
        ? { revision: input.soul.revision, byteLength: utf8ByteLength(input.soul.content) }
        : {}),
    },
    {
      id: "memory",
      kind: "memory",
      path: "MEMORY.md",
      // oxlint-disable-next-line t3code/no-untranslated-copy -- virtual filename
      title: "MEMORY.md",
      ...(input.memory != null
        ? { revision: input.memory.revision, byteLength: utf8ByteLength(input.memory.content) }
        : {}),
    },
  ];

  const sortedSkills = [...(input.skills ?? [])].sort((left, right) =>
    left.name.localeCompare(right.name),
  );
  for (const skill of sortedSkills) {
    entries.push({
      id: `skill:${skill.name}`,
      kind: "skill",
      path: `skills/${skill.name}/SKILL.md`,
      title: skill.name,
      skillName: skill.name,
      ...(skill.sizeBytes === undefined ? {} : { byteLength: skill.sizeBytes }),
    });
  }

  entries.push(
    {
      id: "decisions",
      kind: "decisions",
      path: "decisions-log",
      title: resolve(msg("Decisions & activity log")),
      ...(input.decisionCount === undefined ? {} : { count: input.decisionCount }),
    },
    {
      id: "config",
      kind: "config",
      path: "bot-config",
      title: resolve(msg("Bot configuration")),
    },
  );

  return entries;
}

export interface BotThreadOwnership {
  readonly bot: Bot;
  readonly association: BotThreadAssociation;
  readonly item: BotItem | null;
}

/**
 * Resolves the owning Bot, thread association, and linked BotItem (if any) for a given threadId
 * so thread views can show a bridge back to the owning Bot when inspecting a worker thread.
 */
export function findBotThreadOwnership(input: {
  readonly threadId: ThreadId;
  readonly bots: ReadonlyArray<Bot>;
  readonly associations: ReadonlyArray<BotThreadAssociation>;
  readonly items?: ReadonlyArray<BotItem> | undefined;
}): BotThreadOwnership | null {
  const association = input.associations.find((candidate) => candidate.threadId === input.threadId);
  if (association === undefined) return null;

  const bot = input.bots.find((candidate) => candidate.id === association.botId);
  if (bot === undefined) return null;

  const matchingItems = (input.items ?? []).filter(
    (candidate) =>
      candidate.botId === bot.id &&
      (candidate.workerThreadId === input.threadId ||
        candidate.runtimeRequestThreadId === input.threadId),
  );

  let item: BotItem | null = null;
  if (matchingItems.length === 1) {
    item = matchingItems[0]!;
  } else if (matchingItems.length > 1) {
    item =
      [...matchingItems].sort((left, right) => {
        const terminalOrder = Number(botItemIsTerminal(left)) - Number(botItemIsTerminal(right));
        if (terminalOrder !== 0) return terminalOrder;
        return compareBotItems(left, right);
      })[0] ?? null;
  }

  return { bot, association, item };
}

/**
 * Resolves a group's main room: returns the room matching `group.mainRoomId` if present in `rooms`,
 * otherwise falls back to the first room (`rooms[0] ?? null`).
 */
export function resolveBotGroupMainRoom<TRoom extends Pick<BotGroupRoom, "id">>(
  group: Pick<BotGroup, "mainRoomId"> | null | undefined,
  rooms: ReadonlyArray<TRoom>,
): TRoom | null {
  if (rooms.length === 0) return null;
  if (group?.mainRoomId !== undefined) {
    const explicit = rooms.find((room) => room.id === group.mainRoomId);
    if (explicit !== undefined) return explicit;
  }
  return rooms[0] ?? null;
}
