import { botItemsForBot, countBotItems } from "@t3tools/client-runtime/bots";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { scheduledTaskWorktreeBaseRef } from "@t3tools/client-runtime/scheduled-task-worktree";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  AuthSettingsWriteScope,
  clampManagedRuntimeMode,
  resolveEnvironmentMachineKind,
  type Bot,
  type BotFollowUpPolicy,
  type BotItem,
  type BotUnlinkedAutomationsMode,
  type EnvironmentId,
  type ProviderInteractionMode,
  type ProviderInstanceId,
  type RuntimeMode,
  type ScheduledTask,
} from "@t3tools/contracts";
import { resolvePastedPath } from "@t3tools/shared/path";
import { Link } from "@tanstack/react-router";
import { msg, T, useGT, useMessages } from "gt-react";
import {
  BotIcon,
  FolderInputIcon,
  HomeIcon,
  LayoutTemplateIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { useRef, useState } from "react";
import { buildBotHomeRouteParams } from "../../botRoutes";
import { requestConfirmDialog } from "../../confirmDialog";
import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { m } from "../../i18n/messages";
import { randomUUID } from "../../lib/utils";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { useEnvironment } from "../../state/environments";
import { environmentAtomList, environmentIdsKey } from "../../state/environmentAtomList";
import { useProjects } from "../../state/entities";
import { usePaginatedBranches } from "../../state/queries";
import { useEnvironmentQuery } from "../../state/query";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { BotAvatar } from "../bots/BotAvatar";
import { BotGroupsSection } from "../bots/BotGroupsPanel";
import { BotFormField as Field } from "../bots/BotFormField";
import { BotImportDialog } from "../bots/BotImportDialog";
import { BotTemplateDialog } from "../bots/BotTemplateDialog";
import { botHandleLabel, normalizeBotSlug } from "../bots/botIdentity";
import {
  BOT_FOLLOW_UP_POLICY_DESCRIPTIONS as FOLLOW_UP_POLICY_DESCRIPTIONS,
  BOT_FOLLOW_UP_POLICY_LABELS as FOLLOW_UP_POLICY_LABELS,
} from "../bots/botPanelLabels";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import {
  runtimeModeConfig,
  runtimeModeDenial,
  runtimeModeOptions,
} from "../chat/runtimeModeConfig";
import { Badge } from "../ui/badge";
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
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { WorktreeBaseBranchPicker } from "../WorktreeBaseBranchPicker";
import { useSettingsScope } from "./SettingsScopeContext";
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
  type BotWorkspaceMode,
} from "./botsSettings.logic";
import {
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
  SETTINGS_PICKER_TRIGGER_CLASSNAME,
} from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { settingsScopeEnvironmentLabels } from "./settingsScopeAxis";

const WORKSPACE_MODE_LABELS: Record<BotWorkspaceMode, string> = {
  root: msg("Use the project checkout"),
  worktree: msg("Create a new worktree"),
  existing_worktree: msg("Use a specific checkout"),
};

const INTERACTION_MODE_LABELS: Record<ProviderInteractionMode, string> = {
  default: msg("Default", { $context: "bot interaction mode" }),
  plan: msg("Plan", { $context: "bot interaction mode" }),
};

const INTERACTION_MODE_DESCRIPTIONS: Record<ProviderInteractionMode, string> = {
  default: msg("Let the bot act on requests directly."),
  plan: msg("Have the bot plan before making changes."),
};

const botCreatePermissionsAtom = environmentAtomList(
  "web-bot-create-permissions",
  serverEnvironment.upsertBot.permissionAtom,
);

