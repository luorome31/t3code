import {
  BOT_MEMORY_MAX_CHARS,
  BOT_SOUL_MAX_CHARS,
  type Bot,
  type BotFollowUpPolicy,
  type BotHomeFileKind,
  type BotId,
  type BotItem,
  type BotItemAssignee,
  type BotItemHandoffInput,
  type BotItemStatus,
  type BotItemUpsertInput,
  type BotRun,
  type BotRunStatus,
  type BotThreadAssociation,
  type BotThreadKind,
  type BotUpsertInput,
  type ThreadId,
} from "@t3tools/contracts";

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

export const BOT_HOME_FILE_LIMITS: Readonly<Record<BotHomeFileKind, number>> = {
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

export function botItemIsWaiting(item: Pick<BotItem, "status">): boolean {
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

export interface BotItemReplyPlan {
  readonly text: string;
  readonly send: { readonly botId: BotId; readonly text: string };
  /** The item transition that resumes work, or null when the handoff already resumes it. */
  readonly upsert: BotItemUpsertInput | null;
  readonly handoff: {
    readonly itemId: BotItem["id"];
    readonly to: "bot";
    readonly note?: string;
  } | null;
}

/** Plans how replying to a waiting item resumes the bot with the user's answer. */
export function botItemReplyPlan(
  item: BotItemStatusSource & Pick<BotItem, "assignee">,
  text: string,
): BotItemReplyPlan | null {
  const trimmed = text.trim();
  if (trimmed.length === 0 || !botItemIsWaiting(item)) return null;
  if (item.assignee === "user") {
    return {
      text: trimmed,
      send: { botId: item.botId, text: trimmed },
      upsert: null,
      handoff: { itemId: item.id, to: "bot", note: trimmed },
    };
  }
  const input = botItemStatusChangeInput(item, "in_progress");
  return {
    text: trimmed,
    send: { botId: item.botId, text: trimmed },
    upsert: input,
    handoff: null,
  };
}

export function botItemHandoffTargets(
  item: Pick<BotItem, "status" | "assignee">,
): ReadonlyArray<BotItemAssignee> {
  if (botItemIsTerminal(item)) return [];
  return [item.assignee === "bot" ? "user" : "bot"];
}

export function botItemHandoffInput(
  itemId: BotItem["id"],
  to: BotItemAssignee,
  note?: string,
  clientRequestId?: string,
): BotItemHandoffInput {
  const trimmed = note?.trim();
  return {
    itemId,
    to,
    ...(trimmed !== undefined && trimmed.length > 0 ? { note: trimmed } : {}),
    ...(clientRequestId === undefined ? {} : { clientRequestId }),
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

export const BOT_FOLLOW_UP_POLICIES: ReadonlyArray<BotFollowUpPolicy> = ["queue", "steer"];
export const DEFAULT_BOT_FOLLOW_UP_POLICY: BotFollowUpPolicy = "queue";

export function resolveBotFollowUpPolicy(bot: Pick<Bot, "followUpPolicy">): BotFollowUpPolicy {
  return bot.followUpPolicy ?? DEFAULT_BOT_FOLLOW_UP_POLICY;
}

export interface BotUpdateOverrides {
  readonly name?: Bot["name"];
  readonly purpose?: Bot["purpose"];
  readonly homeProjectId?: Bot["homeProjectId"];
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
  return {
    id: bot.id,
    requireExisting: true,
    ...(options.clientRequestId === undefined ? {} : { clientRequestId: options.clientRequestId }),
    name: overrides.name ?? bot.name,
    purpose: overrides.purpose ?? bot.purpose,
    homeProjectId: overrides.homeProjectId ?? bot.homeProjectId,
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

export function isQuietBotThreadKind(kind: BotThreadKind): boolean {
  return kind !== "home";
}

export function isQuietBotThread(
  associations: ReadonlyArray<BotThreadAssociation>,
  threadId: ThreadId,
): boolean {
  return associations.some(
    (association) => association.threadId === threadId && isQuietBotThreadKind(association.kind),
  );
}

/** Automated, mention, and scheduled bot threads stay quiet unless they need the user. */
export function quietBotThreadIds(
  associations: ReadonlyArray<BotThreadAssociation>,
): ReadonlySet<ThreadId> {
  return new Set(
    associations
      .filter((association) => isQuietBotThreadKind(association.kind))
      .map((association) => association.threadId),
  );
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
