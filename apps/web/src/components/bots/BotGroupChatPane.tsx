import {
  botGroupMemberExecutionStates,
  botGroupMemberNameMap,
  parseBotGroupAllMention,
  resolveBotGroupMainRoom,
} from "@t3tools/client-runtime/bots";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  BOT_GROUP_MAX_FANOUT,
  BOT_GROUP_MESSAGE_MAX_CHARS,
  BOT_GROUP_NAME_MAX_CHARS,
  type Bot,
  type BotFollowUpPolicy,
  type BotGroup,
  type BotGroupDelivery,
  type BotGroupMember,
  type BotGroupRoom,
  type BotGroupRoomId,
  type BotGroupRoomView,
  type BotId,
  type EnvironmentId,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT, useLocale, useMessages } from "gt-react";
import {
  ArrowUpRightIcon,
  MessageSquareIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PinIcon,
  PlusIcon,
  SendIcon,
  Trash2Icon,
} from "lucide-react";
import { useRef, useState } from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import { cn, randomUUID } from "../../lib/utils";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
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
import { stackedThreadToast, toastManager } from "../ui/toast";
import { BotAvatar } from "./BotAvatar";
import { BotFormField as Field } from "./BotFormField";
import {
  botGroupMessageMentionIds,
  botGroupRoomDraftIssues,
  botGroupRoomDraftToUpsertInput,
  botGroupRoomToDraft,
  emptyBotGroupRoomDraft,
  type BotGroupFollowUpChoice,
  type BotGroupRoomDraftIssue,
  type BotGroupRoomDraftState,
} from "./botGroups.logic";
import { botActionErrorText } from "./botPanelHelpers";
import {
  BOT_FOLLOW_UP_POLICY_DESCRIPTIONS as FOLLOW_UP_POLICY_DESCRIPTIONS,
  BOT_FOLLOW_UP_POLICY_LABELS as FOLLOW_UP_POLICY_LABELS,
  BOT_GROUP_DELIVERY_LABELS,
  BOT_RUN_STATUS_LABELS,
  botRunStatusVariant,
} from "./botPanelLabels";

function roomIssueMessage(issue: BotGroupRoomDraftIssue, gt: ReturnType<typeof useGT>): string {
  switch (issue) {
    case "name_required":
      return gt("Add a room name.");
    case "name_too_long":
      return gt("Use at most {max} characters for the room name.", {
        max: BOT_GROUP_NAME_MAX_CHARS,
      });
  }
}

