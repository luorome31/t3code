import { botGroupMemberExecutionStates, botGroupMemberNameMap } from "@t3tools/client-runtime/bots";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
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
  type BotGroupItemId,
  type BotGroupMember,
  type BotGroupRoom,
  type BotGroupRoomId,
  type BotId,
  type EnvironmentId,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT, useLocale, useMessages } from "gt-react";
import {
  MessageSquareIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
  SendIcon,
  Trash2Icon,
} from "lucide-react";
import { useRef, useState } from "react";
import { requestConfirmDialog } from "../../confirmDialog";
import { randomUUID } from "../../lib/utils";
import { useEnvironmentQuery } from "../../state/query";
import { readEnvironmentScope } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { BotFormField as Field } from "./BotFormField";
import { botActionErrorText } from "./botPanelHelpers";
import {
  BOT_FOLLOW_UP_POLICY_DESCRIPTIONS as FOLLOW_UP_POLICY_DESCRIPTIONS,
  BOT_FOLLOW_UP_POLICY_LABELS as FOLLOW_UP_POLICY_LABELS,
  BOT_GROUP_DELIVERY_LABELS,
  BOT_GROUP_MEMBER_STATUS_LABELS,
  BOT_RUN_STATUS_LABELS,
  botGroupMemberStatusVariant,
  botRunStatusVariant,
} from "./botPanelLabels";
import { BotGroupAutomationsPanel } from "./BotGroupAutomationsPanel";
import { BotGroupItemsPanel } from "./BotGroupItemsPanel";
import {
  botGroupMessageMentionIds,
  botGroupRoomDraftIssues,
  botGroupRoomDraftToUpsertInput,
  botGroupRoomToDraft,
  emptyBotGroupRoomDraft,
  summarizeBotGroupMemberExecutionStates,
  type BotGroupRoomDraftIssue,
  type BotGroupRoomDraftState,
  type BotGroupFollowUpChoice,
} from "./botGroups.logic";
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
import { Textarea } from "../ui/textarea";
import { Toggle, ToggleGroup } from "../ui/toggle-group";

type WorkspaceTab = "room" | "items" | "automations";

