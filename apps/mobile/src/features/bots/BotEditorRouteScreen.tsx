import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { SCHEDULED_TASK_CLIENT_CAPABILITIES } from "@t3tools/client-runtime/scheduled-task-capabilities";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  BotId,
  EnvironmentId,
  clampManagedRuntimeMode,
  type Bot,
  type BotFollowUpPolicy,
  type BotUnlinkedAutomationsMode,
  type ProjectId,
  type ProviderInteractionMode,
  type RuntimeMode,
  type ScheduledTask,
} from "@t3tools/contracts";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { msg, T, useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListRow } from "../../components/ui/ListRow";
import { Notice } from "../../components/ui/Notice";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { uuidv4 } from "../../lib/uuid";
import { useProjects } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useWorkspaceEnvironments } from "../../state/workspace";
import { SettingsSection } from "../settings/components/SettingsSection";
import { BotAvatarBadge } from "./BotAvatarBadge";
import {
  availableBotModelChoices,
  botAutomationImpactSummary,
  botEditorDraftFromBot,
  buildBotEditorUpsertInput,
  buildDetachedScheduledTaskUpsertInput,
  buildMigratedScheduledTaskUpsertInput,
  emptyBotEditorDraft,
  isBotProjectMigration,
  resolveBotEditorModelSelection,
  type BotDeleteAutomationsChoice,
  type BotEditorDraft,
  type BotMoveAutomationsChoice,
  type BotProjectScopeMode,
  type BotWorkspaceMode,
} from "./botEditor.logic";
import {
  BOT_AVATAR_PRESETS,
  botRuntimeModeDescription,
  botRuntimeModeLabel,
  botSlugValidationMessage,
  botWorkspaceBoundaryHint,
  normalizeBotSlugInput,
  suggestBotSlug,
  validateBotSlug,
} from "./botPresentation";

const PROJECT_SCOPE_MODES: ReadonlyArray<BotProjectScopeMode> = ["home_only", "selected", "all"];
const WORKSPACE_MODES: ReadonlyArray<BotWorkspaceMode> = ["root", "worktree", "existing_worktree"];
const RUNTIME_MODES: ReadonlyArray<RuntimeMode> = ["approval-required", "auto", "full-access"];
const INTERACTION_MODES: ReadonlyArray<ProviderInteractionMode> = ["default", "plan"];
const FOLLOW_UP_POLICIES: ReadonlyArray<BotFollowUpPolicy> = ["steer", "queue"];

const PROJECT_SCOPE_LABELS: Record<BotProjectScopeMode, string> = {
  home_only: msg("Home project only"),
  selected: msg("Selected projects"),
  all: msg("All projects (Butler)"),
};

const WORKSPACE_MODE_LABELS: Record<BotWorkspaceMode, string> = {
  root: msg("Project checkout"),
  worktree: msg("New worktree"),
  existing_worktree: msg("Specific checkout"),
};

const INTERACTION_MODE_LABELS: Record<ProviderInteractionMode, string> = {
  default: msg("Default", { $context: "bot interaction mode" }),
  plan: msg("Plan", { $context: "bot interaction mode" }),
};

const FOLLOW_UP_LABELS: Record<BotFollowUpPolicy, string> = {
  steer: msg("Steer", { $context: "bot busy follow-up policy" }),
  queue: msg("Queue", { $context: "bot busy follow-up policy" }),
};

const botEditorEnabledEnvIdsAtom = Atom.family((key: string) =>
  Atom.make((get): ReadonlyArray<EnvironmentId> =>
    key === ""
      ? []
      : (key.split("\n") as EnvironmentId[]).filter(
          (environmentId) =>
            get(serverEnvironment.configValueAtom(environmentId))?.settings.botsEnabled === true,
        ),
  ).pipe(Atom.withLabel(`mobile:bot-editor-enabled-envs:${key}`)),
);

