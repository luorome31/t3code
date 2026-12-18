import {
  botCoversProject,
  botItemsForBot,
  countBotItems,
  selectBotThreads,
} from "@t3tools/client-runtime/bots";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type {
  Bot,
  BotGroup,
  BotGroupItem,
  BotItem,
  BotThreadAssociation,
  EnvironmentId,
  ProjectId,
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
  MoreHorizontalIcon,
  PlusIcon,
  SettingsIcon,
  UsersIcon,
} from "lucide-react";
import { useState } from "react";

import {
  buildBotHomeRouteParams,
  isBotGroupsRoutePathname,
  isBotHomeRoutePathname,
} from "../../botRoutes";
import { updateClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { buildThreadRouteParams } from "../../threadRoutes";
import { BotAvatar } from "../bots/BotAvatar";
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
  const [createDialogEnvId, setCreateDialogEnvId] = useState<EnvironmentId | null>(null);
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
  let visibleGroupCount = 0;
  let totalNeedsYou = 0;

  for (const env of environments) {
    const envThreads = threads.filter(
      (thread) => thread.environmentId === env.environmentId && thread.archivedAt === null,
    );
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
    visibleGroupCount += visibleGroups.length;
    const visibleGroupIds = new Set(visibleGroups.map((group) => group.id));
    for (const groupItem of env.groupItems) {
      if (visibleGroupIds.has(groupItem.groupId) && groupItem.status === "needs_you") {
        totalNeedsYou += 1;
      }
    }

    for (const bot of visibleBots) {
      const botItems = botItemsForBot(env.items, bot.id);
      const counts = countBotItems(botItems);
      totalNeedsYou += counts.needsYou;
      const grouped = selectBotThreads(bot.id, env.associations, envThreads);
      const allAssociatedThreads = [...grouped.home, ...grouped.workers];
      const isRunning = allAssociatedThreads.some(
        (entry) => entry.thread?.runtime?.status === "running",
      );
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

  const groupsActive = isBotGroupsRoutePathname(pathname);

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
          {botEntries.length > 0 ? (
            <span className="text-sidebar-muted-foreground/70">{botEntries.length}</span>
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
                  <MenuItem onClick={() => setTemplateDialogEnvId(defaultEnvironmentId)}>
                    <LayoutTemplateIcon />
                    <T>Create from template…</T>
                  </MenuItem>
                </>
              ) : null}
              <MenuItem onClick={() => void navigate({ to: "/bots/groups" })}>
                <UsersIcon />
                {visibleGroupCount > 0
                  ? gt("Bot groups ({count})", { count: visibleGroupCount })
                  : gt("Bot groups")}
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
          {botEntries.length === 0 ? (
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
            botEntries.map((entry) => {
              const botKey = `${entry.environmentId}:${entry.bot.id}`;
              const isActive = isBotHomeRoutePathname(pathname, entry.environmentId, entry.bot.id);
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
                      <BotAvatar bot={entry.bot} size="xs" />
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
            })
          )}

          {visibleGroupCount > 0 ? (
            <li>
              <button
                type="button"
                onClick={() => void navigate({ to: "/bots/groups" })}
                className={cn(
                  "flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-left text-2xs transition-colors",
                  groupsActive
                    ? "bg-sidebar-row-selected font-medium text-sidebar-foreground"
                    : "text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
                )}
              >
                <UsersIcon className="size-3.5 shrink-0" />
                <span className="truncate">
                  {gt("Bot groups · {count}", { count: visibleGroupCount })}
                </span>
              </button>
            </li>
          ) : null}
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
