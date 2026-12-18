import {
  allBotOwnedThreadIds,
  botCoversProject,
  botItemsForBot,
  countBotItems,
  isActiveBotRunStatus,
  selectBotInboxNeedsYouItems,
  selectBotThreads,
  type BotInboxNeedsYouEntry,
  type BotItemCounts,
  type BotThreadEntry,
} from "@t3tools/client-runtime/bots";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { hasUnseenRunFailure } from "@t3tools/client-runtime/state/thread-settled";
import type {
  Bot,
  BotGroup,
  BotItem,
  BotRun,
  BotThreadAssociation,
  EnvironmentId,
  ProjectId,
  ScopedProjectRef,
} from "@t3tools/contracts";

import { readBotAvatar, readBotSlug } from "./botPresentation";

export interface WorkspaceBotRowModel {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly avatar: string | null;
  readonly slug: string | null;
  readonly itemCounts: BotItemCounts;
  readonly activeRunCount: number;
  readonly homeThread: BotThreadEntry<EnvironmentThreadShell> | null;
  readonly workers: ReadonlyArray<BotThreadEntry<EnvironmentThreadShell>>;
  readonly workerCount: number;
}

export interface WorkspaceBotEnvironmentSection {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly bots: ReadonlyArray<WorkspaceBotRowModel>;
  readonly groups: ReadonlyArray<BotGroup>;
  readonly inboxNeedsYou: ReadonlyArray<BotInboxNeedsYouEntry>;
  readonly totalNeedsYou: number;
  readonly totalOpenItems: number;
  readonly totalWorkers: number;
}

export interface WorkspaceBotEnvironmentSnapshot {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly botsEnabled: boolean;
  readonly bots: ReadonlyArray<Bot>;
  readonly associations: ReadonlyArray<BotThreadAssociation>;
  readonly items: ReadonlyArray<BotItem>;
  readonly runs: ReadonlyArray<BotRun>;
  readonly groups: ReadonlyArray<BotGroup>;
}

/**
 * Builds environment-isolated Bots & Groups sections for the workspace list/sidebar,
 * enforcing each environment's `botsEnabled` switch and active environment/project filters.
 */
