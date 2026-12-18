import { SCHEDULED_TASK_CLIENT_CAPABILITIES } from "@t3tools/client-runtime/scheduled-task-capabilities";
import {
  MIN_SCHEDULED_TASK_INTERVAL_MS,
  clampManagedRuntimeMode,
  type Bot,
  type BotFollowUpPolicy,
  type BotId,
  type BotSettings,
  type BotUnlinkedAutomationsMode,
  type BotUpsertInput,
  type ManagedPolicySummary,
  type ModelSelection,
  type OrchestrationV2ThreadLaunchWorkspaceStrategy,
  type ProjectId,
  type ProviderInstanceId,
  type ProviderInteractionMode,
  type RuntimeMode,
  type ScheduledTask,
  type ScheduledTaskUpsertInput,
  type ScheduledTaskUpsertSchedule,
  type ServerProvider,
} from "@t3tools/contracts";

import {
  MOBILE_DEFAULT_BOT_FOLLOW_UP_POLICY,
  mergeBotIdentityIntoSettings,
  normalizeBotSlugInput,
  readBotAvatar,
  readBotSlug,
  resolveMobileBotFollowUpPolicy,
  validateBotSlug,
} from "./botPresentation";

export type BotWorkspaceMode = OrchestrationV2ThreadLaunchWorkspaceStrategy["type"];
export type BotProjectScopeMode = "home_only" | "selected" | "all";

export interface BotEditorDraft {
  readonly editingId: BotId | null;
  readonly name: string;
  readonly slug: string;
  readonly avatar: string;
  readonly purpose: string;
  readonly projectId: ProjectId | "";
  readonly projectScopeMode: BotProjectScopeMode;
  readonly managedProjectIds: ReadonlyArray<ProjectId>;
  readonly workspaceMode: BotWorkspaceMode;
  readonly baseRef: string;
  readonly startFromOrigin: boolean;
  readonly existingWorktreePath: string;
  readonly modelKey: string;
  readonly baseModelSelection: ModelSelection | null;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
  readonly followUpPolicy: BotFollowUpPolicy;
  readonly existingSettings: BotSettings | undefined;
}

export function botModelKey(selection: Pick<ModelSelection, "instanceId" | "model">): string {
  return `${selection.instanceId}::${selection.model}`;
}

export function parseBotModelKey(key: string): Pick<ModelSelection, "instanceId" | "model"> | null {
  const index = key.indexOf("::");
  if (index <= 0 || index + 2 >= key.length) return null;
  return {
    instanceId: key.slice(0, index) as ProviderInstanceId,
    model: key.slice(index + 2),
  };
}

export function emptyBotEditorDraft(projectId: ProjectId | "" = ""): BotEditorDraft {
  return {
    editingId: null,
    name: "",
    slug: "",
    avatar: "",
    purpose: "",
    projectId,
    projectScopeMode: "home_only",
    managedProjectIds: [],
    workspaceMode: "root",
    baseRef: "",
    startFromOrigin: true,
    existingWorktreePath: "",
    modelKey: "",
    baseModelSelection: null,
    runtimeMode: "auto",
    interactionMode: "default",
    followUpPolicy: MOBILE_DEFAULT_BOT_FOLLOW_UP_POLICY,
    existingSettings: undefined,
  };
}

export function botEditorDraftFromBot(bot: Bot): BotEditorDraft {
  const strategy = bot.workspaceStrategy;
  const managedProjectIds = (bot.managedProjectIds ?? []).filter(
    (projectId) => projectId !== bot.homeProjectId,
  );
  const projectScopeMode: BotProjectScopeMode =
    bot.allProjects === true ? "all" : managedProjectIds.length > 0 ? "selected" : "home_only";
  return {
    editingId: bot.id,
    name: bot.name,
    slug: readBotSlug(bot) ?? "",
    avatar: readBotAvatar(bot) ?? "",
    purpose: bot.purpose,
    projectId: bot.homeProjectId,
    projectScopeMode,
    managedProjectIds,
    workspaceMode: strategy.type,
    baseRef: strategy.type === "worktree" ? (strategy.baseRef ?? "") : "",
    startFromOrigin: strategy.type === "worktree" ? strategy.startFromOrigin !== false : true,
    existingWorktreePath: strategy.type === "existing_worktree" ? strategy.worktreePath : "",
    modelKey: botModelKey(bot.modelSelection),
    baseModelSelection: bot.modelSelection,
    runtimeMode: bot.runtimeMode,
    interactionMode: bot.interactionMode,
    followUpPolicy: resolveMobileBotFollowUpPolicy(bot),
    existingSettings: bot.settings,
  };
}

