import {
  botCoversProject,
  botItemsForBot,
  countBotItems,
  selectBotThreads,
} from "@t3tools/client-runtime/bots";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  type Bot,
  type BotGroup,
  type BotGroupItem,
  type BotItem,
  type BotThreadAssociation,
  type EnvironmentId,
  type ProjectId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  BotIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  EyeOffIcon,
  HomeIcon,
  LayoutTemplateIcon,
  Link2Icon,
  MoreHorizontalIcon,
  PlusIcon,
  SettingsIcon,
  UserMinusIcon,
  UsersIcon,
} from "lucide-react";
import { useState } from "react";

import {
  buildBotGroupHomeRouteParams,
  buildBotHomeRouteParams,
  isBotGroupHomeRoutePathname,
  isBotHomeRoutePathname,
} from "../../botRoutes";
import { requestConfirmDialog } from "../../confirmDialog";
import { updateClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { BotAvatar } from "../bots/BotAvatar";
import { BotGroupAvatar } from "../bots/BotGroupAvatar";
import { BotGroupEditorDialog } from "../bots/BotGroupEditorDialog";
import { botActionErrorText } from "../bots/botPanelHelpers";
import { BotQuickCreateDialog } from "../bots/BotQuickCreateDialog";
import { BotTemplateDialog } from "../bots/BotTemplateDialog";
import { botAdditionalManagedProjectCount } from "../settings/botsSettings.logic";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { stackedThreadToast, toastManager } from "../ui/toast";

export interface SidebarBotsEnvironmentData {
  readonly environmentId: EnvironmentId;
  readonly bots: ReadonlyArray<Bot>;
  readonly associations: ReadonlyArray<BotThreadAssociation>;
  readonly items: ReadonlyArray<BotItem>;
  readonly groups: ReadonlyArray<BotGroup>;
  readonly groupItems: ReadonlyArray<BotGroupItem>;
}

interface SidebarBotEntry {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly needsYouCount: number;
  readonly openCount: number;
  readonly isRunning: boolean;
  readonly homeThread: {
    readonly association: BotThreadAssociation;
    readonly thread: EnvironmentThreadShell | null;
  } | null;
  readonly workerThreads: ReadonlyArray<{
    readonly association: BotThreadAssociation;
    readonly thread: EnvironmentThreadShell | null;
  }>;
}

interface SidebarBotGroupEntry {
  readonly environmentId: EnvironmentId;
  readonly group: BotGroup;
  readonly memberBots: ReadonlyArray<{
    readonly bot: Bot;
    readonly needsYouCount: number;
    readonly isRunning: boolean;
  }>;
  readonly needsYouCount: number;
  readonly isRunning: boolean;
}

const MAX_EXPANDED_WORKER_THREADS = 5;

export function SidebarBotsSection({
  environments,
  threads,
  scopedProjectKeys,
  pathname,
}: {
  readonly environments: ReadonlyArray<SidebarBotsEnvironmentData>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly scopedProjectKeys: ReadonlySet<string> | null;
  readonly pathname: string;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const [collapsed, setCollapsed] = useState(false);
  const [expandedBotKeys, setExpandedBotKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [expandedGroupKeys, setExpandedGroupKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [createDialogEnvId, setCreateDialogEnvId] = useState<EnvironmentId | null>(null);
  const [createGroupDialogEnvId, setCreateGroupDialogEnvId] = useState<EnvironmentId | null>(null);
  const [templateDialogEnvId, setTemplateDialogEnvId] = useState<EnvironmentId | null>(null);

  const defaultEnvironmentId = environments[0]?.environmentId ?? null;

  // Derive a single scoped projectId on the default environment if the sidebar is filtered to one project.
  const defaultProjectId: ProjectId | undefined = (() => {
    if (!scopedProjectKeys || scopedProjectKeys.size !== 1 || defaultEnvironmentId === null) {
      return undefined;
    }
    const onlyKey = Array.from(scopedProjectKeys)[0];
    if (!onlyKey) return undefined;
    const prefix = `${defaultEnvironmentId}:`;
    if (!onlyKey.startsWith(prefix)) return undefined;
    return onlyKey.slice(prefix.length) as ProjectId;
  })();

  const botEntries: SidebarBotEntry[] = [];
  const groupEntries: SidebarBotGroupEntry[] = [];
  let totalNeedsYou = 0;

  for (const env of environments) {
    const envThreads = threads.filter(
      (thread) => thread.environmentId === env.environmentId && thread.archivedAt === null,
    );
    const botRunningById = new Map<Bot["id"], boolean>();
    const botNeedsYouById = new Map<Bot["id"], number>();
    const botById = new Map<Bot["id"], Bot>();

    for (const bot of env.bots) {
      botById.set(bot.id, bot);
      const botItems = botItemsForBot(env.items, bot.id);
      const counts = countBotItems(botItems);
      botNeedsYouById.set(bot.id, counts.needsYou);
      const grouped = selectBotThreads(bot.id, env.associations, envThreads);
      const allAssociatedThreads = [...grouped.home, ...grouped.workers];
      const isRunning = allAssociatedThreads.some(
        (entry) => entry.thread?.runtime?.status === "running",
      );
      botRunningById.set(bot.id, isRunning);
    }

    const visibleBots = env.bots.filter((bot) => {
      if (scopedProjectKeys === null) return true;
      const prefix = `${env.environmentId}:`;
      if (bot.allProjects === true) {
        for (const key of scopedProjectKeys) {
          if (key.startsWith(prefix)) return true;
        }
        return false;
      }
      for (const key of scopedProjectKeys) {
        if (
          key.startsWith(prefix) &&
          botCoversProject(bot, key.slice(prefix.length) as ProjectId)
        ) {
          return true;
        }
      }
      return false;
    });
    const visibleGroups = env.groups.filter(
      (group) =>
        scopedProjectKeys === null ||
        scopedProjectKeys.has(`${env.environmentId}:${group.homeProjectId}`),
    );
    const groupNeedsYouById = new Map<BotGroup["id"], number>();
    const visibleGroupIds = new Set(visibleGroups.map((group) => group.id));
    for (const groupItem of env.groupItems) {
      if (visibleGroupIds.has(groupItem.groupId) && groupItem.status === "needs_you") {
        totalNeedsYou += 1;
        groupNeedsYouById.set(
          groupItem.groupId,
          (groupNeedsYouById.get(groupItem.groupId) ?? 0) + 1,
        );
      }
    }

    for (const group of visibleGroups) {
      const memberBots = group.memberBotIds
        .map((botId) => botById.get(botId))
        .filter((bot): bot is Bot => bot !== undefined)
        .map((bot) => ({
          bot,
          needsYouCount: botNeedsYouById.get(bot.id) ?? 0,
          isRunning: botRunningById.get(bot.id) ?? false,
        }));
      const groupRunning =
        env.associations.some(
          (association) =>
            association.groupId === group.id &&
            envThreads.some(
              (thread) =>
                thread.id === association.threadId && thread.runtime?.status === "running",
            ),
        ) || memberBots.some((entry) => entry.isRunning);
      groupEntries.push({
        environmentId: env.environmentId,
        group,
        memberBots,
        needsYouCount: groupNeedsYouById.get(group.id) ?? 0,
        isRunning: groupRunning,
      });
    }

    for (const bot of visibleBots) {
      const botItems = botItemsForBot(env.items, bot.id);
      const counts = countBotItems(botItems);
      totalNeedsYou += counts.needsYou;
      const grouped = selectBotThreads(bot.id, env.associations, envThreads);
      const isRunning = botRunningById.get(bot.id) ?? false;
      botEntries.push({
        environmentId: env.environmentId,
        bot,
        needsYouCount: counts.needsYou,
        openCount: counts.open,
        isRunning,
        homeThread: grouped.home[0] ?? null,
        workerThreads: grouped.workers.slice(0, MAX_EXPANDED_WORKER_THREADS),
      });
    }
  }

  botEntries.sort(
    (left, right) =>
      right.needsYouCount - left.needsYouCount ||
      Number(right.isRunning) - Number(left.isRunning) ||
      right.openCount - left.openCount ||
      left.bot.name.localeCompare(right.bot.name),
  );
  groupEntries.sort(
    (left, right) =>
      right.needsYouCount - left.needsYouCount ||
      Number(right.isRunning) - Number(left.isRunning) ||
      left.group.name.localeCompare(right.group.name),
  );

  const toggleBotExpanded = (botKey: string) => {
    setExpandedBotKeys((current) => {
      const next = new Set(current);
      if (next.has(botKey)) {
        next.delete(botKey);
      } else {
        next.add(botKey);
      }
      return next;
    });
  };

  const toggleGroupExpanded = (groupKey: string) => {
    setExpandedGroupKeys((current) => {
      const next = new Set(current);
      if (next.has(groupKey)) {
        next.delete(groupKey);
      } else {
        next.add(groupKey);
      }
      return next;
    });
  };

  const handleHideFromSidebar = () => {
    void updateClientSettings({ sidebarBotsEnabled: false });
    toastManager.add(
      stackedThreadToast({
        type: "info",
        title: gt("Bots hidden from sidebar"),
        description: gt(
          "You can show Bots again anytime in Settings → Bots or from the Command Palette.",
        ),
      }),
    );
  };

  const openCreatedBot = (environmentId: EnvironmentId, bot: Bot) => {
    void navigate({
      to: "/bots/$environmentId/$botId",
      params: buildBotHomeRouteParams(environmentId, bot.id),
    });
  };

  const openCreatedGroup = (environmentId: EnvironmentId, group: BotGroup) => {
    void navigate({
      to: "/bots/groups/$environmentId/$groupId",
      params: buildBotGroupHomeRouteParams(environmentId, group.id),
    });
  };

  const totalCount = botEntries.length + groupEntries.length;
  const createGroupEnvBots =
    createGroupDialogEnvId !== null
      ? (environments.find((env) => env.environmentId === createGroupDialogEnvId)?.bots ?? [])
      : [];

  return (
    <div className="mb-2 px-1" data-testid="sidebar-bots-section">
      <div className="group/bots-header flex items-center justify-between gap-1 px-1.5 py-1">
        <button
          type="button"
          onClick={() => setCollapsed((current) => !current)}
          aria-expanded={!collapsed}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1 rounded px-0.5 py-0.5 text-left text-2xs font-medium text-sidebar-muted-foreground transition-colors hover:text-sidebar-foreground"
        >
          {collapsed ? (
            <ChevronRightIcon className="size-3 shrink-0" />
          ) : (
            <ChevronDownIcon className="size-3 shrink-0" />
          )}
          <span className="truncate">
            <T>Bots</T>
          </span>
          {totalCount > 0 ? (
            <span className="text-sidebar-muted-foreground/70">{totalCount}</span>
          ) : null}
          {totalNeedsYou > 0 ? (
            <span className="ml-1 shrink-0 rounded-full bg-warning/15 px-1.5 py-0.25 text-2xs font-medium text-warning">
              {gt("{count} needs you", { count: totalNeedsYou })}
            </span>
          ) : null}
        </button>

        <div className="flex shrink-0 items-center gap-0.5">
          {defaultEnvironmentId !== null ? (
            <button
              type="button"
              aria-label={gt("New bot")}
              onClick={() => setCreateDialogEnvId(defaultEnvironmentId)}
              className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-sidebar-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
            >
              <PlusIcon className="size-3.5" />
            </button>
          ) : null}
          <Menu>
            <MenuTrigger
              render={
                <button
                  type="button"
                  aria-label={gt("Bots section options")}
                  className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-sidebar-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
                />
              }
            >
              <MoreHorizontalIcon className="size-3.5" />
            </MenuTrigger>
            <MenuPopup align="end">
              {defaultEnvironmentId !== null ? (
                <>
                  <MenuItem onClick={() => setCreateDialogEnvId(defaultEnvironmentId)}>
                    <PlusIcon />
                    <T>New bot…</T>
                  </MenuItem>
                  <MenuItem onClick={() => setCreateGroupDialogEnvId(defaultEnvironmentId)}>
                    <UsersIcon />
                    <T>New bot group…</T>
                  </MenuItem>
                  <MenuItem onClick={() => setTemplateDialogEnvId(defaultEnvironmentId)}>
                    <LayoutTemplateIcon />
                    <T>Create from template…</T>
                  </MenuItem>
                </>
              ) : null}
              <MenuItem onClick={() => void navigate({ to: "/bots/groups" })}>
                <UsersIcon />
                <T>All bot groups</T>
              </MenuItem>
              <MenuItem onClick={() => void navigate({ to: "/settings/bots" })}>
                <SettingsIcon />
                <T>Manage bots…</T>
              </MenuItem>
              <MenuSeparator />
              <MenuItem onClick={handleHideFromSidebar}>
                <EyeOffIcon />
                <T>Hide Bots from sidebar</T>
              </MenuItem>
            </MenuPopup>
          </Menu>
        </div>
      </div>

      {!collapsed ? (
        <ul className="space-y-0.5">
          {botEntries.length === 0 && groupEntries.length === 0 ? (
            defaultEnvironmentId !== null ? (
              <li>
                <button
                  type="button"
                  onClick={() => setCreateDialogEnvId(defaultEnvironmentId)}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-sidebar-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
                >
                  <BotIcon className="size-3.5 shrink-0" />
                  <span className="truncate">
                    <T>Create your first bot…</T>
                  </span>
                </button>
              </li>
            ) : null
          ) : (
            <>
              {groupEntries.map((entry) => {
                const groupKey = `${entry.environmentId}:${entry.group.id}`;
                return (
                  <SidebarBotGroupRow
                    key={groupKey}
                    entry={entry}
                    pathname={pathname}
                    isExpanded={entry.memberBots.length > 0 && expandedGroupKeys.has(groupKey)}
                    onToggleExpanded={() => toggleGroupExpanded(groupKey)}
                  />
                );
              })}

              {botEntries.map((entry) => {
                const botKey = `${entry.environmentId}:${entry.bot.id}`;
                const isActive = isBotHomeRoutePathname(
                  pathname,
                  entry.environmentId,
                  entry.bot.id,
                );
                const hasThreads = entry.homeThread !== null || entry.workerThreads.length > 0;
                const isExpanded = hasThreads && expandedBotKeys.has(botKey);
                const additionalProjectCount = botAdditionalManagedProjectCount(entry.bot);

                return (
                  <li key={botKey}>
                    <div
                      className={cn(
                        "flex items-center gap-1 rounded-md px-1.5 py-1 transition-colors",
                        isActive
                          ? "bg-sidebar-row-selected text-sidebar-foreground"
                          : "text-sidebar-foreground hover:bg-sidebar-row-hover",
                      )}
                    >
                      {hasThreads ? (
                        <button
                          type="button"
                          aria-label={
                            isExpanded
                              ? gt("Collapse threads for {name}", { name: entry.bot.name })
                              : gt("Expand threads for {name}", { name: entry.bot.name })
                          }
                          aria-expanded={isExpanded}
                          onClick={() => toggleBotExpanded(botKey)}
                          className="inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded text-sidebar-muted-foreground hover:text-sidebar-foreground"
                        >
                          {isExpanded ? (
                            <ChevronDownIcon className="size-3" />
                          ) : (
                            <ChevronRightIcon className="size-3" />
                          )}
                        </button>
                      ) : (
                        <span className="inline-block size-4 shrink-0" aria-hidden="true" />
                      )}

                      <button
                        type="button"
                        onClick={() =>
                          void navigate({
                            to: "/bots/$environmentId/$botId",
                            params: buildBotHomeRouteParams(entry.environmentId, entry.bot.id),
                          })
                        }
                        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
                      >
                        <BotAvatar
                          bot={entry.bot}
                          size="xs"
                          status={
                            entry.needsYouCount > 0
                              ? "needs_you"
                              : entry.isRunning
                                ? "running"
                                : null
                          }
                        />
                        <span className="min-w-0 flex-1 truncate text-xs font-medium">
                          {entry.bot.name}
                        </span>
                        {entry.bot.allProjects === true ? (
                          <span className="shrink-0 rounded-full bg-sidebar-row-hover px-1.5 py-0.25 text-2xs text-sidebar-muted-foreground">
                            <T>All projects</T>
                          </span>
                        ) : additionalProjectCount > 0 ? (
                          <span className="shrink-0 rounded-full bg-sidebar-row-hover px-1.5 py-0.25 text-2xs text-sidebar-muted-foreground">
                            {gt("+{count} projects", { count: additionalProjectCount })}
                          </span>
                        ) : null}
                        {entry.needsYouCount > 0 ? (
                          <span className="shrink-0 rounded-full bg-warning/15 px-1.5 py-0.25 text-2xs font-medium text-warning">
                            {gt("{count} needs you", { count: entry.needsYouCount })}
                          </span>
                        ) : entry.isRunning ? (
                          <span
                            className="size-2 shrink-0 rounded-full bg-info"
                            aria-label={gt("Running")}
                          />
                        ) : entry.workerThreads.length > 0 ? (
                          <span className="shrink-0 text-2xs text-sidebar-muted-foreground">
                            {entry.workerThreads.length}
                          </span>
                        ) : null}
                      </button>
                    </div>

                    {isExpanded ? (
                      <ul className="mt-0.5 space-y-0.5 pl-6">
                        {entry.homeThread ? (
                          <li>
                            <button
                              type="button"
                              onClick={() =>
                                void navigate({
                                  to: "/$environmentId/$threadId",
                                  params: buildThreadRouteParams(
                                    scopeThreadRef(
                                      entry.environmentId,
                                      entry.homeThread!.association.threadId,
                                    ),
                                  ),
                                })
                              }
                              className="flex w-full cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-left text-2xs text-sidebar-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
                            >
                              <HomeIcon className="size-3 shrink-0" />
                              <span className="min-w-0 flex-1 truncate">
                                <T>Home Chat</T>
                              </span>
                              {entry.homeThread.thread?.runtime?.status === "running" ? (
                                <span
                                  className="size-1.5 shrink-0 rounded-full bg-info"
                                  aria-label={gt("Running")}
                                />
                              ) : null}
                            </button>
                          </li>
                        ) : null}
                        {entry.workerThreads.map(({ association, thread }) => (
                          <li key={association.threadId}>
                            <button
                              type="button"
                              onClick={() =>
                                void navigate({
                                  to: "/$environmentId/$threadId",
                                  params: buildThreadRouteParams(
                                    scopeThreadRef(entry.environmentId, association.threadId),
                                  ),
                                })
                              }
                              className="flex w-full cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-left text-2xs text-sidebar-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
                            >
                              <span className="min-w-0 flex-1 truncate">
                                {thread?.title.trim() ||
                                  (association.kind === "scheduled"
                                    ? gt("Scheduled run")
                                    : gt("Worker thread"))}
                              </span>
                              {thread?.runtime?.status === "running" ? (
                                <span
                                  className="size-1.5 shrink-0 rounded-full bg-info"
                                  aria-label={gt("Running")}
                                />
                              ) : null}
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </li>
                );
              })}
            </>
          )}
        </ul>
      ) : null}

      {createDialogEnvId !== null ? (
        <BotQuickCreateDialog
          key={createDialogEnvId}
          initialEnvironmentId={createDialogEnvId}
          bot={null}
          defaultProjectId={defaultProjectId}
          onUseTemplate={(envId) => setTemplateDialogEnvId(envId)}
          onCreated={openCreatedBot}
          onClose={() => setCreateDialogEnvId(null)}
        />
      ) : null}

      {createGroupDialogEnvId !== null ? (
        <BotGroupEditorDialog
          key={createGroupDialogEnvId}
          initialEnvironmentId={createGroupDialogEnvId}
          group={null}
          bots={createGroupEnvBots}
          defaultProjectId={defaultProjectId}
          onSaved={(createdGroup) => openCreatedGroup(createGroupDialogEnvId, createdGroup)}
          onClose={() => setCreateGroupDialogEnvId(null)}
        />
      ) : null}

      {templateDialogEnvId !== null ? (
        <BotTemplateDialog
          key={templateDialogEnvId}
          initialEnvironmentId={templateDialogEnvId}
          defaultProjectId={defaultProjectId}
          onCreated={openCreatedBot}
          onClose={() => setTemplateDialogEnvId(null)}
        />
      ) : null}
    </div>
  );
}

function SidebarBotGroupRow({
  entry,
  pathname,
  isExpanded,
  onToggleExpanded,
}: {
  readonly entry: SidebarBotGroupEntry;
  readonly pathname: string;
  readonly isExpanded: boolean;
  readonly onToggleExpanded: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const [removingBotId, setRemovingBotId] = useState<Bot["id"] | null>(null);
  const canRemoveMember = useAtomValue(
    serverEnvironment.botsGroupMemberRemove.permissionAtom(entry.environmentId),
  );
  const removeMemberCommand = useAtomCommand(serverEnvironment.botsGroupMemberRemove, {
    label: "bot group member remove",
    reportFailure: false,
  });

  const isActive = isBotGroupHomeRoutePathname(pathname, entry.environmentId, entry.group.id);
  const hasMembers = entry.memberBots.length > 0;

  const handleRemoveMember = async (bot: Bot) => {
    if (
      removingBotId !== null ||
      !canRemoveMember ||
      !readEnvironmentScope(entry.environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    const message = `${gt('Remove "{name}" from "{group}"?', { name: bot.name, group: entry.group.name })}\n${gt("Their active runs in this group are interrupted, items assigned to them move to you, and their group automations are paused.")}`;
    const confirmed =
      (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message);
    if (!confirmed) return;
    setRemovingBotId(bot.id);
    const result = await removeMemberCommand({
      environmentId: entry.environmentId,
      input: { groupId: entry.group.id, botId: bot.id },
    });
    setRemovingBotId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt("Could not remove member"),
          description: botActionErrorText(squashAtomCommandFailure(result)),
        }),
      );
    }
  };

  return (
    <li data-testid={`sidebar-bot-group-${entry.group.id}`}>
      <div
        className={cn(
          "flex items-center gap-1 rounded-md px-1.5 py-1 transition-colors",
          isActive
            ? "bg-sidebar-row-selected text-sidebar-foreground"
            : "text-sidebar-foreground hover:bg-sidebar-row-hover",
        )}
      >
        {hasMembers ? (
          <button
            type="button"
            aria-label={
              isExpanded
                ? gt("Collapse members for {name}", { name: entry.group.name })
                : gt("Expand members for {name}", { name: entry.group.name })
            }
            aria-expanded={isExpanded}
            onClick={onToggleExpanded}
            className="inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded text-sidebar-muted-foreground hover:text-sidebar-foreground"
          >
            {isExpanded ? (
              <ChevronDownIcon className="size-3" />
            ) : (
              <ChevronRightIcon className="size-3" />
            )}
          </button>
        ) : (
          <span className="inline-block size-4 shrink-0" aria-hidden="true" />
        )}

        <button
          type="button"
          onClick={() =>
            void navigate({
              to: "/bots/groups/$environmentId/$groupId",
              params: buildBotGroupHomeRouteParams(entry.environmentId, entry.group.id),
            })
          }
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
        >
          <BotGroupAvatar
            group={entry.group}
            members={entry.memberBots.map((member) => member.bot)}
            size="xs"
            status={entry.needsYouCount > 0 ? "needs_you" : entry.isRunning ? "running" : null}
          />
          <span className="min-w-0 flex-1 truncate text-xs font-medium">{entry.group.name}</span>
          {entry.needsYouCount > 0 ? (
            <span className="shrink-0 rounded-full bg-warning/15 px-1.5 py-0.25 text-2xs font-medium text-warning">
              {gt("{count} needs you", { count: entry.needsYouCount })}
            </span>
          ) : entry.isRunning ? (
            <span className="size-2 shrink-0 rounded-full bg-info" aria-label={gt("Running")} />
          ) : entry.group.memberBotIds.length > 0 ? (
            <span className="shrink-0 text-2xs text-sidebar-muted-foreground">
              {entry.group.memberBotIds.length}
            </span>
          ) : null}
        </button>
      </div>

      {isExpanded ? (
        <ul className="mt-0.5 space-y-0.5 pl-6">
          {entry.memberBots.map(({ bot, needsYouCount, isRunning }) => (
            <li
              key={bot.id}
              className="group/member-row flex items-center gap-1 rounded-md px-1.5 py-0.5 text-sidebar-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
            >
              <button
                type="button"
                onClick={() =>
                  void navigate({
                    to: "/bots/$environmentId/$botId",
                    params: buildBotHomeRouteParams(entry.environmentId, bot.id),
                  })
                }
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left text-2xs"
              >
                <BotAvatar
                  bot={bot}
                  size="xs"
                  status={needsYouCount > 0 ? "needs_you" : isRunning ? "running" : null}
                />
                <span className="min-w-0 flex-1 truncate">{bot.name}</span>
                <Link2Icon
                  className="size-2.5 shrink-0 text-sidebar-muted-foreground/70"
                  aria-hidden="true"
                />
              </button>
              <Menu>
                <MenuTrigger
                  render={
                    <button
                      type="button"
                      disabled={removingBotId === bot.id}
                      aria-label={gt("Actions for {name} in {group}", {
                        name: bot.name,
                        group: entry.group.name,
                      })}
                      className="inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded text-sidebar-muted-foreground opacity-0 transition-opacity hover:text-sidebar-foreground group-hover/member-row:opacity-100 focus-visible:opacity-100"
                    />
                  }
                >
                  <MoreHorizontalIcon className="size-3" />
                </MenuTrigger>
                <MenuPopup align="end">
                  <MenuItem
                    onClick={() =>
                      void navigate({
                        to: "/bots/$environmentId/$botId",
                        params: buildBotHomeRouteParams(entry.environmentId, bot.id),
                      })
                    }
                  >
                    <BotIcon />
                    <T>Open bot</T>
                  </MenuItem>
                  <MenuSeparator />
                  <MenuItem
                    disabled={!canRemoveMember || removingBotId === bot.id}
                    onClick={() => void handleRemoveMember(bot)}
                  >
                    <UserMinusIcon />
                    <T>Remove from group</T>
                  </MenuItem>
                </MenuPopup>
              </Menu>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}