export function buildWorkspaceBotEnvironmentSections(input: {
  readonly snapshots: ReadonlyArray<WorkspaceBotEnvironmentSnapshot>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly projectRefs: ReadonlyArray<ScopedProjectRef> | null;
}): ReadonlyArray<WorkspaceBotEnvironmentSection> {
  const projectIdsByEnvironment =
    input.projectRefs === null
      ? null
      : (() => {
          const map = new Map<EnvironmentId, Set<ProjectId>>();
          for (const ref of input.projectRefs) {
            const set = map.get(ref.environmentId) ?? new Set<ProjectId>();
            set.add(ref.projectId);
            map.set(ref.environmentId, set);
          }
          return map;
        })();

  const sections: WorkspaceBotEnvironmentSection[] = [];
  for (const snapshot of input.snapshots) {
    if (!snapshot.botsEnabled) continue;
    if (
      input.selectedEnvironmentId !== null &&
      snapshot.environmentId !== input.selectedEnvironmentId
    ) {
      continue;
    }

    const allowedProjects =
      projectIdsByEnvironment === null
        ? null
        : (projectIdsByEnvironment.get(snapshot.environmentId) ?? new Set<ProjectId>());
    if (allowedProjects !== null && allowedProjects.size === 0) continue;

    const envThreads = input.threads.filter(
      (thread) => thread.environmentId === snapshot.environmentId && thread.archivedAt === null,
    );

    const visibleBots = snapshot.bots.filter(
      (bot) =>
        allowedProjects === null ||
        [...allowedProjects].some((projectId) => botCoversProject(bot, projectId)),
    );
    const visibleGroups = snapshot.groups.filter(
      (group) => allowedProjects === null || allowedProjects.has(group.homeProjectId),
    );

    const botRows: WorkspaceBotRowModel[] = visibleBots
      .map((bot) => {
        const botItems = botItemsForBot(snapshot.items, bot.id);
        const itemCounts = countBotItems(botItems);
        const activeRunCount = snapshot.runs.filter(
          (run) => run.botId === bot.id && isActiveBotRunStatus(run.status),
        ).length;
        const grouped = selectBotThreads(bot.id, snapshot.associations, envThreads);
        return {
          environmentId: snapshot.environmentId,
          bot,
          avatar: readBotAvatar(bot),
          slug: readBotSlug(bot),
          itemCounts,
          activeRunCount,
          homeThread: grouped.home[0] ?? null,
          workers: grouped.workers,
          workerCount: grouped.workers.length,
        };
      })
      .sort(
        (left, right) =>
          right.itemCounts.needsYou - left.itemCounts.needsYou ||
          right.activeRunCount - left.activeRunCount ||
          right.itemCounts.open - left.itemCounts.open ||
          left.bot.name.localeCompare(right.bot.name),
      );

    const visibleBotIds = new Set(visibleBots.map((bot) => bot.id));
    const botOwnedThreadIds = allBotOwnedThreadIds(snapshot.associations);
    const nativePendingThreadIds = new Set(
      envThreads
        .filter(
          (thread) =>
            !botOwnedThreadIds.has(thread.id) &&
            (thread.hasPendingApprovals || thread.hasPendingUserInput),
        )
        .map((thread) => thread.id),
    );
    const inboxNeedsYou = selectBotInboxNeedsYouItems({
      bots: visibleBots,
      items: snapshot.items.filter((item) => visibleBotIds.has(item.botId)),
      nativePendingThreadIds,
    });

    sections.push({
      environmentId: snapshot.environmentId,
      environmentLabel: snapshot.environmentLabel,
      bots: botRows,
      groups: visibleGroups,
      inboxNeedsYou,
      totalNeedsYou: botRows.reduce((sum, row) => sum + row.itemCounts.needsYou, 0),
      totalOpenItems: botRows.reduce((sum, row) => sum + row.itemCounts.open, 0),
      totalWorkers: botRows.reduce((sum, row) => sum + row.workerCount, 0),
    });
  }
  return sections;
}

/**
 * Quiet bot threads (automations, mentions, scheduled runs) stay out of the main Active list
 * unless they explicitly need user attention or are pinned/selected/have queued drafts.
 */
export function shouldHideQuietBotThreadInActive(
  thread: Pick<
    EnvironmentThreadShell,
    | "environmentId"
    | "id"
    | "pinnedAt"
    | "hasPendingApprovals"
    | "hasPendingUserInput"
    | "pendingSubagentRequest"
    | "pendingGuestMessageCount"
    | "latestRun"
    | "lastVisitedAt"
    | "runtime"
  >,
  options: {
    readonly quietBotThreadKeys?: ReadonlySet<string> | undefined;
    readonly selectedThreadKey?: string | null | undefined;
    readonly hasQueuedMessages?: boolean | undefined;
  },
): boolean {
  const quietKeys = options.quietBotThreadKeys;
  if (!quietKeys || quietKeys.size === 0) return false;
  const scopedKey = `${thread.environmentId}:${thread.id}`;
  if (!quietKeys.has(scopedKey)) return false;
  if (thread.pinnedAt != null) return false;
  if (options.selectedThreadKey === scopedKey) return false;
  if (options.hasQueuedMessages === true) return false;
  if (
    thread.hasPendingApprovals ||
    thread.hasPendingUserInput ||
    thread.pendingSubagentRequest != null ||
    (thread.pendingGuestMessageCount ?? 0) > 0
  ) {
    return false;
  }
  if (thread.runtime?.status === "failed" && hasUnseenRunFailure(thread)) {
    return false;
  }
  return true;
}