export function BotsSettings() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const { scope, environments, connectedEnvironments, environment } = useSettingsScope();
  const [editor, setEditor] = useState<{
    readonly environmentId: EnvironmentId;
    readonly bot: Bot | null;
  } | null>(null);
  const [templateEnvironmentId, setTemplateEnvironmentId] = useState<EnvironmentId | null>(null);
  const [importing, setImporting] = useState<{
    readonly environmentId: EnvironmentId;
    readonly bot: Bot;
  } | null>(null);
  const defaultEnvironment = environment ?? connectedEnvironments[0];
  const createPermissions = useAtomValue(
    botCreatePermissionsAtom(
      environmentIdsKey(connectedEnvironments.map((entry) => entry.environmentId)),
    ),
  );
  const permittedEnvironments = connectedEnvironments.filter(
    (_entry, index) => createPermissions[index],
  );
  const creationEnvironment =
    permittedEnvironments.find(
      (entry) => entry.environmentId === defaultEnvironment?.environmentId,
    ) ?? permittedEnvironments[0];

  return (
    <SettingsPageContainer>
      <SettingsSection
        {...setting("bots")}
        variant="plain"
        headerAction={
          <div className="flex items-center gap-1.5">
            <Button
              size="xs"
              variant="ghost-muted"
              disabled={!creationEnvironment}
              onClick={() =>
                creationEnvironment && setTemplateEnvironmentId(creationEnvironment.environmentId)
              }
            >
              <LayoutTemplateIcon />
              <T>From template</T>
            </Button>
            <Button
              size="xs"
              variant="ghost-muted"
              disabled={!creationEnvironment}
              onClick={() =>
                creationEnvironment &&
                setEditor({ environmentId: creationEnvironment.environmentId, bot: null })
              }
            >
              <PlusIcon />
              <T>New bot</T>
            </Button>
          </div>
        }
      >
        {scope.kind === "unavailable" ? (
          <SettingsSection title={gt("Unavailable selection")}>
            <SettingsRow title={scope.message} />
          </SettingsSection>
        ) : environments.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <BotIcon />
              </EmptyMedia>
              <EmptyTitle>
                <T>No environments available</T>
              </EmptyTitle>
              <EmptyDescription>
                <T>Connect an environment to manage bots.</T>
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="space-y-8">
            {environments.map((entry) => (
              <BotEnvironmentSection
                key={entry.environmentId}
                environment={entry}
                onEdit={(bot) => setEditor({ environmentId: entry.environmentId, bot })}
                onImport={(bot) => setImporting({ environmentId: entry.environmentId, bot })}
              />
            ))}
          </div>
        )}
      </SettingsSection>
      {editor ? (
        <BotEditorDialog
          key={`${editor.environmentId}:${editor.bot?.id ?? "new"}`}
          initialEnvironmentId={editor.environmentId}
          bot={editor.bot}
          onClose={() => setEditor(null)}
        />
      ) : null}
      {templateEnvironmentId ? (
        <BotTemplateDialog
          key={templateEnvironmentId}
          initialEnvironmentId={templateEnvironmentId}
          onClose={() => setTemplateEnvironmentId(null)}
        />
      ) : null}
      {importing ? (
        <BotImportDialog
          key={`${importing.environmentId}:${importing.bot.id}`}
          environmentId={importing.environmentId}
          bot={importing.bot}
          onClose={() => setImporting(null)}
        />
      ) : null}
    </SettingsPageContainer>
  );
}

