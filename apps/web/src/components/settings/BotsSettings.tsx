import {
  botHomeFileCharCount,
  botHomeFileMaxChars,
  countBotItems,
  isBotHomeFileOverLimit,
  selectBotThreads,
} from "@t3tools/client-runtime/bots";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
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
  type BotHomeFile,
  type BotHomeFileKind,
  type BotHomeFileRevision,
  type BotSendMode,
  type BotSendResult,
  type BotThreadAssociation,
  type EnvironmentId,
  type ProviderInteractionMode,
  type ProviderInstanceId,
  type RuntimeMode,
} from "@t3tools/contracts";
import { resolvePastedPath } from "@t3tools/shared/path";
import { Link } from "@tanstack/react-router";
import { msg, T, useGT, useLocale, useMessages } from "gt-react";
import {
  BotIcon,
  FolderInputIcon,
  HomeIcon,
  LayoutTemplateIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
  RotateCcwIcon,
  SendIcon,
  Trash2Icon,
} from "lucide-react";
import { useRef, useState } from "react";
import { requestConfirmDialog } from "../../confirmDialog";
import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { m } from "../../i18n/messages";
import { randomUUID } from "../../lib/utils";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { useEnvironment } from "../../state/environments";
import { environmentAtomList, environmentIdsKey } from "../../state/environmentAtomList";
import { useProjects, useThreadShells } from "../../state/entities";
import { usePaginatedBranches } from "../../state/queries";
import { useEnvironmentQuery } from "../../state/query";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { BotAgentControls } from "../bots/BotAgentControls";
import { BotAutomationsPanel } from "../bots/BotAutomationsPanel";
import { BotFormField as Field } from "../bots/BotFormField";
import { BotImportDialog } from "../bots/BotImportDialog";
import { BotLookAroundPanel } from "../bots/BotLookAroundPanel";
import { BotMemoryUpkeepPanel } from "../bots/BotMemoryUpkeepPanel";
import { BotItemsPanel } from "../bots/BotItemsPanel";
import { BotRunHistoryPanel } from "../bots/BotRunHistoryPanel";
import { BotSkillsPanel } from "../bots/BotSkillsPanel";
import { BotSuggestionsPanel } from "../bots/BotSuggestionsPanel";
import { BotTemplateDialog } from "../bots/BotTemplateDialog";
import { BotToolPolicyPanel } from "../bots/BotToolPolicyPanel";
import { isBotRevisionConflictError } from "../bots/botPanelHelpers";
import { BOT_HOME_FILE_REVISION_SOURCE_LABELS } from "../bots/botPanelLabels";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import {
  runtimeModeConfig,
  runtimeModeDenial,
  runtimeModeOptions,
} from "../chat/runtimeModeConfig";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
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
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { WorktreeBaseBranchPicker } from "../WorktreeBaseBranchPicker";
import { useSettingsScope } from "./SettingsScopeContext";
import {
  botDefaultModel,
  botDraftToUpsertInput,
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

const SEND_MODES = [
  "auto",
  "queue",
  "steer",
  "restart",
] as const satisfies ReadonlyArray<BotSendMode>;

const SEND_MODE_LABELS: Record<BotSendMode, string> = {
  auto: msg("Auto", { $context: "bot send mode" }),
  queue: msg("Queue", { $context: "bot send mode" }),
  steer: msg("Steer", { $context: "bot send mode" }),
  restart: msg("Restart", { $context: "bot send mode" }),
};

const SEND_DELIVERY_LABELS: Record<BotSendResult["delivery"], string> = {
  started: msg("Started", { $context: "bot send delivery" }),
  queued: msg("Queued", { $context: "bot send delivery" }),
  steered: msg("Steered", { $context: "bot send delivery" }),
  restarted: msg("Restarted", { $context: "bot send delivery" }),
};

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

const FOLLOW_UP_POLICY_LABELS: Record<BotFollowUpPolicy, string> = {
  queue: msg("Queue", { $context: "bot busy follow-up policy" }),
  steer: msg("Steer", { $context: "bot busy follow-up policy" }),
};

const FOLLOW_UP_POLICY_DESCRIPTIONS: Record<BotFollowUpPolicy, string> = {
  queue: msg("Wait for the current turn to finish before handling a new message."),
  steer: msg("Send a new message into the turn the bot is already running."),
};

const FILE_TITLES: Record<BotHomeFileKind, string> = {
  soul: msg("Soul (soul.md)"),
  memory: msg("Memory (memory.md)"),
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
  const [home, setHome] = useState<{
    readonly environmentId: EnvironmentId;
    readonly botId: Bot["id"];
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
                onOpenHome={(botId) => setHome({ environmentId: entry.environmentId, botId })}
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
      {home ? (
        <BotHomeDialog
          environmentId={home.environmentId}
          botId={home.botId}
          onClose={() => setHome(null)}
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
  onOpenHome,
  onImport,
}: {
  readonly environment: ReturnType<typeof useSettingsScope>["environments"][number];
  readonly onEdit: (bot: Bot) => void;
  readonly onOpenHome: (botId: Bot["id"]) => void;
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
  const allProjects = useProjects();
  const bots = botsQuery.data?.bots.filter((bot) =>
    matchesBotScope(scope, environment.environmentId, bot.homeProjectId),
  );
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
            project={allProjects.find(
              (project) =>
                project.environmentId === environmentId && project.id === bot.homeProjectId,
            )}
            onEdit={() => onEdit(bot)}
            onOpenHome={() => onOpenHome(bot.id)}
            onImport={() => onImport(bot)}
          />
        ))
      )}
    </SettingsSection>
  );
}

