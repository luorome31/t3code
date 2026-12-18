import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { scheduledTaskWorktreeBaseRef } from "@t3tools/client-runtime/scheduled-task-worktree";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  clampManagedRuntimeMode,
  resolveEnvironmentMachineKind,
  type Bot,
  type BotFollowUpPolicy,
  type EnvironmentId,
  type ProjectId,
  type ProviderInteractionMode,
  type ProviderInstanceId,
  type RuntimeMode,
} from "@t3tools/contracts";
import { resolvePastedPath } from "@t3tools/shared/path";
import { msg, T, useGT, useMessages } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon, LayoutTemplateIcon } from "lucide-react";
import { useRef, useState } from "react";
import { requestConfirmDialog } from "../../confirmDialog";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { m } from "../../i18n/messages";
import { randomUUID } from "../../lib/utils";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { useEnvironment, useEnvironments } from "../../state/environments";
import { useProjects } from "../../state/entities";
import { usePaginatedBranches } from "../../state/queries";
import { useEnvironmentQuery } from "../../state/query";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import {
  runtimeModeConfig,
  runtimeModeDenial,
  runtimeModeOptions,
} from "../chat/runtimeModeConfig";
import { useOptionalSettingsScope } from "../settings/SettingsScopeContext";
import {
  botAutomationImpact,
  botDefaultModel,
  botDraftToUpsertInput,
  botHomeProjectChanged,
  botModelKey,
  botToDraft,
  defaultBotProjectId,
  emptyBotDraft,
  matchesBotScope,
  parseBotModelKey,
  type BotDraftState,
  type BotProjectScopeMode,
  type BotWorkspaceMode,
} from "../settings/botsSettings.logic";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "../settings/settingsLayout";
import { settingsScopeEnvironmentLabels } from "../settings/settingsScopeAxis";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { WorktreeBaseBranchPicker } from "../WorktreeBaseBranchPicker";
import { BotAvatar } from "./BotAvatar";
import { BotFormField as Field } from "./BotFormField";
import { normalizeBotSlug } from "./botIdentity";
import {
  BOT_FOLLOW_UP_POLICY_DESCRIPTIONS as FOLLOW_UP_POLICY_DESCRIPTIONS,
  BOT_FOLLOW_UP_POLICY_LABELS as FOLLOW_UP_POLICY_LABELS,
} from "./botPanelLabels";

const WORKSPACE_MODE_LABELS: Record<BotWorkspaceMode, string> = {
  root: msg("Use the project checkout"),
  worktree: msg("Create a new worktree"),
  existing_worktree: msg("Use a specific checkout"),
};

const PROJECT_SCOPE_LABELS: Record<BotProjectScopeMode, string> = {
  single: msg("Home project only"),
  selected: msg("Selected projects"),
  all: msg("All projects (Butler)"),
};

const INTERACTION_MODE_LABELS: Record<ProviderInteractionMode, string> = {
  default: msg("Default", { $context: "bot interaction mode" }),
  plan: msg("Plan", { $context: "bot interaction mode" }),
};

const INTERACTION_MODE_DESCRIPTIONS: Record<ProviderInteractionMode, string> = {
  default: msg("Let the bot act on requests directly."),
  plan: msg("Have the bot plan before making changes."),
};

export function BotQuickCreateDialog({
  initialEnvironmentId,
  bot,
  defaultProjectId,
  onClose,
  onCreated,
  onUseTemplate,
}: {
  readonly initialEnvironmentId: EnvironmentId;
  readonly bot: Bot | null;
  readonly defaultProjectId?: ProjectId | undefined;
  readonly onClose: () => void;
  readonly onCreated?: ((environmentId: EnvironmentId, bot: Bot) => void) | undefined;
  readonly onUseTemplate?: ((environmentId: EnvironmentId) => void) | undefined;
}) {
  const [saving, setSaving] = useState(false);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogPopup className="max-w-xl">
        <BotQuickCreateForm
          initialEnvironmentId={initialEnvironmentId}
          bot={bot}
          defaultProjectId={defaultProjectId}
          saving={saving}
          onSavingChange={setSaving}
          onClose={onClose}
          onCreated={onCreated}
          onUseTemplate={onUseTemplate}
        />
      </DialogPopup>
    </Dialog>
  );
}

