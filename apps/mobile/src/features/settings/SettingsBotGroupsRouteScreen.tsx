import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  BOT_GROUP_MAX_MEMBERS,
  BOT_GROUP_NAME_MAX_CHARS,
  type Bot,
  type BotFollowUpPolicy,
  type BotGroup,
  type BotGroupId,
  type EnvironmentId,
  type ProjectId,
} from "@t3tools/contracts";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { T, useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { Notice } from "../../components/ui/Notice";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { uuidv4 } from "../../lib/uuid";
import { useProjects } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { readEnvironmentScope } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { BotGroupAvatarBadge } from "../bots/BotAvatarBadge";
import { BotAvatarPickerSection } from "../bots/BotAvatarPickerSection";
import { readBotAvatar, readBotSlug } from "../bots/botPresentation";
import type { BotGroupRoutes } from "./botGroupRoutes";
import {
  GROUP_FOLLOW_UP_POLICY_DESCRIPTIONS,
  GROUP_FOLLOW_UP_POLICY_LABELS,
} from "./botGroupLabels";
import {
  botGroupDraftIssues,
  botGroupDraftToUpsertInput,
  botGroupFollowUpPolicyOptions,
  botGroupToDraft,
  emptyBotGroupDraft,
  type BotGroupDraftIssue,
  type BotGroupDraftState,
  type BotGroupFollowUpChoice,
} from "./botGroups.logic";
import { botProjectIdsForGroup, filterBotsByProject } from "./botsSettings.logic";
import { SettingsChoiceChip } from "./components/SettingsChoiceChip";
import { useSettingsEnvironmentMenu } from "./components/SettingsEnvironmentFilterHeader";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { useSettingsEnvironmentFilter, type SettingsTarget } from "./settings-environment-filter";
import { settingsTargetsForProject } from "./settings-environment-filter.logic";

function groupIssueMessage(issue: BotGroupDraftIssue, gt: ReturnType<typeof useGT>): string {
  switch (issue) {
    case "name_required":
      return gt("Add a group name.");
    case "name_too_long":
      return gt("Use at most {max} characters for the group name.", {
        max: BOT_GROUP_NAME_MAX_CHARS,
      });
    case "project_required":
      return gt("Pick a home project.");
    case "too_many_members":
      return gt("A group can have at most {max} members.", { max: BOT_GROUP_MAX_MEMBERS });
    case "duplicate_members":
      return gt("Each bot can only be added once.");
    case "unknown_member":
      return gt("A selected member is no longer available. Remove it and save again.");
    case "duplicate_member_names":
      return gt(
        "Member names must be unique within a group. Rename one of the selected bots first.",
      );
    case "follow_up_required":
      return gt("Pick Queue or Steer. A stored group policy cannot be cleared.");
  }
}

export function SettingsBotGroupsRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<BotGroupRoutes>>();
  const environmentMenu = useSettingsEnvironmentMenu();
  const { availableTargets, selectedTargets, selectedProjectKey, projectGroups } =
    useSettingsEnvironmentFilter();
  const selectedGroup = projectGroups.find((group) => group.key === selectedProjectKey);
  const visibleEnvironments = settingsTargetsForProject(
    selectedTargets,
    selectedProjectKey === null ? null : selectedGroup,
  );
  const projectFilter = selectedProjectKey === null ? null : selectedGroup;

  return (
    <SettingsScreen title={gt("Bot groups")} menus={[environmentMenu]}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-5 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {visibleEnvironments.length > 0 ? (
          visibleEnvironments.map((environment) => (
            <EnvironmentGroups
              key={environment.environmentId}
              environment={environment}
              projectIds={botProjectIdsForGroup(projectFilter, environment.environmentId)}
              onOpen={(groupId) =>
                navigation.navigate("SettingsBotGroupWorkspace", {
                  environmentId: environment.environmentId,
                  groupId,
                })
              }
              onEdit={(groupId) =>
                navigation.navigate("SettingsBotGroupEdit", {
                  environmentId: environment.environmentId,
                  groupId,
                })
              }
              onNew={() =>
                navigation.navigate("SettingsBotGroupEdit", {
                  environmentId: environment.environmentId,
                })
              }
            />
          ))
        ) : (
          <Text className="px-2 text-base text-foreground-muted">
            {availableTargets.length === 0
              ? gt("Connect an environment to view bot groups.")
              : gt("No environments match these filters. Change the filter above.")}
          </Text>
        )}
      </ScrollView>
    </SettingsScreen>
  );
}