export function BotGroupChatPane({
  environmentId,
  group,
  members,
  bots,
  roomViews,
  selectedRoomId,
  onSelectRoom,
  onGroupChanged,
}: {
  readonly environmentId: EnvironmentId;
  readonly group: BotGroup;
  readonly members: ReadonlyArray<BotGroupMember>;
  readonly bots: ReadonlyArray<Bot>;
  readonly roomViews: ReadonlyArray<BotGroupRoomView>;
  readonly selectedRoomId: BotGroupRoomId | null;
  readonly onSelectRoom: (roomId: BotGroupRoomId) => void;
  readonly onGroupChanged: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const rooms = roomViews.map((view) => view.room);
  const mainRoom = resolveBotGroupMainRoom(group, rooms);

  // Put mainRoom first in the tab bar so the primary chat is always anchored left.
  const orderedRoomViews =
    mainRoom === null
      ? roomViews
      : [
          ...roomViews.filter((view) => view.room.id === mainRoom.id),
          ...roomViews.filter((view) => view.room.id !== mainRoom.id),
        ];

  const selectedRoomView =
    roomViews.find((view) => view.room.id === selectedRoomId) ??
    (mainRoom ? roomViews.find((view) => view.room.id === mainRoom.id) : undefined) ??
    roomViews[0] ??
    null;
  const selectedRoom = selectedRoomView?.room ?? null;

  const canUpsertGroup = useAtomValue(
    serverEnvironment.botsGroupUpsert.permissionAtom(environmentId),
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

  const upsertGroupCommand = useAtomCommand(serverEnvironment.botsGroupUpsert, {
    label: "bot group main room update",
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

  const [roomDialog, setRoomDialog] = useState<{ readonly room: BotGroupRoom | null } | null>(null);
  const [busyRoomId, setBusyRoomId] = useState<BotGroupRoomId | null>(null);
  const [messageText, setMessageText] = useState("");
  const [explicitMentionIds, setExplicitMentionIds] = useState<ReadonlyArray<BotId>>([]);
  const [mentionAllSelected, setMentionAllSelected] = useState(false);
  const [sending, setSending] = useState(false);
  const [composerError, setComposerError] = useState<string | null>(null);
  const [deliveriesByMessage, setDeliveriesByMessage] = useState<
    Readonly<Record<string, ReadonlyArray<BotGroupDelivery>>>
  >({});
  const sendRequestId = useRef<string | null>(null);

  const messagesQuery = useEnvironmentQuery(
    selectedRoom
      ? serverEnvironment.botsGroupMessagesSubscribe({
          environmentId,
          input: { roomId: selectedRoom.id, limit: 200 },
        })
      : null,
    messages,
  );
  const roomMessages = messagesQuery.data?.messages ?? [];

  const botById = new Map(bots.map((bot) => [bot.id, bot]));
  const memberById = new Map(members.map((member) => [member.botId, member]));
  const memberNames = botGroupMemberNameMap(members, bots);
  const memberName = (botId: BotId): string => memberNames.get(botId) ?? botId;

  const memberIds = members.map((member) => member.botId);
  const memberStates = botGroupMemberExecutionStates(
    memberIds,
    selectedRoomView?.memberStates ?? [],
  );
  const stateByMember = new Map(memberStates.map((state) => [state.botId, state]));
  const activeMembers = memberStates.filter(
    (state) => state.status === "running" || state.status === "needs_you",
  );

  const parsedMentionAll = mentionAllSelected || parseBotGroupAllMention(messageText);
  const mentionPreview = parsedMentionAll
    ? members.slice(0, BOT_GROUP_MAX_FANOUT).map((member) => member.botId)
    : botGroupMessageMentionIds(messageText, members, explicitMentionIds);

  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });

  const handleSelectRoom = (roomId: BotGroupRoomId) => {
    if (roomId !== selectedRoom?.id) {
      sendRequestId.current = null;
      setComposerError(null);
      if (sending) {
        setMessageText("");
        setExplicitMentionIds([]);
        setMentionAllSelected(false);
      }
    }
    onSelectRoom(roomId);
  };

  const handleSetMainRoom = async (room: BotGroupRoom) => {
    if (
      busyRoomId !== null ||
      !canUpsertGroup ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    setBusyRoomId(room.id);
    const result = await upsertGroupCommand({
      environmentId,
      input: {
        id: group.id,
        name: group.name,
        homeProjectId: group.homeProjectId,
        mainRoomId: room.id,
      },
    });
    setBusyRoomId(null);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt("Could not update main chat"),
            description: botActionErrorText(squashAtomCommandFailure(result)),
          }),
        );
      }
      return;
    }
    onGroupChanged();
  };

  const handleDeleteRoom = async (room: BotGroupRoom) => {
    if (
      busyRoomId !== null ||
      rooms.length <= 1 ||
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
    const result = await deleteRoomCommand({ environmentId, input: { roomId: room.id } });
    setBusyRoomId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt("Could not delete room"),
          description: botActionErrorText(squashAtomCommandFailure(result)),
        }),
      );
    }
  };

  const toggleMentionChip = (botId: BotId) => {
    sendRequestId.current = null;
    setComposerError(null);
    setMentionAllSelected(false);
    setExplicitMentionIds((current) =>
      current.includes(botId) ? current.filter((id) => id !== botId) : [...current, botId],
    );
  };

  const toggleAllChip = () => {
    sendRequestId.current = null;
    setComposerError(null);
    setMentionAllSelected((current) => {
      const next = !current;
      if (next) setExplicitMentionIds([]);
      return next;
    });
  };

  const sendMessage = async () => {
    const trimmed = messageText.trim();
    if (
      sending ||
      !selectedRoom ||
      !canSendMessage ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    if (trimmed.length === 0) {
      setComposerError(gt("Write a message before sending."));
      return;
    }
    if (trimmed.length > BOT_GROUP_MESSAGE_MAX_CHARS) {
      setComposerError(
        gt("Keep room messages to at most {max} characters.", {
          max: BOT_GROUP_MESSAGE_MAX_CHARS,
        }),
      );
      return;
    }
    if (sendRequestId.current === null) {
      sendRequestId.current = randomUUID();
    }
    const targetRoomId = selectedRoom.id;
    const finalText =
      mentionAllSelected && !parseBotGroupAllMention(trimmed) ? `@all ${trimmed}` : trimmed;
    const mentionBotIds = mentionAllSelected ? [] : explicitMentionIds;

    setSending(true);
    setComposerError(null);
    const result = await sendMessageCommand({
      environmentId,
      input: {
        roomId: targetRoomId,
        text: finalText,
        ...(mentionBotIds.length > 0 ? { mentionBotIds } : {}),
        clientRequestId: sendRequestId.current,
      },
    });
    setSending(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setComposerError(botActionErrorText(squashAtomCommandFailure(result)));
      }
      return;
    }
    sendRequestId.current = null;
    setMessageText("");
    setExplicitMentionIds([]);
    setMentionAllSelected(false);
    setDeliveriesByMessage((current) => ({
      ...current,
      [result.value.message.id]: result.value.deliveries,
    }));
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Top Room Tab Bar */}
      <div
        data-testid="bot-group-room-bar"
        className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-border/60 bg-background/80 px-3"
      >
        <div
          role="tablist"
          aria-label={gt("Group rooms")}
          className="flex min-w-0 items-center gap-1"
        >
          {orderedRoomViews.map((view) => {
            const room = view.room;
            const isSelected = selectedRoom?.id === room.id;
            const isMain = mainRoom?.id === room.id;
            return (
              <div
                key={room.id}
                className={cn(
                  "group/room-tab flex shrink-0 items-center gap-1 border-b-2 px-1 py-1.5 transition-colors",
                  isSelected
                    ? "border-primary text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => handleSelectRoom(room.id)}
                  className={cn(
                    "flex cursor-pointer items-center gap-1.5 rounded px-1.5 py-0.5 text-xs",
                    isSelected ? "font-semibold" : "font-medium",
                  )}
                >
                  <MessageSquareIcon className="size-3.5 shrink-0" />
                  <span className="max-w-36 truncate">{room.name}</span>
                  {isMain ? (
                    <Badge variant="secondary" size="sm">
                      <T>Main</T>
                    </Badge>
                  ) : null}
                </button>
                <Menu>
                  <MenuTrigger
                    render={
                      <button
                        type="button"
                        disabled={busyRoomId === room.id}
                        aria-label={gt("Actions for {name}", { name: room.name })}
                        className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground opacity-60 transition-opacity hover:bg-accent hover:text-foreground group-hover/room-tab:opacity-100 focus-visible:opacity-100"
                      />
                    }
                  >
                    <MoreHorizontalIcon className="size-3.5" />
                  </MenuTrigger>
                  <MenuPopup align="end">
                    {!isMain ? (
                      <MenuItem
                        disabled={!canUpsertGroup || busyRoomId === room.id}
                        onClick={() => void handleSetMainRoom(room)}
                      >
                        <PinIcon />
                        <T>Set as main chat</T>
                      </MenuItem>
                    ) : null}
                    <MenuItem
                      disabled={!canUpsertRoom || busyRoomId === room.id}
                      onClick={() => setRoomDialog({ room })}
                    >
                      <PencilIcon />
                      <T>Edit room…</T>
                    </MenuItem>
                    {rooms.length > 1 ? (
                      <>
                        <MenuSeparator />
                        <MenuItem
                          disabled={!canDeleteRoom || busyRoomId === room.id}
                          onClick={() => void handleDeleteRoom(room)}
                        >
                          <Trash2Icon />
                          <T>Delete room</T>
                        </MenuItem>
                      </>
                    ) : null}
                  </MenuPopup>
                </Menu>
              </div>
            );
          })}
        </div>

        <div className="ml-auto shrink-0 py-1.5 pl-2">
          <Button
            size="xs"
            variant="ghost"
            disabled={!canUpsertRoom}
            onClick={() => setRoomDialog({ room: null })}
          >
            <PlusIcon className="size-3.5" />
            <T>New room</T>
          </Button>
        </div>
      </div>

      {/* Conversation Stream */}
      <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {!selectedRoom ? (
          <div className="flex h-full items-center justify-center">
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <MessageSquareIcon />
                </EmptyMedia>
                <EmptyTitle>
                  <T>No rooms yet</T>
                </EmptyTitle>
                <EmptyDescription>
                  <T>Create a room to start chatting with the bots in this group.</T>
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          </div>
        ) : messagesQuery.error ? (
          <p className="text-sm text-destructive" role="status">
            {messagesQuery.error}
          </p>
        ) : !messagesQuery.data ? (
          <p className="text-sm text-muted-foreground" role="status">
            <T>Loading room messages…</T>
          </p>
        ) : roomMessages.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <MessageSquareIcon />
                </EmptyMedia>
                <EmptyTitle>
                  <T>No messages yet</T>
                </EmptyTitle>
                <EmptyDescription>
                  {group.settings.mentionOnly ? (
                    <T>Mention a member with @name, @slug, or @all to wake bots in this room.</T>
                  ) : (
                    <T>
                      Send a message to wake all members in this room, or target specific bots with
                      @mention.
                    </T>
                  )}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-3">
            {roomMessages.map((entry) => {
              const deliveries = entry.deliveries ?? deliveriesByMessage[entry.id] ?? [];
              if (entry.senderKind === "bot") {
                const senderBot = entry.senderBotId ? botById.get(entry.senderBotId) : undefined;
                const senderMember = entry.senderBotId
                  ? memberById.get(entry.senderBotId)
                  : undefined;
                const senderState = entry.senderBotId
                  ? stateByMember.get(entry.senderBotId)
                  : undefined;
                const senderSlug = senderBot?.slug ?? senderMember?.slug;
                const senderStatus =
                  senderState?.status === "needs_you"
                    ? "needs_you"
                    : senderState?.status === "running"
                      ? "running"
                      : null;
                return (
                  <article
                    key={entry.id}
                    className="flex items-start gap-3 rounded-xl border border-border/60 bg-card/60 px-3.5 py-3"
                  >
                    <BotAvatar
                      bot={senderBot}
                      avatar={senderMember?.avatar}
                      seed={{
                        id: entry.senderBotId,
                        slug: senderSlug,
                        name: entry.senderBotId ? memberName(entry.senderBotId) : "bot",
                      }}
                      size="sm"
                      status={senderStatus}
                      className="mt-0.5"
                    />
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                          <span className="truncate text-xs font-semibold text-foreground">
                            {entry.senderBotId ? memberName(entry.senderBotId) : gt("Bot")}
                          </span>
                          {senderSlug ? (
                            <span className="text-2xs text-muted-foreground">@{senderSlug}</span>
                          ) : null}
                          {entry.sourceKind === "automation" ? (
                            <Badge variant="outline" size="sm">
                              <T>Automation</T>
                            </Badge>
                          ) : null}
                          {entry.status && entry.status !== "succeeded" ? (
                            <Badge variant={botRunStatusVariant(entry.status)} size="sm">
                              {messages(BOT_RUN_STATUS_LABELS[entry.status])}
                            </Badge>
                          ) : null}
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <span className="text-2xs text-muted-foreground">
                            {dateFormat.format(new Date(entry.createdAt))}
                          </span>
                          {entry.sourceThreadId ? (
                            <Link
                              to="/$environmentId/$threadId"
                              params={buildThreadRouteParams(
                                scopeThreadRef(environmentId, entry.sourceThreadId),
                              )}
                              className="inline-flex items-center gap-0.5 text-2xs font-medium text-primary hover:underline"
                            >
                              <T>View worker</T>
                              <ArrowUpRightIcon className="size-3" />
                            </Link>
                          ) : null}
                        </div>
                      </div>
                      <p className="whitespace-pre-wrap break-words text-sm text-foreground">
                        {entry.text}
                      </p>
                      {entry.mentionBotIds.length > 0 ? (
                        <div className="flex flex-wrap items-center gap-1">
                          {entry.mentionBotIds.map((botId) => (
                            <Badge key={botId} variant="secondary" size="sm">
                              @{memberName(botId)}
                            </Badge>
                          ))}
                        </div>
                      ) : null}
                      {deliveries.length > 0 ? (
                        <div className="flex flex-wrap items-center gap-1 pt-0.5">
                          {deliveries.map((delivery) => (
                            <Badge
                              key={`${entry.id}:${delivery.botId}`}
                              variant={
                                delivery.status ? botRunStatusVariant(delivery.status) : "outline"
                              }
                              size="sm"
                            >
                              {memberName(delivery.botId)} ·{" "}
                              {delivery.status
                                ? messages(BOT_RUN_STATUS_LABELS[delivery.status])
                                : delivery.delivery
                                  ? messages(BOT_GROUP_DELIVERY_LABELS[delivery.delivery])
                                  : gt("Queued")}
                            </Badge>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  </article>
                );
              }

              return (
                <article
                  key={entry.id}
                  className="ml-auto max-w-2xl space-y-1.5 rounded-xl border border-primary/25 bg-primary/5 px-3.5 py-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-2xs text-muted-foreground">
                    <span className="font-medium text-foreground">
                      <T>You</T>
                    </span>
                    <span>{dateFormat.format(new Date(entry.createdAt))}</span>
                  </div>
                  <p className="whitespace-pre-wrap break-words text-sm text-foreground">
                    {entry.text}
                  </p>
                  {entry.mentionBotIds.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1">
                      {entry.mentionBotIds.map((botId) => (
                        <Badge key={botId} variant="secondary" size="sm">
                          @{memberName(botId)}
                        </Badge>
                      ))}
                    </div>
                  ) : null}
                  {deliveries.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1 pt-0.5">
                      {deliveries.map((delivery) => (
                        <Badge
                          key={`${entry.id}:${delivery.botId}`}
                          variant={
                            delivery.status ? botRunStatusVariant(delivery.status) : "outline"
                          }
                          size="sm"
                        >
                          {memberName(delivery.botId)} ·{" "}
                          {delivery.status
                            ? messages(BOT_RUN_STATUS_LABELS[delivery.status])
                            : delivery.delivery
                              ? messages(BOT_GROUP_DELIVERY_LABELS[delivery.delivery])
                              : gt("Queued")}
                        </Badge>
                      ))}
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Live Working Strip */}
      {activeMembers.length > 0 ? (
        <div
          data-testid="bot-group-working-strip"
          className="flex shrink-0 items-center gap-2 border-t border-border/50 bg-muted/30 px-4 py-1.5 text-xs text-muted-foreground"
        >
          <div className="flex items-center -space-x-1">
            {activeMembers.slice(0, 4).map((state) => {
              const bot = botById.get(state.botId);
              const member = memberById.get(state.botId);
              return (
                <BotAvatar
                  key={state.botId}
                  bot={bot}
                  avatar={member?.avatar}
                  seed={{ id: state.botId, slug: member?.slug, name: memberName(state.botId) }}
                  size="xs"
                  status={state.status === "needs_you" ? "needs_you" : "running"}
                />
              );
            })}
          </div>
          <span className="truncate">
            {gt("{names} working…", {
              names: activeMembers.map((state) => memberName(state.botId)).join(", "),
            })}
          </span>
        </div>
      ) : null}

      {/* Unified Bottom Composer */}
      <div className="shrink-0 border-t border-border/60 bg-background/90 px-4 py-3">
        <div className="mx-auto max-w-3xl space-y-2">
          {members.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                aria-pressed={mentionAllSelected}
                onClick={toggleAllChip}
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-2xs font-medium transition-colors",
                  mentionAllSelected
                    ? "border-primary bg-primary/15 text-foreground"
                    : "border-border/70 bg-card/50 text-muted-foreground hover:text-foreground",
                )}
              >
                @all
              </button>
              {members.map((member) => {
                const selected = !mentionAllSelected && explicitMentionIds.includes(member.botId);
                const bot = botById.get(member.botId);
                return (
                  <button
                    key={member.botId}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => toggleMentionChip(member.botId)}
                    className={cn(
                      "inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2 py-0.5 text-2xs font-medium transition-colors",
                      selected
                        ? "border-primary bg-primary/15 text-foreground"
                        : "border-border/70 bg-card/50 text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <BotAvatar
                      bot={bot}
                      avatar={member.avatar}
                      seed={{ id: member.botId, slug: member.slug, name: member.name }}
                      size="xs"
                    />
                    <span className="max-w-28 truncate">@{member.slug ?? member.name}</span>
                  </button>
                );
              })}
            </div>
          ) : null}

          <div className="flex items-end gap-2">
            <Textarea
              rows={2}
              maxLength={BOT_GROUP_MESSAGE_MAX_CHARS}
              disabled={!selectedRoom || !canSendMessage || sending}
              aria-label={gt("Message {room}", { room: selectedRoom?.name ?? group.name })}
              placeholder={
                group.settings.mentionOnly
                  ? gt("Message #{room} (mention @name, @slug, or @all)…", {
                      room: selectedRoom?.name ?? group.name,
                    })
                  : gt("Message #{room}…", { room: selectedRoom?.name ?? group.name })
              }
              value={messageText}
              onChange={(event) => {
                sendRequestId.current = null;
                setMessageText(event.target.value);
                setComposerError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  void sendMessage();
                }
              }}
            />
            <Button
              size="sm"
              disabled={
                !selectedRoom || !canSendMessage || sending || messageText.trim().length === 0
              }
              aria-label={gt("Send message")}
              onClick={() => void sendMessage()}
            >
              <SendIcon className="size-3.5" />
              <T>Send</T>
            </Button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-2xs text-muted-foreground">
            <span>
              {mentionPreview.length > 0
                ? gt("Will wake: {names}", {
                    names: mentionPreview.map((id) => `@${memberName(id)}`).join(", "),
                  })
                : group.settings.mentionOnly
                  ? gt("Mention-only mode: select @all or a member to wake bots.")
                  : gt("Unmentioned messages wake up to {count} members.", {
                      count: Math.min(members.length, BOT_GROUP_MAX_FANOUT),
                    })}
            </span>
            <span>
              <T>Enter to send · Shift+Enter for newline</T>
            </span>
          </div>

          {composerError ? (
            <p className="text-xs text-destructive" role="alert">
              {composerError}
            </p>
          ) : null}
        </div>
      </div>

      {roomDialog !== null ? (
        <BotGroupRoomEditorDialog
          environmentId={environmentId}
          groupId={group.id}
          room={roomDialog.room}
          onSaved={(savedRoom) => {
            onSelectRoom(savedRoom.id);
          }}
          onClose={() => setRoomDialog(null)}
        />
      ) : null}
    </div>
  );
}

function BotGroupRoomEditorDialog({
  environmentId,
  groupId,
  room,
  onSaved,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly groupId: BotGroup["id"];
  readonly room: BotGroupRoom | null;
  readonly onSaved: (room: BotGroupRoom) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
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

  const followUpOptions: ReadonlyArray<BotGroupFollowUpChoice> = ["inherit", "steer", "queue"];

  const submit = async () => {
    if (saving || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) return;
    const issues = botGroupRoomDraftIssues(draft);
    if (issues.length > 0) {
      setError(roomIssueMessage(issues[0]!, gt));
      return;
    }
    if (room === null && requestIdRef.current === null) {
      requestIdRef.current = randomUUID();
    }
    const input = botGroupRoomDraftToUpsertInput(
      draft,
      groupId,
      room === null ? (requestIdRef.current ?? undefined) : undefined,
    );
    if (input === null) return;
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
    onSaved(result.value.room);
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : !saving && onClose())}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>{room ? gt("Edit room") : gt("New room")}</DialogTitle>
          <DialogDescription>
            <T>Organize conversations for this bot group into focused rooms.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <fieldset disabled={saving} className="min-w-0 space-y-3">
            <Field label={gt("Room name")} htmlFor="bot-group-room-name">
              <Input
                id="bot-group-room-name"
                maxLength={BOT_GROUP_NAME_MAX_CHARS}
                placeholder={gt("e.g. Triage")}
                value={draft.name}
                onChange={(event) => {
                  requestIdRef.current = null;
                  setDraft((current) => ({ ...current, name: event.target.value }));
                }}
              />
            </Field>
            <Field label={gt("Follow-up policy")} htmlFor="bot-group-room-followup">
              <Select
                value={draft.followUpPolicy}
                onValueChange={(value) => {
                  requestIdRef.current = null;
                  setDraft((current) => ({
                    ...current,
                    followUpPolicy: (value ?? "inherit") as BotGroupFollowUpChoice,
                  }));
                }}
              >
                <SelectTrigger size="sm" id="bot-group-room-followup">
                  <SelectValue>
                    {draft.followUpPolicy === "inherit"
                      ? gt("Inherit group setting")
                      : messages(
                          FOLLOW_UP_POLICY_LABELS[draft.followUpPolicy as BotFollowUpPolicy],
                        )}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {followUpOptions.map((option) => (
                    <SelectItem key={option} value={option}>
                      {option === "inherit"
                        ? gt("Inherit group setting")
                        : messages(FOLLOW_UP_POLICY_LABELS[option])}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
              {draft.followUpPolicy !== "inherit" ? (
                <p className="text-xs text-muted-foreground">
                  {messages(FOLLOW_UP_POLICY_DESCRIPTIONS[draft.followUpPolicy])}
                </p>
              ) : null}
            </Field>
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
          <Button size="sm" disabled={saving} onClick={() => void submit()}>
            {saving ? gt("Saving…") : room ? gt("Save room") : gt("Create room")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