export function BotEditorRouteScreen({
  route,
}: StaticScreenProps<{
  readonly environmentId?: string;
  readonly botId?: string;
  readonly projectId?: string;
}>) {
  const gt = useGT();
  const navigation = useNavigation();
  const environments = useWorkspaceEnvironments();
  const connectedEnvironments = environments.filter(
    (entry) => entry.connectionState === "connected",
  );
  const envKey = connectedEnvironments
    .map((entry) => entry.environmentId)
    .sort()
    .join("\n");
  const enabledEnvIds = useAtomValue(botEditorEnabledEnvIdsAtom(envKey));
  const enabledEnvIdSet = new Set(enabledEnvIds);
  const enabledEnvironments = connectedEnvironments.filter((entry) =>
    enabledEnvIdSet.has(entry.environmentId),
  );
  const initialEnvId = route.params?.environmentId
    ? EnvironmentId.make(route.params.environmentId)
    : (enabledEnvironments[0]?.environmentId ?? null);
  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<EnvironmentId | null>(
    initialEnvId,
  );
  const editingBotId = route.params?.botId ? BotId.make(route.params.botId) : null;
  const environmentId = editingBotId ? initialEnvId : (selectedEnvironmentId ?? initialEnvId);

  const botQuery = useEnvironmentQuery(
    environmentId && editingBotId
      ? serverEnvironment.botGet({ environmentId, input: { botId: editingBotId } })
      : null,
  );

  if (environmentId === null) {
    return (
      <View className="flex-1 bg-screen">
        <AppBar title={gt("Create bot")} onBack={() => navigation.goBack()} />
        <View className="p-5">
          <Notice
            tone="default"
            message={gt("Enable bots on a connected environment before creating a bot.")}
          />
        </View>
      </View>
    );
  }

  if (editingBotId !== null && botQuery.error) {
    return (
      <View className="flex-1 bg-screen">
        <AppBar title={gt("Edit bot")} onBack={() => navigation.goBack()} />
        <View className="p-5">
          <Notice tone="danger" message={botQuery.error} />
        </View>
      </View>
    );
  }

  if (editingBotId !== null && botQuery.data === null) {
    return (
      <View className="flex-1 bg-screen">
        <AppBar title={gt("Edit bot")} onBack={() => navigation.goBack()} />
        <Text className="p-5 text-base text-foreground-muted">
          <T>Loading bot…</T>
        </Text>
      </View>
    );
  }

  const existingBot = editingBotId !== null ? (botQuery.data?.bot ?? null) : null;

  return (
    <BotEditorForm
      key={`${environmentId}:${existingBot?.id ?? "new"}`}
      environmentId={environmentId}
      existingBot={existingBot}
      initialProjectId={route.params?.projectId ? (route.params.projectId as ProjectId) : null}
      enabledEnvironments={enabledEnvironments.map((entry) => ({
        environmentId: entry.environmentId,
        label: entry.environmentLabel,
      }))}
      onSelectEnvironment={(nextEnvId) => setSelectedEnvironmentId(nextEnvId)}
    />
  );
}

