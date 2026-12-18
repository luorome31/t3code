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
import { resolveBotFollowUpPolicy } from "@t3tools/client-runtime/bots";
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

export interface BotDraftState {
  readonly editingId: BotId | null;
  readonly name: string;
  readonly slug: string;
  readonly avatar: string;
  readonly purpose: string;
  readonly projectId: string;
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

export interface BotAutomationImpact {
  readonly totalCount: number;
  readonly enabledCount: number;
  readonly pausedCount: number;
  readonly sampleTitles: ReadonlyArray<string>;
}

export function matchesBotScope(
  scope: ResolvedSettingsScope,
  environmentId: EnvironmentId,
  projectId: ProjectId,
): boolean {
  if (scope.kind === "unavailable" || !scope.environmentIds.includes(environmentId)) return false;
  if (scope.kind === "project" || scope.kind === "checkout") {
    return scope.members.some(
      (member) => member.environmentId === environmentId && member.id === projectId,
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
    purpose: "",
    projectId,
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
  return {
    editingId: bot.id,
    name: bot.name,
    slug: readBotSlug(bot),
    avatar: readBotAvatar(bot),
    purpose: bot.purpose,
    projectId: bot.homeProjectId,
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
  return {
    ...(draft.editingId
      ? { id: draft.editingId, requireExisting: true }
      : clientRequestId
        ? { clientRequestId }
        : {}),
    name,
    ...(slug.length > 0 ? { slug } : {}),
    ...(avatar.length > 0 ? { avatar } : {}),
    purpose: draft.purpose.trim(),
    homeProjectId: draft.projectId as ProjectId,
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
