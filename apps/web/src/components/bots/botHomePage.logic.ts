import { countBotItems } from "@t3tools/client-runtime/bots";
import type {
  Bot,
  BotItem,
  BotSuggestion,
  OrchestrationV2ThreadLaunchWorkspaceStrategy,
  ProjectId,
  ScheduledTask,
  ThreadId,
} from "@t3tools/contracts";

export interface BotHomeOverviewCounts {
  readonly needsYou: number;
  readonly working: number;
  readonly waiting: number;
  readonly planned: number;
  readonly closed: number;
  readonly newSuggestions: number;
  readonly activeAutomations: number;
  readonly totalAutomations: number;
}

export function summarizeBotHomeOverview(input: {
  readonly botId: Bot["id"];
  readonly items: ReadonlyArray<BotItem>;
  readonly suggestions: ReadonlyArray<BotSuggestion>;
  readonly tasks: ReadonlyArray<Pick<ScheduledTask, "botId" | "enabled">>;
}): BotHomeOverviewCounts {
  const itemCounts = countBotItems(input.items);
  const newSuggestions = input.suggestions.filter((entry) => entry.status === "new").length;
  const botTasks = input.tasks.filter((task) => task.botId === input.botId);
  const activeAutomations = botTasks.filter((task) => task.enabled).length;
  return {
    needsYou: itemCounts.needsYou,
    working: itemCounts.inProgress,
    waiting: itemCounts.waiting,
    planned: itemCounts.open - itemCounts.needsYou - itemCounts.inProgress - itemCounts.waiting,
    closed: itemCounts.closed,
    newSuggestions,
    activeAutomations,
    totalAutomations: botTasks.length,
  };
}

export interface BotWorkspaceSummary {
  readonly mode: OrchestrationV2ThreadLaunchWorkspaceStrategy["type"];
  readonly projectTitle: string | null;
  readonly detail: string | null;
}

export function describeBotWorkspace(
  strategy: OrchestrationV2ThreadLaunchWorkspaceStrategy,
  project: { readonly title: string; readonly workspaceRoot?: string | undefined } | null,
): BotWorkspaceSummary {
  if (strategy.type === "worktree") {
    const base = strategy.baseRef.trim();
    return {
      mode: "worktree",
      projectTitle: project?.title ?? null,
      detail: base.length > 0 ? base : "main",
    };
  }
  if (strategy.type === "existing_worktree") {
    return {
      mode: "existing_worktree",
      projectTitle: project?.title ?? null,
      detail: strategy.worktreePath.trim() || null,
    };
  }
  return {
    mode: "root",
    projectTitle: project?.title ?? null,
    detail: project?.workspaceRoot ?? null,
  };
}

export interface BotHomeThreadResolution {
  readonly activeHomeThreadId: ThreadId | null;
  readonly needsCreation: boolean;
}

/**
 * Determines whether the bot already has a live Home thread in its current project,
 * or whether the next message will create a new Home thread.
 */
export function resolveBotHomeThreadState(input: {
  readonly bot: Pick<Bot, "homeProjectId" | "homeThreadId">;
  readonly createdHomeThreadId?: ThreadId | null | undefined;
  readonly threadShell?:
    | {
        readonly id: ThreadId;
        readonly projectId: ProjectId;
        readonly deletedAt: string | null;
        readonly archivedAt: string | null;
      }
    | null
    | undefined;
}): BotHomeThreadResolution {
  const candidate = input.createdHomeThreadId ?? input.bot.homeThreadId ?? null;
  if (candidate === null) {
    return { activeHomeThreadId: null, needsCreation: true };
  }
  if (input.threadShell && input.threadShell.id === candidate) {
    if (
      input.threadShell.deletedAt !== null ||
      input.threadShell.archivedAt !== null ||
      input.threadShell.projectId !== input.bot.homeProjectId
    ) {
      return { activeHomeThreadId: null, needsCreation: true };
    }
  }
  return { activeHomeThreadId: candidate, needsCreation: false };
}

export function buildBotStarterTasks(input: {
  readonly botName: string;
  readonly purpose: string;
  readonly projectTitle: string | null;
}): ReadonlyArray<string> {
  const purpose = input.purpose.trim();
  const scope = input.projectTitle ? ` in ${input.projectTitle}` : "";
  if (purpose.length > 0) {
    return [
      `Confirm your responsibilities for "${purpose}" and outline how you'll work${scope}.`,
      `Inspect the current state${scope} and suggest the top priority task to start with.`,
      `Check for any open blockers or follow-ups related to: ${purpose}`,
    ];
  }
  return [
    `Introduce yourself as ${input.botName} and ask what responsibilities and rules to record.`,
    `Inspect the workspace${scope} and summarize the highest-impact areas you can help maintain.`,
    `Propose a recurring check or automation that would be useful${scope}.`,
  ];
}
