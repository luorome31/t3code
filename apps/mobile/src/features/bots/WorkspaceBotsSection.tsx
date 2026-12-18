import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { BotId, EnvironmentId, ScopedProjectRef, ThreadId } from "@t3tools/contracts";
import { useNavigation } from "@react-navigation/native";
import { AsyncResult, Atom } from "effect/reactivity";
import { T, useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { serverEnvironment } from "../../state/server";
import { useWorkspaceEnvironments } from "../../state/workspace";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { BotAvatarBadge, BotGroupAvatarBadge } from "./BotAvatarBadge";
import {
  buildWorkspaceBotEnvironmentSections,
  type WorkspaceBotEnvironmentSection,
  type WorkspaceBotEnvironmentSnapshot,
  type WorkspaceBotGroupRowModel,
  type WorkspaceBotRowModel,
} from "./workspaceBots.logic";

const workspaceBotSnapshotsAtom = Atom.family((key: string) =>
  Atom.make((get): ReadonlyArray<Omit<WorkspaceBotEnvironmentSnapshot, "environmentLabel">> =>
    key === ""
      ? []
      : (key.split("\n") as EnvironmentId[]).map((environmentId) => {
          const config = get(serverEnvironment.configValueAtom(environmentId));
          const botsEnabled = config?.settings.botsEnabled === true;
          if (!botsEnabled) {
            return {
              environmentId,
              botsEnabled: false,
              bots: [],
              associations: [],
              items: [],
              runs: [],
              groups: [],
            };
          }
          const botsResult = get(serverEnvironment.botsLive({ environmentId, input: {} }));
          const itemsResult = get(serverEnvironment.botItemsLive({ environmentId, input: {} }));
          const runsResult = get(
            serverEnvironment.botRunsLive({ environmentId, input: { limit: 100 } }),
          );
          const groupsResult = get(
            serverEnvironment.botsGroupsSubscribe({ environmentId, input: {} }),
          );
          return {
            environmentId,
            botsEnabled: true,
            bots: AsyncResult.isSuccess(botsResult) ? botsResult.value.bots : [],
            associations: AsyncResult.isSuccess(botsResult) ? botsResult.value.threads : [],
            items: AsyncResult.isSuccess(itemsResult) ? itemsResult.value.items : [],
            runs: AsyncResult.isSuccess(runsResult) ? runsResult.value.runs : [],
            groups: AsyncResult.isSuccess(groupsResult) ? groupsResult.value.groups : [],
          };
        }),
  ).pipe(Atom.withLabel(`mobile:workspace-bot-snapshots:${key}`)),
);

export function useWorkspaceBotSections(input: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly projectRefs: ReadonlyArray<ScopedProjectRef> | null;
}): {
  readonly sections: ReadonlyArray<WorkspaceBotEnvironmentSection>;
  readonly enabledEnvironmentIds: ReadonlyArray<EnvironmentId>;
} {
  const environments = useWorkspaceEnvironments();
  const connectedEnvironments = environments.filter(
    (environment) => environment.connectionState === "connected",
  );
  const envKey = connectedEnvironments
    .map((environment) => environment.environmentId)
    .sort()
    .join("\n");
  const rawSnapshots = useAtomValue(workspaceBotSnapshotsAtom(envKey));
  const labelById = new Map(
    connectedEnvironments.map((environment) => [
      environment.environmentId,
      environment.environmentLabel,
    ]),
  );
  const snapshots: WorkspaceBotEnvironmentSnapshot[] = rawSnapshots.map((snapshot) => ({
    ...snapshot,
    environmentLabel: labelById.get(snapshot.environmentId) ?? String(snapshot.environmentId),
  }));
  const sections = buildWorkspaceBotEnvironmentSections({
    snapshots,
    threads: input.threads,
    selectedEnvironmentId: input.selectedEnvironmentId,
    projectRefs: input.projectRefs,
  });
  return {
    sections,
    enabledEnvironmentIds: sections.map((section) => section.environmentId),
  };
}

