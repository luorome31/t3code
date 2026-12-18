import {
  botGroupMemberExecutionStates,
  botGroupMemberNameMap,
  resolveBotGroupMainRoom,
} from "@t3tools/client-runtime/bots";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  scheduledTaskMissedRunGraceSupported,
  scheduledTaskPrecheckSupported,
  scheduledTaskSkipPrecheckSupported,
} from "@t3tools/client-runtime/scheduled-task-capabilities";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  BOT_GROUP_MAX_FANOUT,
  BOT_GROUP_MAX_MEMBERS,
  BOT_GROUP_MESSAGE_MAX_CHARS,
  BOT_GROUP_NAME_MAX_CHARS,
  type Bot,
  type BotFollowUpPolicy,
  type BotGroupDelivery,
  type BotGroupId,
  type BotGroupMember,
  type BotGroupRoom,
  type BotGroupRoomId,
  type BotId,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { T, useGT, useLocale, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { Notice } from "../../components/ui/Notice";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { uuidv4 } from "../../lib/uuid";
import { useEnvironmentQuery } from "../../state/query";
import { readEnvironmentScope } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { BotAvatarBadge, BotGroupAvatarBadge } from "../bots/BotAvatarBadge";
import { readBotAvatar, readBotSlug } from "../bots/botPresentation";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { BotGroupAutomationsSection } from "./BotGroupAutomationsSection";
import type { BotGroupRoutes } from "./botGroupRoutes";
import {
  GROUP_DELIVERY_LABELS,
  GROUP_FOLLOW_UP_POLICY_DESCRIPTIONS,
  GROUP_FOLLOW_UP_POLICY_LABELS,
  GROUP_MEMBER_STATUS_LABELS,
  GROUP_RUN_STATUS_LABELS,
} from "./botGroupLabels";
import { BotGroupItemsSection } from "./BotGroupItemsSection";
import {
  botGroupMessageMentionIds,
  botGroupRoomDraftIssues,
  botGroupRoomDraftToUpsertInput,
  botGroupRoomToDraft,
  emptyBotGroupRoomDraft,
  summarizeBotGroupMemberExecutionStates,
  type BotGroupFollowUpChoice,
  type BotGroupRoomDraftIssue,
  type BotGroupRoomDraftState,
} from "./botGroups.logic";
import { SettingsChoiceChip } from "./components/SettingsChoiceChip";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { editDraft } from "./scheduledTaskDraft";
import { startScheduledTaskEditor } from "./scheduled-task-editor-state";
import { useSettingsEnvironmentFilter } from "./settings-environment-filter";

type WorkspaceTab = "room" | "items" | "automations";

type BotGroupWorkspaceNavigation = NativeStackNavigationProp<
  BotGroupRoutes & { SettingsScheduledTaskEdit: undefined }
>;

function describeFailure(cause: unknown, resolve: ReturnType<typeof useMessages>): string {
  return cause instanceof Error
    ? (errorDisplayMessage(cause, resolve) ?? cause.message)
    : String(cause);
}

export function SettingsBotGroupWorkspaceRouteScreen({
  route,
}: StaticScreenProps<{
  readonly environmentId: EnvironmentId;
  readonly groupId: BotGroupId;
  readonly itemId?: string;
}>) {
  const { environmentId, groupId, itemId } = route.params;
  return (
    <BotGroupWorkspace
      key={`${environmentId}:${groupId}:${itemId ?? ""}`}
      environmentId={environmentId}
      groupId={groupId}
      focusedItemId={itemId}
    />
  );
}

function BotGroupWorkspace({
  environmentId,
  groupId,
  focusedItemId,
}: {
  readonly environmentId: EnvironmentId;
  readonly groupId: BotGroupId;
  readonly focusedItemId?: string | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<BotGroupWorkspaceNavigation>();
  const selectDetail = useSelectWorkspaceDetail();
  const { availableTargets } = useSettingsEnvironmentFilter();
  const target = availableTargets.find((entry) => entry.environmentId === environmentId);
  const environmentAvailable = target !== undefined;
  const offersOnce = target?.serverConfig.environment.capabilities.oneTimeSchedules === true;
  const offersPrecheck = scheduledTaskPrecheckSupported(
    target?.serverConfig.environment.capabilities,
  );
  const offersMissedRunGrace = scheduledTaskMissedRunGraceSupported(
    target?.serverConfig.environment.capabilities,
  );
  const offersSkipPrecheck = scheduledTaskSkipPrecheckSupported(
    target?.serverConfig.environment.capabilities,
  );
  const groupQuery = useEnvironmentQuery(
    serverEnvironment.botsGroupGet({ environmentId, input: { groupId } }),
  );
  const roomsQuery = useEnvironmentQuery(
    serverEnvironment.botsGroupRoomsSubscribe({ environmentId, input: { groupId } }),
  );
  const botsQuery = useEnvironmentQuery(serverEnvironment.botsLive({ environmentId, input: {} }));
  const canAddMember = useAtomValue(
    serverEnvironment.botsGroupMemberAdd.permissionAtom(environmentId),
  );
  const canRemoveMember = useAtomValue(
    serverEnvironment.botsGroupMemberRemove.permissionAtom(environmentId),
  );
  const canUpsertRoom = useAtomValue(
    serverEnvironment.botsGroupRoomUpsert.permissionAtom(environmentId),
  );
  const canDeleteRoom = useAtomValue(
    serverEnvironment.botsGroupRoomDelete.permissionAtom(environmentId),
  );
  const canSendMessage = useAtomValue(
    serverEnvironment.botsGroupMessageSend.permissionAtom(environmentId),
  );
  const canUpsertGroup = useAtomValue(
    serverEnvironment.botsGroupUpsert.permissionAtom(environmentId),
  );
  const upsertGroupCommand = useAtomCommand(serverEnvironment.botsGroupUpsert, {
    label: "bot group upsert",
    reportFailure: false,
  });
  const removeMemberCommand = useAtomCommand(serverEnvironment.botsGroupMemberRemove, {
    label: "bot group member remove",
    reportFailure: false,
  });
  const addMemberCommand = useAtomCommand(serverEnvironment.botsGroupMemberAdd, {
    label: "bot group member add",
    reportFailure: false,
  });
  const deleteRoomCommand = useAtomCommand(serverEnvironment.botsGroupRoomDelete, {
    label: "bot group room delete",
    reportFailure: false,
  });
  const sendMessageCommand = useAtomCommand(serverEnvironment.botsGroupMessageSend, {
    label: "bot group message send",
    reportFailure: false,
  });
  const [tab, setTab] = useState<WorkspaceTab>(focusedItemId ? "items" : "room");
  const [selectedRoomKey, setSelectedRoomKey] = useState<string | null>(null);
  const [addingMember, setAddingMember] = useState(false);
  const [memberBusyId, setMemberBusyId] = useState<string | null>(null);
  const [memberError, setMemberError] = useState<string | null>(null);
  const addRequestRef = useRef<{ readonly key: string; readonly id: string } | null>(null);
  const [roomEditor, setRoomEditor] = useState<{ readonly room: BotGroupRoom | null } | null>(null);
  const [roomBusyId, setRoomBusyId] = useState<string | null>(null);
  const [roomError, setRoomError] = useState<string | null>(null);
  const [messageText, setMessageText] = useState("");
  const [explicitMentionIds, setExplicitMentionIds] = useState<ReadonlyArray<BotId>>([]);
  const [sending, setSending] = useState(false);
  const [composerError, setComposerError] = useState<string | null>(null);
  const [deliveriesByMessage, setDeliveriesByMessage] = useState<
    Readonly<Record<string, ReadonlyArray<BotGroupDelivery>>>
  >({});
  const sendRequestId = useRef<string | null>(null);

  const groupData = groupQuery.data;
  const group = groupData?.group ?? null;
  const members = groupData?.members ?? [];
  const roomViews = roomsQuery.data?.rooms ?? [];
  const rooms = roomViews.map((view) => view.room);
  const mainRoom = resolveBotGroupMainRoom(group, rooms);
  const selectedRoomView =
    roomViews.find((view) => view.room.id === selectedRoomKey) ??
    (mainRoom ? roomViews.find((view) => view.room.id === mainRoom.id) : undefined) ??
    roomViews[0] ??
    null;
  const selectedRoom = selectedRoomView?.room ?? null;
  const allBots = botsQuery.data?.bots ?? [];
  const botById = new Map(allBots.map((bot) => [bot.id, bot]));
  const memberPreviews = members.map((member) => {
    const bot = botById.get(member.botId);
    return {
      id: member.botId,
      botId: member.botId,
      name: member.name,
      slug: bot ? readBotSlug(bot) : null,
      avatar: member.avatar ?? (bot ? readBotAvatar(bot) : null),
    };
  });
  const memberSlug = (botId: BotId): string | null => {
    const bot = botById.get(botId);
    return bot ? readBotSlug(bot) : null;
  };
  const messagesQuery = useEnvironmentQuery(
    tab === "room" && selectedRoom
      ? serverEnvironment.botsGroupMessagesSubscribe({
          environmentId,
          input: { roomId: selectedRoom.id, limit: 200 },
        })
      : null,
  );
  const memberIds = members.map((member) => member.botId);
  const memberStates = botGroupMemberExecutionStates(
    memberIds,
    selectedRoomView?.memberStates ?? [],
  );
  const stateByMember = new Map(memberStates.map((state) => [state.botId, state]));
  const summary = summarizeBotGroupMemberExecutionStates(
    memberIds,
    selectedRoomView?.memberStates ?? [],
  );
  const openThread = (threadId: ThreadId) => {
    selectDetail({
      name: "Thread",
      params: {
        environmentId: String(environmentId),
        threadId: String(threadId),
      },
    });
  };
  const memberNames = botGroupMemberNameMap(members, botsQuery.data?.bots ?? []);
  const memberName = (botId: BotId): string => memberNames.get(botId) ?? botId;
  const mentionPreview = botGroupMessageMentionIds(messageText, members, explicitMentionIds);
  const roomMessages = messagesQuery.data?.messages ?? [];
  const availableBots = (botsQuery.data?.bots ?? []).filter(
    (bot) => !members.some((member) => member.botId === bot.id),
  );
  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });

  const removeMember = async (member: BotGroupMember) => {
    if (
      memberBusyId !== null ||
      !group ||
      !canRemoveMember ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    setMemberBusyId(member.botId);
    setMemberError(null);
    const result = await removeMemberCommand({
      environmentId,
      input: { groupId: group.id, botId: member.botId },
    });
    setMemberBusyId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      setMemberError(describeFailure(squashAtomCommandFailure(result), m));
    }
  };

  const confirmRemoveMember = (member: BotGroupMember) => {
    if (memberBusyId !== null || !group || !canRemoveMember) {
      return;
    }
    Dialog.confirm({
      title: gt('Remove "{name}" from "{group}"?', { name: member.name, group: group.name }),
      message: gt(
        "Their active runs in this group are interrupted, items assigned to them move to you, and their group automations are paused.",
      ),
      confirmText: gt("Remove"),
      destructive: true,
      onConfirm: () => void removeMember(member),
    });
  };

  const addMember = async (bot: Bot) => {
    if (
      memberBusyId !== null ||
      !group ||
      !canAddMember ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    if (
      members.some((member) => member.name.trim().toLowerCase() === bot.name.trim().toLowerCase())
    ) {
      setMemberError(
        gt("Member names must be unique within a group. Rename one of the selected bots first."),
      );
      return;
    }
    const key = `${group.id}:${bot.id}`;
    if (addRequestRef.current?.key !== key) {
      addRequestRef.current = { key, id: uuidv4() };
    }
    setMemberBusyId(bot.id);
    setMemberError(null);
    const result = await addMemberCommand({
      environmentId,
      input: { groupId: group.id, botId: bot.id, clientRequestId: addRequestRef.current.id },
    });
    setMemberBusyId(null);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setMemberError(describeFailure(squashAtomCommandFailure(result), m));
      }
      return;
    }
    addRequestRef.current = null;
    setAddingMember(false);
  };

  const deleteRoom = async (room: BotGroupRoom) => {
    if (
      roomBusyId !== null ||
      !canDeleteRoom ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    setRoomBusyId(room.id);
    setRoomError(null);
    const result = await deleteRoomCommand({ environmentId, input: { roomId: room.id } });
    setRoomBusyId(null);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setRoomError(describeFailure(squashAtomCommandFailure(result), m));
      }
      return;
    }
    setSelectedRoomKey((current) => (current === room.id ? null : current));
  };

  const confirmDeleteRoom = (room: BotGroupRoom) => {
    if (roomBusyId !== null || !canDeleteRoom) return;
    Dialog.confirm({
      title: gt('Delete room "{name}"?', { name: room.name }),
      message: gt(
        "Its messages are deleted, active runs in this room are interrupted, tasks for this room are deleted, and items in this room move to the whole group.",
      ),
      confirmText: gt("Delete"),
      destructive: true,
      onConfirm: () => void deleteRoom(room),
    });
  };

  const selectRoom = (roomId: BotGroupRoomId) => {
    if (roomId !== selectedRoom?.id) {
      sendRequestId.current = null;
      setComposerError(null);
      setMessageText("");
      setExplicitMentionIds([]);
    }
    setSelectedRoomKey(roomId);
  };

  const updateMessageText = (value: string) => {
    sendRequestId.current = null;
    setMessageText(value);
    setComposerError(null);
  };

  const setMainRoom = async (room: BotGroupRoom) => {
    if (
      roomBusyId !== null ||
      !group ||
      !canUpsertGroup ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    setRoomBusyId(room.id);
    setRoomError(null);
    const result = await upsertGroupCommand({
      environmentId,
      input: {
        id: group.id,
        name: group.name,
        homeProjectId: group.homeProjectId,
        memberBotIds: [...group.memberBotIds],
        settings: {
          mentionOnly: group.settings.mentionOnly,
          quietByDefault: group.settings.quietByDefault,
          followUpPolicy: group.settings.followUpPolicy ?? null,
        },
        mainRoomId: room.id,
      },
    });
    setRoomBusyId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      setRoomError(describeFailure(squashAtomCommandFailure(result), m));
    }
  };

  const toggleAllExplicitMentions = () => {
    sendRequestId.current = null;
    setComposerError(null);
    const allSelected =
      members.length > 0 && members.every((member) => explicitMentionIds.includes(member.botId));
    setExplicitMentionIds(allSelected ? [] : members.map((member) => member.botId));
  };

  const toggleExplicitMention = (botId: BotId) => {
    sendRequestId.current = null;
    setComposerError(null);
    setExplicitMentionIds((current) =>
      current.includes(botId) ? current.filter((id) => id !== botId) : [...current, botId],
    );
  };

  const sendRoomMessage = async () => {
    const trimmed = messageText.trim();
    if (
      sending ||
      !canSendMessage ||
      selectedRoom === null ||
      trimmed.length === 0 ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    const mentionIds = botGroupMessageMentionIds(messageText, members, explicitMentionIds);
    if (sendRequestId.current === null) sendRequestId.current = uuidv4();
    const requestId = sendRequestId.current;
    setSending(true);
    setComposerError(null);
    const result = await sendMessageCommand({
      environmentId,
      input: {
        roomId: selectedRoom.id,
        text: trimmed,
        ...(mentionIds.length > 0 ? { mentionBotIds: [...mentionIds] } : {}),
        clientRequestId: requestId,
      },
    });
    setSending(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setComposerError(describeFailure(squashAtomCommandFailure(result), m));
      }
      return;
    }
    setDeliveriesByMessage((current) => ({
      ...current,
      [result.value.message.id]: result.value.deliveries,
    }));
    if (sendRequestId.current !== requestId) return;
    sendRequestId.current = null;
    setMessageText("");
    setExplicitMentionIds([]);
  };

  return (
    <SettingsScreen
      title={group ? gt("Bot group · {name}", { name: group.name }) : gt("Bot group")}
    >
      <ScrollView
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-5 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {!environmentAvailable ? (
          <Text className="px-2 text-base text-foreground-muted">
            <T>This environment is disconnected. Reconnect to view this group.</T>
          </Text>
        ) : groupQuery.error ? (
          <Text className="px-2 text-base text-danger-foreground">{groupQuery.error}</Text>
        ) : !groupData || group === null ? (
          <Text className="px-2 text-base text-foreground-muted">
            <T>Loading group…</T>
          </Text>
        ) : (
          <>
            <SettingsSection>
              <View className="flex-row items-center justify-between gap-3 px-4 py-3">
                <View className="min-w-0 flex-1 flex-row items-center gap-3">
                  <BotGroupAvatarBadge group={group} members={memberPreviews} size="lg" />
                  <View className="min-w-0 flex-1 gap-0.5">
                    <Text className="text-base font-t3-semibold text-foreground" numberOfLines={1}>
                      {group.name}
                    </Text>
                    <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                      {gt("{count} members", { count: members.length })}
                    </Text>
                  </View>
                </View>
                <Button
                  size="compact"
                  label={gt("Edit group")}
                  accessibilityLabel={gt("Edit {name}", { name: group.name })}
                  disabled={!canUpsertGroup}
                  onPress={() =>
                    navigation.navigate("SettingsBotGroupEdit", {
                      environmentId,
                      groupId: group.id,
                    })
                  }
                />
              </View>
            </SettingsSection>
            <SegmentedControl
              variant="card"
              options={[
                { value: "room", label: gt("Room") },
                { value: "items", label: gt("Items") },
                { value: "automations", label: gt("Automations") },
              ]}
              selected={tab}
              onSelect={(value) => setTab(value as WorkspaceTab)}
            />
            {tab === "room" ? (
              <>
                <SettingsSection
                  title={`${gt("Members")} · ${members.length}/${BOT_GROUP_MAX_MEMBERS}`}
                >
                  <View className="px-4 py-3">
                    <Button
                      size="compact"
                      label={gt("Add member")}
                      icon="plus"
                      disabled={
                        !canAddMember ||
                        memberBusyId !== null ||
                        members.length >= BOT_GROUP_MAX_MEMBERS ||
                        availableBots.length === 0
                      }
                      onPress={() => setAddingMember((open) => !open)}
                    />
                  </View>
                  {botsQuery.error ? (
                    <Text className="border-t border-border-subtle p-4 text-sm text-danger-foreground">
                      {botsQuery.error}
                    </Text>
                  ) : null}
                  {addingMember ? (
                    <View className="flex-row flex-wrap gap-2 border-t border-border-subtle px-4 py-3">
                      {availableBots.length === 0 ? (
                        <Text className="text-sm text-foreground-muted">
                          <T>Every bot in this environment is already a member.</T>
                        </Text>
                      ) : (
                        availableBots.map((bot) => (
                          <Button
                            key={bot.id}
                            size="compact"
                            label={bot.name}
                            disabled={!canAddMember || memberBusyId !== null}
                            loading={memberBusyId === bot.id}
                            onPress={() => void addMember(bot)}
                          />
                        ))
                      )}
                    </View>
                  ) : botsQuery.data !== null && availableBots.length === 0 ? (
                    <Text className="border-t border-border-subtle px-4 py-3 text-sm text-foreground-muted">
                      <T>Every bot in this environment is already a member.</T>
                    </Text>
                  ) : null}
                  {members.length === 0 ? (
                    <Text className="border-t border-border-subtle px-4 py-3 text-sm text-foreground-muted">
                      <T>No members yet. Add a bot to this group.</T>
                    </Text>
                  ) : (
                    members.map((member) => {
                      const status = stateByMember.get(member.botId)?.status ?? "idle";
                      const bot = botById.get(member.botId);
                      const slug = bot ? readBotSlug(bot) : null;
                      return (
                        <View
                          key={member.botId}
                          className="flex-row items-center justify-between gap-2 border-t border-border-subtle px-4 py-3"
                        >
                          <View className="min-w-0 flex-1 flex-row items-center gap-2.5">
                            <BotAvatarBadge
                              bot={bot ?? { id: member.botId, name: member.name }}
                              avatar={member.avatar ?? (bot ? readBotAvatar(bot) : null)}
                              size="sm"
                              status={
                                status === "needs_you"
                                  ? "needs_you"
                                  : status === "running"
                                    ? "running"
                                    : null
                              }
                            />
                            <View className="min-w-0 flex-1 gap-0.5">
                              <View className="flex-row flex-wrap items-center gap-1.5">
                                <Text className="text-base text-foreground">{member.name}</Text>
                                {slug ? (
                                  <Text className="text-xs text-foreground-muted">
                                    {`@${slug}`}
                                  </Text>
                                ) : null}
                              </View>
                              <Text className="text-sm text-foreground-muted">
                                {m(GROUP_MEMBER_STATUS_LABELS[status])}
                              </Text>
                            </View>
                          </View>
                          <Button
                            size="compact"
                            tone="danger"
                            label={gt("Remove")}
                            accessibilityLabel={gt("Remove {name}", { name: member.name })}
                            disabled={!canRemoveMember || memberBusyId !== null}
                            loading={memberBusyId === member.botId}
                            onPress={() => confirmRemoveMember(member)}
                          />
                        </View>
                      );
                    })
                  )}
                </SettingsSection>
                {memberError ? <Notice tone="danger" message={memberError} /> : null}
                <SettingsSection title={gt("Rooms")}>
                  <View className="px-4 py-3">
                    <Button
                      size="compact"
                      label={gt("New room")}
                      icon="plus"
                      disabled={!canUpsertRoom}
                      onPress={() => setRoomEditor({ room: null })}
                    />
                  </View>
                  {roomsQuery.error ? (
                    <Text className="border-t border-border-subtle p-4 text-sm text-danger-foreground">
                      {roomsQuery.error}
                    </Text>
                  ) : roomsQuery.data === null ? (
                    <Text className="border-t border-border-subtle px-4 py-3 text-sm text-foreground-muted">
                      <T>Loading rooms…</T>
                    </Text>
                  ) : rooms.length === 0 ? (
                    <Text className="border-t border-border-subtle px-4 py-3 text-sm text-foreground-muted">
                      <T>No rooms yet.</T>
                    </Text>
                  ) : (
                    <>
                      <View className="flex-row flex-wrap items-center gap-2 border-t border-border-subtle px-4 py-3">
                        {roomViews.map((view) => {
                          const isMain = mainRoom?.id === view.room.id;
                          return (
                            <View key={view.room.id} className="flex-row items-center gap-1">
                              <SettingsChoiceChip
                                label={view.room.name}
                                selected={selectedRoom?.id === view.room.id}
                                onPress={() => selectRoom(view.room.id)}
                              />
                              {isMain ? (
                                <View className="rounded-full bg-primary/15 px-2 py-0.5">
                                  <Text className="text-2xs font-t3-medium text-primary">
                                    <T>Main</T>
                                  </Text>
                                </View>
                              ) : null}
                            </View>
                          );
                        })}
                      </View>
                      {selectedRoom ? (
                        <View className="flex-row flex-wrap gap-2 border-t border-border-subtle px-4 py-3">
                          {mainRoom?.id !== selectedRoom.id && canUpsertGroup ? (
                            <Button
                              size="compact"
                              label={gt("Set as main chat")}
                              accessibilityLabel={gt("Set {name} as main chat", {
                                name: selectedRoom.name,
                              })}
                              disabled={roomBusyId !== null}
                              loading={roomBusyId === selectedRoom.id}
                              onPress={() => void setMainRoom(selectedRoom)}
                            />
                          ) : null}
                          <Button
                            size="compact"
                            label={gt("Edit room")}
                            accessibilityLabel={gt("Edit {name}", { name: selectedRoom.name })}
                            disabled={!canUpsertRoom}
                            onPress={() => setRoomEditor({ room: selectedRoom })}
                          />
                          <Button
                            size="compact"
                            tone="danger"
                            label={gt("Delete room")}
                            accessibilityLabel={gt("Delete {name}", { name: selectedRoom.name })}
                            disabled={!canDeleteRoom || roomBusyId !== null}
                            loading={roomBusyId === selectedRoom.id}
                            onPress={() => confirmDeleteRoom(selectedRoom)}
                          />
                        </View>
                      ) : null}
                    </>
                  )}
                  {roomEditor ? (
                    <BotGroupRoomForm
                      key={roomEditor.room?.id ?? "new"}
                      environmentId={environmentId}
                      groupId={groupId}
                      room={roomEditor.room}
                      onCancel={() => setRoomEditor(null)}
                      onSaved={(room) => {
                        setRoomEditor(null);
                        selectRoom(room.id);
                      }}
                    />
                  ) : null}
                </SettingsSection>
                {roomError ? <Notice tone="danger" message={roomError} /> : null}
                <SettingsSection
                  title={selectedRoom ? selectedRoom.name : gt("Room")}
                  footer={
                    selectedRoom === null
                      ? gt("Create a room to send messages to this group's members.")
                      : undefined
                  }
                >
                  {selectedRoom === null ? null : (
                    <>
                      <View className="gap-2 px-4 py-3">
                        <Text className="text-sm text-foreground-muted">
                          {members.length === 0
                            ? gt("Add a member bot to let this room receive replies.")
                            : gt("{total} members · {busy} busy", {
                                total: summary.total,
                                busy: summary.busy,
                              })}
                        </Text>
                        {selectedRoom.settings.followUpPolicy ? (
                          <Text className="text-sm text-foreground-muted">
                            {gt("Follow-up: {policy}", {
                              policy: m(
                                GROUP_FOLLOW_UP_POLICY_LABELS[selectedRoom.settings.followUpPolicy],
                              ),
                            })}
                          </Text>
                        ) : null}
                        {members.length > 0 ? (
                          <View className="flex-row flex-wrap gap-2">
                            {members.map((member) => {
                              const status = stateByMember.get(member.botId)?.status ?? "idle";
                              return (
                                <View
                                  key={member.botId}
                                  className="rounded-full border border-border-subtle px-2 py-0.5"
                                >
                                  <Text className="text-sm text-foreground-muted">
                                    {`${member.name}: ${m(GROUP_MEMBER_STATUS_LABELS[status])}`}
                                  </Text>
                                </View>
                              );
                            })}
                          </View>
                        ) : null}
                      </View>
                      {messagesQuery.error ? (
                        <Text className="border-t border-border-subtle p-4 text-sm text-danger-foreground">
                          {messagesQuery.error}
                        </Text>
                      ) : messagesQuery.data === null ? (
                        <Text className="border-t border-border-subtle px-4 py-3 text-sm text-foreground-muted">
                          <T>Loading messages…</T>
                        </Text>
                      ) : roomMessages.length === 0 ? (
                        <Text className="border-t border-border-subtle px-4 py-3 text-sm text-foreground-muted">
                          <T>No messages yet. Mention a member to start the conversation.</T>
                        </Text>
                      ) : (
                        roomMessages.map((message) => {
                          const deliveries =
                            message.deliveries && message.deliveries.length > 0
                              ? message.deliveries
                              : (deliveriesByMessage[message.id] ?? []);
                          const senderBot = message.senderBotId
                            ? botById.get(message.senderBotId)
                            : undefined;
                          const senderMember = message.senderBotId
                            ? members.find((entry) => entry.botId === message.senderBotId)
                            : undefined;
                          const senderSlug = message.senderBotId
                            ? memberSlug(message.senderBotId)
                            : null;
                          const sender =
                            message.senderKind === "user"
                              ? gt("You")
                              : message.senderBotId
                                ? senderSlug
                                  ? `@${senderSlug}`
                                  : `@${memberName(message.senderBotId)}`
                                : gt("Bot");
                          const targetOnlyIds = message.targetBotIds.filter(
                            (id) => !message.mentionBotIds.includes(id),
                          );
                          const sourceBadge =
                            message.sourceKind === "automation"
                              ? gt("Automation")
                              : message.sourceKind === "reply"
                                ? gt("Reply")
                                : message.sourceKind === "handoff"
                                  ? gt("Handoff")
                                  : null;
                          return (
                            <View
                              key={message.id}
                              className="gap-1 border-t border-border-subtle px-4 py-3"
                            >
                              <View className="flex-row items-center justify-between gap-2">
                                <View className="flex-row flex-wrap items-center gap-1.5">
                                  {message.senderKind === "bot" && message.senderBotId ? (
                                    <BotAvatarBadge
                                      bot={
                                        senderBot ?? {
                                          id: message.senderBotId,
                                          name: memberName(message.senderBotId),
                                        }
                                      }
                                      avatar={
                                        senderMember?.avatar ??
                                        (senderBot ? readBotAvatar(senderBot) : null)
                                      }
                                      size="xs"
                                    />
                                  ) : null}
                                  <Text className="text-sm font-t3-medium text-foreground">
                                    {sender}
                                  </Text>
                                  {sourceBadge ? (
                                    <Text className="text-xs text-foreground-muted">
                                      {`· ${sourceBadge}`}
                                    </Text>
                                  ) : null}
                                  {message.status ? (
                                    <Text className="text-xs text-foreground-muted">
                                      {`· ${m(GROUP_RUN_STATUS_LABELS[message.status])}`}
                                    </Text>
                                  ) : null}
                                </View>
                                <Text className="text-sm text-foreground-muted">
                                  {dateFormat.format(new Date(message.createdAt))}
                                </Text>
                              </View>
                              <Text className="text-base text-foreground">{message.text}</Text>
                              {message.error ? (
                                <Text className="text-sm text-danger-foreground">
                                  {message.error}
                                </Text>
                              ) : null}
                              {message.sourceThreadId ? (
                                <View className="flex-row flex-wrap gap-2">
                                  <Button
                                    size="compact"
                                    label={gt("Open thread")}
                                    onPress={() => openThread(message.sourceThreadId!)}
                                  />
                                </View>
                              ) : null}
                              {message.mentionBotIds.length > 0 ||
                              message.targetBotIds.length > 0 ||
                              message.senderKind === "user" ? (
                                <View className="flex-row flex-wrap gap-2">
                                  {message.mentionBotIds.map((botId) => (
                                    <View
                                      key={`m:${botId}`}
                                      className="rounded-full border border-border-subtle px-2 py-0.5"
                                    >
                                      <Text className="text-sm text-foreground-muted">
                                        {`@${memberName(botId)}`}
                                      </Text>
                                    </View>
                                  ))}
                                  {targetOnlyIds.map((botId) => (
                                    <View
                                      key={`t:${botId}`}
                                      className="rounded-full border border-border-subtle px-2 py-0.5"
                                    >
                                      <Text className="text-sm text-foreground-muted">
                                        {memberName(botId)}
                                      </Text>
                                    </View>
                                  ))}
                                  {message.targetBotIds.length === 0 ? (
                                    <Text className="text-sm text-foreground-muted">
                                      <T>No bot triggered</T>
                                    </Text>
                                  ) : null}
                                </View>
                              ) : null}
                              {deliveries.length > 0 ? (
                                <View className="flex-row flex-wrap gap-2">
                                  {deliveries.map((delivery) => (
                                    <View
                                      key={delivery.botId}
                                      className="rounded-full border border-border-subtle px-2 py-0.5"
                                    >
                                      <Text className="text-sm text-foreground-muted">
                                        {`${memberName(delivery.botId)}: ${
                                          delivery.delivery
                                            ? m(GROUP_DELIVERY_LABELS[delivery.delivery])
                                            : m(GROUP_RUN_STATUS_LABELS[delivery.status])
                                        }${delivery.error ? ` (${delivery.error})` : ""}`}
                                      </Text>
                                    </View>
                                  ))}
                                </View>
                              ) : null}
                            </View>
                          );
                        })
                      )}
                      <View className="gap-2 border-t border-border-subtle px-4 py-3">
                        {members.length > 0 ? (
                          <View className="flex-row flex-wrap gap-2">
                            {members.length > 1 ? (
                              <SettingsChoiceChip
                                label={gt("@all")}
                                selected={members.every((member) =>
                                  explicitMentionIds.includes(member.botId),
                                )}
                                disabled={sending}
                                onPress={toggleAllExplicitMentions}
                              />
                            ) : null}
                            {members.map((member) => {
                              const slug = memberSlug(member.botId);
                              return (
                                <SettingsChoiceChip
                                  key={member.botId}
                                  label={`@${slug ?? member.name}`}
                                  selected={explicitMentionIds.includes(member.botId)}
                                  disabled={sending}
                                  onPress={() => toggleExplicitMention(member.botId)}
                                />
                              );
                            })}
                          </View>
                        ) : null}
                        <AppTextInput
                          accessibilityLabel={gt("Message this room")}
                          value={messageText}
                          editable={canSendMessage && !sending}
                          maxLength={BOT_GROUP_MESSAGE_MAX_CHARS}
                          multiline
                          textAlignVertical="top"
                          className="min-h-24"
                          placeholder={gt("Message the room…")}
                          onChangeText={updateMessageText}
                        />
                        <Text className="text-sm text-foreground-muted">
                          {mentionPreview.length > 0
                            ? gt("Mentions: {names}", {
                                names: mentionPreview.map((id) => `@${memberName(id)}`).join(", "),
                              })
                            : members.length === 0
                              ? ""
                              : group.settings.mentionOnly
                                ? gt("Mention a member to trigger a reply.")
                                : gt("Sends to the first {count} members.", {
                                    count: Math.min(members.length, BOT_GROUP_MAX_FANOUT),
                                  })}
                        </Text>
                        {!canSendMessage ? (
                          <Text className="text-sm text-foreground-muted">
                            <T>You don't have permission to send messages in this group.</T>
                          </Text>
                        ) : null}
                        <Button
                          tone="primary"
                          label={sending ? gt("Sending…") : gt("Send message")}
                          loading={sending}
                          disabled={sending || !canSendMessage || messageText.trim().length === 0}
                          onPress={() => void sendRoomMessage()}
                        />
                      </View>
                    </>
                  )}
                </SettingsSection>
                {composerError ? <Notice tone="danger" message={composerError} /> : null}
              </>
            ) : null}
            {tab === "items" ? (
              <BotGroupItemsSection
                environmentId={environmentId}
                groupId={group.id}
                members={members}
                bots={botsQuery.data?.bots ?? []}
                rooms={rooms}
                selectedRoomId={selectedRoom?.id ?? null}
                focusedItemId={focusedItemId}
                onOpenThread={openThread}
              />
            ) : null}
            {tab === "automations" ? (
              <BotGroupAutomationsSection
                environmentId={environmentId}
                group={group}
                members={members}
                bots={botsQuery.data?.bots ?? []}
                rooms={rooms}
                selectedRoomId={selectedRoom?.id ?? null}
                offersOnce={offersOnce}
                offersPrecheck={offersPrecheck}
                offersMissedRunGrace={offersMissedRunGrace}
                offersSkipPrecheck={offersSkipPrecheck}
                onEditWebhookTask={(task) => {
                  startScheduledTaskEditor({
                    environmentId,
                    environmentLabel: target?.label ?? environmentId,
                    draft: editDraft(task),
                  });
                  navigation.navigate("SettingsScheduledTaskEdit");
                }}
              />
            ) : null}
          </>
        )}
      </ScrollView>
    </SettingsScreen>
  );
}