export interface BotModelChoice {
  readonly key: string;
  readonly instanceId: ProviderInstanceId;
  readonly providerLabel: string;
  readonly model: string;
  readonly modelLabel: string;
}

export function availableBotModelChoices(
  providers: ReadonlyArray<ServerProvider>,
): ReadonlyArray<BotModelChoice> {
  return providers.flatMap((provider) =>
    provider.enabled && provider.installed && provider.auth.status !== "unauthenticated"
      ? provider.models
          .filter((model) => model.isLegacy !== true)
          .map((model) => ({
            key: botModelKey({ instanceId: provider.instanceId, model: model.slug }),
            instanceId: provider.instanceId,
            providerLabel: provider.displayName ?? provider.instanceId,
            model: model.slug,
            modelLabel: model.name,
          }))
      : [],
  );
}

export function resolveBotEditorModelSelection(
  draft: Pick<BotEditorDraft, "modelKey" | "baseModelSelection">,
  choices: ReadonlyArray<BotModelChoice>,
): ModelSelection | null {
  const parsed = draft.modelKey ? parseBotModelKey(draft.modelKey) : null;
  if (parsed) {
    if (
      draft.baseModelSelection &&
      draft.baseModelSelection.instanceId === parsed.instanceId &&
      draft.baseModelSelection.model === parsed.model
    ) {
      return draft.baseModelSelection;
    }
    return parsed;
  }
  const first = choices[0];
  return first ? { instanceId: first.instanceId, model: first.model } : null;
}

export function buildBotEditorUpsertInput(input: {
  readonly draft: BotEditorDraft;
  readonly modelSelection: ModelSelection | null;
  readonly managedPolicy?: ManagedPolicySummary | undefined;
  readonly unlinkedAutomations?: BotUnlinkedAutomationsMode | undefined;
  readonly clientRequestId?: string | undefined;
}): BotUpsertInput | null {
  const { draft, modelSelection } = input;
  const name = draft.name.trim();
  if (name.length === 0 || draft.projectId === "" || modelSelection === null) {
    return null;
  }
  if (validateBotSlug(draft.slug) !== null) {
    return null;
  }

  let workspaceStrategy: OrchestrationV2ThreadLaunchWorkspaceStrategy;
  if (draft.workspaceMode === "worktree") {
    const baseRef = draft.baseRef.trim() || "main";
    workspaceStrategy = {
      type: "worktree",
      baseRef,
      startFromOrigin: draft.startFromOrigin,
    };
  } else if (draft.workspaceMode === "existing_worktree") {
    const worktreePath = draft.existingWorktreePath.trim();
    if (worktreePath.length === 0) return null;
    workspaceStrategy = { type: "existing_worktree", worktreePath };
  } else {
    workspaceStrategy = { type: "root" };
  }

  const runtimeMode =
    clampManagedRuntimeMode(input.managedPolicy, draft.runtimeMode) ?? draft.runtimeMode;
  const settings = mergeBotIdentityIntoSettings(draft.existingSettings, {
    avatar: draft.avatar,
    slug: draft.slug,
  });
  const normalizedSlug = normalizeBotSlugInput(draft.slug);
  const trimmedAvatar = draft.avatar.trim();
  const extraManagedProjectIds = [
    ...new Set(draft.managedProjectIds.filter((projectId) => projectId !== draft.projectId)),
  ];
  const allProjects = draft.projectScopeMode === "all";
  const managedProjectIds =
    draft.projectScopeMode === "selected" && extraManagedProjectIds.length > 0
      ? extraManagedProjectIds
      : null;

  return {
    ...(draft.editingId ? { id: draft.editingId, requireExisting: true } : {}),
    ...(input.clientRequestId && !draft.editingId
      ? { clientRequestId: input.clientRequestId }
      : {}),
    name,
    slug: normalizedSlug.length > 0 ? normalizedSlug : null,
    avatar: trimmedAvatar.length > 0 ? trimmedAvatar : null,
    purpose: draft.purpose,
    homeProjectId: draft.projectId,
    allProjects,
    managedProjectIds,
    modelSelection,
    runtimeMode,
    interactionMode: draft.interactionMode,
    workspaceStrategy,
    followUpPolicy: draft.followUpPolicy,
    ...(input.unlinkedAutomations === undefined
      ? {}
      : { unlinkedAutomations: input.unlinkedAutomations }),
    ...(settings === undefined ? {} : { settings }),
  };
}