export function WorkspaceBotsSection(props: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly projectRefs: ReadonlyArray<ScopedProjectRef> | null;
  readonly pane?: "screen" | "sidebar";
  readonly hidden?: boolean;
  readonly inboxOnly?: boolean;
  readonly onHideFromSidebar?: (() => void) | undefined;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const selectDetail = useSelectWorkspaceDetail();
  const [collapsed, setCollapsed] = useState(false);
  const [expandedWorkers, setExpandedWorkers] = useState<ReadonlySet<string>>(() => new Set());
  const { sections, enabledEnvironmentIds } = useWorkspaceBotSections({
    threads: props.threads,
    selectedEnvironmentId: props.selectedEnvironmentId,
    projectRefs: props.projectRefs,
  });

  if (props.hidden || sections.length === 0) return null;

  const totalBots = sections.reduce((sum, section) => sum + section.bots.length, 0);
  const totalGroups = sections.reduce((sum, section) => sum + section.groups.length, 0);
  const totalNeedsYou = sections.reduce((sum, section) => sum + section.totalNeedsYou, 0);
  const showEnvironmentHeaders = sections.length > 1;
  const primaryEnvironmentId = enabledEnvironmentIds[0]!;
  const sidebar = props.pane === "sidebar";

  const openBotHome = (environmentId: EnvironmentId, botId: BotId, itemId?: string) => {
    selectDetail({
      name: "BotHome",
      params: {
        environmentId: String(environmentId),
        botId: String(botId),
        ...(itemId ? { itemId } : {}),
      },
    });
  };

  const openThread = (environmentId: EnvironmentId, threadId: ThreadId) => {
    selectDetail({
      name: "Thread",
      params: { environmentId: String(environmentId), threadId: String(threadId) },
    });
  };

  const toggleWorkers = (key: string) => {
    setExpandedWorkers((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  if (props.inboxOnly) {
    const inboxSections = sections.filter((section) => section.inboxNeedsYou.length > 0);
    if (inboxSections.length === 0) return null;
    return (
      <View className={cn("mb-2 gap-2", sidebar ? "px-2 pt-1" : "px-4 pt-1")}>
        {inboxSections.map((section) => (
          <View
            key={section.environmentId}
            className="overflow-hidden rounded-2xl border border-border-subtle bg-grouped-card"
          >
            {showEnvironmentHeaders ? (
              <View className="flex-row items-center justify-between border-b border-border-subtle bg-subtle/40 px-3 py-1.5">
                <Text className="text-2xs font-t3-semibold text-foreground-muted" numberOfLines={1}>
                  {section.environmentLabel}
                </Text>
              </View>
            ) : null}
            <View className="bg-warning/5 px-3 py-2">
              <Text className="mb-1 text-2xs font-t3-semibold text-warning-foreground">
                <T>Needs your attention</T>
              </Text>
              <View className="gap-1.5">
                {section.inboxNeedsYou.slice(0, 4).map((entry) => (
                  <Pressable
                    key={entry.dedupeKey}
                    accessibilityRole="button"
                    onPress={() => {
                      if (entry.scope === "personal") {
                        openBotHome(section.environmentId, entry.item.botId, entry.item.id);
                      } else {
                        navigation.navigate("SettingsBotGroupWorkspace", {
                          environmentId: section.environmentId,
                          groupId: entry.item.groupId,
                          itemId: entry.item.id,
                        });
                      }
                    }}
                    className="flex-row items-center justify-between gap-2 rounded-lg bg-grouped-card px-2.5 py-1.5 active:opacity-70"
                  >
                    <View className="min-w-0 flex-1">
                      <Text className="text-xs font-t3-medium text-foreground" numberOfLines={1}>
                        {entry.item.title}
                      </Text>
                      <Text className="text-2xs text-foreground-muted" numberOfLines={1}>
                        {entry.scope === "personal"
                          ? (entry.bot?.name ?? gt("Bot"))
                          : (entry.group?.name ?? gt("Bot group"))}
                        {entry.isStale ? ` · ${gt("Stale request")}` : ""}
                      </Text>
                    </View>
                    <SymbolView
                      name="chevron.right"
                      size={10}
                      tintColorClassName="accent-foreground-muted"
                      type="monochrome"
                    />
                  </Pressable>
                ))}
              </View>
            </View>
          </View>
        ))}
      </View>
    );
  }

  return (
    <View className={cn("mb-2", sidebar ? "px-2 pt-1" : "px-4 pt-1")}>
      <View className="flex-row items-center justify-between gap-2 pb-1.5">
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: !collapsed }}
          onPress={() => setCollapsed((value) => !value)}
          className="flex-row items-center gap-1.5 py-1 active:opacity-70"
        >
          <SymbolView
            name="robot"
            size={13}
            tintColorClassName="accent-foreground-muted"
            type="monochrome"
          />
          <Text className="text-xs font-t3-semibold text-foreground-secondary">
            <T>Bots</T>
          </Text>
          <View className="rounded-full bg-subtle px-1.5 py-0.5">
            <Text className="text-2xs font-t3-medium tabular-nums text-foreground-muted">
              {totalBots}
            </Text>
          </View>
          {totalNeedsYou > 0 ? (
            <View className="rounded-full bg-warning/20 px-1.5 py-0.5">
              <Text className="text-2xs font-t3-semibold tabular-nums text-warning-foreground">
                {gt("{count} needs you", { count: totalNeedsYou })}
              </Text>
            </View>
          ) : null}
          <SymbolView
            name={collapsed ? "chevron.right" : "chevron.down"}
            size={10}
            tintColorClassName="accent-foreground-muted"
            type="monochrome"
          />
        </Pressable>

        <View className="flex-row items-center gap-1.5">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Bot groups")}
            onPress={() => navigation.navigate("SettingsBotGroups")}
            className="flex-row items-center gap-1 rounded-full bg-subtle px-2.5 py-1 active:opacity-70"
          >
            <SymbolView
              name="person.2"
              size={11}
              tintColorClassName="accent-foreground-muted"
              type="monochrome"
            />
            <Text className="text-xs font-t3-medium text-foreground-secondary">
              {totalGroups > 0 ? gt("Groups · {count}", { count: totalGroups }) : gt("Groups")}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("New bot")}
            onPress={() =>
              navigation.navigate("BotEditor", {
                environmentId: String(primaryEnvironmentId),
              })
            }
            className="h-6 w-6 items-center justify-center rounded-full bg-subtle active:opacity-70"
          >
            <SymbolView
              name="plus"
              size={12}
              tintColorClassName="accent-foreground"
              type="monochrome"
            />
          </Pressable>
          {props.onHideFromSidebar ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Hide from sidebar")}
              onPress={props.onHideFromSidebar}
              className="h-6 w-6 items-center justify-center rounded-full bg-subtle active:opacity-70"
            >
              <SymbolView
                name="eye.slash"
                size={11}
                tintColorClassName="accent-foreground-muted"
                type="monochrome"
              />
            </Pressable>
          ) : null}
        </View>
      </View>

      {!collapsed ? (
        <View className="gap-2">
          {sections.map((section) => (
            <View
              key={section.environmentId}
              className="overflow-hidden rounded-2xl border border-border-subtle bg-grouped-card"
            >
              {showEnvironmentHeaders ? (
                <View className="flex-row items-center justify-between border-b border-border-subtle bg-subtle/40 px-3 py-1.5">
                  <Text
                    className="text-2xs font-t3-semibold text-foreground-muted"
                    numberOfLines={1}
                  >
                    {section.environmentLabel}
                  </Text>
                  <Text className="text-2xs text-foreground-muted">
                    {gt("{count, plural, one {{count} bot} other {{count} bots}}", {
                      count: section.bots.length,
                    })}
                  </Text>
                </View>
              ) : null}

              {section.bots.length === 0 ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() =>
                    navigation.navigate("BotEditor", {
                      environmentId: String(section.environmentId),
                    })
                  }
                  className="flex-row items-center justify-between px-3 py-2.5 active:opacity-70"
                >
                  <Text className="text-sm text-foreground-muted">
                    <T>No bots yet. Create one to get started.</T>
                  </Text>
                  <Text className="text-xs font-t3-semibold text-primary">
                    <T>Create</T>
                  </Text>
                </Pressable>
              ) : (
                section.bots.map((row, index) => (
                  <WorkspaceBotRow
                    key={`${row.environmentId}:${row.bot.id}`}
                    row={row}
                    showTopDivider={index > 0}
                    workersExpanded={expandedWorkers.has(`${row.environmentId}:${row.bot.id}`)}
                    onToggleWorkers={() => toggleWorkers(`${row.environmentId}:${row.bot.id}`)}
                    onOpenHome={() => openBotHome(row.environmentId, row.bot.id)}
                    onOpenThread={(threadId) => openThread(row.environmentId, threadId)}
                  />
                ))
              )}

              {section.inboxNeedsYou.length > 0 ? (
                <View className="border-t border-border-subtle bg-warning/5 px-3 py-2">
                  <Text className="mb-1 text-2xs font-t3-semibold text-warning-foreground">
                    <T>Needs your attention</T>
                  </Text>
                  <View className="gap-1.5">
                    {section.inboxNeedsYou.slice(0, 4).map((entry) => (
                      <Pressable
                        key={entry.dedupeKey}
                        accessibilityRole="button"
                        onPress={() => {
                          if (entry.scope === "personal") {
                            openBotHome(section.environmentId, entry.item.botId, entry.item.id);
                          } else {
                            navigation.navigate("SettingsBotGroupWorkspace", {
                              environmentId: section.environmentId,
                              groupId: entry.item.groupId,
                              itemId: entry.item.id,
                            });
                          }
                        }}
                        className="flex-row items-center justify-between gap-2 rounded-lg bg-grouped-card px-2.5 py-1.5 active:opacity-70"
                      >
                        <View className="min-w-0 flex-1">
                          <Text
                            className="text-xs font-t3-medium text-foreground"
                            numberOfLines={1}
                          >
                            {entry.item.title}
                          </Text>
                          <Text className="text-2xs text-foreground-muted" numberOfLines={1}>
                            {entry.scope === "personal"
                              ? (entry.bot?.name ?? gt("Bot"))
                              : (entry.group?.name ?? gt("Bot group"))}
                            {entry.isStale ? ` · ${gt("Stale request")}` : ""}
                          </Text>
                        </View>
                        <SymbolView
                          name="chevron.right"
                          size={10}
                          tintColorClassName="accent-foreground-muted"
                          type="monochrome"
                        />
                      </Pressable>
                    ))}
                  </View>
                </View>
              ) : null}

              {section.groups.length > 0 ? (
                <View className="border-t border-border-subtle">
                  {section.groups.map((groupRow, index) => (
                    <WorkspaceBotGroupRow
                      key={`${groupRow.environmentId}:${groupRow.group.id}`}
                      row={groupRow}
                      showTopDivider={index > 0}
                      onOpenGroup={() =>
                        navigation.navigate("SettingsBotGroupWorkspace", {
                          environmentId: groupRow.environmentId,
                          groupId: groupRow.group.id,
                        })
                      }
                    />
                  ))}
                </View>
              ) : null}
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function WorkspaceBotRow(props: {
  readonly row: WorkspaceBotRowModel;
  readonly showTopDivider: boolean;
  readonly workersExpanded: boolean;
  readonly onToggleWorkers: () => void;
  readonly onOpenHome: () => void;
  readonly onOpenThread: (threadId: ThreadId) => void;
}) {
  const gt = useGT();
  const { row } = props;
  const activeCount = row.itemCounts.inProgress + row.activeRunCount;
  const extraProjectCount = (row.bot.managedProjectIds ?? []).filter(
    (projectId) => projectId !== row.bot.homeProjectId,
  ).length;
  const subtitleParts = [
    row.slug ? `@${row.slug}` : null,
    row.itemCounts.waiting > 0 ? gt("{count} waiting", { count: row.itemCounts.waiting }) : null,
    activeCount > 0 ? gt("{count} working", { count: activeCount }) : null,
    row.itemCounts.open > 0 && row.itemCounts.needsYou === 0 && activeCount === 0
      ? gt("{count} open", { count: row.itemCounts.open })
      : null,
  ].filter(Boolean);

  return (
    <View className={props.showTopDivider ? "border-t border-border-subtle" : undefined}>
      <View className="flex-row items-center gap-2.5 px-3 py-2.5">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={row.bot.name}
          onPress={props.onOpenHome}
          className="min-w-0 flex-1 flex-row items-center gap-2.5 active:opacity-70"
        >
          <BotAvatarBadge
            bot={row.bot}
            avatar={row.avatar}
            size="md"
            status={row.itemCounts.needsYou > 0 ? "needs_you" : activeCount > 0 ? "running" : null}
          />
          <View className="min-w-0 flex-1">
            <View className="flex-row items-center gap-1.5">
              <Text className="shrink text-sm font-t3-semibold text-foreground" numberOfLines={1}>
                {row.bot.name}
              </Text>
              {row.bot.allProjects === true ? (
                <View className="rounded-full bg-subtle px-1.5 py-0.5">
                  <Text className="text-2xs font-t3-medium text-foreground-muted">
                    <T>All projects</T>
                  </Text>
                </View>
              ) : extraProjectCount > 0 ? (
                <View className="rounded-full bg-subtle px-1.5 py-0.5">
                  <Text className="text-2xs font-t3-medium text-foreground-muted">
                    {gt("+{count} projects", { count: extraProjectCount })}
                  </Text>
                </View>
              ) : null}
              {row.itemCounts.needsYou > 0 ? (
                <View className="rounded-full bg-warning/20 px-1.5 py-0.5">
                  <Text className="text-2xs font-t3-semibold tabular-nums text-warning-foreground">
                    {row.itemCounts.needsYou}
                  </Text>
                </View>
              ) : null}
            </View>
            {subtitleParts.length > 0 ? (
              <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                {subtitleParts.join(" · ")}
              </Text>
            ) : row.bot.purpose.trim().length > 0 ? (
              <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                {row.bot.purpose.trim()}
              </Text>
            ) : null}
          </View>
        </Pressable>

        {row.workerCount > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: props.workersExpanded }}
            accessibilityLabel={gt(
              "{count, plural, one {{count} worker} other {{count} workers}}",
              {
                count: row.workerCount,
              },
            )}
            onPress={props.onToggleWorkers}
            className="flex-row items-center gap-1 rounded-full bg-subtle px-2 py-1 active:opacity-70"
          >
            <Text className="text-2xs font-t3-medium tabular-nums text-foreground-muted">
              {gt("{count}w", { count: row.workerCount })}
            </Text>
            <SymbolView
              name={props.workersExpanded ? "chevron.down" : "chevron.right"}
              size={9}
              tintColorClassName="accent-foreground-muted"
              type="monochrome"
            />
          </Pressable>
        ) : null}
      </View>

      {props.workersExpanded && row.workers.length > 0 ? (
        <View className="border-t border-border-subtle/60 bg-subtle/30 py-1 pl-11 pr-3">
          {row.workers.map(({ association, thread }) => (
            <Pressable
              key={association.threadId}
              accessibilityRole="button"
              onPress={() => props.onOpenThread(association.threadId)}
              className="flex-row items-center justify-between gap-2 py-1.5 active:opacity-70"
            >
              <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
                <SymbolView
                  name={association.kind === "scheduled" ? "clock" : "text.bubble"}
                  size={12}
                  tintColorClassName="accent-foreground-muted"
                  type="monochrome"
                />
                <Text
                  className="min-w-0 flex-1 text-xs text-foreground-secondary"
                  numberOfLines={1}
                >
                  {thread?.title.trim() || gt("Untitled thread")}
                </Text>
              </View>
              {association.kind === "scheduled" ? (
                <Text className="text-2xs text-foreground-muted">
                  <T>Scheduled</T>
                </Text>
              ) : null}
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function WorkspaceBotGroupRow(props: {
  readonly row: WorkspaceBotGroupRowModel;
  readonly showTopDivider: boolean;
  readonly onOpenGroup: () => void;
}) {
  const gt = useGT();
  const { row } = props;
  const memberPreviewNames = row.members
    .slice(0, 3)
    .map((member) => member.name)
    .join(", ");
  const subtitle =
    row.members.length === 0
      ? gt("No members yet")
      : row.members.length > 3
        ? gt("{names} +{extra}", {
            names: memberPreviewNames,
            extra: row.members.length - 3,
          })
        : memberPreviewNames;

  return (
    <View className={props.showTopDivider ? "border-t border-border-subtle" : undefined}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={row.group.name}
        onPress={props.onOpenGroup}
        className="flex-row items-center gap-2.5 px-3 py-2.5 active:opacity-70"
      >
        <BotGroupAvatarBadge
          group={row.group}
          members={row.members}
          size="md"
          status={row.needsYouCount > 0 ? "needs_you" : null}
        />
        <View className="min-w-0 flex-1">
          <View className="flex-row items-center gap-1.5">
            <Text className="shrink text-sm font-t3-semibold text-foreground" numberOfLines={1}>
              {row.group.name}
            </Text>
            <View className="rounded-full bg-subtle px-1.5 py-0.5">
              <Text className="text-2xs font-t3-medium text-foreground-muted">
                <T>Group</T>
              </Text>
            </View>
            {row.needsYouCount > 0 ? (
              <View className="rounded-full bg-warning/20 px-1.5 py-0.5">
                <Text className="text-2xs font-t3-semibold tabular-nums text-warning-foreground">
                  {row.needsYouCount}
                </Text>
              </View>
            ) : null}
          </View>
          <Text className="text-xs text-foreground-muted" numberOfLines={1}>
            {subtitle}
          </Text>
        </View>
        <SymbolView
          name="chevron.right"
          size={11}
          tintColorClassName="accent-foreground-muted"
          type="monochrome"
        />
      </Pressable>
    </View>
  );
}
