import {
  ProviderInstanceId,
  type Bot,
  type BotFollowUpPolicy,
  type BotId,
  type EnvironmentId,
  type ModelSelection,
  type OrchestrationV2ThreadLaunchWorkspaceStrategy,
  type ProjectId,
  type ProviderInteractionMode,
  type RuntimeMode,
  type ScheduledTask,
  type ServerSettings,
} from "@t3tools/contracts";
import { botCoversProject, resolveBotFollowUpPolicy } from "@t3tools/client-runtime/bots";
import {
  resolveProjectSettings,
  type LegacyProjectSettingsFields,
} from "@t3tools/shared/projectSettings";

import type { ProviderInstanceEntry } from "../../providerInstances";
import {
  normalizeBotSlug,
  readBotAvatar,
  readBotSlug,
  type BotUpsertInputWithOptionalIdentity,
  type BotWithOptionalIdentity,
} from "../bots/botIdentity";
import type { ResolvedSettingsScope } from "./settingsScope";

export type BotWorkspaceMode = "root" | "worktree" | "existing_worktree";
export type BotProjectScopeMode = "single" | "selected" | "all";

export interface BotDraftState {
  readonly editingId: BotId | null;
  readonly name: string;
  readonly slug: string;
  readonly avatar: string;
  readonly hadAvatar?: boolean | undefined;
  readonly purpose: string;
  readonly projectId: string;
  readonly projectScopeMode: BotProjectScopeMode;
  readonly managedProjectIds: ReadonlyArray<ProjectId>;
  readonly hadMultiProjectScope?: boolean | undefined;
  readonly modelKey: string;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
  readonly workspaceMode: BotWorkspaceMode;
  readonly baseRef: string;
  readonly startFromOrigin: boolean;
  readonly existingWorktreePath: string;
  readonly followUpPolicy: BotFollowUpPolicy;
  readonly settings: Bot["settings"] | undefined;
  /** Retain the source selection's provider options when the picker leaves instanceId:model unchanged. */
  readonly baseModelSelection: ModelSelection | null;
}

export function botAdditionalManagedProjectCount(
  bot: Pick<Bot, "homeProjectId" | "managedProjectIds" | "allProjects">,
): number {
  if (bot.allProjects === true) return 0;
  return new Set((bot.managedProjectIds ?? []).filter((id) => id !== bot.homeProjectId)).size;
}

export interface BotAutomationImpact {
  readonly totalCount: number;
  readonly enabledCount: number;
  readonly pausedCount: number;
  readonly sampleTitles: ReadonlyArray<string>;
}

export function matchesBotScope(
  scope: ResolvedSettingsScope,
  environmentId: EnvironmentId,
  projectOrBot: ProjectId | Pick<Bot, "homeProjectId" | "managedProjectIds" | "allProjects">,
): boolean {
  if (scope.kind === "unavailable" || !scope.environmentIds.includes(environmentId)) return false;
  if (scope.kind === "project" || scope.kind === "checkout") {
    if (typeof projectOrBot === "string") {
      return scope.members.some(
        (member) => member.environmentId === environmentId && member.id === projectOrBot,
      );
    }
    if (projectOrBot.allProjects === true) return true;
    return scope.members.some(
      (member) =>
        member.environmentId === environmentId && botCoversProject(projectOrBot, member.id),
    );
  }
  return true;
}

export function defaultBotProjectId<
  TProject extends {
    readonly id: ProjectId;
    readonly pinnedAt?: string | null | undefined;
    readonly archivedAt?: string | null | undefined;
  },
>(scopedProjects: ReadonlyArray<TProject>, scope: ResolvedSettingsScope): ProjectId | "" {
  const open = scopedProjects.filter((project) => project.archivedAt == null);
  const scopedToProject = scope.kind === "project" || scope.kind === "checkout";
  return (
    (
      open.find((project) => project.pinnedAt != null) ??
      open[0] ??
      (scopedToProject ? scopedProjects[0] : undefined)
    )?.id ?? ""
  );
}

export function botModelKey(selection: ModelSelection): string {
  return `${selection.instanceId}:${selection.model}`;
}

export function parseBotModelKey(value: string): ModelSelection | null {
  const index = value.indexOf(":");
  if (index <= 0 || index === value.length - 1) return null;
  return {
    instanceId: ProviderInstanceId.make(value.slice(0, index)),
    model: value.slice(index + 1),
  };
}

export function emptyBotDraft(projectId: ProjectId | ""): BotDraftState {
  return {
    editingId: null,
    name: "",
    slug: "",
    avatar: "",
    hadAvatar: false,
    purpose: "",
    projectId,
    projectScopeMode: "single",
    managedProjectIds: [],
    hadMultiProjectScope: false,
    modelKey: "",
    runtimeMode: "full-access",
    interactionMode: "default",
    workspaceMode: "root",
    baseRef: "",
    startFromOrigin: true,
    existingWorktreePath: "",
    followUpPolicy: "steer",
    settings: undefined,
    baseModelSelection: null,
  };
}