export interface BotAutomationImpactSummary {
  readonly tasks: ReadonlyArray<ScheduledTask>;
  readonly total: number;
  readonly active: number;
  readonly paused: number;
  readonly titles: ReadonlyArray<string>;
}

/** Summarizes the scheduled automations owned by `botId` before delete or project migration. */
export function botAutomationImpactSummary(
  tasks: ReadonlyArray<ScheduledTask>,
  botId: BotId,
): BotAutomationImpactSummary {
  const owned = tasks.filter((task) => task.botId === botId);
  const active = owned.filter((task) => task.enabled).length;
  return {
    tasks: owned,
    total: owned.length,
    active,
    paused: owned.length - active,
    titles: owned.map((task) => task.title),
  };
}

export function isBotProjectMigration(
  existingBot: Pick<Bot, "homeProjectId"> | null,
  nextProjectId: ProjectId | "",
): boolean {
  return (
    existingBot !== null && nextProjectId !== "" && existingBot.homeProjectId !== nextProjectId
  );
}

export type BotDeleteAutomationsChoice = "keep_detached_paused" | "delete_with_bot";
export type BotMoveAutomationsChoice = "move_paused" | "keep_on_previous_detached";

function toUpsertSchedule(schedule: ScheduledTask["schedule"]): ScheduledTaskUpsertSchedule {
  if (schedule.type === "interval") {
    return {
      type: "interval",
      everyMs: Math.max(schedule.everyMs, MIN_SCHEDULED_TASK_INTERVAL_MS),
    };
  }
  return schedule;
}

function baseScheduledTaskUpsertInput(task: ScheduledTask): ScheduledTaskUpsertInput {
  return {
    id: task.id,
    requireExisting: true,
    title: task.title,
    prompt: task.prompt,
    enabled: task.enabled,
    schedule: toUpsertSchedule(task.schedule),
    projectId: task.projectId,
    botId: task.botId ?? null,
    ...(task.groupId === undefined ? {} : { groupId: task.groupId }),
    ...(task.roomId === undefined ? {} : { roomId: task.roomId }),
    threadId: task.threadId,
    ...(task.threadMode === undefined ? {} : { threadMode: task.threadMode }),
    workspaceStrategy: task.workspaceStrategy,
    modelSelection: task.modelSelection,
    runtimeMode: task.runtimeMode,
    interactionMode: task.interactionMode,
    ...(task.precheck === undefined ? {} : { precheck: task.precheck }),
    capabilities: SCHEDULED_TASK_CLIENT_CAPABILITIES,
  };
}

/**
 * Builds a scheduled task update that detaches the task from its bot (and optionally pauses it)
 * so the user can keep the automation as a standalone task when deleting or moving a bot.
 */
export function buildDetachedScheduledTaskUpsertInput(
  task: ScheduledTask,
  options: { readonly pause?: boolean } = {},
): ScheduledTaskUpsertInput {
  return {
    ...baseScheduledTaskUpsertInput(task),
    botId: null,
    groupId: null,
    roomId: null,
    enabled: options.pause === true ? false : task.enabled,
  };
}

/**
 * Builds a scheduled task update that migrates a bot's automation to `targetProjectId` and pauses
 * it for review so it stays aligned with the bot's new home project.
 */
export function buildMigratedScheduledTaskUpsertInput(
  task: ScheduledTask,
  targetProjectId: ProjectId,
): ScheduledTaskUpsertInput {
  return {
    ...baseScheduledTaskUpsertInput(task),
    projectId: targetProjectId,
    enabled: false,
    // A bound thread belongs to the previous project, so let the migrated task start fresh.
    threadId: null,
    threadMode: "new_thread",
  };
}