function roomIssueMessage(issue: BotGroupRoomDraftIssue, gt: ReturnType<typeof useGT>): string {
  return issue === "name_required"
    ? gt("Add a room name.")
    : gt("Use at most {max} characters for the room name.", { max: BOT_GROUP_NAME_MAX_CHARS });
}

function BotGroupRoomForm({
  environmentId,
  groupId,
  room,
  onCancel,
  onSaved,
}: {
  readonly environmentId: EnvironmentId;
  readonly groupId: BotGroupId;
  readonly room: BotGroupRoom | null;
  readonly onCancel: () => void;
  readonly onSaved: (room: BotGroupRoom) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const canUpsert = useAtomValue(
    serverEnvironment.botsGroupRoomUpsert.permissionAtom(environmentId),
  );
  const upsertRoom = useAtomCommand(serverEnvironment.botsGroupRoomUpsert, {
    label: "bot group room upsert",
    reportFailure: false,
  });
  const [draft, setDraft] = useState<BotGroupRoomDraftState>(() =>
    room ? botGroupRoomToDraft(room) : emptyBotGroupRoomDraft(),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef<string | null>(null);
  const update = (patch: Partial<BotGroupRoomDraftState>) => {
    requestIdRef.current = null;
    setError(null);
    setDraft((current) => ({ ...current, ...patch }));
  };
  const submit = async () => {
    if (
      saving ||
      !canUpsert ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    const issues = botGroupRoomDraftIssues(draft);
    if (issues.length > 0) {
      setError(roomIssueMessage(issues[0]!, gt));
      return;
    }
    if (requestIdRef.current === null) requestIdRef.current = uuidv4();
    const input = botGroupRoomDraftToUpsertInput(
      draft,
      groupId,
      room === null ? requestIdRef.current : undefined,
    );
    if (input === null) {
      setError(gt("Add a room name."));
      return;
    }
    setError(null);
    setSaving(true);
    const result = await upsertRoom({ environmentId, input });
    setSaving(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(describeFailure(squashAtomCommandFailure(result), m));
      }
      return;
    }
    onSaved(result.value.room);
  };
  return (
    <View className="gap-2 border-t border-border-subtle px-4 py-3">
      <Text className="text-sm text-foreground-muted">
        <T>Name</T>
      </Text>
      <AppTextInput
        accessibilityLabel={gt("Room name")}
        value={draft.name}
        maxLength={BOT_GROUP_NAME_MAX_CHARS}
        editable={!saving}
        placeholder={gt("e.g. Launch room")}
        onChangeText={(name) => update({ name })}
      />
      <Text className="mt-2 text-sm text-foreground-muted">
        <T>While busy</T>
      </Text>
      <View className="flex-row flex-wrap gap-2">
        <SettingsChoiceChip
          label={gt("Inherit (default steer)")}
          selected={draft.followUpPolicy === "inherit"}
          disabled={saving}
          onPress={() => update({ followUpPolicy: "inherit" })}
        />
        {(["queue", "steer"] as const).map((policy) => (
          <SettingsChoiceChip
            key={policy}
            label={m(GROUP_FOLLOW_UP_POLICY_LABELS[policy])}
            selected={draft.followUpPolicy === policy}
            disabled={saving}
            onPress={() => update({ followUpPolicy: policy as BotGroupFollowUpChoice })}
          />
        ))}
      </View>
      <Text className="text-sm text-foreground-muted">
        {draft.followUpPolicy === "inherit"
          ? gt("Fall back to the group's or member bot's follow-up policy.")
          : m(GROUP_FOLLOW_UP_POLICY_DESCRIPTIONS[draft.followUpPolicy as BotFollowUpPolicy])}
      </Text>
      {error ? (
        <Text className="text-sm text-danger-foreground" role="alert">
          {error}
        </Text>
      ) : null}
      <View className="flex-row flex-wrap gap-2 pt-1">
        <Button
          tone="primary"
          label={saving ? gt("Saving…") : room ? gt("Save room") : gt("Create room")}
          loading={saving}
          disabled={!canUpsert}
          onPress={() => void submit()}
        />
        <Button label={gt("Cancel")} disabled={saving} onPress={onCancel} />
      </View>
    </View>
  );
}