function BotEnvironmentSection({
  environment,
  onEdit,
  onImport,
}: {
  readonly environment: ReturnType<typeof useSettingsScope>["environments"][number];
  readonly onEdit: (bot: Bot) => void;
  readonly onImport: (bot: Bot) => void;
}) {
  const messages = useMessages();
  const gt = useGT();
  const { scope } = useSettingsScope();
  const environmentId = environment.environmentId;
  const botsEnabled = useEnvironmentSettings(environmentId, (settings) => settings.botsEnabled);
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const canUpdateSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const connected =
    environment.connection.phase === "connected" && environment.serverConfig !== null;
  const botsQuery = useEnvironmentQuery(
    connected && botsEnabled ? serverEnvironment.botsLive({ environmentId, input: {} }) : null,
    messages,
  );
  // One environment-level items/tasks subscription avoids N per-bot subscriptions in Settings.
  const itemsQuery = useEnvironmentQuery(
    connected && botsEnabled ? serverEnvironment.botItemsLive({ environmentId, input: {} }) : null,
    messages,
  );
  const tasksQuery = useEnvironmentQuery(
    connected && botsEnabled
      ? serverEnvironment.scheduledTasksLive({ environmentId, input: {} })
      : null,
    messages,
  );
  const allProjects = useProjects();
  const bots = botsQuery.data?.bots.filter((bot) =>
    matchesBotScope(scope, environment.environmentId, bot.homeProjectId),
  );
  const allItems = itemsQuery.data?.items;
  const allTasks = tasksQuery.data?.tasks ?? [];
  return (
    <SettingsSection
      title={environment.label}
      hideTitle
      icon={
        <EnvironmentMachineIcon
          kind={resolveEnvironmentMachineKind(environment.serverConfig)}
          className="size-3.5"
        />
      }
    >
      <SettingsRow
        title={gt("Enable bots")}
        description={gt("Let bots in this environment receive messages and run automations.")}
        control={
          <Switch
            checked={botsEnabled}
            disabled={!canUpdateSettings}
            onCheckedChange={(checked) => {
              if (!canUpdateSettings) return;
              void updateSettings({ botsEnabled: Boolean(checked) });
            }}
            aria-label={gt("Enable bots")}
          />
        }
      />
      {!connected ? (
        <SettingsRow
          title={gt("Environment disconnected")}
          description={gt("Reconnect {label} to view its bots.", {
            label: environment.label,
          })}
        />
      ) : !botsEnabled ? (
        <SettingsRow
          title={gt("Bots are disabled")}
          description={gt(
            "Turn on Enable bots to show and run them. Existing files, memory, chats, and items are kept.",
          )}
        />
      ) : botsQuery.error ? (
        <SettingsRow title={gt("Could not load bots")} description={botsQuery.error} />
      ) : !bots ? (
        <SettingsRow title={gt("Loading bots…")} role="status" />
      ) : bots.length === 0 ? (
        <SettingsRow
          title={gt("No bots")}
          description={gt("Create a bot to give an agent a persistent home, purpose, and memory.")}
        />
      ) : (
        bots.map((bot) => (
          <BotRow
            key={bot.id}
            environmentId={environmentId}
            bot={bot}
            items={allItems ? botItemsForBot(allItems, bot.id) : null}
            tasks={allTasks}
            project={allProjects.find(
              (project) =>
                project.environmentId === environmentId && project.id === bot.homeProjectId,
            )}
            onEdit={() => onEdit(bot)}
            onImport={() => onImport(bot)}
          />
        ))
      )}
      {connected && botsEnabled && botsQuery.data ? (
        // Groups may include any bot in the environment; pass every bot so member names resolve.
        <BotGroupsSection environmentId={environmentId} bots={botsQuery.data.bots} />
      ) : null}
    </SettingsSection>
  );
}