function BotEditorForm({
  environmentId,
  existingBot,
  initialProjectId,
  enabledEnvironments,
  onSelectEnvironment,
}: {
  readonly environmentId: EnvironmentId;
  readonly existingBot: Bot | null;
  readonly initialProjectId: ProjectId | null;
  readonly enabledEnvironments: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly label: string;
  }>;
  readonly onSelectEnvironment: (environmentId: EnvironmentId) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const allProjects = useProjects();
  const projects = allProjects.filter(
    (project) =>
      project.environmentId === environmentId &&
      (project.archivedAt == null || project.id === existingBot?.homeProjectId),
  );
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? [];
  const canUpsert = useAtomValue(serverEnvironment.upsertBot.permissionAtom(environmentId));
  const canDelete = useAtomValue(serverEnvironment.deleteBot.permissionAtom(environmentId));
  const upsertBot = useAtomCommand(serverEnvironment.upsertBot, {
    label: "bot upsert",
    reportFailure: false,
  });
  const deleteBot = useAtomCommand(serverEnvironment.deleteBot, {
    label: "bot delete",
    reportFailure: false,
  });
  const upsertScheduledTask = useAtomCommand(serverEnvironment.upsertScheduledTask, {
    label: "bot automation update",
    reportFailure: false,
  });
  const tasksQuery = useEnvironmentQuery(
    existingBot !== null
      ? serverEnvironment.scheduledTasksLive({
          environmentId,
          input: { capabilities: SCHEDULED_TASK_CLIENT_CAPABILITIES },
        })
      : null,
  );

  const defaultProjectId =
    (initialProjectId && projects.some((project) => project.id === initialProjectId)
      ? initialProjectId
      : projects[0]?.id) ?? "";

  const [draft, setDraft] = useState<BotEditorDraft>(() =>
    existingBot ? botEditorDraftFromBot(existingBot) : emptyBotEditorDraft(defaultProjectId),
  );
  const [moreOptionsExpanded, setMoreOptionsExpanded] = useState(existingBot !== null);
  const [modelPickerExpanded, setModelPickerExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<"move_impact" | "delete_impact" | null>(null);
  const [unlinkedAutomations, setUnlinkedAutomations] =
    useState<BotUnlinkedAutomationsMode>("pause");
  const createRequestIdRef = useRef<string | null>(null);

  const selectedProjectId =
    draft.projectId && projects.some((project) => project.id === draft.projectId)
      ? draft.projectId
      : (projects[0]?.id ?? "");
  const effectiveDraft: BotEditorDraft =
    selectedProjectId === draft.projectId ? draft : { ...draft, projectId: selectedProjectId };
  const modelChoices = availableBotModelChoices(providers);
  const activeSelection = resolveBotEditorModelSelection(effectiveDraft, modelChoices);
  const activeModelChoice = modelChoices.find(
    (choice) =>
      activeSelection !== null &&
      choice.instanceId === activeSelection.instanceId &&
      choice.model === activeSelection.model,
  );
  const slugIssue = validateBotSlug(effectiveDraft.slug);
  const normalizedSlug = normalizeBotSlugInput(effectiveDraft.slug);
  const managedPolicy = config?.managedPolicy;
  const tasks: ReadonlyArray<ScheduledTask> = tasksQuery.data?.tasks ?? [];
  const automationImpact =
    existingBot === null ? null : botAutomationImpactSummary(tasks, existingBot.id);
  const movingProject = isBotProjectMigration(existingBot, effectiveDraft.projectId);
  const previousProjectTitle =
    existingBot === null
      ? ""
      : (allProjects.find(
          (project) =>
            project.environmentId === environmentId && project.id === existingBot.homeProjectId,
        )?.title ?? String(existingBot.homeProjectId));
  const nextProjectTitle =
    allProjects.find(
      (project) =>
        project.environmentId === environmentId && project.id === effectiveDraft.projectId,
    )?.title ?? String(effectiveDraft.projectId);

  const describeError = (cause: unknown) =>
    cause instanceof Error ? (errorDisplayMessage(cause, m) ?? cause.message) : String(cause);

  const canSave =
    canUpsert &&
    !busy &&
    effectiveDraft.name.trim().length > 0 &&
    effectiveDraft.projectId !== "" &&
    activeSelection !== null &&
    slugIssue === null &&
    (effectiveDraft.workspaceMode !== "existing_worktree" ||
      effectiveDraft.existingWorktreePath.trim().length > 0);

  const executeSave = async (moveChoice: BotMoveAutomationsChoice | null) => {
    if (!canSave || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) return;
    if (!existingBot && createRequestIdRef.current === null) {
      createRequestIdRef.current = uuidv4();
    }
    const input = buildBotEditorUpsertInput({
      draft: effectiveDraft,
      modelSelection: activeSelection,
      managedPolicy,
      ...(existingBot && movingProject ? { unlinkedAutomations } : {}),
      clientRequestId: existingBot ? undefined : (createRequestIdRef.current ?? undefined),
    });
    if (input === null) {
      setError(gt("Add a name, home project, and model."));
      return;
    }

    setBusy(true);
    setError(null);
    setPendingAction(null);

    if (
      existingBot &&
      movingProject &&
      automationImpact &&
      automationImpact.total > 0 &&
      moveChoice === "keep_on_previous_detached"
    ) {
      for (const task of automationImpact.tasks) {
        const detachResult = await upsertScheduledTask({
          environmentId,
          input: buildDetachedScheduledTaskUpsertInput(task, { pause: false }),
        });
        if (detachResult._tag === "Failure") {
          setBusy(false);
          if (!isAtomCommandInterrupted(detachResult)) {
            setError(describeError(squashAtomCommandFailure(detachResult)));
          }
          return;
        }
      }
    }

    const result = await upsertBot({ environmentId, input });
    if (result._tag === "Failure") {
      setBusy(false);
      if (!isAtomCommandInterrupted(result)) {
        setError(describeError(squashAtomCommandFailure(result)));
      }
      return;
    }

    if (
      existingBot &&
      movingProject &&
      automationImpact &&
      automationImpact.total > 0 &&
      moveChoice === "move_paused"
    ) {
      for (const task of automationImpact.tasks) {
        const migrateResult = await upsertScheduledTask({
          environmentId,
          input: buildMigratedScheduledTaskUpsertInput(task, input.homeProjectId),
        });
        if (migrateResult._tag === "Failure") {
          setBusy(false);
          if (!isAtomCommandInterrupted(migrateResult)) {
            setError(describeError(squashAtomCommandFailure(migrateResult)));
          }
          return;
        }
      }
    }

    setBusy(false);
    if (existingBot) {
      navigation.goBack();
    } else {
      navigation.dispatch(
        StackActions.replace("BotHome", {
          environmentId: String(environmentId),
          botId: String(result.value.bot.id),
        }),
      );
    }
  };

  const handlePressSave = () => {
    if (!canSave) return;
    if (existingBot && movingProject && automationImpact && automationImpact.total > 0) {
      setPendingAction("move_impact");
      return;
    }
    void executeSave(null);
  };

  const executeDelete = async (choice: BotDeleteAutomationsChoice) => {
    if (
      !existingBot ||
      busy ||
      !canDelete ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    setPendingAction(null);

    if (choice === "keep_detached_paused" && automationImpact && automationImpact.total > 0) {
      for (const task of automationImpact.tasks) {
        const detachResult = await upsertScheduledTask({
          environmentId,
          input: buildDetachedScheduledTaskUpsertInput(task, { pause: true }),
        });
        if (detachResult._tag === "Failure") {
          setBusy(false);
          if (!isAtomCommandInterrupted(detachResult)) {
            setError(describeError(squashAtomCommandFailure(detachResult)));
          }
          return;
        }
      }
    }

    const effectiveUnlinked = choice === "keep_detached_paused" ? "pause" : unlinkedAutomations;
    const result = await deleteBot({
      environmentId,
      input: {
        botId: existingBot.id,
        ...(effectiveUnlinked === "keep_running"
          ? { unlinkedAutomations: "keep_running" as const }
          : {}),
      },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(describeError(squashAtomCommandFailure(result)));
      }
      return;
    }
    navigation.dispatch(StackActions.popToTop());
  };

  const handlePressDelete = () => {
    if (!existingBot || busy || !canDelete) return;
    if (automationImpact && automationImpact.total > 0) {
      setPendingAction("delete_impact");
      return;
    }
    Dialog.confirm({
      title: gt('Delete "{name}"?', { name: existingBot.name }),
      message: gt("This permanently deletes the bot and its home files. This cannot be undone."),
      confirmText: gt("Delete"),
      destructive: true,
      onConfirm: () => void executeDelete("delete_with_bot"),
    });
  };

  return (
    <View className="flex-1 bg-screen">
      <AppBar
        title={existingBot ? gt("Edit bot") : gt("Create bot")}
        onBack={() => navigation.goBack()}
      />
      <ScrollView
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentInsetAdjustmentBehavior="automatic"
        className="flex-1"
        contentContainerClassName="gap-5 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 20) + 24 }}
      >
        {!existingBot && enabledEnvironments.length > 1 ? (
          <SettingsSection title={gt("Environment")}>
            {enabledEnvironments.map((entry, index) => (
              <View
                key={entry.environmentId}
                className={index === 0 ? undefined : "border-t border-border-subtle"}
              >
                <ListRow
                  label={entry.label}
                  selected={entry.environmentId === environmentId}
                  disabled={busy}
                  onPress={() => onSelectEnvironment(entry.environmentId)}
                />
              </View>
            ))}
          </SettingsSection>
        ) : null}

        <SettingsSection title={gt("Identity")}>
          <View className="gap-3 px-4 py-3">
            <View className="flex-row items-center gap-3">
              <BotAvatarBadge avatar={effectiveDraft.avatar || null} size="lg" />
              <View className="min-w-0 flex-1 gap-0.5">
                <Text className="text-base font-t3-semibold text-foreground" numberOfLines={1}>
                  {effectiveDraft.name.trim() || gt("New bot")}
                </Text>
                <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                  {normalizedSlug ? `@${normalizedSlug}` : gt("Optional handle for @mentions")}
                </Text>
              </View>
            </View>

            <View className="gap-1.5">
              <Text className="text-sm text-foreground-muted">
                <T>Name</T>
              </Text>
              <AppTextInput
                accessibilityLabel={gt("Bot name")}
                value={effectiveDraft.name}
                editable={!busy}
                placeholder={gt("e.g. Issue triage")}
                onChangeText={(name) => setDraft((current) => ({ ...current, name }))}
              />
            </View>

            <View className="gap-1.5">
              <Text className="text-sm text-foreground-muted">
                <T>Purpose (optional)</T>
              </Text>
              <AppTextInput
                accessibilityLabel={gt("Bot purpose")}
                value={effectiveDraft.purpose}
                editable={!busy}
                multiline
                textAlignVertical="top"
                placeholder={gt("What is this bot responsible for?")}
                className="min-h-20"
                onChangeText={(purpose) => setDraft((current) => ({ ...current, purpose }))}
              />
            </View>
          </View>
        </SettingsSection>

        <SettingsSection
          title={gt("Home project & access")}
          footer={
            effectiveDraft.projectScopeMode === "all"
              ? gt(
                  "Butler bots cover every project in this environment and can be @mentioned anywhere.",
                )
              : effectiveDraft.projectScopeMode === "selected"
                ? gt("Choose additional projects this bot can cover and be @mentioned in.")
                : botWorkspaceBoundaryHint(m)
          }
        >
          {projects.length === 0 ? (
            <Text className="p-4 text-sm text-foreground-muted">
              <T>Add a project in this environment before creating a bot.</T>
            </Text>
          ) : (
            projects.map((project, index) => (
              <View
                key={project.id}
                className={index === 0 ? undefined : "border-t border-border-subtle"}
              >
                <ListRow
                  label={project.title}
                  description={project.workspaceRoot}
                  selected={effectiveDraft.projectId === project.id}
                  disabled={busy}
                  onPress={() =>
                    setDraft((current) => ({
                      ...current,
                      projectId: project.id,
                      managedProjectIds: current.managedProjectIds.filter(
                        (id) => id !== project.id,
                      ),
                      baseRef: "",
                    }))
                  }
                />
              </View>
            ))
          )}
          <View className="gap-2 border-t border-border-subtle px-4 py-3">
            <Text className="text-sm text-foreground-muted">
              <T>Project access</T>
            </Text>
            <SegmentedControl
              variant="card"
              options={PROJECT_SCOPE_MODES.map((mode) => ({
                value: mode,
                label: m(PROJECT_SCOPE_LABELS[mode]),
              }))}
              selected={effectiveDraft.projectScopeMode}
              onSelect={(value) =>
                setDraft((current) => ({
                  ...current,
                  projectScopeMode: value as BotProjectScopeMode,
                }))
              }
            />
          </View>
          {effectiveDraft.projectScopeMode === "selected" ? (
            <View className="border-t border-border-subtle">
              <Text className="px-4 pt-3 pb-1 text-xs font-t3-medium text-foreground-muted">
                <T>Additional projects</T>
              </Text>
              {projects.filter((project) => project.id !== effectiveDraft.projectId).length ===
              0 ? (
                <Text className="px-4 py-2 text-sm text-foreground-muted">
                  <T>No other projects in this environment yet.</T>
                </Text>
              ) : (
                projects
                  .filter((project) => project.id !== effectiveDraft.projectId)
                  .map((project, index) => {
                    const included = effectiveDraft.managedProjectIds.includes(project.id);
                    return (
                      <View
                        key={project.id}
                        className={index === 0 ? undefined : "border-t border-border-subtle"}
                      >
                        <ListRow
                          label={project.title}
                          description={project.workspaceRoot}
                          selected={included}
                          disabled={busy}
                          onPress={() =>
                            setDraft((current) => ({
                              ...current,
                              managedProjectIds: current.managedProjectIds.includes(project.id)
                                ? current.managedProjectIds.filter((id) => id !== project.id)
                                : [...current.managedProjectIds, project.id],
                            }))
                          }
                        />
                      </View>
                    );
                  })
              )}
            </View>
          ) : null}
        </SettingsSection>

        <SettingsSection
          title={gt("More options")}
          footer={
            moreOptionsExpanded
              ? undefined
              : gt("Handle (@slug), avatar, model, permissions, workspace, and busy behavior.")
          }
        >
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: moreOptionsExpanded }}
            onPress={() => setMoreOptionsExpanded((value) => !value)}
            className="flex-row items-center justify-between gap-3 px-4 py-3 active:opacity-70"
          >
            <View className="min-w-0 flex-1 gap-0.5">
              <Text className="text-base font-t3-medium text-foreground">
                {moreOptionsExpanded ? gt("Hide more options") : gt("More options")}
              </Text>
              <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                {`${activeModelChoice ? activeModelChoice.modelLabel : (activeSelection?.model ?? gt("Default model"))} · ${botRuntimeModeLabel(effectiveDraft.runtimeMode, m)} · ${m(WORKSPACE_MODE_LABELS[effectiveDraft.workspaceMode])}`}
              </Text>
            </View>
            <SymbolView
              name={moreOptionsExpanded ? "chevron.up" : "chevron.down"}
              size={13}
              tintColorClassName="accent-foreground-muted"
              type="monochrome"
            />
          </Pressable>
        </SettingsSection>

        {moreOptionsExpanded ? (
          <>
            <SettingsSection title={gt("Handle & avatar")}>
              <View className="gap-3 px-4 py-3">
                <View className="gap-1.5">
                  <View className="flex-row items-center justify-between">
                    <Text className="text-sm text-foreground-muted">
                      <T>Slug (optional)</T>
                    </Text>
                    {effectiveDraft.name.trim().length > 0 && !effectiveDraft.slug.trim() ? (
                      <Pressable
                        accessibilityRole="button"
                        disabled={busy}
                        onPress={() =>
                          setDraft((current) => ({
                            ...current,
                            slug: suggestBotSlug(current.name),
                          }))
                        }
                      >
                        <Text className="text-xs font-t3-medium text-primary">
                          {gt("Use @{slug}", { slug: suggestBotSlug(effectiveDraft.name) })}
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                  <AppTextInput
                    accessibilityLabel={gt("Bot slug")}
                    value={effectiveDraft.slug}
                    editable={!busy}
                    autoCapitalize="none"
                    autoCorrect={false}
                    placeholder={
                      effectiveDraft.name.trim().length > 0
                        ? suggestBotSlug(effectiveDraft.name)
                        : gt("e.g. issue-triage")
                    }
                    onChangeText={(slug) => setDraft((current) => ({ ...current, slug }))}
                  />
                  {slugIssue !== null ? (
                    <Text className="text-xs text-danger-foreground">
                      {botSlugValidationMessage(slugIssue, m)}
                    </Text>
                  ) : null}
                </View>

                <View className="gap-2">
                  <View className="flex-row items-center justify-between">
                    <Text className="text-sm text-foreground-muted">
                      <T>Avatar (optional)</T>
                    </Text>
                    {effectiveDraft.avatar.trim().length > 0 ? (
                      <Pressable
                        accessibilityRole="button"
                        disabled={busy}
                        onPress={() => setDraft((current) => ({ ...current, avatar: "" }))}
                      >
                        <Text className="text-xs font-t3-medium text-foreground-muted">
                          <T>Clear</T>
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                  <View className="flex-row flex-wrap gap-2">
                    {BOT_AVATAR_PRESETS.map((preset) => {
                      const selected = effectiveDraft.avatar.trim() === preset;
                      return (
                        <Pressable
                          key={preset}
                          accessibilityRole="button"
                          accessibilityLabel={gt("Avatar {preset}", { preset })}
                          disabled={busy}
                          onPress={() => setDraft((current) => ({ ...current, avatar: preset }))}
                          className={
                            selected
                              ? "h-9 w-9 items-center justify-center rounded-xl border border-primary bg-primary/10"
                              : "h-9 w-9 items-center justify-center rounded-xl border border-border-subtle bg-subtle"
                          }
                        >
                          <Text className="text-base">{preset}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  <AppTextInput
                    accessibilityLabel={gt("Bot avatar")}
                    value={effectiveDraft.avatar}
                    editable={!busy}
                    autoCapitalize="none"
                    autoCorrect={false}
                    placeholder={gt("Emoji, initials, or image URL")}
                    onChangeText={(avatar) => setDraft((current) => ({ ...current, avatar }))}
                  />
                </View>
              </View>
            </SettingsSection>

            <SettingsSection title={gt("Workspace")} footer={botWorkspaceBoundaryHint(m)}>
              <View className="gap-2 px-4 py-3">
                <SegmentedControl
                  variant="card"
                  options={WORKSPACE_MODES.map((mode) => ({
                    value: mode,
                    label: m(WORKSPACE_MODE_LABELS[mode]),
                  }))}
                  selected={effectiveDraft.workspaceMode}
                  onSelect={(value) =>
                    setDraft((current) => ({
                      ...current,
                      workspaceMode: value as BotWorkspaceMode,
                    }))
                  }
                />
                {effectiveDraft.workspaceMode === "worktree" ? (
                  <AppTextInput
                    accessibilityLabel={gt("Base branch")}
                    value={effectiveDraft.baseRef}
                    editable={!busy}
                    autoCapitalize="none"
                    autoCorrect={false}
                    placeholder={gt("Base branch (leave empty for default)")}
                    onChangeText={(baseRef) => setDraft((current) => ({ ...current, baseRef }))}
                  />
                ) : null}
                {effectiveDraft.workspaceMode === "existing_worktree" ? (
                  <AppTextInput
                    accessibilityLabel={gt("Checkout path")}
                    value={effectiveDraft.existingWorktreePath}
                    editable={!busy}
                    autoCapitalize="none"
                    autoCorrect={false}
                    placeholder={gt("/path/to/checkout")}
                    onChangeText={(existingWorktreePath) =>
                      setDraft((current) => ({ ...current, existingWorktreePath }))
                    }
                  />
                ) : null}
              </View>
            </SettingsSection>

            <SettingsSection title={gt("Agent & behavior")}>
              <View className="gap-2 px-4 py-3">
                <Text className="text-sm text-foreground-muted">
                  <T>Default model</T>
                </Text>
                <Text className="text-base text-foreground">
                  {activeModelChoice
                    ? `${activeModelChoice.providerLabel} · ${activeModelChoice.modelLabel}`
                    : activeSelection
                      ? `${activeSelection.instanceId} / ${activeSelection.model}`
                      : gt("No available models")}
                </Text>
                <Button
                  size="compact"
                  label={modelPickerExpanded ? gt("Hide models") : gt("Choose model")}
                  disabled={busy || modelChoices.length === 0}
                  onPress={() => setModelPickerExpanded((value) => !value)}
                />
              </View>
              {modelPickerExpanded
                ? modelChoices.map((choice) => (
                    <View key={choice.key} className="border-t border-border-subtle">
                      <ListRow
                        label={`${choice.providerLabel} · ${choice.modelLabel}`}
                        description={choice.model}
                        selected={
                          activeSelection !== null &&
                          choice.instanceId === activeSelection.instanceId &&
                          choice.model === activeSelection.model
                        }
                        disabled={busy}
                        onPress={() => {
                          setDraft((current) => ({ ...current, modelKey: choice.key }));
                          setModelPickerExpanded(false);
                        }}
                      />
                    </View>
                  ))
                : null}

              <View className="gap-2 border-t border-border-subtle px-4 py-3">
                <Text className="text-sm text-foreground-muted">
                  <T>Runtime permissions</T>
                </Text>
                <SegmentedControl
                  variant="card"
                  options={RUNTIME_MODES.map((mode) => ({
                    value: mode,
                    label: botRuntimeModeLabel(mode, m),
                  }))}
                  selected={
                    clampManagedRuntimeMode(managedPolicy, effectiveDraft.runtimeMode) ??
                    effectiveDraft.runtimeMode
                  }
                  onSelect={(value) => {
                    const requested = value as RuntimeMode;
                    const clamped = clampManagedRuntimeMode(managedPolicy, requested) ?? requested;
                    setDraft((current) => ({ ...current, runtimeMode: clamped }));
                  }}
                />
                <Text className="text-xs text-foreground-muted">
                  {botRuntimeModeDescription(
                    clampManagedRuntimeMode(managedPolicy, effectiveDraft.runtimeMode) ??
                      effectiveDraft.runtimeMode,
                    m,
                  )}
                </Text>
              </View>

              <View className="gap-2 border-t border-border-subtle px-4 py-3">
                <Text className="text-sm text-foreground-muted">
                  <T>Interaction mode</T>
                </Text>
                <SegmentedControl
                  variant="card"
                  options={INTERACTION_MODES.map((mode) => ({
                    value: mode,
                    label: m(INTERACTION_MODE_LABELS[mode]),
                  }))}
                  selected={effectiveDraft.interactionMode}
                  onSelect={(value) =>
                    setDraft((current) => ({
                      ...current,
                      interactionMode: value as ProviderInteractionMode,
                    }))
                  }
                />
              </View>

              <View className="gap-2 border-t border-border-subtle px-4 py-3">
                <Text className="text-sm text-foreground-muted">
                  <T>While busy</T>
                </Text>
                <SegmentedControl
                  variant="card"
                  options={FOLLOW_UP_POLICIES.map((policy) => ({
                    value: policy,
                    label: m(FOLLOW_UP_LABELS[policy]),
                  }))}
                  selected={effectiveDraft.followUpPolicy}
                  onSelect={(value) =>
                    setDraft((current) => ({
                      ...current,
                      followUpPolicy: value as BotFollowUpPolicy,
                    }))
                  }
                />
                <Text className="text-xs text-foreground-muted">
                  {effectiveDraft.followUpPolicy === "steer"
                    ? gt("Follow-up messages steer into the current turn by default.")
                    : gt("Follow-up messages queue until the current turn finishes.")}
                </Text>
              </View>
            </SettingsSection>
          </>
        ) : null}

        {pendingAction === "move_impact" && existingBot && automationImpact ? (
          <SettingsSection
            title={gt("Automation impact before moving")}
            footer={gt(
              "Bot automations must run in the bot's home project. Choose how to handle them before saving.",
            )}
          >
            <View className="gap-3 px-4 py-3">
              <Text className="text-sm text-foreground">
                {gt(
                  'Moving "{name}" from {from} to {to} affects {count, plural, one {{count} automation} other {{count} automations}} ({active} active).',
                  {
                    name: existingBot.name,
                    from: previousProjectTitle,
                    to: nextProjectTitle,
                    count: automationImpact.total,
                    active: automationImpact.active,
                  },
                )}
              </Text>
              <Text className="text-xs text-foreground-muted">
                {automationImpact.titles.join(" · ")}
              </Text>
              <SegmentedControl
                variant="card"
                options={[
                  { value: "pause", label: gt("Pause unlinked automations") },
                  { value: "keep_running", label: gt("Keep unlinked running") },
                ]}
                selected={unlinkedAutomations}
                onSelect={(value) => setUnlinkedAutomations(value as BotUnlinkedAutomationsMode)}
              />
              <Button
                tone="primary"
                fullWidth
                label={gt("Move automations to {project} (paused)", { project: nextProjectTitle })}
                loading={busy}
                disabled={busy}
                onPress={() => void executeSave("move_paused")}
              />
              <Button
                fullWidth
                label={gt("Keep automations on {project} as standalone tasks", {
                  project: previousProjectTitle,
                })}
                disabled={busy}
                onPress={() => void executeSave("keep_on_previous_detached")}
              />
              <Button
                tone="text"
                fullWidth
                label={gt("Cancel")}
                disabled={busy}
                onPress={() => setPendingAction(null)}
              />
            </View>
          </SettingsSection>
        ) : null}

        {pendingAction === "delete_impact" && existingBot && automationImpact ? (
          <SettingsSection
            title={gt("Automation impact before deleting")}
            footer={gt(
              "Choose whether to keep this bot's automations as standalone paused tasks or delete them with the bot.",
            )}
          >
            <View className="gap-3 px-4 py-3">
              <Text className="text-sm text-foreground">
                {gt(
                  '"{name}" owns {count, plural, one {{count} automation} other {{count} automations}} ({active} active).',
                  {
                    name: existingBot.name,
                    count: automationImpact.total,
                    active: automationImpact.active,
                  },
                )}
              </Text>
              <Text className="text-xs text-foreground-muted">
                {automationImpact.titles.join(" · ")}
              </Text>
              <SegmentedControl
                variant="card"
                options={[
                  { value: "pause", label: gt("Pause unlinked automations") },
                  { value: "keep_running", label: gt("Keep unlinked running") },
                ]}
                selected={unlinkedAutomations}
                onSelect={(value) => setUnlinkedAutomations(value as BotUnlinkedAutomationsMode)}
              />
              <Button
                tone="primary"
                fullWidth
                label={gt("Keep automations as standalone paused tasks")}
                loading={busy}
                disabled={busy}
                onPress={() => void executeDelete("keep_detached_paused")}
              />
              <Button
                tone="danger"
                fullWidth
                label={gt("Delete automations with bot")}
                disabled={busy}
                onPress={() => void executeDelete("delete_with_bot")}
              />
              <Button
                tone="text"
                fullWidth
                label={gt("Cancel")}
                disabled={busy}
                onPress={() => setPendingAction(null)}
              />
            </View>
          </SettingsSection>
        ) : null}

        {error ? <Notice tone="danger" message={error} /> : null}

        <View className="gap-3">
          <Button
            tone="primary"
            fullWidth
            label={busy ? gt("Saving…") : existingBot ? gt("Save changes") : gt("Create bot")}
            loading={busy}
            disabled={!canSave}
            onPress={handlePressSave}
          />
          {existingBot ? (
            <Button
              tone="danger"
              fullWidth
              label={gt("Delete bot")}
              disabled={busy || !canDelete}
              onPress={handlePressDelete}
            />
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}