function BotQuickCreateForm({
  initialEnvironmentId,
  bot,
  defaultProjectId,
  saving,
  onSavingChange: setSaving,
  onClose,
  onCreated,
  onUseTemplate,
}: {
  readonly initialEnvironmentId: EnvironmentId;
  readonly bot: Bot | null;
  readonly defaultProjectId?: ProjectId | undefined;
  readonly saving: boolean;
  readonly onSavingChange: (saving: boolean) => void;
  readonly onClose: () => void;
  readonly onCreated?: ((environmentId: EnvironmentId, bot: Bot) => void) | undefined;
  readonly onUseTemplate?: ((environmentId: EnvironmentId) => void) | undefined;
}) {
  const messages = useMessages();
  const gt = useGT();
  const settingsScope = useOptionalSettingsScope();
  const { environments: allEnvironments } = useEnvironments();
  const connectedEnvironments =
    settingsScope?.connectedEnvironments ??
    allEnvironments.filter(
      (entry) => entry.connection.phase === "connected" && entry.serverConfig !== null,
    );
  const scope = settingsScope?.scope ?? null;
  const [environmentId, setEnvironmentId] = useState(initialEnvironmentId);
  const [showMoreOptions, setShowMoreOptions] = useState(bot !== null);
  const environment = useEnvironment(environmentId);
  const connected =
    environment?.connection.phase === "connected" && environment.serverConfig !== null;
  const allProjects = useProjects();
  const projectsOn = (id: EnvironmentId) =>
    allProjects.filter(
      (project) =>
        project.environmentId === id && (scope === null || matchesBotScope(scope, id, project.id)),
    );
  const resolveDefaultProjectId = (id: EnvironmentId, preferred?: ProjectId | undefined) => {
    const candidates = projectsOn(id);
    if (preferred && candidates.some((project) => project.id === preferred)) {
      return preferred;
    }
    if (scope !== null) {
      return defaultBotProjectId(candidates, scope);
    }
    const open = candidates.filter((project) => project.archivedAt == null);
    return (open.find((project) => project.pinnedAt != null) ?? open[0])?.id ?? "";
  };
  const scopedProjects = projectsOn(environmentId);
  const settings = useEnvironmentSettings(environmentId);
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const canOperate = useAtomValue(serverEnvironment.upsertBot.permissionAtom(environmentId));
  const upsertBot = useAtomCommand(serverEnvironment.upsertBot, { label: "bot upsert" });
  const [draft, setDraft] = useState<BotDraftState>(() =>
    bot ? botToDraft(bot) : emptyBotDraft(resolveDefaultProjectId(environmentId, defaultProjectId)),
  );
  const [keepMigratedAutomationsRunning, setKeepMigratedAutomationsRunning] = useState(false);
  const projects = scopedProjects
    .filter(
      (project) =>
        project.archivedAt == null ||
        project.id === draft.projectId ||
        project.id === bot?.homeProjectId,
    )
    .sort((left, right) => Number(right.pinnedAt != null) - Number(left.pinnedAt != null));
  const submissionPending = useRef(false);
  const createRequestId = useRef<string | null>(null);
  const selectedProjectId = draft.projectId || projects[0]?.id || "";
  const selectedProject = projects.find((project) => project.id === selectedProjectId);
  const additionalProjects = allProjects
    .filter(
      (project) =>
        project.environmentId === environmentId &&
        project.id !== selectedProjectId &&
        (project.archivedAt == null || draft.managedProjectIds.includes(project.id)),
    )
    .sort((left, right) => left.title.localeCompare(right.title));
  const showProjectScope = additionalProjects.length > 0 || draft.projectScopeMode !== "single";
  const previousProject = bot
    ? allProjects.find(
        (project) => project.environmentId === environmentId && project.id === bot.homeProjectId,
      )
    : undefined;
  const tasksQuery = useEnvironmentQuery(
    bot !== null && connected
      ? serverEnvironment.scheduledTasksLive({ environmentId, input: {} })
      : null,
    messages,
  );
  const projectMigrating = botHomeProjectChanged(bot, selectedProjectId);
  const migrationImpact =
    bot !== null ? botAutomationImpact(bot.id, tasksQuery.data?.tasks ?? []) : null;
  const automaticBaseRef = draft.workspaceMode === "worktree" && !draft.baseRef.trim();
  const automaticBaseRefs = usePaginatedBranches({
    environmentId,
    cwd: automaticBaseRef ? (selectedProject?.workspaceRoot ?? null) : null,
    query: "",
  });
  const worktreeBaseRef = scheduledTaskWorktreeBaseRef(draft.baseRef, automaticBaseRefs.refs);
  const automaticBaseRefLoading =
    automaticBaseRef &&
    selectedProject !== undefined &&
    automaticBaseRefs.data === null &&
    automaticBaseRefs.error === null;
  const instanceEntries = providerInstanceEntriesFor(
    providers,
    settings,
    selectedProject?.id ?? null,
  );
  const firstInstance = instanceEntries[0];
  const draftSelection = draft.modelKey ? parseBotModelKey(draft.modelKey) : null;
  const activeSelection =
    draftSelection &&
    instanceEntries.some((entry) => entry.instanceId === draftSelection.instanceId && entry.enabled)
      ? draftSelection
      : botDefaultModel(settings, selectedProject ?? null, instanceEntries);
  const activeInstanceId =
    activeSelection?.instanceId ?? firstInstance?.instanceId ?? ("" as ProviderInstanceId);
  const activeModel = activeSelection?.model ?? "";
  const modelOptionsByInstance = getCustomModelOptionsByInstance(
    settings,
    providers,
    activeInstanceId,
    activeModel,
  );
  const managedPolicy = environment?.serverConfig?.managedPolicy;

  const reportFailure = (title: string, error: unknown) => {
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title,
        description:
          error instanceof Error ? (thrownErrorMessage(error, m) ?? error.message) : String(error),
      }),
    );
  };

  const submit = async () => {
    if (
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) ||
      submissionPending.current ||
      saving ||
      !connected
    ) {
      return;
    }
    const selection = activeSelection;
    if (
      !draft.name.trim() ||
      !projects.some((project) => project.id === selectedProjectId) ||
      selection === null
    ) {
      reportFailure(gt("Bot is incomplete"), gt("Add a name, project, and model."));
      return;
    }
    if (draft.workspaceMode === "existing_worktree" && !draft.existingWorktreePath.trim()) {
      reportFailure(
        gt("Checkout path is required"),
        gt("Enter the path of the checkout to run in."),
      );
      return;
    }
    if (automaticBaseRefLoading) return;
    const modelSelection =
      draft.baseModelSelection !== null &&
      draft.baseModelSelection.instanceId === selection.instanceId &&
      draft.baseModelSelection.model === selection.model
        ? draft.baseModelSelection
        : selection;
    const runtimeMode =
      clampManagedRuntimeMode(managedPolicy, draft.runtimeMode) ?? draft.runtimeMode;
    if (!draft.editingId && createRequestId.current === null) {
      createRequestId.current = randomUUID();
    }
    const input = botDraftToUpsertInput(
      { ...draft, projectId: selectedProjectId, runtimeMode },
      modelSelection,
      worktreeBaseRef,
      draft.editingId ? undefined : (createRequestId.current ?? undefined),
    );
    if (input === null) {
      reportFailure(gt("Bot is incomplete"), gt("Add a name, project, and model."));
      return;
    }
    if (bot !== null && projectMigrating) {
      const impact = migrationImpact ?? botAutomationImpact(bot.id, []);
      const lines = [
        gt('Move "{name}" from "{from}" to "{to}"?', {
          name: bot.name,
          from: previousProject?.title ?? gt("previous project"),
          to: selectedProject?.title ?? gt("selected project"),
        }),
        gt(
          "Existing home threads and worktrees stay in the previous project; the next message starts a fresh home thread in the new project.",
        ),
        ...(impact.totalCount > 0
          ? [
              gt(
                "{count} automation(s) ({active} active) belong to this bot and may need review or workspace updates: {titles}.",
                {
                  count: impact.totalCount,
                  active: impact.enabledCount,
                  titles:
                    impact.sampleTitles.length > 0
                      ? impact.sampleTitles.join(", ")
                      : gt("Scheduled tasks"),
                },
              ),
            ]
          : []),
      ];
      const message = lines.join("\n");
      const confirmed =
        (await requestConfirmDialog(message, { variant: "destructive" })) ??
        window.confirm(message);
      if (!confirmed) return;
    }
    submissionPending.current = true;
    setSaving(true);
    const result = await upsertBot({
      environmentId,
      input:
        bot !== null && projectMigrating
          ? {
              ...input,
              unlinkedAutomations: keepMigratedAutomationsRunning ? "keep_running" : "pause",
            }
          : input,
    });
    setSaving(false);
    if (result._tag === "Failure") {
      submissionPending.current = false;
      if (!isAtomCommandInterrupted(result)) {
        reportFailure(gt("Could not save bot"), squashAtomCommandFailure(result));
      }
      return;
    }
    if (!draft.editingId) {
      onCreated?.(environmentId, result.value.bot);
    }
    onClose();
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{draft.editingId ? gt("Edit bot") : gt("Create bot")}</DialogTitle>
        <DialogDescription>
          <T>Give a bot a persistent home, purpose, and memory.</T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <fieldset disabled={saving} className="min-w-0 space-y-4">
          {!connected ? (
            <p className="text-sm text-destructive">
              <T>Reconnect this environment before saving.</T>
            </p>
          ) : null}
          <Field label={gt("Name")} htmlFor="bot-name">
            <Input
              id="bot-name"
              placeholder={gt("e.g. Issue triage")}
              value={draft.name}
              onChange={(event) =>
                setDraft((current) => ({ ...current, name: event.target.value }))
              }
            />
          </Field>
          <Field label={gt("Home project")} htmlFor="bot-project">
            <Select
              value={selectedProjectId}
              onValueChange={(projectId) =>
                setDraft((current) => ({
                  ...current,
                  projectId: projectId ?? "",
                  managedProjectIds: current.managedProjectIds.filter((id) => id !== projectId),
                  baseRef: "",
                }))
              }
            >
              <SelectTrigger size="sm" id="bot-project">
                <SelectValue placeholder={gt("Select a project")}>
                  {selectedProject?.title}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {projects.map((project) => (
                  <SelectItem key={project.id} value={project.id} label={project.title}>
                    <span className="block truncate">{project.title}</span>
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </Field>
          {showProjectScope ? (
            <Field label={gt("Project access")} htmlFor="bot-project-scope">
              <Select
                value={draft.projectScopeMode}
                onValueChange={(value) =>
                  setDraft((current) => ({
                    ...current,
                    projectScopeMode: (value ?? "single") as BotProjectScopeMode,
                  }))
                }
              >
                <SelectTrigger size="sm" id="bot-project-scope">
                  <SelectValue>
                    {messages(PROJECT_SCOPE_LABELS[draft.projectScopeMode])}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {(["single", "selected", "all"] as const).map((mode) => (
                    <SelectItem
                      key={mode}
                      value={mode}
                      label={messages(PROJECT_SCOPE_LABELS[mode])}
                    >
                      {messages(PROJECT_SCOPE_LABELS[mode])}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
              {draft.projectScopeMode === "all" ? (
                <p className="text-xs text-muted-foreground">
                  <T>Can act across every project in this environment.</T>
                </p>
              ) : draft.projectScopeMode === "selected" ? (
                additionalProjects.length > 0 ? (
                  <div className="mt-1.5 max-h-36 space-y-1.5 overflow-y-auto rounded-md border border-border/60 bg-muted/20 p-2">
                    {additionalProjects.map((project) => {
                      const checked = draft.managedProjectIds.includes(project.id);
                      const checkboxId = `bot-managed-project-${project.id}`;
                      return (
                        <div key={project.id} className="flex items-center gap-2">
                          <Checkbox
                            id={checkboxId}
                            checked={checked}
                            disabled={saving}
                            onCheckedChange={(next) =>
                              setDraft((current) => ({
                                ...current,
                                managedProjectIds:
                                  next === true
                                    ? Array.from(
                                        new Set([...current.managedProjectIds, project.id]),
                                      )
                                    : current.managedProjectIds.filter((id) => id !== project.id),
                              }))
                            }
                          />
                          <Label htmlFor={checkboxId}>
                            <span className="min-w-0 truncate">{project.title}</span>
                          </Label>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    <T>No additional projects in this environment.</T>
                  </p>
                )
              ) : null}
            </Field>
          ) : null}
          {bot !== null && projectMigrating && (migrationImpact?.totalCount ?? 0) > 0 ? (
            <div className="flex items-start gap-2 rounded-md border border-border/60 bg-muted/30 px-3 py-2">
              <Checkbox
                id="bot-migrate-keep-automations"
                checked={keepMigratedAutomationsRunning}
                disabled={saving}
                onCheckedChange={(checked) => setKeepMigratedAutomationsRunning(checked === true)}
              />
              <Label htmlFor="bot-migrate-keep-automations">
                <T>
                  Keep personal automations running as standalone project tasks (default pauses them
                  on project change)
                </T>
              </Label>
            </div>
          ) : null}
          <Field
            label={gt("Purpose")}
            htmlFor="bot-purpose"
            {...(draft.editingId ? {} : { hint: gt("Optional") })}
          >
            <Textarea
              id="bot-purpose"
              rows={2}
              placeholder={gt("What should this bot take care of?")}
              value={draft.purpose}
              onChange={(event) =>
                setDraft((current) => ({ ...current, purpose: event.target.value }))
              }
            />
          </Field>

          <div className="border-t border-border/60 pt-2">
            <Button
              type="button"
              size="xs"
              variant="ghost"
              aria-expanded={showMoreOptions}
              onClick={() => setShowMoreOptions((current) => !current)}
            >
              {showMoreOptions ? (
                <ChevronDownIcon className="size-3.5" />
              ) : (
                <ChevronRightIcon className="size-3.5" />
              )}
              <T>More options</T>
              {!showMoreOptions && activeModel ? (
                <span className="text-muted-foreground">
                  · {activeModel} · {messages(runtimeModeConfig[draft.runtimeMode].label)}
                </span>
              ) : null}
            </Button>
          </div>

          {showMoreOptions ? (
            <div className="space-y-4">
              {connectedEnvironments.length > 1 || bot !== null ? (
                <Field label={gt("Runs on")} htmlFor="bot-environment">
                  <Select
                    value={environmentId}
                    disabled={bot !== null || saving}
                    onValueChange={(id) => {
                      const next = connectedEnvironments.find(
                        (entry) => entry.environmentId === id,
                      );
                      if (!next) return;
                      setEnvironmentId(next.environmentId);
                      setDraft((current) => ({
                        ...current,
                        projectId: resolveDefaultProjectId(next.environmentId),
                        projectScopeMode: "single",
                        managedProjectIds: [],
                        modelKey: "",
                        baseModelSelection: null,
                        baseRef: "",
                        startFromOrigin: true,
                        existingWorktreePath: "",
                      }));
                    }}
                  >
                    <SelectTrigger id="bot-environment" size="sm">
                      <SelectValue>
                        <span className="flex items-center gap-2">
                          <EnvironmentMachineIcon
                            kind={resolveEnvironmentMachineKind(environment?.serverConfig ?? null)}
                            className="size-4"
                          />
                          {environment?.label ?? gt("Unavailable environment")}
                        </span>
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {connectedEnvironments.map((entry) => {
                        const { secondary } = settingsScopeEnvironmentLabels(
                          entry,
                          connectedEnvironments,
                        );
                        return (
                          <SelectItem
                            key={entry.environmentId}
                            value={entry.environmentId}
                            label={entry.label}
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <EnvironmentMachineIcon
                                kind={resolveEnvironmentMachineKind(entry.serverConfig)}
                                className="size-4"
                              />
                              <span className="min-w-0">
                                <span className="block truncate">{entry.label}</span>
                                {secondary ? (
                                  <span className="block max-w-72 truncate text-xs text-muted-foreground">
                                    {secondary}
                                  </span>
                                ) : null}
                              </span>
                            </span>
                          </SelectItem>
                        );
                      })}
                    </SelectPopup>
                  </Select>
                </Field>
              ) : null}

              <div className="grid gap-3 sm:grid-cols-2">
                <Field
                  label={gt("Slug")}
                  htmlFor="bot-slug"
                  hint={
                    draft.slug.trim().length > 0
                      ? `@${normalizeBotSlug(draft.slug) || "bot"}`
                      : gt("Optional")
                  }
                >
                  <Input
                    id="bot-slug"
                    placeholder={normalizeBotSlug(draft.name) || gt("e.g. issue-triage")}
                    value={draft.slug}
                    onChange={(event) =>
                      setDraft((current) => ({ ...current, slug: event.target.value }))
                    }
                  />
                </Field>
                <Field label={gt("Avatar")} htmlFor="bot-avatar" hint={gt("Emoji or image URL")}>
                  <div className="flex items-center gap-2">
                    <BotAvatar avatar={draft.avatar} size="md" />
                    <Input
                      id="bot-avatar"
                      placeholder={gt("e.g. 🤖 or https://…")}
                      value={draft.avatar}
                      onChange={(event) =>
                        setDraft((current) => ({ ...current, avatar: event.target.value }))
                      }
                    />
                  </div>
                </Field>
              </div>

              <Field label={gt("Workspace")} htmlFor="bot-workspace">
                <Select
                  value={draft.workspaceMode}
                  onValueChange={(value) =>
                    setDraft((current) => ({
                      ...current,
                      workspaceMode: value as BotWorkspaceMode,
                    }))
                  }
                >
                  <SelectTrigger size="sm" id="bot-workspace">
                    <SelectValue>
                      {messages(WORKSPACE_MODE_LABELS[draft.workspaceMode])}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value="root">
                      <T>Use the project checkout</T>
                    </SelectItem>
                    <SelectItem value="worktree">
                      <T>Create a new worktree</T>
                    </SelectItem>
                    <SelectItem value="existing_worktree">
                      <T>Use a specific checkout</T>
                    </SelectItem>
                  </SelectPopup>
                </Select>
              </Field>
              {draft.workspaceMode === "worktree" ? (
                <Field label={gt("Base branch")} htmlFor="bot-base-ref">
                  <WorktreeBaseBranchPicker
                    key={`${environmentId}:${selectedProjectId}`}
                    id="bot-base-ref"
                    environmentId={environmentId}
                    cwd={selectedProject?.workspaceRoot ?? null}
                    value={automaticBaseRefLoading ? "" : worktreeBaseRef}
                    onValueChange={(baseRef) => setDraft((current) => ({ ...current, baseRef }))}
                    startFromOrigin={draft.startFromOrigin}
                    onStartFromOriginChange={(startFromOrigin) =>
                      setDraft((current) => ({ ...current, startFromOrigin }))
                    }
                    disabled={saving || !connected}
                  />
                </Field>
              ) : null}
              {draft.workspaceMode === "existing_worktree" ? (
                <Field label={gt("Checkout path")} htmlFor="bot-checkout">
                  <Input
                    id="bot-checkout"
                    value={draft.existingWorktreePath}
                    placeholder="/path/to/checkout"
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        existingWorktreePath: resolvePastedPath(
                          current.existingWorktreePath,
                          event.target.value,
                        ),
                      }))
                    }
                  />
                </Field>
              ) : null}

              <Field label={gt("Model")}>
                <div>
                  <ProviderModelPicker
                    environmentId={environmentId}
                    disabled={saving || !connected}
                    activeInstanceId={activeInstanceId}
                    model={activeModel}
                    lockedProvider={null}
                    instanceEntries={instanceEntries}
                    modelOptionsByInstance={modelOptionsByInstance}
                    isComposerOwned={false}
                    triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
                    onInstanceModelChange={(instanceId, model) =>
                      setDraft((current) => ({
                        ...current,
                        modelKey: botModelKey({ instanceId, model }),
                      }))
                    }
                  />
                </div>
              </Field>

              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={gt("Runtime mode")} htmlFor="bot-runtime-mode">
                  <Select
                    value={draft.runtimeMode}
                    onValueChange={(mode) =>
                      setDraft((current) => ({ ...current, runtimeMode: mode as RuntimeMode }))
                    }
                  >
                    <SelectTrigger size="sm" id="bot-runtime-mode">
                      <SelectValue>
                        {messages(runtimeModeConfig[draft.runtimeMode].label)}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {runtimeModeOptions.map((mode) => {
                        const option = runtimeModeConfig[mode];
                        const Icon = option.icon;
                        const denied = runtimeModeDenial(managedPolicy, mode, m);
                        return (
                          <SelectItem key={mode} value={mode} disabled={denied !== undefined}>
                            <span className="flex min-w-0 items-center gap-2">
                              <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                              <span className="min-w-0">
                                <span className="block truncate">{messages(option.label)}</span>
                                <span className="block max-w-72 truncate text-xs text-muted-foreground">
                                  {denied ?? messages(option.description)}
                                </span>
                              </span>
                            </span>
                          </SelectItem>
                        );
                      })}
                    </SelectPopup>
                  </Select>
                </Field>
                <Field label={gt("Interaction mode")} htmlFor="bot-interaction-mode">
                  <Select
                    value={draft.interactionMode}
                    onValueChange={(mode) =>
                      setDraft((current) => ({
                        ...current,
                        interactionMode: mode as ProviderInteractionMode,
                      }))
                    }
                  >
                    <SelectTrigger size="sm" id="bot-interaction-mode">
                      <SelectValue>
                        {messages(INTERACTION_MODE_LABELS[draft.interactionMode])}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {(["default", "plan"] as const).map((mode) => (
                        <SelectItem key={mode} value={mode}>
                          <span className="min-w-0">
                            <span className="block truncate">
                              {messages(INTERACTION_MODE_LABELS[mode])}
                            </span>
                            <span className="block max-w-72 truncate text-xs text-muted-foreground">
                              {messages(INTERACTION_MODE_DESCRIPTIONS[mode])}
                            </span>
                          </span>
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </Field>
              </div>

              <Field label={gt("While busy")} htmlFor="bot-follow-up-policy">
                <Select
                  value={draft.followUpPolicy}
                  onValueChange={(value) =>
                    setDraft((current) => ({
                      ...current,
                      followUpPolicy: value as BotFollowUpPolicy,
                    }))
                  }
                >
                  <SelectTrigger size="sm" id="bot-follow-up-policy">
                    <SelectValue>
                      {messages(FOLLOW_UP_POLICY_LABELS[draft.followUpPolicy])}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {(["queue", "steer"] as const).map((policy) => (
                      <SelectItem key={policy} value={policy}>
                        <span className="min-w-0">
                          <span className="block truncate">
                            {messages(FOLLOW_UP_POLICY_LABELS[policy])}
                          </span>
                          <span className="block max-w-72 truncate text-xs text-muted-foreground">
                            {messages(FOLLOW_UP_POLICY_DESCRIPTIONS[policy])}
                          </span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </Field>
            </div>
          ) : null}
        </fieldset>
      </DialogPanel>
      <DialogFooter>
        {!draft.editingId && onUseTemplate ? (
          <div className="mr-auto flex items-center gap-1">
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={saving}
              onClick={() => {
                onClose();
                onUseTemplate(environmentId);
              }}
            >
              <LayoutTemplateIcon className="size-3.5" />
              <T>Use a template…</T>
            </Button>
          </div>
        ) : null}
        <DialogClose render={<Button variant="outline" size="sm" disabled={saving} />}>
          <T>Cancel</T>
        </DialogClose>
        <Button
          size="sm"
          disabled={
            !canOperate ||
            saving ||
            !connected ||
            automaticBaseRefLoading ||
            !draft.name.trim() ||
            !projects.some((project) => project.id === selectedProjectId) ||
            activeSelection === null ||
            (draft.workspaceMode === "existing_worktree" && !draft.existingWorktreePath.trim())
          }
          onClick={() => void submit()}
        >
          {draft.editingId ? gt("Save bot") : gt("Create bot")}
        </Button>
      </DialogFooter>
    </>
  );
}