function BotRow({
  environmentId,
  bot,
  items,
  tasks,
  project,
  onEdit,
  onImport,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly items: ReadonlyArray<BotItem> | null;
  readonly tasks: ReadonlyArray<ScheduledTask>;
  readonly project: { readonly title: string } | undefined;
  readonly onEdit: () => void;
  readonly onImport: () => void;
}) {
  const messages = useMessages();
  const gt = useGT();
  const canOperate = useAtomValue(serverEnvironment.upsertBot.permissionAtom(environmentId));
  const itemCounts = items ? countBotItems(items) : null;
  const automationImpact = botAutomationImpact(bot.id, tasks);
  const handle = botHandleLabel(bot);
  const [busy, setBusy] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [keepAutomationsRunning, setKeepAutomationsRunning] = useState(false);
  const remove = useAtomCommand(serverEnvironment.deleteBot, { label: "bot delete" });
  const executeDelete = async (unlinkedAutomations: BotUnlinkedAutomationsMode) => {
    if (
      busy ||
      !canOperate ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    setBusy(true);
    const result = await remove({
      environmentId,
      input: {
        botId: bot.id,
        ...(unlinkedAutomations === "keep_running" ? { unlinkedAutomations } : {}),
      },
    });
    setBusy(false);
    setDeleteDialogOpen(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt("Could not update bot"),
          description: String(squashAtomCommandFailure(result)),
        }),
      );
    }
  };
  const handleDelete = async () => {
    if (
      busy ||
      !canOperate ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    if (automationImpact.totalCount > 0) {
      setKeepAutomationsRunning(false);
      setDeleteDialogOpen(true);
      return;
    }
    const impactLines = [
      gt('Delete "{name}"?', { name: bot.name }),
      gt("Its home files (soul.md, memory.md) and background automations will be removed."),
      gt("This cannot be undone."),
    ];
    const message = impactLines.join("\n");
    const confirmed =
      (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message);
    if (!confirmed) return;
    await executeDelete("pause");
  };
  return (
    <>
      <SettingsRow
        title={
          <span className="inline-flex min-w-0 items-center gap-2">
            <BotAvatar bot={bot} size="sm" />
            <span className="truncate">{bot.name}</span>
            {handle ? (
              <span className="truncate text-xs font-normal text-muted-foreground">{handle}</span>
            ) : null}
          </span>
        }
        description={
          bot.purpose.trim().length > 0 ? (
            <span className="line-clamp-2">{bot.purpose}</span>
          ) : (
            <T>No purpose set</T>
          )
        }
        status={
          <div className="flex flex-wrap items-center gap-2">
            <span>
              {gt("Home: {project}", { project: project?.title ?? gt("Unknown project") })}
            </span>
            <span>·</span>
            <span>{`${bot.modelSelection.instanceId} / ${bot.modelSelection.model}`}</span>
            <Badge variant="outline">{messages(runtimeModeConfig[bot.runtimeMode].label)}</Badge>
            {itemCounts !== null && itemCounts.needsYou > 0 ? (
              <Badge variant="warning">
                {gt("{count} needs you", { count: itemCounts.needsYou })}
              </Badge>
            ) : null}
            {itemCounts !== null && itemCounts.open > 0 ? (
              <span>{gt("{count} open", { count: itemCounts.open })}</span>
            ) : null}
          </div>
        }
        control={
          <div className="flex items-center gap-2">
            <Button
              size="xs"
              variant="outline"
              render={
                <Link
                  to="/bots/$environmentId/$botId"
                  params={buildBotHomeRouteParams(environmentId, bot.id)}
                />
              }
            >
              <HomeIcon />
              <T>Open home</T>
            </Button>
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    disabled={busy || !canOperate}
                    aria-label={gt("Actions for {name}", { name: bot.name })}
                  />
                }
              >
                <MoreHorizontalIcon className="size-4" />
              </MenuTrigger>
              <MenuPopup align="end">
                <MenuItem onClick={onEdit}>
                  <PencilIcon />
                  <T>Edit</T>
                </MenuItem>
                <MenuItem onClick={onImport}>
                  <FolderInputIcon />
                  <T>Import folder…</T>
                </MenuItem>
                <MenuSeparator />
                <MenuItem onClick={() => void handleDelete()}>
                  <Trash2Icon />
                  <T>Delete</T>
                </MenuItem>
              </MenuPopup>
            </Menu>
          </div>
        }
      />
      {deleteDialogOpen ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !busy) setDeleteDialogOpen(false);
          }}
        >
          <DialogPopup className="max-w-md">
            <DialogHeader>
              <DialogTitle>{gt('Delete "{name}"?', { name: bot.name })}</DialogTitle>
              <DialogDescription>
                {gt(
                  "{count} automation(s) ({active} active) belong to this bot: {titles}. By default, personal automations are paused and unlinked; group automations are deleted.",
                  {
                    count: automationImpact.totalCount,
                    active: automationImpact.enabledCount,
                    titles:
                      automationImpact.sampleTitles.length > 0
                        ? automationImpact.sampleTitles.join(", ")
                        : gt("Scheduled tasks"),
                  },
                )}
              </DialogDescription>
            </DialogHeader>
            <DialogPanel>
              <div className="flex items-start gap-2">
                <Checkbox
                  id={`bot-delete-keep-automations-${bot.id}`}
                  checked={keepAutomationsRunning}
                  disabled={busy}
                  onCheckedChange={(checked) => setKeepAutomationsRunning(checked === true)}
                />
                <Label htmlFor={`bot-delete-keep-automations-${bot.id}`}>
                  <T>Keep personal automations running as standalone project tasks</T>
                </Label>
              </div>
            </DialogPanel>
            <DialogFooter>
              <DialogClose render={<Button variant="outline" size="sm" disabled={busy} />}>
                <T>Cancel</T>
              </DialogClose>
              <Button
                size="sm"
                variant="destructive"
                disabled={busy}
                onClick={() =>
                  void executeDelete(keepAutomationsRunning ? "keep_running" : "pause")
                }
              >
                {busy ? gt("Deleting…") : gt("Delete bot")}
              </Button>
            </DialogFooter>
          </DialogPopup>
        </Dialog>
      ) : null}
    </>
  );
}