function EnvironmentGroups({
  environment,
  projectIds,
  onOpen,
  onEdit,
  onNew,
}: {
  readonly environment: SettingsTarget;
  readonly projectIds: readonly ProjectId[] | null;
  readonly onOpen: (groupId: BotGroupId) => void;
  readonly onEdit: (groupId: BotGroupId) => void;
  readonly onNew: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const environmentId = environment.environmentId;
  const canUpsert = useAtomValue(serverEnvironment.botsGroupUpsert.permissionAtom(environmentId));
  const canDelete = useAtomValue(serverEnvironment.botsGroupDelete.permissionAtom(environmentId));
  const groupsQuery = useEnvironmentQuery(
    serverEnvironment.botsGroupsSubscribe({ environmentId, input: {} }),
  );
  const botsQuery = useEnvironmentQuery(serverEnvironment.botsLive({ environmentId, input: {} }));
  const deleteGroup = useAtomCommand(serverEnvironment.botsGroupDelete, {
    label: "bot group delete",
    reportFailure: false,
  });
  const projects = useProjects();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const groups = groupsQuery.data ? filterBotsByProject(groupsQuery.data.groups, projectIds) : null;
  const bots = botsQuery.data?.bots ?? [];
  const memberNames = (group: BotGroup) =>
    group.memberBotIds.map((id) => bots.find((bot) => bot.id === id)?.name ?? id);
  const projectName = (projectId: string) =>
    projects.find((project) => project.environmentId === environmentId && project.id === projectId)
      ?.title ?? gt("Unknown project");
  const describe = (cause: unknown) =>
    cause instanceof Error ? (errorDisplayMessage(cause, m) ?? cause.message) : String(cause);

  const remove = async (group: BotGroup) => {
    if (
      busyId !== null ||
      !canDelete ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    setBusyId(group.id);
    setError(null);
    const result = await deleteGroup({ environmentId, input: { groupId: group.id } });
    setBusyId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      setError(describe(squashAtomCommandFailure(result)));
    }
  };

  const confirmDelete = (group: BotGroup) => {
    if (busyId !== null || !canDelete) return;
    Dialog.confirm({
      title: gt('Delete "{name}"?', { name: group.name }),
      message: gt(
        "Its member bots are removed, active runs are interrupted, its rooms, messages, shared items, and handoffs are deleted, and its group automations are deleted.",
      ),
      confirmText: gt("Delete"),
      destructive: true,
      onConfirm: () => void remove(group),
    });
  };

  return (
    <>
      <SettingsSection
        title={environment.label}
        footer={
          groups !== null && groups.length === 0
            ? gt("Create a group to coordinate bots in one shared room.")
            : undefined
        }
      >
        <View className="px-4 py-3">
          <Button
            size="compact"
            label={gt("New group")}
            icon="plus"
            disabled={!canUpsert}
            onPress={onNew}
          />
        </View>
        {groupsQuery.error ? (
          <Text className="border-t border-border-subtle p-4 text-base text-danger-foreground">
            {groupsQuery.error}
          </Text>
        ) : groups === null ? (
          <Text className="border-t border-border-subtle p-4 text-base text-foreground-muted">
            <T>Loading bot groups…</T>
          </Text>
        ) : groups.length === 0 ? (
          <Text className="border-t border-border-subtle p-4 text-base text-foreground-muted">
            <T>No bot groups</T>
          </Text>
        ) : (
          groups.map((group) => {
            const names = memberNames(group);
            const memberPreviews = group.memberBotIds.map((id) => {
              const bot = bots.find((entry) => entry.id === id);
              return {
                id,
                name: bot?.name ?? id,
                slug: bot ? readBotSlug(bot) : null,
                avatar: bot ? readBotAvatar(bot) : null,
              };
            });
            const settingsSummary = [
              gt("Home: {project}", { project: projectName(group.homeProjectId) }),
              gt("{count} members", { count: group.memberBotIds.length }),
              group.settings.followUpPolicy != null
                ? gt("Follow-up: {policy}", {
                    policy: m(GROUP_FOLLOW_UP_POLICY_LABELS[group.settings.followUpPolicy]),
                  })
                : null,
              group.settings.mentionOnly ? gt("Mention only") : null,
              group.settings.quietByDefault ? gt("Quiet by default") : null,
            ]
              .filter((part): part is string => part !== null)
              .join(" · ");
            return (
              <View key={group.id} className="gap-3 border-t border-border-subtle px-4 py-3">
                <View className="flex-row items-start gap-3">
                  <BotGroupAvatarBadge group={group} members={memberPreviews} size="md" />
                  <View className="min-w-0 flex-1 gap-1">
                    <Text className="text-base font-t3-medium text-foreground">{group.name}</Text>
                    <Text className="text-sm text-foreground-muted">
                      {gt("Members: {members}", {
                        members: names.length > 0 ? names.join(", ") : gt("No member bots"),
                      })}
                    </Text>
                    <Text className="text-sm text-foreground-muted">{settingsSummary}</Text>
                  </View>
                </View>
                <View className="flex-row flex-wrap gap-2">
                  <Button
                    size="compact"
                    label={gt("Open")}
                    accessibilityLabel={gt("Open {name}", { name: group.name })}
                    onPress={() => onOpen(group.id)}
                  />
                  <Button
                    size="compact"
                    label={gt("Edit")}
                    accessibilityLabel={gt("Edit {name}", { name: group.name })}
                    disabled={!canUpsert}
                    onPress={() => onEdit(group.id)}
                  />
                  <Button
                    size="compact"
                    tone="danger"
                    label={gt("Delete")}
                    accessibilityLabel={gt("Delete {name}", { name: group.name })}
                    disabled={!canDelete || busyId !== null}
                    loading={busyId === group.id}
                    onPress={() => confirmDelete(group)}
                  />
                </View>
              </View>
            );
          })
        )}
      </SettingsSection>
      {error ? <Notice tone="danger" message={error} /> : null}
    </>
  );
}

export function SettingsBotGroupEditRouteScreen({
  route,
}: StaticScreenProps<{
  readonly environmentId: EnvironmentId;
  readonly groupId?: BotGroupId;
}>) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { environmentId, groupId } = route.params;
  const { availableTargets, selectedProjectKey, projectGroups } = useSettingsEnvironmentFilter();
  const target = availableTargets.find((entry) => entry.environmentId === environmentId);
  const projectGroup =
    selectedProjectKey === null
      ? null
      : (projectGroups.find((group) => group.key === selectedProjectKey) ?? null);
  const projects = useProjects();
  const botsQuery = useEnvironmentQuery(
    target ? serverEnvironment.botsLive({ environmentId, input: {} }) : null,
  );
  const groupQuery = useEnvironmentQuery(
    groupId ? serverEnvironment.botsGroupGet({ environmentId, input: { groupId } }) : null,
  );

  const projectIds = botProjectIdsForGroup(projectGroup, environmentId);
  const group = groupQuery.data?.group ?? null;
  const visibleProjects = projects
    .filter(
      (project) =>
        project.environmentId === environmentId &&
        (projectIds === null || projectIds.includes(project.id)) &&
        (project.archivedAt == null || project.id === group?.homeProjectId),
    )
    .sort((left, right) => Number(right.pinnedAt != null) - Number(left.pinnedAt != null));

  return (
    <SettingsScreen title={groupId ? gt("Edit group") : gt("New group")}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-5 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {!target ? (
          <Text className="px-2 text-base text-foreground-muted">
            <T>This environment is disconnected. Reconnect to view this bot group.</T>
          </Text>
        ) : groupQuery.error ? (
          <Text className="px-2 text-base text-danger-foreground">{groupQuery.error}</Text>
        ) : botsQuery.error ? (
          <Text className="px-2 text-base text-danger-foreground">{botsQuery.error}</Text>
        ) : (groupId !== undefined && groupQuery.data === null) || botsQuery.data === null ? (
          <Text className="px-2 text-base text-foreground-muted">
            <T>Loading group…</T>
          </Text>
        ) : (
          <BotGroupEditor
            key={groupId ?? "new"}
            environmentId={environmentId}
            group={groupId ? group : null}
            bots={botsQuery.data?.bots ?? []}
            projects={visibleProjects}
          />
        )}
      </ScrollView>
    </SettingsScreen>
  );
}