function BotRow({
  environmentId,
  bot,
  project,
  onEdit,
  onOpenHome,
  onImport,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly project: { readonly title: string } | undefined;
  readonly onEdit: () => void;
  readonly onOpenHome: () => void;
  readonly onImport: () => void;
}) {
  const messages = useMessages();
  const gt = useGT();
  const canOperate = useAtomValue(serverEnvironment.upsertBot.permissionAtom(environmentId));
  const itemsQuery = useEnvironmentQuery(
    serverEnvironment.botItemsLive({ environmentId, input: { botId: bot.id } }),
    messages,
  );
  const itemCounts = itemsQuery.data ? countBotItems(itemsQuery.data.items) : null;
  const [busy, setBusy] = useState(false);
  const remove = useAtomCommand(serverEnvironment.deleteBot, { label: "bot delete" });
  const handleDelete = async () => {
    if (
      busy ||
      !canOperate ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    const message = `${gt('Delete "{name}"?', { name: bot.name })}\n${gt("This cannot be undone.")}`;
    const confirmed =
      (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message);
    if (!confirmed) return;
    setBusy(true);
    const result = await remove({ environmentId, input: { botId: bot.id } });
    setBusy(false);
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
  return (
    <SettingsRow
      title={bot.name}
      description={
        bot.purpose.trim().length > 0 ? (
          <span className="line-clamp-2">{bot.purpose}</span>
        ) : (
          <T>No purpose set</T>
        )
      }
      status={
        <div className="flex flex-wrap items-center gap-2">
          <span>{gt("Home: {project}", { project: project?.title ?? gt("Unknown project") })}</span>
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
          <Button size="xs" variant="outline" onClick={onOpenHome}>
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
    submissionPending.current = true;
    setSaving(true);
    const result = await upsertBot({ environmentId, input });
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

function BotHomeDialog({
  environmentId,
  botId,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: Bot["id"];
  readonly onClose: () => void;
}) {
  const messages = useMessages();
  const gt = useGT();
  const botQuery = useEnvironmentQuery(
    serverEnvironment.botGet({ environmentId, input: { botId } }),
    messages,
  );
  const bot = botQuery.data?.bot ?? null;
  const [tab, setTab] = useState<"home" | "intelligence" | "tools">("home");
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {bot ? gt("Bot home · {name}", { name: bot.name }) : gt("Bot home")}
          </DialogTitle>
          <DialogDescription>
            {bot && bot.purpose.trim().length > 0 ? (
              bot.purpose
            ) : (
              <T>Send messages, manage files, and view this bot's threads.</T>
            )}
          </DialogDescription>
          {bot ? (
            <ToggleGroup
              aria-label={gt("Bot home section")}
              value={[tab]}
              onValueChange={(values) => {
                const next = values[0];
                if (next === "home" || next === "intelligence" || next === "tools") {
                  setTab(next);
                }
              }}
            >
              <Toggle value="home">
                <T>Home</T>
              </Toggle>
              <Toggle value="intelligence">
                <T>Intelligence</T>
              </Toggle>
              <Toggle value="tools">
                <T>Skills &amp; tools</T>
              </Toggle>
            </ToggleGroup>
          ) : null}
        </DialogHeader>
        <DialogPanel>
          {!bot ? (
            botQuery.error ? (
              <p className="text-sm text-destructive" role="status">
                {botQuery.error}
              </p>
            ) : (
              <p className="text-sm text-muted-foreground" role="status">
                <T>Loading bot…</T>
              </p>
            )
          ) : (
            <>
              {botQuery.error ? (
                <p className="text-sm text-destructive" role="status">
                  {botQuery.error}
                </p>
              ) : null}
              {/* Keep all tabs mounted so drafts and unsent messages survive tab switches. */}
              <div hidden={tab !== "home"} className="space-y-6">
                <BotAgentControls
                  environmentId={environmentId}
                  bot={bot}
                  onChanged={() => botQuery.refresh()}
                />
                <BotSendForm
                  environmentId={environmentId}
                  botId={botId}
                  onSent={() => botQuery.refresh()}
                />
                <BotItemsPanel environmentId={environmentId} botId={botId} />
                <BotAutomationsPanel environmentId={environmentId} bot={bot} />
                <BotRunHistoryPanel environmentId={environmentId} botId={botId} />
                <BotThreadsSection
                  environmentId={environmentId}
                  botId={botId}
                  associations={botQuery.data?.threads ?? []}
                />
                <BotHomeFileEditor environmentId={environmentId} botId={botId} kind="soul" />
                <BotHomeFileEditor environmentId={environmentId} botId={botId} kind="memory" />
              </div>
              <div hidden={tab !== "intelligence"} className="space-y-6">
                <BotLookAroundPanel environmentId={environmentId} bot={bot} />
                <BotSuggestionsPanel environmentId={environmentId} bot={bot} />
                <BotMemoryUpkeepPanel environmentId={environmentId} bot={bot} />
              </div>
              <div hidden={tab !== "tools"} className="space-y-6">
                <BotSkillsPanel environmentId={environmentId} bot={bot} />
                <BotToolPolicyPanel environmentId={environmentId} bot={bot} />
              </div>
            </>
          )}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

function BotSendForm({
  environmentId,
  botId,
  onSent,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: Bot["id"];
  readonly onSent: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const canSend = useAtomValue(serverEnvironment.sendBotMessage.permissionAtom(environmentId));
  const send = useAtomCommand(serverEnvironment.sendBotMessage, {
    label: "bot send",
    reportFailure: false,
  });
  const [text, setText] = useState("");
  const [mode, setMode] = useState<BotSendMode>("auto");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BotSendResult | null>(null);
  const sendRequestId = useRef<string | null>(null);
  const submit = async () => {
    const trimmed = text.trim();
    if (
      sending ||
      !canSend ||
      trimmed.length === 0 ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    if (sendRequestId.current === null) sendRequestId.current = randomUUID();
    setSending(true);
    setError(null);
    const response = await send({
      environmentId,
      input: { botId, text: trimmed, mode, clientRequestId: sendRequestId.current },
    });
    setSending(false);
    if (response._tag === "Failure") {
      if (!isAtomCommandInterrupted(response)) {
        const cause = squashAtomCommandFailure(response);
        setError(
          cause instanceof Error ? (thrownErrorMessage(cause, m) ?? cause.message) : String(cause),
        );
      }
      return;
    }
    sendRequestId.current = null;
    setResult(response.value);
    setText("");
    onSent();
  };
  return (
    <section className="space-y-3">
      <h3 className="text-sm font-medium">
        <T>Send a message</T>
      </h3>
      <Field label={gt("Message")} htmlFor="bot-send-message">
        <Textarea
          id="bot-send-message"
          rows={3}
          readOnly={!canSend}
          placeholder={gt("Send a message to this bot's home thread…")}
          value={text}
          onChange={(event) => {
            sendRequestId.current = null;
            setText(event.target.value);
          }}
        />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={gt("Send mode")} htmlFor="bot-send-mode">
          <Select
            value={mode}
            onValueChange={(value) => {
              if (SEND_MODES.includes(value as BotSendMode)) {
                sendRequestId.current = null;
                setMode(value as BotSendMode);
              }
            }}
          >
            <SelectTrigger size="sm" id="bot-send-mode">
              <SelectValue>{messages(SEND_MODE_LABELS[mode])}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {SEND_MODES.map((option) => (
                <SelectItem key={option} value={option}>
                  {messages(SEND_MODE_LABELS[option])}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </Field>
        <div className="flex items-end justify-end">
          <Button
            size="sm"
            disabled={sending || !canSend || text.trim().length === 0}
            onClick={() => void submit()}
          >
            <SendIcon />
            {sending ? gt("Sending…") : gt("Send")}
          </Button>
        </div>
      </div>
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      {result ? (
        <div className="space-y-2 rounded-md border border-border/60 px-3 py-2" role="status">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge variant="success">
              <T>Message sent</T>
            </Badge>
            <span>{messages(SEND_DELIVERY_LABELS[result.delivery])}</span>
          </div>
          <Button
            size="xs"
            variant="outline"
            render={
              <Link
                to="/$environmentId/$threadId"
                params={buildThreadRouteParams(scopeThreadRef(environmentId, result.threadId))}
              />
            }
          >
            <T>Open thread</T>
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function BotThreadsSection({
  environmentId,
  botId,
  associations,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: Bot["id"];
  readonly associations: ReadonlyArray<BotThreadAssociation>;
}) {
  const gt = useGT();
  const threadShells = useThreadShells();
  const threads = threadShells.filter((thread) => thread.environmentId === environmentId);
  const groups = selectBotThreads(botId, associations, threads);
  return (
    <section className="space-y-3">
      <h3 className="text-sm font-medium">
        <T>Threads</T>
      </h3>
      <BotThreadGroup
        environmentId={environmentId}
        title={gt("Home thread")}
        entries={groups.home}
        empty={gt("No home thread yet. Send a message to start one.")}
      />
      <BotThreadGroup
        environmentId={environmentId}
        title={gt("Worker threads")}
        entries={groups.workers}
        empty={gt("No worker threads yet.")}
      />
    </section>
  );
}

function BotThreadGroup({
  environmentId,
  title,
  entries,
  empty,
}: {
  readonly environmentId: EnvironmentId;
  readonly title: string;
  readonly entries: ReadonlyArray<{
    readonly association: BotThreadAssociation;
    readonly thread: { readonly title: string } | null;
  }>;
  readonly empty: string;
}) {
  const gt = useGT();
  return (
    <div className="space-y-1.5">
      <h4 className="text-xs font-medium text-muted-foreground">{title}</h4>
      {entries.length === 0 ? (
        <p className="text-xs text-muted-foreground">{empty}</p>
      ) : (
        <div className="space-y-1">
          {entries.map(({ association, thread }) => (
            <Link
              key={association.threadId}
              to="/$environmentId/$threadId"
              params={buildThreadRouteParams(scopeThreadRef(environmentId, association.threadId))}
              className="flex min-w-0 items-center gap-2 rounded-md border border-border/60 px-3 py-2 text-sm text-foreground hover:bg-accent"
            >
              <span className="min-w-0 flex-1 truncate">
                {thread?.title.trim() || gt("Untitled thread")}
              </span>
              {association.kind === "scheduled" ? (
                <Badge variant="outline" size="sm">
                  <T>Scheduled</T>
                </Badge>
              ) : null}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

function BotHomeFileEditor({
  environmentId,
  botId,
  kind,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: Bot["id"];
  readonly kind: BotHomeFileKind;
}) {
  const messages = useMessages();
  const fileQuery = useEnvironmentQuery(
    serverEnvironment.botHomeFile({ environmentId, input: { botId, kind } }),
    messages,
  );
  const revisionsQuery = useEnvironmentQuery(
    serverEnvironment.botHomeFileRevisions({ environmentId, input: { botId, kind } }),
    messages,
  );
  const file = fileQuery.data;
  return (
    <section className="space-y-3">
      <h3 className="text-sm font-medium">{messages(FILE_TITLES[kind])}</h3>
      {fileQuery.error ? (
        <p className="text-sm text-destructive" role="status">
          {fileQuery.error}
        </p>
      ) : !file ? (
        <p className="text-sm text-muted-foreground" role="status">
          <T>Loading file…</T>
        </p>
      ) : (
        <BotHomeFileEditorBody
          key={`${file.botId}:${file.kind}:${file.revision}`}
          environmentId={environmentId}
          botId={botId}
          kind={kind}
          file={file}
          revisions={revisionsQuery.data?.revisions}
          revisionsError={revisionsQuery.error}
          onRefresh={() => {
            fileQuery.refresh();
            revisionsQuery.refresh();
          }}
        />
      )}
    </section>
  );
}

function BotHomeFileEditorBody({
  environmentId,
  botId,
  kind,
  file,
  revisions,
  revisionsError,
  onRefresh,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: Bot["id"];
  readonly kind: BotHomeFileKind;
  readonly file: BotHomeFile;
  readonly revisions: ReadonlyArray<BotHomeFileRevision> | undefined;
  readonly revisionsError: string | null;
  readonly onRefresh: () => void;
}) {
  const messages = useMessages();
  const gt = useGT();
  const locale = useLocale();
  const canWrite = useAtomValue(serverEnvironment.writeBotHomeFile.permissionAtom(environmentId));
  const write = useAtomCommand(serverEnvironment.writeBotHomeFile, {
    label: "bot home file write",
    reportFailure: false,
  });
  const [draft, setDraft] = useState(file.content);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const count = botHomeFileCharCount(draft);
  const limit = botHomeFileMaxChars(kind);
  const overLimit = isBotHomeFileOverLimit(kind, draft);
  const numberFormat = new Intl.NumberFormat(locale);
  const dateFormat = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const describeFailure = (cause: unknown) => {
    if (isBotRevisionConflictError(cause)) {
      setConflict(true);
      return gt("{file} changed since you loaded it. Reload the latest version before saving.", {
        file: messages(FILE_TITLES[kind]),
      });
    }
    return cause instanceof Error ? (thrownErrorMessage(cause, m) ?? cause.message) : String(cause);
  };
  const writeContent = async (content: string) => {
    if (busy || !canWrite || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
      return;
    }
    setBusy(true);
    setError(null);
    setConflict(false);
    const result = await write({
      environmentId,
      input: { botId, kind, content, expectedRevision: file.revision },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(describeFailure(squashAtomCommandFailure(result)));
      }
      return;
    }
    onRefresh();
  };
  const revisionsToShow = revisions?.slice(0, 10) ?? [];
  return (
    <>
      <Field
        label={messages(FILE_TITLES[kind])}
        htmlFor={`bot-home-file-${kind}`}
        hint={`${numberFormat.format(count)} / ${numberFormat.format(limit)}`}
      >
        <Textarea
          id={`bot-home-file-${kind}`}
          rows={8}
          readOnly={!canWrite}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
      </Field>
      {overLimit ? (
        <p className="text-xs text-destructive" role="status">
          {gt("This file is over its {limit}-character limit.", {
            limit: numberFormat.format(limit),
          })}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">
          {gt("Revision {revision}", { revision: file.revision })}
        </span>
        <Button
          size="sm"
          disabled={busy || !canWrite || overLimit || draft === file.content}
          onClick={() => void writeContent(draft)}
        >
          {busy ? gt("Saving…") : gt("Save")}
        </Button>
      </div>
      {error ? (
        <div className="space-y-1.5" role="alert">
          <p className="text-sm text-destructive">{error}</p>
          {conflict ? (
            <Button
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setError(null);
                setConflict(false);
                onRefresh();
              }}
            >
              <RotateCcwIcon />
              <T>Reload latest version</T>
            </Button>
          ) : null}
        </div>
      ) : null}
      <div className="space-y-2">
        <h4 className="text-xs font-medium text-muted-foreground">
          <T>Revision history</T>
        </h4>
        {revisionsError ? (
          <p className="text-xs text-destructive" role="status">
            {revisionsError}
          </p>
        ) : revisions === undefined ? (
          <p className="text-xs text-muted-foreground" role="status">
            <T>Loading revisions…</T>
          </p>
        ) : revisionsToShow.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            <T>No saved revisions yet.</T>
          </p>
        ) : (
          <div className="space-y-1.5">
            {revisionsToShow.map((revision) => {
              const isCurrent = revision.revision === file.revision;
              return (
                <div
                  key={revision.revision}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/60 px-3 py-2"
                >
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 text-sm font-medium">
                      {gt("Revision {revision}", { revision: revision.revision })}
                      {isCurrent ? (
                        <Badge variant="secondary" size="sm">
                          <T>Current</T>
                        </Badge>
                      ) : null}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {messages(BOT_HOME_FILE_REVISION_SOURCE_LABELS[revision.source])} ·{" "}
                      {dateFormat.format(new Date(revision.createdAt))}
                    </p>
                  </div>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={busy || !canWrite || isCurrent}
                    onClick={() => void writeContent(revision.content)}
                  >
                    <T>Restore</T>
                  </Button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}