function BotEditorDialog({
  initialEnvironmentId,
  bot,
  onClose,
}: {
  readonly initialEnvironmentId: EnvironmentId;
  readonly bot: Bot | null;
  readonly onClose: () => void;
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
        <BotEditorForm
          initialEnvironmentId={initialEnvironmentId}
          bot={bot}
          saving={saving}
          onSavingChange={setSaving}
          onClose={onClose}
        />
      </DialogPopup>
    </Dialog>
  );
}

function BotEditorForm({
  initialEnvironmentId,
  bot,
  saving,
  onSavingChange: setSaving,
  onClose,
}: {
  readonly initialEnvironmentId: EnvironmentId;
  readonly bot: Bot | null;
  readonly saving: boolean;
  readonly onSavingChange: (saving: boolean) => void;
  readonly onClose: () => void;
}) {
  const messages = useMessages();
  const gt = useGT();
  const { scope, connectedEnvironments } = useSettingsScope();
  const [environmentId, setEnvironmentId] = useState(initialEnvironmentId);
  const environment = useEnvironment(environmentId);
  const connected =
    environment?.connection.phase === "connected" && environment.serverConfig !== null;
  const allProjects = useProjects();
  const projectsOn = (id: EnvironmentId) =>
    allProjects.filter(
      (project) => project.environmentId === id && matchesBotScope(scope, id, project.id),
    );
  const scopedProjects = projectsOn(environmentId);
  const settings = useEnvironmentSettings(environmentId);
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const canOperate = useAtomValue(serverEnvironment.upsertBot.permissionAtom(environmentId));
  const upsertBot = useAtomCommand(serverEnvironment.upsertBot, { label: "bot upsert" });
  const [draft, setDraft] = useState<BotDraftState>(() =>
    bot ? botToDraft(bot) : emptyBotDraft(defaultBotProjectId(scopedProjects, scope)),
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
        <fieldset disabled={saving} className="min-w-0 space-y-5">
          {!connected ? (
            <p className="text-sm text-destructive">
              <T>Reconnect this environment before saving.</T>
            </p>
          ) : null}
          <Field label={gt("Runs on")} htmlFor="bot-environment">
            <Select
              value={environmentId}
              disabled={bot !== null || saving}
              onValueChange={(id) => {
                const next = connectedEnvironments.find((entry) => entry.environmentId === id);
                if (!next) return;
                setEnvironmentId(next.environmentId);
                setDraft((current) => ({
                  ...current,
                  projectId: defaultBotProjectId(projectsOn(next.environmentId), scope),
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
          <Field label={gt("Purpose")} htmlFor="bot-purpose">
            <Textarea
              id="bot-purpose"
              rows={3}
              placeholder={gt("What is this bot responsible for?")}
              value={draft.purpose}
              onChange={(event) =>
                setDraft((current) => ({ ...current, purpose: event.target.value }))
              }
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={gt("Home project")} htmlFor="bot-project">
              <Select
                value={selectedProjectId}
                onValueChange={(projectId) =>
                  setDraft((current) => ({
                    ...current,
                    projectId: projectId ?? "",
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
            {bot !== null && projectMigrating && (migrationImpact?.totalCount ?? 0) > 0 ? (
              <div className="sm:col-span-2 flex items-start gap-2 rounded-md border border-border/60 bg-muted/30 px-3 py-2">
                <Checkbox
                  id="bot-migrate-keep-automations"
                  checked={keepMigratedAutomationsRunning}
                  disabled={saving}
                  onCheckedChange={(checked) => setKeepMigratedAutomationsRunning(checked === true)}
                />
                <Label htmlFor="bot-migrate-keep-automations">
                  <T>
                    Keep personal automations running as standalone project tasks (default pauses
                    them on project change)
                  </T>
                </Label>
              </div>
            ) : null}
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
                  <SelectValue>{messages(WORKSPACE_MODE_LABELS[draft.workspaceMode])}</SelectValue>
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
          </div>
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
                  <SelectValue>{messages(runtimeModeConfig[draft.runtimeMode].label)}</SelectValue>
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
                <SelectValue>{messages(FOLLOW_UP_POLICY_LABELS[draft.followUpPolicy])}</SelectValue>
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
        </fieldset>
      </DialogPanel>
      <DialogFooter>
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