function BotGroupEditor({
  environmentId,
  group,
  bots,
  projects,
}: {
  readonly environmentId: EnvironmentId;
  readonly group: BotGroup | null;
  readonly bots: ReadonlyArray<Bot>;
  readonly projects: ReadonlyArray<{
    readonly id: ProjectId;
    readonly title: string;
  }>;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation<NativeStackNavigationProp<BotGroupRoutes>>();
  const canManage = useAtomValue(serverEnvironment.botsGroupUpsert.permissionAtom(environmentId));
  const upsertGroup = useAtomCommand(serverEnvironment.botsGroupUpsert, {
    label: "bot group upsert",
    reportFailure: false,
  });
  const [draft, setDraft] = useState<BotGroupDraftState>(() =>
    group ? botGroupToDraft(group) : emptyBotGroupDraft(projects[0]?.id ?? ""),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const createRequestId = useRef<string | null>(null);
  const issues = botGroupDraftIssues(draft, bots);
  const liveIssues = issues.filter(
    (issue) => issue !== "name_required" && issue !== "project_required",
  );
  const followUpOptions = botGroupFollowUpPolicyOptions(draft);
  const disabled = !canManage || saving;
  const describe = (cause: unknown) =>
    cause instanceof Error ? (errorDisplayMessage(cause, m) ?? cause.message) : String(cause);

  const updateDraft = (patch: Partial<BotGroupDraftState>) => {
    createRequestId.current = null;
    setError(null);
    setDraft((current) => ({ ...current, ...patch }));
  };

  const performSave = async (nextDraft: BotGroupDraftState) => {
    if (createRequestId.current === null) createRequestId.current = uuidv4();
    const input = botGroupDraftToUpsertInput(
      nextDraft,
      draft.editingId === null ? createRequestId.current : undefined,
    );
    if (input === null) {
      setError(gt("Add a group name and home project."));
      return;
    }
    setError(null);
    setSaving(true);
    const result = await upsertGroup({ environmentId, input });
    setSaving(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(describe(squashAtomCommandFailure(result)));
      }
      return;
    }
    navigation.goBack();
  };

  const save = () => {
    if (
      saving ||
      !canManage ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    const nextIssues = botGroupDraftIssues(draft, bots);
    if (nextIssues.length > 0) {
      setError(groupIssueMessage(nextIssues[0]!, gt));
      return;
    }
    if (!projects.some((project) => project.id === draft.homeProjectId)) {
      setError(gt("Pick a home project."));
      return;
    }
    if (group !== null) {
      const removed = group.memberBotIds.filter((botId) => !draft.memberBotIds.includes(botId));
      if (removed.length > 0) {
        const names = removed
          .map((botId) => bots.find((bot) => bot.id === botId)?.name ?? botId)
          .join(", ");
        Dialog.confirm({
          title: gt('Remove {names} from "{group}"?', { names, group: group.name }),
          message: gt(
            "Their active runs in this group are interrupted, items assigned to them move to you, and their group automations are paused.",
          ),
          confirmText: gt("Remove"),
          destructive: true,
          onConfirm: () => void performSave(draft),
        });
        return;
      }
    }
    void performSave(draft);
  };

  const toggleMember = (botId: Bot["id"]) => {
    updateDraft({
      memberBotIds: draft.memberBotIds.includes(botId)
        ? draft.memberBotIds.filter((id) => id !== botId)
        : [...draft.memberBotIds, botId],
    });
  };

  return (
    <>
      {!canManage ? (
        <Notice message={gt("You don't have permission to manage bot groups.")} />
      ) : null}
      <SettingsSection title={gt("Group details")}>
        <View className="gap-2 px-4 py-3">
          <Text className="text-sm text-foreground-muted">
            <T>Name</T>
          </Text>
          <AppTextInput
            accessibilityLabel={gt("Group name")}
            value={draft.name}
            maxLength={BOT_GROUP_NAME_MAX_CHARS}
            editable={!disabled}
            placeholder={gt("e.g. Launch crew")}
            onChangeText={(name) => updateDraft({ name })}
          />
          <View className="mt-2">
            <BotAvatarPickerSection
              value={draft.avatar ?? ""}
              group={{
                id: group?.id,
                name: draft.name.trim() || group?.name || "bot-group",
                avatar: draft.avatar ?? null,
              }}
              groupMembers={draft.memberBotIds.map((id) => {
                const bot = bots.find((entry) => entry.id === id);
                return {
                  id,
                  name: bot?.name ?? id,
                  slug: bot ? readBotSlug(bot) : null,
                  avatar: bot ? readBotAvatar(bot) : null,
                };
              })}
              allowCompositeReset
              disabled={disabled}
              inputAccessibilityLabel={gt("Group avatar")}
              onChange={(avatar) => updateDraft({ avatar })}
            />
          </View>
          <Text className="mt-2 text-sm text-foreground-muted">
            <T>Home project</T>
          </Text>
          {projects.length === 0 ? (
            <Text className="text-sm text-foreground-muted">
              <T>No projects available. Create or connect a project first.</T>
            </Text>
          ) : (
            <View className="flex-row flex-wrap gap-2 pt-1">
              {projects.map((project) => (
                <SettingsChoiceChip
                  key={project.id}
                  label={project.title}
                  selected={draft.homeProjectId === project.id}
                  disabled={disabled}
                  onPress={() => updateDraft({ homeProjectId: project.id })}
                />
              ))}
            </View>
          )}
        </View>
      </SettingsSection>
      <SettingsSection
        title={`${gt("Members")} · ${draft.memberBotIds.length}/${BOT_GROUP_MAX_MEMBERS}`}
        footer={bots.length === 0 ? gt("No bots available. Create a bot first.") : undefined}
      >
        <View className="flex-row flex-wrap gap-2 px-4 py-3">
          {bots.map((bot) => {
            const selected = draft.memberBotIds.includes(bot.id);
            return (
              <SettingsChoiceChip
                key={bot.id}
                label={bot.name}
                selected={selected}
                disabled={
                  disabled || (!selected && draft.memberBotIds.length >= BOT_GROUP_MAX_MEMBERS)
                }
                onPress={() => toggleMember(bot.id)}
              />
            );
          })}
        </View>
      </SettingsSection>
      <SettingsSection title={gt("Settings")}>
        <SettingsSwitchRow
          label={gt("Only respond to mentions")}
          subtitle={gt("A room message without a member mention triggers no bot.")}
          value={draft.mentionOnly}
          disabled={disabled}
          onValueChange={(mentionOnly) => updateDraft({ mentionOnly })}
        />
        <SettingsSwitchRow
          label={gt("Quiet by default")}
          subtitle={gt(
            "Keep group member worker threads quiet in the thread list and notifications unless they need attention.",
          )}
          value={draft.quietByDefault}
          disabled={disabled}
          onValueChange={(quietByDefault) => updateDraft({ quietByDefault })}
        />
        <View className="gap-2 border-t border-border-subtle px-4 py-3">
          <Text className="text-sm text-foreground-muted">
            <T>While busy</T>
          </Text>
          <View className="flex-row flex-wrap gap-2">
            {followUpOptions.map((option) => (
              <SettingsChoiceChip
                key={option}
                label={
                  option === "inherit"
                    ? gt("Inherit (default steer)")
                    : m(GROUP_FOLLOW_UP_POLICY_LABELS[option as BotFollowUpPolicy])
                }
                selected={draft.followUpPolicy === option}
                disabled={disabled}
                onPress={() => updateDraft({ followUpPolicy: option as BotGroupFollowUpChoice })}
              />
            ))}
          </View>
          <Text className="text-sm text-foreground-muted">
            {draft.followUpPolicy === "inherit"
              ? gt("Use the member bot's own follow-up policy.")
              : m(GROUP_FOLLOW_UP_POLICY_DESCRIPTIONS[draft.followUpPolicy as BotFollowUpPolicy])}
          </Text>
        </View>
      </SettingsSection>
      {liveIssues.map((issue) => (
        <Text key={issue} className="px-2 text-sm text-danger-foreground">
          {groupIssueMessage(issue, gt)}
        </Text>
      ))}
      {error ? (
        <Text className="px-2 text-sm text-danger-foreground" role="alert">
          {error}
        </Text>
      ) : null}
      <Button
        tone="primary"
        fullWidth
        label={saving ? gt("Saving…") : group ? gt("Save group") : gt("Create group")}
        loading={saving}
        disabled={disabled}
        onPress={save}
      />
    </>
  );
}
