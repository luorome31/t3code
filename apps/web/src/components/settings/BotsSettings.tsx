import { BOT_AVATAR_THEME_IDS } from "@t3tools/client-runtime/bot-avatars";
import { botItemsForBot, countBotItems } from "@t3tools/client-runtime/bots";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  AuthSettingsWriteScope,
  resolveEnvironmentMachineKind,
  type Bot,
  type BotAvatarTheme,
  type BotItem,
  type BotUnlinkedAutomationsMode,
  type EnvironmentId,
  type ScheduledTask,
} from "@t3tools/contracts";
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
import { useState } from "react";
import { buildBotHomeRouteParams } from "../../botRoutes";
import { requestConfirmDialog } from "../../confirmDialog";
import {
  updateClientSettings,
  useClientSettings,
  useEnvironmentSettings,
  useUpdateEnvironmentSettings,
} from "../../hooks/useSettings";
import { environmentAtomList, environmentIdsKey } from "../../state/environmentAtomList";
import { useProjects } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { BotAvatar } from "../bots/BotAvatar";
import { BotGroupsSection } from "../bots/BotGroupsPanel";
import { BotImportDialog } from "../bots/BotImportDialog";
import { BotQuickCreateDialog } from "../bots/BotQuickCreateDialog";
import { BotTemplateDialog } from "../bots/BotTemplateDialog";
import { botHandleLabel } from "../bots/botIdentity";
import { runtimeModeConfig } from "../chat/runtimeModeConfig";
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
import { Label } from "../ui/label";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { Switch } from "../ui/switch";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { useSettingsScope } from "./SettingsScopeContext";
import {
  botAdditionalManagedProjectCount,
  botAutomationImpact,
  matchesBotScope,
} from "./botsSettings.logic";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

const botCreatePermissionsAtom = environmentAtomList(
  "web-bot-create-permissions",
  serverEnvironment.upsertBot.permissionAtom,
);

const BOT_AVATAR_THEME_LABELS: Readonly<Record<BotAvatarTheme, string>> = {
  "gba-trainers": msg("GBA Trainers", { $context: "bot avatar theme profile" }),
  "pixel-rpg": msg("16-Bit RPG", { $context: "bot avatar theme profile" }),
  mascots: msg("Vector Mascots", { $context: "bot avatar theme profile" }),
  "minimal-geo": msg("Minimal Geo", { $context: "bot avatar theme profile" }),
};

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
        <BotQuickCreateDialog
          key={`${editor.environmentId}:${editor.bot?.id ?? "new"}`}
          initialEnvironmentId={editor.environmentId}
          bot={editor.bot}
          onUseTemplate={(envId) => setTemplateEnvironmentId(envId)}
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
  const sidebarBotsEnabled = useClientSettings((settings) => settings.sidebarBotsEnabled);
  const botAvatarTheme = useClientSettings((settings) => settings.botAvatarTheme);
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
    matchesBotScope(scope, environment.environmentId, bot),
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
      <SettingsRow
        title={gt("Show Bots in sidebar")}
        description={gt("Show a collapsible Bots section in the sidebar for quick access.")}
        control={
          <Switch
            checked={sidebarBotsEnabled}
            onCheckedChange={(checked) => {
              void updateClientSettings({ sidebarBotsEnabled: Boolean(checked) });
            }}
            aria-label={gt("Show Bots in sidebar")}
          />
        }
      />
      <SettingsRow
        title={gt("Bot avatar theme")}
        description={gt(
          "Default avatar style for bots without a custom image or explicit avatar override.",
        )}
        control={
          <div
            className="flex flex-wrap justify-end gap-1.5"
            role="radiogroup"
            aria-label={gt("Bot avatar theme")}
          >
            {BOT_AVATAR_THEME_IDS.map((themeId) => {
              const selected = botAvatarTheme === themeId;
              const label = messages(BOT_AVATAR_THEME_LABELS[themeId]);
              return (
                <button
                  key={themeId}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => {
                    void updateClientSettings({ botAvatarTheme: themeId });
                  }}
                  className={
                    selected
                      ? "flex cursor-pointer flex-col items-center gap-1 rounded-lg border border-primary bg-accent/70 px-2 py-1.5 text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                      : "flex cursor-pointer flex-col items-center gap-1 rounded-lg border border-border/70 bg-background/60 px-2 py-1.5 text-muted-foreground transition-colors hover:border-border hover:bg-accent/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  }
                >
                  <span className="flex items-center gap-1">
                    <BotAvatar
                      size="xs"
                      theme={themeId}
                      avatar="mascot:owl-scout:indigo:glasses"
                      seed={{ id: "preview-1" }}
                    />
                    <BotAvatar
                      size="xs"
                      theme={themeId}
                      avatar="mascot:bear-guard:rose:shield"
                      seed={{ id: "preview-2" }}
                    />
                    <BotAvatar
                      size="xs"
                      theme={themeId}
                      avatar="mascot:penguin-capt:amber:crown"
                      seed={{ id: "preview-3" }}
                    />
                  </span>
                  <span className="text-2xs font-medium">{label}</span>
                </button>
              );
            })}
          </div>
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
  const additionalProjectCount = botAdditionalManagedProjectCount(bot);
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
            {bot.allProjects === true ? (
              <Badge variant="secondary" size="sm">
                <T>All projects</T>
              </Badge>
            ) : additionalProjectCount > 0 ? (
              <Badge variant="outline" size="sm">
                {gt("+{count} projects", { count: additionalProjectCount })}
              </Badge>
            ) : null}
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