export function botToDraft(bot: BotWithOptionalIdentity): BotDraftState {
  const workspace = bot.workspaceStrategy;
  const extraManagedProjectIds = Array.from(
    new Set((bot.managedProjectIds ?? []).filter((id) => id !== bot.homeProjectId)),
  );
  const projectScopeMode: BotProjectScopeMode =
    bot.allProjects === true ? "all" : extraManagedProjectIds.length > 0 ? "selected" : "single";
  const existingAvatar = readBotAvatar(bot);
  return {
    editingId: bot.id,
    name: bot.name,
    slug: readBotSlug(bot),
    avatar: existingAvatar,
    hadAvatar: existingAvatar.length > 0,
    purpose: bot.purpose,
    projectId: bot.homeProjectId,
    projectScopeMode,
    managedProjectIds: extraManagedProjectIds,
    hadMultiProjectScope: projectScopeMode !== "single",
    modelKey: botModelKey(bot.modelSelection),
    runtimeMode: bot.runtimeMode,
    interactionMode: bot.interactionMode,
    workspaceMode: workspace.type,
    baseRef: workspace.type === "worktree" ? workspace.baseRef : "",
    startFromOrigin: workspace.type === "worktree" ? (workspace.startFromOrigin ?? false) : true,
    existingWorktreePath: workspace.type === "existing_worktree" ? workspace.worktreePath : "",
    followUpPolicy: resolveBotFollowUpPolicy(bot),
    settings: bot.settings,
    baseModelSelection: bot.modelSelection,
  };
}

export function botWorkspaceStrategy(
  draft: BotDraftState,
  baseRef: string,
): OrchestrationV2ThreadLaunchWorkspaceStrategy {
  if (draft.workspaceMode === "root") return { type: "root" };
  if (draft.workspaceMode === "existing_worktree") {
    return { type: "existing_worktree", worktreePath: draft.existingWorktreePath.trim() };
  }
  return {
    type: "worktree",
    baseRef: baseRef.trim() || "main",
    startFromOrigin: draft.startFromOrigin,
  };
}

export function botDraftToUpsertInput(
  draft: BotDraftState,
  modelSelection: ModelSelection,
  baseRef: string,
  clientRequestId?: string,
): BotUpsertInputWithOptionalIdentity | null {
  const name = draft.name.trim();
  if (name.length === 0 || draft.projectId.length === 0) return null;
  if (draft.workspaceMode === "existing_worktree" && draft.existingWorktreePath.trim() === "") {
    return null;
  }
  const slug = normalizeBotSlug(draft.slug);
  const avatar = draft.avatar.trim();
  const extraManagedProjectIds = Array.from(
    new Set(draft.managedProjectIds.filter((id) => id !== draft.projectId)),
  );
  const projectScopeFields =
    draft.projectScopeMode === "all"
      ? {
          allProjects: true,
          ...(draft.hadMultiProjectScope ? { managedProjectIds: null } : {}),
        }
      : draft.projectScopeMode === "selected" && extraManagedProjectIds.length > 0
        ? {
            managedProjectIds: extraManagedProjectIds,
            ...(draft.hadMultiProjectScope ? { allProjects: false } : {}),
          }
        : draft.hadMultiProjectScope
          ? { allProjects: false, managedProjectIds: null }
          : {};
  return {
    ...(draft.editingId
      ? { id: draft.editingId, requireExisting: true }
      : clientRequestId
        ? { clientRequestId }
        : {}),
    name,
    ...(slug.length > 0 ? { slug } : {}),
    ...(avatar.length > 0 ? { avatar } : draft.hadAvatar ? { avatar: null } : {}),
    purpose: draft.purpose.trim(),
    homeProjectId: draft.projectId as ProjectId,
    ...projectScopeFields,
    modelSelection,
    runtimeMode: draft.runtimeMode,
    interactionMode: draft.interactionMode,
    workspaceStrategy: botWorkspaceStrategy(draft, baseRef),
    followUpPolicy: draft.followUpPolicy,
    ...(draft.settings === undefined ? {} : { settings: draft.settings }),
  };
}

export function botAutomationImpact(
  botId: BotId,
  tasks: ReadonlyArray<Pick<ScheduledTask, "botId" | "enabled" | "title">>,
): BotAutomationImpact {
  const owned = tasks.filter((task) => task.botId === botId);
  const enabledCount = owned.filter((task) => task.enabled).length;
  return {
    totalCount: owned.length,
    enabledCount,
    pausedCount: owned.length - enabledCount,
    sampleTitles: owned
      .slice(0, 3)
      .map((task) => task.title.trim())
      .filter((title) => title.length > 0),
  };
}

export function botHomeProjectChanged(
  bot: Pick<Bot, "homeProjectId"> | null,
  nextProjectId: string,
): boolean {
  return bot !== null && nextProjectId.length > 0 && nextProjectId !== bot.homeProjectId;
}

export function botDefaultModel(
  settings: ServerSettings,
  project: (LegacyProjectSettingsFields & { readonly id: ProjectId }) | null,
  entries: readonly ProviderInstanceEntry[],
): ModelSelection | null {
  const available = entries.filter(
    (entry) =>
      entry.enabled &&
      entry.installed &&
      entry.isAvailable &&
      entry.snapshot.auth.status !== "unauthenticated",
  );
  const configured = resolveProjectSettings(settings, project?.id ?? null, project).settings
    .defaultModelSelection;
  for (const selection of [configured, settings.defaultModelSelection]) {
    if (
      selection &&
      available.some(
        (entry) =>
          entry.instanceId === selection.instanceId &&
          entry.models.find((model) => model.slug === selection.model)?.isLegacy !== true,
      )
    )
      return selection;
  }
  const models = available.flatMap((entry) =>
    entry.models
      .filter((model) => !model.isLegacy)
      .map((model) => ({ instanceId: entry.instanceId, model })),
  );
  const fallback = models.find(({ model }) => model.isDefault) ?? models[0];
  return fallback ? { instanceId: fallback.instanceId, model: fallback.model.slug } : null;
}