export function BotGroupWorkspaceDialog({
  environmentId,
  groupId,
  bots,
  highlightedItemId,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly groupId: BotGroupId;
  readonly bots: ReadonlyArray<Bot>;
  readonly highlightedItemId?: BotGroupItemId | undefined;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const groupQuery = useEnvironmentQuery(
    serverEnvironment.botsGroupGet({ environmentId, input: { groupId } }),
    messages,
  );
  const roomsQuery = useEnvironmentQuery(
    serverEnvironment.botsGroupRoomsSubscribe({ environmentId, input: { groupId } }),
    messages,
  );
  const groupData = groupQuery.data;
  const group = groupData?.group ?? null;
  const members = groupData?.members ?? [];
  const roomViews = roomsQuery.data?.rooms ?? [];
  const [tab, setTab] = useState<WorkspaceTab>(() => (highlightedItemId ? "items" : "room"));
  const [selectedRoomKey, setSelectedRoomKey] = useState<string | null>(null);
  const [sidebarError, setSidebarError] = useState<string | null>(null);
  const [busyMemberId, setBusyMemberId] = useState<string | null>(null);
  const [busyRoomId, setBusyRoomId] = useState<string | null>(null);
  const [addingMember, setAddingMember] = useState(false);
  const [roomDialog, setRoomDialog] = useState<{ readonly room: BotGroupRoom | null } | null>(null);
  const [messageText, setMessageText] = useState("");
  const [explicitMentionIds, setExplicitMentionIds] = useState<ReadonlyArray<BotId>>([]);
  const [sending, setSending] = useState(false);
  const [composerError, setComposerError] = useState<string | null>(null);
  const [deliveriesByMessage, setDeliveriesByMessage] = useState<
    Readonly<Record<string, ReadonlyArray<BotGroupDelivery>>>
  >({});
  const sendRequestId = useRef<string | null>(null);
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
  const removeMemberCommand = useAtomCommand(serverEnvironment.botsGroupMemberRemove, {
    label: "bot group member remove",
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
  const selectedRoomView =
    roomViews.find((view) => view.room.id === selectedRoomKey) ?? roomViews[0] ?? null;
  const selectedRoom = selectedRoomView?.room ?? null;
  const rooms = roomViews.map((view) => view.room);
  const messagesQuery = useEnvironmentQuery(
    tab === "room" && selectedRoom
      ? serverEnvironment.botsGroupMessagesSubscribe({
          environmentId,
          input: { roomId: selectedRoom.id, limit: 200 },
        })
      : null,
    messages,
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
  const memberNames = botGroupMemberNameMap(members, bots);
  const memberName = (botId: BotId): string => memberNames.get(botId) ?? botId;
  const mentionPreview = botGroupMessageMentionIds(messageText, members, explicitMentionIds);
  const roomMessages = messagesQuery.data?.messages ?? [];
  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });

  const removeMember = async (member: BotGroupMember) => {
    if (
      busyMemberId !== null ||
      !group ||
      !canRemoveMember ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    const message = `${gt('Remove "{name}" from "{group}"?', { name: member.name, group: group.name })}\n${gt("Their active runs in this group are interrupted, items assigned to them move to you, and their group automations are paused.")}`;
    const confirmed =
      (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message);
    if (!confirmed) return;
    setBusyMemberId(member.botId);
    setSidebarError(null);
    const result = await removeMemberCommand({
      environmentId,
      input: { groupId: group.id, botId: member.botId },
    });
    setBusyMemberId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      setSidebarError(botActionErrorText(squashAtomCommandFailure(result)));
    }
  };

  const deleteRoom = async (room: BotGroupRoom) => {
    if (
      busyRoomId !== null ||
      !canDeleteRoom ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    const message = `${gt('Delete room "{name}"?', { name: room.name })}\n${gt("Its messages are deleted, active runs in this room are interrupted, tasks for this room are deleted, and items in this room move to the whole group.")}`;
    const confirmed =
      (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message);
    if (!confirmed) return;
    setBusyRoomId(room.id);
    setSidebarError(null);
    const result = await deleteRoomCommand({ environmentId, input: { roomId: room.id } });
    setBusyRoomId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      setSidebarError(botActionErrorText(squashAtomCommandFailure(result)));
    }
  };

  const selectRoom = (roomId: BotGroupRoomId) => {
    if (roomId !== selectedRoom?.id) {
      sendRequestId.current = null;
      setComposerError(null);
      if (sending) {
        setMessageText("");
        setExplicitMentionIds([]);
      }
    }
    setSelectedRoomKey(roomId);
  };

  const updateMessageText = (value: string) => {
    sendRequestId.current = null;
    setMessageText(value);
    setComposerError(null);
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
    const requestId = sendRequestId.current ?? randomUUID();
    sendRequestId.current = requestId;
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
        setComposerError(botActionErrorText(squashAtomCommandFailure(result)));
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
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogPopup className="max-w-5xl">
        <DialogHeader>
          <DialogTitle>
            {group ? gt("Bot group · {name}", { name: group.name }) : gt("Bot group")}
          </DialogTitle>
          <DialogDescription>
            <T>Coordinate local bots in shared rooms, items, and automations.</T>
          </DialogDescription>
          {group ? (
            <ToggleGroup
              aria-label={gt("Group workspace section")}
              value={[tab]}
              onValueChange={(values) => {
                const next = values[0];
                if (next === "room" || next === "items" || next === "automations") setTab(next);
              }}
            >
              <Toggle value="room">
                <T>Room</T>
              </Toggle>
              <Toggle value="items">
                <T>Items</T>
              </Toggle>
              <Toggle value="automations">
                <T>Automations</T>
              </Toggle>
            </ToggleGroup>
          ) : null}
        </DialogHeader>
        <DialogPanel>
          {!groupData || group === null ? (
            groupQuery.error ? (
              <p className="text-sm text-destructive" role="status">
                {groupQuery.error}
              </p>
            ) : (
              <p className="text-sm text-muted-foreground" role="status">
                <T>Loading group…</T>
              </p>
            )
          ) : (
            <div className="space-y-3">
              {sidebarError ? (
                <p className="text-sm text-destructive" role="alert">
                  {sidebarError}
                </p>
              ) : null}
              <div className="grid gap-4 md:grid-cols-[13rem_minmax(0,1fr)]">
                <aside className="space-y-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-medium text-muted-foreground">
                        <T>Members</T> · {members.length}/{BOT_GROUP_MAX_MEMBERS}
                      </h3>
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        aria-label={gt("Add member")}
                        disabled={
                          !canAddMember ||
                          members.length >= BOT_GROUP_MAX_MEMBERS ||
                          bots.length === members.length
                        }
                        onClick={() => setAddingMember(true)}
                      >
                        <PlusIcon className="size-3.5" />
                      </Button>
                    </div>
                    {members.length === 0 ? (
                      <p className="text-xs text-muted-foreground">
                        <T>No members yet. Add a bot to this group.</T>
                      </p>
                    ) : (
                      <div className="space-y-1">
                        {members.map((member) => {
                          const status = stateByMember.get(member.botId)?.status ?? "idle";
                          return (
                            <div
                              key={member.botId}
                              className="flex items-center justify-between gap-1 rounded-md border border-border/60 px-2 py-1.5"
                            >
                              <div className="min-w-0 space-y-0.5">
                                <p className="truncate text-xs font-medium">{member.name}</p>
                                <Badge variant={botGroupMemberStatusVariant(status)} size="sm">
                                  {messages(BOT_GROUP_MEMBER_STATUS_LABELS[status])}
                                </Badge>
                              </div>
                              <Button
                                size="icon-xs"
                                variant="ghost"
                                aria-label={gt("Remove {name}", { name: member.name })}
                                disabled={!canRemoveMember || busyMemberId === member.botId}
                                onClick={() => void removeMember(member)}
                              >
                                <Trash2Icon className="size-3.5" />
                              </Button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-medium text-muted-foreground">
                        <T>Rooms</T>
                      </h3>
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        aria-label={gt("New room")}
                        disabled={!canUpsertRoom}
                        onClick={() => setRoomDialog({ room: null })}
                      >
                        <PlusIcon className="size-3.5" />
                      </Button>
                    </div>
                    {roomsQuery.error ? (
                      <p className="text-xs text-destructive" role="status">
                        {roomsQuery.error}
                      </p>
                    ) : roomsQuery.data === null ? (
                      <p className="text-xs text-muted-foreground" role="status">
                        <T>Loading rooms…</T>
                      </p>
                    ) : rooms.length === 0 ? (
                      <p className="text-xs text-muted-foreground">
                        <T>No rooms yet.</T>
                      </p>
                    ) : (
                      <div className="space-y-1">
                        {roomViews.map((view) => (
                          <div key={view.room.id} className="flex items-center gap-1">
                            <div className="grid min-w-0 flex-1">
                              <Button
                                size="sm"
                                variant={selectedRoom?.id === view.room.id ? "secondary" : "ghost"}
                                onClick={() => selectRoom(view.room.id)}
                              >
                                <span className="truncate">{view.room.name}</span>
                              </Button>
                            </div>
                            <Menu>
                              <MenuTrigger
                                render={
                                  <Button
                                    size="icon-xs"
                                    variant="ghost"
                                    aria-label={gt("Actions for {name}", {
                                      name: view.room.name,
                                    })}
                                  />
                                }
                              >
                                <MoreHorizontalIcon className="size-3.5" />
                              </MenuTrigger>
                              <MenuPopup align="end">
                                <MenuItem
                                  disabled={!canUpsertRoom}
                                  onClick={() => setRoomDialog({ room: view.room })}
                                >
                                  <PencilIcon />
                                  <T>Edit room</T>
                                </MenuItem>
                                <MenuSeparator />
                                <MenuItem
                                  disabled={!canDeleteRoom || busyRoomId === view.room.id}
                                  onClick={() => void deleteRoom(view.room)}
                                >
                                  <Trash2Icon />
                                  <T>Delete room</T>
                                </MenuItem>
                              </MenuPopup>
                            </Menu>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </aside>
                <section className="min-w-0 space-y-3">
                  {tab === "room" ? (
                    selectedRoom === null ? (
                      <Empty>
                        <EmptyHeader>
                          <EmptyMedia variant="icon">
                            <MessageSquareIcon />
                          </EmptyMedia>
                          <EmptyTitle>
                            <T>No room selected</T>
                          </EmptyTitle>
                          <EmptyDescription>
                            <T>Create a room to send messages to this group's members.</T>
                          </EmptyDescription>
                        </EmptyHeader>
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={!canUpsertRoom}
                          onClick={() => setRoomDialog({ room: null })}
                        >
                          <PlusIcon />
                          <T>New room</T>
                        </Button>
                      </Empty>
                    ) : (
                      <div className="space-y-3">
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-sm font-medium">{selectedRoom.name}</h3>
                            {selectedRoom.settings.followUpPolicy ? (
                              <Badge variant="outline" size="sm">
                                {gt("Follow-up: {policy}", {
                                  policy: messages(
                                    FOLLOW_UP_POLICY_LABELS[selectedRoom.settings.followUpPolicy],
                                  ),
                                })}
                              </Badge>
                            ) : null}
                          </div>
                          <p className="text-xs text-muted-foreground">
                            {members.length === 0
                              ? gt("Add a member bot to let this room receive replies.")
                              : gt("{total} members · {busy} busy", {
                                  total: summary.total,
                                  busy: summary.busy,
                                })}
                          </p>
                          {members.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5">
                              {members.map((member) => {
                                const state = stateByMember.get(member.botId);
                                const status = state?.status ?? "idle";
                                return (
                                  <Badge
                                    key={member.botId}
                                    variant={botGroupMemberStatusVariant(status)}
                                    size="sm"
                                  >
                                    {member.name}:{" "}
                                    {messages(BOT_GROUP_MEMBER_STATUS_LABELS[status])}
                                  </Badge>
                                );
                              })}
                            </div>
                          ) : null}
                        </div>
                        {messagesQuery.error ? (
                          <p className="text-sm text-destructive" role="status">
                            {messagesQuery.error}
                          </p>
                        ) : messagesQuery.data === null ? (
                          <p className="text-sm text-muted-foreground" role="status">
                            <T>Loading messages…</T>
                          </p>
                        ) : roomMessages.length === 0 ? (
                          <p className="text-xs text-muted-foreground">
                            <T>No messages yet. Mention a member to start the conversation.</T>
                          </p>
                        ) : (
                          <div className="max-h-80 space-y-2 overflow-y-auto rounded-md border border-border/60 p-2">
                            {roomMessages.map((message) => {
                              const deliveries =
                                message.deliveries && message.deliveries.length > 0
                                  ? message.deliveries
                                  : (deliveriesByMessage[message.id] ?? []);
                              const sender =
                                message.senderKind === "user"
                                  ? gt("You")
                                  : message.senderBotId
                                    ? `@${memberName(message.senderBotId)}`
                                    : gt("Bot");
                              const mentionNames = message.mentionBotIds.map(memberName);
                              const targetOnlyNames = message.targetBotIds
                                .filter((id) => !message.mentionBotIds.includes(id))
                                .map(memberName);
                              return (
                                <article
                                  key={message.id}
                                  className="space-y-1 rounded-md bg-muted/30 px-2 py-1.5"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="text-xs font-medium">{sender}</span>
                                      {message.sourceKind === "automation" ? (
                                        <Badge variant="outline" size="sm">
                                          <T>Automation</T>
                                        </Badge>
                                      ) : message.sourceKind === "reply" ? (
                                        <Badge variant="outline" size="sm">
                                          <T>Reply</T>
                                        </Badge>
                                      ) : null}
                                      {message.status ? (
                                        <Badge
                                          variant={botRunStatusVariant(message.status)}
                                          size="sm"
                                        >
                                          {messages(BOT_RUN_STATUS_LABELS[message.status])}
                                        </Badge>
                                      ) : null}
                                      {message.sourceThreadId ? (
                                        <Link
                                          to="/$environmentId/$threadId"
                                          params={buildThreadRouteParams(
                                            scopeThreadRef(environmentId, message.sourceThreadId),
                                          )}
                                          className="text-2xs text-muted-foreground underline-offset-2 hover:underline"
                                        >
                                          <T>Open thread</T>
                                        </Link>
                                      ) : null}
                                    </div>
                                    <span className="text-2xs text-muted-foreground">
                                      {dateFormat.format(new Date(message.createdAt))}
                                    </span>
                                  </div>
                                  <p className="whitespace-pre-wrap text-sm">{message.text}</p>
                                  {message.error ? (
                                    <p className="text-xs text-destructive" role="alert">
                                      {message.error}
                                    </p>
                                  ) : null}
                                  {message.mentionBotIds.length > 0 ||
                                  message.targetBotIds.length > 0 ||
                                  message.senderKind === "user" ? (
                                    <div className="flex flex-wrap gap-1">
                                      {mentionNames.map((name) => (
                                        <Badge key={`m-${name}`} variant="outline" size="sm">
                                          @{name}
                                        </Badge>
                                      ))}
                                      {targetOnlyNames.map((name) => (
                                        <Badge key={`t-${name}`} variant="secondary" size="sm">
                                          {name}
                                        </Badge>
                                      ))}
                                      {message.targetBotIds.length === 0 ? (
                                        <span className="text-2xs text-muted-foreground">
                                          <T>No bot triggered</T>
                                        </span>
                                      ) : null}
                                    </div>
                                  ) : null}
                                  {deliveries.length > 0 ? (
                                    <div className="space-y-1">
                                      <div className="flex flex-wrap gap-1">
                                        {deliveries.map((delivery) => (
                                          <Badge
                                            key={delivery.botId}
                                            variant={botRunStatusVariant(delivery.status)}
                                            size="sm"
                                          >
                                            {memberName(delivery.botId)}:{" "}
                                            {delivery.delivery
                                              ? messages(
                                                  BOT_GROUP_DELIVERY_LABELS[delivery.delivery],
                                                )
                                              : messages(BOT_RUN_STATUS_LABELS[delivery.status])}
                                          </Badge>
                                        ))}
                                      </div>
                                      {deliveries.some((delivery) => delivery.error) ? (
                                        <div className="space-y-0.5">
                                          {deliveries
                                            .filter((delivery) => delivery.error)
                                            .map((delivery) => (
                                              <p
                                                key={`${delivery.botId}:error`}
                                                className="text-2xs text-destructive"
                                              >
                                                {memberName(delivery.botId)}: {delivery.error}
                                              </p>
                                            ))}
                                        </div>
                                      ) : null}
                                    </div>
                                  ) : null}
                                </article>
                              );
                            })}
                          </div>
                        )}
                        <div className="space-y-2 rounded-md border border-border/60 p-3">
                          {members.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5">
                              {members.map((member) => {
                                const active = explicitMentionIds.includes(member.botId);
                                return (
                                  <Button
                                    key={member.botId}
                                    size="xs"
                                    variant={active ? "secondary" : "outline"}
                                    aria-pressed={active}
                                    disabled={sending}
                                    onClick={() => toggleExplicitMention(member.botId)}
                                  >
                                    @{member.name}
                                  </Button>
                                );
                              })}
                            </div>
                          ) : null}
                          <Textarea
                            id="bot-group-message-composer"
                            aria-label={gt("Message this room")}
                            rows={2}
                            maxLength={BOT_GROUP_MESSAGE_MAX_CHARS}
                            value={messageText}
                            disabled={sending}
                            placeholder={gt("Message the room…")}
                            onChange={(event) => updateMessageText(event.target.value)}
                          />
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-xs text-muted-foreground">
                              {mentionPreview.length > 0
                                ? gt("Mentions: {names}", {
                                    names: mentionPreview
                                      .map((id) => `@${memberName(id)}`)
                                      .join(", "),
                                  })
                                : members.length === 0
                                  ? ""
                                  : group.settings.mentionOnly
                                    ? gt("Mention a member to trigger a reply.")
                                    : gt("Sends to the first {count} members.", {
                                        count: Math.min(members.length, BOT_GROUP_MAX_FANOUT),
                                      })}
                            </p>
                            <Button
                              size="sm"
                              disabled={
                                sending || !canSendMessage || messageText.trim().length === 0
                              }
                              onClick={() => void sendRoomMessage()}
                            >
                              <SendIcon />
                              {sending ? gt("Sending…") : gt("Send message")}
                            </Button>
                          </div>
                          {composerError ? (
                            <p className="text-sm text-destructive" role="alert">
                              {composerError}
                            </p>
                          ) : null}
                        </div>
                      </div>
                    )
                  ) : null}
                  {tab === "items" ? (
                    <BotGroupItemsPanel
                      environmentId={environmentId}
                      groupId={group.id}
                      members={members}
                      rooms={rooms}
                      bots={bots}
                      selectedRoomId={selectedRoom?.id ?? null}
                      highlightedItemId={highlightedItemId}
                    />
                  ) : null}
                  {tab === "automations" ? (
                    <BotGroupAutomationsPanel
                      environmentId={environmentId}
                      group={group}
                      members={members}
                      rooms={rooms}
                      selectedRoomId={selectedRoom?.id ?? null}
                    />
                  ) : null}
                </section>
              </div>
            </div>
          )}
        </DialogPanel>
        {addingMember ? (
          <BotGroupAddMemberDialog
            environmentId={environmentId}
            groupId={groupId}
            groupName={group?.name ?? ""}
            bots={bots}
            members={members}
            onClose={() => setAddingMember(false)}
          />
        ) : null}
        {roomDialog ? (
          <BotGroupRoomDialog
            key={roomDialog.room?.id ?? "new"}
            environmentId={environmentId}
            groupId={groupId}
            room={roomDialog.room}
            onClose={() => setRoomDialog(null)}
            onUpserted={(room) => selectRoom(room.id)}
          />
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}

function BotGroupAddMemberDialog({
  environmentId,
  groupId,
  groupName,
  bots,
  members,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly groupId: BotGroupId;
  readonly groupName: string;
  readonly bots: ReadonlyArray<Bot>;
  readonly members: ReadonlyArray<BotGroupMember>;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const canAdd = useAtomValue(serverEnvironment.botsGroupMemberAdd.permissionAtom(environmentId));
  const addMember = useAtomCommand(serverEnvironment.botsGroupMemberAdd, {
    label: "bot group member add",
    reportFailure: false,
  });
  const available = bots.filter((bot) => !members.some((member) => member.botId === bot.id));
  const [botId, setBotId] = useState(() => available[0]?.id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const requestIdRef = useRef<string | null>(null);
  const submit = async () => {
    if (saving || !canAdd || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
      return;
    }
    const bot = available.find((entry) => entry.id === botId);
    if (bot === undefined) {
      setError(gt("Pick a bot to add."));
      return;
    }
    if (
      members.some((member) => member.name.trim().toLowerCase() === bot.name.trim().toLowerCase())
    ) {
      setError(
        gt("Member names must be unique within a group. Rename one of the selected bots first."),
      );
      return;
    }
    const clientRequestId = requestIdRef.current ?? randomUUID();
    requestIdRef.current = clientRequestId;
    setError(null);
    setSaving(true);
    const result = await addMember({
      environmentId,
      input: { groupId, botId: bot.id, clientRequestId },
    });
    setSaving(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(botActionErrorText(squashAtomCommandFailure(result)));
      }
      return;
    }
    onClose();
  };
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : !saving && onClose())}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            <T>Add member</T>
          </DialogTitle>
          <DialogDescription>{groupName}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <fieldset disabled={saving} className="min-w-0 space-y-3">
            {available.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                <T>Every bot in this environment is already a member.</T>
              </p>
            ) : (
              <Field label={gt("Bot")} htmlFor="bot-group-add-member">
                <Select
                  value={botId}
                  disabled={saving}
                  onValueChange={(value) => {
                    requestIdRef.current = null;
                    setError(null);
                    setBotId(value ?? "");
                  }}
                >
                  <SelectTrigger size="sm" id="bot-group-add-member">
                    <SelectValue placeholder={gt("Select a bot")}>
                      {available.find((bot) => bot.id === botId)?.name}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {available.map((bot) => (
                      <SelectItem key={bot.id} value={bot.id} label={bot.name}>
                        {bot.name}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </Field>
            )}
            {error ? (
              <p className="text-sm text-destructive" role="alert">
                {error}
              </p>
            ) : null}
          </fieldset>
        </DialogPanel>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" size="sm" disabled={saving} />}>
            <T>Cancel</T>
          </DialogClose>
          <Button
            size="sm"
            disabled={saving || !canAdd || available.length === 0}
            onClick={() => void submit()}
          >
            {saving ? gt("Adding…") : gt("Add member")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function botGroupRoomIssueMessage(
  issue: BotGroupRoomDraftIssue,
  gt: ReturnType<typeof useGT>,
): string {
  return issue === "name_required"
    ? gt("Add a room name.")
    : gt("Use at most {max} characters for the room name.", { max: BOT_GROUP_NAME_MAX_CHARS });
}

function BotGroupRoomDialog({
  environmentId,
  groupId,
  room,
  onClose,
  onUpserted,
}: {
  readonly environmentId: EnvironmentId;
  readonly groupId: BotGroupId;
  readonly room: BotGroupRoom | null;
  readonly onClose: () => void;
  readonly onUpserted: (room: BotGroupRoom) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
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
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const requestIdRef = useRef<string | null>(null);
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
      setError(botGroupRoomIssueMessage(issues[0]!, gt));
      return;
    }
    const clientRequestId = requestIdRef.current ?? randomUUID();
    requestIdRef.current = clientRequestId;
    const input = botGroupRoomDraftToUpsertInput(
      draft,
      groupId,
      room === null ? clientRequestId : undefined,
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
        setError(botActionErrorText(squashAtomCommandFailure(result)));
      }
      return;
    }
    onUpserted(result.value.room);
    onClose();
  };
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : !saving && onClose())}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>{room ? gt("Edit room") : gt("New room")}</DialogTitle>
          <DialogDescription>
            <T>Rooms hold a shared message timeline, items, and automations.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-3">
            <Field label={gt("Name")} htmlFor="bot-group-room-name">
              <Input
                id="bot-group-room-name"
                maxLength={BOT_GROUP_NAME_MAX_CHARS}
                placeholder={gt("e.g. Launch room")}
                value={draft.name}
                onChange={(event) => {
                  requestIdRef.current = null;
                  setDraft((current) => ({ ...current, name: event.target.value }));
                }}
              />
            </Field>
            <Field label={gt("While busy")} htmlFor="bot-group-room-follow-up">
              <Select
                value={draft.followUpPolicy}
                onValueChange={(value) =>
                  setDraft((current) => ({
                    ...current,
                    followUpPolicy: value as BotGroupFollowUpChoice,
                  }))
                }
              >
                <SelectTrigger size="sm" id="bot-group-room-follow-up">
                  <SelectValue>
                    {draft.followUpPolicy === "inherit"
                      ? gt("Inherit (default steer)")
                      : messages(FOLLOW_UP_POLICY_LABELS[draft.followUpPolicy])}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value="inherit">
                    <span className="min-w-0">
                      <span className="block truncate">{gt("Inherit (default steer)")}</span>
                      <span className="block max-w-72 truncate text-xs text-muted-foreground">
                        {gt("Fall back to the group's or member bot's follow-up policy.")}
                      </span>
                    </span>
                  </SelectItem>
                  {(["steer", "queue"] as const).map((policy) => (
                    <SelectItem key={policy} value={policy}>
                      <span className="min-w-0">
                        <span className="block truncate">
                          {messages(FOLLOW_UP_POLICY_LABELS[policy as BotFollowUpPolicy])}
                        </span>
                        <span className="block max-w-72 truncate text-xs text-muted-foreground">
                          {messages(FOLLOW_UP_POLICY_DESCRIPTIONS[policy as BotFollowUpPolicy])}
                        </span>
                      </span>
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </Field>
            {error ? (
              <p className="text-sm text-destructive" role="alert">
                {error}
              </p>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" size="sm" disabled={saving} />}>
            <T>Cancel</T>
          </DialogClose>
          <Button size="sm" disabled={saving || !canUpsert} onClick={() => void submit()}>
            {saving ? gt("Saving…") : room ? gt("Save room") : gt("Create room")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
