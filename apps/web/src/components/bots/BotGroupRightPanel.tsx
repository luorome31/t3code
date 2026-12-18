import {
  botGroupItemApprovalReplyInput,
  botGroupItemReplyInput,
  botGroupItemResumeInput,
  botGroupItemUserInputReplyInput,
  botGroupMemberExecutionStates,
  botGroupMemberNameMap,
  botItemCanReply,
  botItemCanResume,
  botItemHasLiveRuntimeRequest,
  botItemIsTerminal,
  botItemStatusTransitions,
} from "@t3tools/client-runtime/bots";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  BOT_GROUP_MAX_MEMBERS,
  type Bot,
  type BotGroup,
  type BotGroupItem,
  type BotGroupItemAssignee,
  type BotGroupItemHandoff,
  type BotGroupItemReplyInput,
  type BotGroupItemUpsertInput,
  type BotGroupMember,
  type BotGroupMemberExecutionState,
  type BotGroupRoom,
  type BotGroupRoomId,
  type BotId,
  type BotItemStatus,
  type EnvironmentId,
  type ProviderApprovalDecision,
  type ProviderUserInputAnswers,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT, useLocale, useMessages } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowRightLeftIcon,
  ArrowUpRightIcon,
  CalendarClockIcon,
  HomeIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
  UserMinusIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import {
  BOT_GROUP_RIGHT_PANEL_TABS,
  selectBotGroupRightPanelState,
  useBotRightPanelStore,
  type BotGroupRightPanelTab,
} from "../../botRightPanelStore";
import { buildBotHomeRouteParams } from "../../botRoutes";
import { requestConfirmDialog } from "../../confirmDialog";
import { cn, randomUUID } from "../../lib/utils";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { BotAvatar } from "./BotAvatar";
import { BotGroupAutomationsPanel } from "./BotGroupAutomationsPanel";
import { BotGroupItemDialog, BotGroupItemHandoffDialog } from "./BotGroupItemsPanel";
import {
  botGroupHandoffsByItem,
  botGroupItemHandoffTargets,
  botGroupItemStatusChangeInput,
  groupBotGroupItems,
} from "./botGroups.logic";
import { BotItemInteractiveControls } from "./BotItemInteractiveControls";
import { botActionErrorText } from "./botPanelHelpers";
import {
  BOT_GROUP_MEMBER_STATUS_LABELS,
  BOT_ITEM_ASSIGNEE_LABELS,
  BOT_ITEM_STATUS_LABELS,
  botGroupMemberStatusVariant,
  botItemStatusBadgeVariant,
} from "./botPanelLabels";

type GroupItemsFilter = "all" | "needs_you" | "active" | "done";

function statusDotClassName(status: BotItemStatus): string {
  switch (status) {
    case "needs_you":
      return "bg-warning";
    case "in_progress":
      return "bg-info";
    case "waiting":
      return "bg-muted-foreground";
    case "open":
      return "bg-muted-foreground/70";
    case "done":
      return "bg-success";
    case "closed":
      return "bg-muted-foreground/40";
  }
}

export function BotGroupRightPanel({
  environmentId,
  group,
  groupKey,
  members,
  bots,
  rooms,
  selectedRoomId,
  memberStates,
  items,
  handoffs,
  onGroupChanged,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly group: BotGroup;
  readonly groupKey: string;
  readonly members: ReadonlyArray<BotGroupMember>;
  readonly bots: ReadonlyArray<Bot>;
  readonly rooms: ReadonlyArray<BotGroupRoom>;
  readonly selectedRoomId: BotGroupRoomId | null;
  readonly memberStates: ReadonlyArray<BotGroupMemberExecutionState>;
  readonly items: ReadonlyArray<BotGroupItem>;
  readonly handoffs: ReadonlyArray<BotGroupItemHandoff>;
  readonly onGroupChanged: () => void;
  readonly onClose?: (() => void) | undefined;
}) {
  const gt = useGT();
  const byGroupKey = useBotRightPanelStore((state) => state.byGroupKey);
  const setGroupTab = useBotRightPanelStore((state) => state.setGroupTab);
  const openGroupItem = useBotRightPanelStore((state) => state.openGroupItem);
  const closeGroupItem = useBotRightPanelStore((state) => state.closeGroupItem);
  const panelState = selectBotGroupRightPanelState(byGroupKey, groupKey);

  const sections = groupBotGroupItems(items);
  const needsYouCount = sections.needsYou.length;

  const tabMeta: Readonly<
    Record<
      BotGroupRightPanelTab,
      {
        readonly label: string;
        readonly icon: typeof HomeIcon;
        readonly badge?: number | undefined;
      }
    >
  > = {
    home: { label: gt("Home"), icon: HomeIcon, badge: needsYouCount },
    members: { label: gt("Members"), icon: UsersIcon, badge: members.length },
    automations: { label: gt("Automations"), icon: CalendarClockIcon },
  };

  return (
    <aside
      data-testid="bot-group-right-panel"
      aria-label={gt("Bot group inspector")}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      {/* Segmented Top Tabs */}
      <div className="flex shrink-0 items-center gap-1 border-b border-border/60 px-2.5 py-2">
        <div
          role="tablist"
          aria-label={gt("Bot group inspector tabs")}
          className="grid min-w-0 flex-1 grid-cols-3 gap-0.5 rounded-lg bg-muted/60 p-0.5"
        >
          {BOT_GROUP_RIGHT_PANEL_TABS.map((tab) => {
            const meta = tabMeta[tab];
            const Icon = meta.icon;
            const active = panelState.tab === tab;
            return (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setGroupTab(groupKey, tab)}
                className={cn(
                  "flex cursor-pointer items-center justify-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors",
                  active
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="size-3.5 shrink-0" />
                <span className="truncate">{meta.label}</span>
                {tab === "home" && (meta.badge ?? 0) > 0 ? (
                  <span className="shrink-0 rounded-full bg-warning/15 px-1.5 text-2xs font-medium text-warning">
                    {meta.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>

        {onClose ? (
          <Button size="icon-xs" variant="ghost" aria-label={gt("Close panel")} onClick={onClose}>
            <XIcon className="size-3.5" />
          </Button>
        ) : null}
      </div>

      {/* Tab Body */}
      {panelState.tab === "home" ? (
        <GroupRightHomeTab
          environmentId={environmentId}
          group={group}
          members={members}
          bots={bots}
          rooms={rooms}
          selectedRoomId={selectedRoomId}
          items={items}
          handoffs={handoffs}
          selectedItemId={panelState.selectedItemId}
          onSelectItem={(itemId) => openGroupItem(groupKey, itemId)}
          onCloseItem={() => closeGroupItem(groupKey)}
        />
      ) : panelState.tab === "members" ? (
        <GroupRightMembersTab
          environmentId={environmentId}
          group={group}
          members={members}
          bots={bots}
          memberStates={memberStates}
          onGroupChanged={onGroupChanged}
        />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          <BotGroupAutomationsPanel
            environmentId={environmentId}
            group={group}
            members={members}
            rooms={rooms}
            selectedRoomId={selectedRoomId}
          />
        </div>
      )}
    </aside>
  );
}

function GroupRightHomeTab({
  environmentId,
  group,
  members,
  bots,
  rooms,
  selectedRoomId,
  items,
  handoffs,
  selectedItemId,
  onSelectItem,
  onCloseItem,
}: {
  readonly environmentId: EnvironmentId;
  readonly group: BotGroup;
  readonly members: ReadonlyArray<BotGroupMember>;
  readonly bots: ReadonlyArray<Bot>;
  readonly rooms: ReadonlyArray<BotGroupRoom>;
  readonly selectedRoomId: BotGroupRoomId | null;
  readonly items: ReadonlyArray<BotGroupItem>;
  readonly handoffs: ReadonlyArray<BotGroupItemHandoff>;
  readonly selectedItemId: BotGroupItem["id"] | null;
  readonly onSelectItem: (itemId: BotGroupItem["id"]) => void;
  readonly onCloseItem: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const [filter, setFilter] = useState<GroupItemsFilter>("all");
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<
    | { readonly kind: "create" }
    | { readonly kind: "edit"; readonly item: BotGroupItem }
    | { readonly kind: "handoff"; readonly item: BotGroupItem }
    | null
  >(null);
  const replyRequestIds = useRef(new Map<string, string>());

  const canEdit = useAtomValue(serverEnvironment.botsGroupItemUpsert.permissionAtom(environmentId));
  const canHandoff = useAtomValue(
    serverEnvironment.botsGroupItemHandoff.permissionAtom(environmentId),
  );
  const canDelete = useAtomValue(
    serverEnvironment.botsGroupItemDelete.permissionAtom(environmentId),
  );

  const upsertItem = useAtomCommand(serverEnvironment.botsGroupItemUpsert, {
    label: "bot group item upsert",
    reportFailure: false,
  });
  const deleteItem = useAtomCommand(serverEnvironment.botsGroupItemDelete, {
    label: "bot group item delete",
    reportFailure: false,
  });
  const handoffItem = useAtomCommand(serverEnvironment.botsGroupItemHandoff, {
    label: "bot group item handoff",
    reportFailure: false,
  });
  const replyItem = useAtomCommand(serverEnvironment.botsGroupItemReply, {
    label: "bot group item reply",
    reportFailure: false,
  });

  const memberNames = botGroupMemberNameMap(members, bots);
  const assigneeName = (assignee: BotGroupItemAssignee): string =>
    assignee.kind === "user"
      ? messages(BOT_ITEM_ASSIGNEE_LABELS.user)
      : `@${memberNames.get(assignee.botId) ?? assignee.botId}`;
  const roomName = (roomId: BotGroupRoomId | undefined): string =>
    roomId === undefined
      ? gt("Whole group")
      : (rooms.find((room) => room.id === roomId)?.name ?? roomId);
  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  const handoffsByItem = botGroupHandoffsByItem(handoffs);

  const guard = (allowed: boolean) =>
    allowed && readEnvironmentScope(environmentId, AuthOrchestrationOperateScope);

  const reportError = (title: string, cause: unknown) => {
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title,
        description: botActionErrorText(cause),
      }),
    );
  };

  const handleSaveItem = async (
    input: BotGroupItemUpsertInput,
  ): Promise<string | null | undefined> => {
    if (!guard(canEdit)) return undefined;
    const result = await upsertItem({ environmentId, input });
    if (result._tag === "Failure") {
      if (isAtomCommandInterrupted(result)) return undefined;
      return botActionErrorText(squashAtomCommandFailure(result));
    }
    return null;
  };

  const handleStatusChange = async (item: BotGroupItem, status: BotItemStatus) => {
    if (!guard(canEdit)) return;
    const input = botGroupItemStatusChangeInput(item, status);
    if (input === null) {
      reportError(gt("Could not update item"), gt("This item needs a waiting reason first."));
      return;
    }
    const result = await upsertItem({ environmentId, input });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      reportError(gt("Could not update item"), squashAtomCommandFailure(result));
    }
  };

  const handleDeleteItem = async (item: BotGroupItem) => {
    if (!guard(canDelete)) return;
    const message = `${gt('Delete "{title}"?', { title: item.title })}\n${gt("This also deletes its handoff history and cannot be undone.")}`;
    const confirmed =
      (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message);
    if (!confirmed) return;
    const result = await deleteItem({ environmentId, input: { itemId: item.id } });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      reportError(gt("Could not delete item"), squashAtomCommandFailure(result));
      return;
    }
    if (selectedItemId === item.id) {
      onCloseItem();
    }
  };

  const handleHandoff = async (
    item: BotGroupItem,
    to: BotGroupItemAssignee,
    note: string,
    clientRequestId: string,
  ): Promise<string | null | undefined> => {
    if (!guard(canHandoff)) return undefined;
    const trimmed = note.trim();
    const result = await handoffItem({
      environmentId,
      input: {
        itemId: item.id,
        to,
        ...(trimmed.length > 0 ? { note: trimmed } : {}),
        clientRequestId,
      },
    });
    if (result._tag === "Failure") {
      if (isAtomCommandInterrupted(result)) return undefined;
      return botActionErrorText(squashAtomCommandFailure(result));
    }
    return null;
  };

  const submitReply = async (
    item: BotGroupItem,
    key: string,
    buildInput: (requestId: string) => BotGroupItemReplyInput,
  ) => {
    if (!guard(canEdit) || busyItemId !== null) return;
    setBusyItemId(item.id);
    const requestId = replyRequestIds.current.get(key) ?? randomUUID();
    replyRequestIds.current.set(key, requestId);
    const result = await replyItem({
      environmentId,
      input: buildInput(requestId),
    });
    setBusyItemId(null);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        reportError(gt("Could not reply to item"), squashAtomCommandFailure(result));
      }
      return;
    }
    replyRequestIds.current.delete(key);
  };

  const selectedItem = selectedItemId
    ? (items.find((item) => item.id === selectedItemId) ?? null)
    : null;

  const sections = groupBotGroupItems(items);
  const filteredItems: ReadonlyArray<BotGroupItem> = (() => {
    switch (filter) {
      case "needs_you":
        return sections.needsYou;
      case "active":
        return [
          ...sections.needsYou,
          ...sections.inProgress,
          ...sections.waiting,
          ...sections.planned,
        ];
      case "done":
        return sections.closed;
      case "all":
      default:
        return [
          ...sections.needsYou,
          ...sections.inProgress,
          ...sections.waiting,
          ...sections.planned,
          ...sections.closed,
        ];
    }
  })();

  const filterOptions: ReadonlyArray<{ readonly id: GroupItemsFilter; readonly label: string }> = [
    { id: "all", label: gt("All") },
    { id: "needs_you", label: gt("Needs you") },
    { id: "active", label: gt("Active") },
    { id: "done", label: gt("Done") },
  ];

  // Level-2 In-Place Group Item Detail Drawer
  if (selectedItem !== null) {
    const itemHandoffs = handoffsByItem.get(selectedItem.id) ?? [];
    const handoffTargets = botGroupItemHandoffTargets(selectedItem, members);
    const liveRequest = botItemHasLiveRuntimeRequest(selectedItem);
    const transitions = botItemStatusTransitions(selectedItem.status).filter(
      (status) => !(liveRequest && (status === "in_progress" || status === "open")),
    );
    const showReplyFooter =
      botItemCanReply(selectedItem) || liveRequest || botItemCanResume(selectedItem);

    return (
      <div
        data-testid="bot-group-item-detail"
        className="flex min-h-0 flex-1 flex-col overflow-hidden"
      >
        {/* Top Drawer Bar */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 px-3 py-2">
          <Button size="xs" variant="ghost" onClick={onCloseItem}>
            <ArrowLeftIcon className="size-3.5" />
            <T>Back to items</T>
          </Button>
          <div className="flex items-center gap-1">
            {handoffTargets.length > 0 && canHandoff ? (
              <Button
                size="xs"
                variant="outline"
                onClick={() => setDialog({ kind: "handoff", item: selectedItem })}
              >
                <ArrowRightLeftIcon className="size-3.5" />
                <T>Hand off</T>
              </Button>
            ) : null}
            <Menu>
              <MenuTrigger
                render={<Button size="icon-xs" variant="ghost" aria-label={gt("Item actions")} />}
              >
                <MoreHorizontalIcon className="size-3.5" />
              </MenuTrigger>
              <MenuPopup align="end">
                <MenuItem
                  disabled={!canEdit}
                  onClick={() => setDialog({ kind: "edit", item: selectedItem })}
                >
                  <PencilIcon />
                  <T>Edit item</T>
                </MenuItem>
                {transitions.map((status) => (
                  <MenuItem
                    key={status}
                    disabled={!canEdit}
                    onClick={() => void handleStatusChange(selectedItem, status)}
                  >
                    {gt("Mark {status}", {
                      status: messages(BOT_ITEM_STATUS_LABELS[status]),
                    })}
                  </MenuItem>
                ))}
                {canDelete ? (
                  <>
                    <MenuSeparator />
                    <MenuItem onClick={() => void handleDeleteItem(selectedItem)}>
                      <Trash2Icon />
                      <T>Delete item</T>
                    </MenuItem>
                  </>
                ) : null}
              </MenuPopup>
            </Menu>
          </div>
        </div>

        {/* Scrollable Detail Content */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant={botItemStatusBadgeVariant(selectedItem.status)} size="sm">
                {messages(BOT_ITEM_STATUS_LABELS[selectedItem.status])}
              </Badge>
              <Badge variant="outline" size="sm">
                {assigneeName(selectedItem.assignee)}
              </Badge>
              <Badge variant="outline" size="sm">
                {roomName(selectedItem.roomId)}
              </Badge>
            </div>
            <h3 className="text-sm font-semibold text-foreground">{selectedItem.title}</h3>
            {selectedItem.waitingReason ? (
              <p className="rounded-md border border-warning/30 bg-warning/10 px-2.5 py-1.5 text-xs text-foreground">
                {selectedItem.waitingReason}
              </p>
            ) : null}
            {selectedItem.body.trim().length > 0 ? (
              <p className="whitespace-pre-wrap break-words text-xs text-muted-foreground">
                {selectedItem.body}
              </p>
            ) : null}
            {selectedItem.sourceThreadId ? (
              <Link
                to="/$environmentId/$threadId"
                params={buildThreadRouteParams(
                  scopeThreadRef(environmentId, selectedItem.sourceThreadId),
                )}
                className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
              >
                <T>Open source worker</T>
                <ArrowUpRightIcon className="size-3.5" />
              </Link>
            ) : null}
          </div>

          {/* Handoff & Activity History */}
          <div className="space-y-2 border-t border-border/60 pt-3">
            <h4 className="text-xs font-medium text-muted-foreground">
              <T>Activity & handoffs</T>
            </h4>
            {itemHandoffs.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                <T>No handoffs recorded yet.</T>
              </p>
            ) : (
              <ul className="space-y-2">
                {itemHandoffs.map((handoff) => (
                  <li
                    key={handoff.id}
                    className="rounded-lg border border-border/60 bg-card/50 px-2.5 py-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1 text-2xs text-muted-foreground">
                      <span className="font-medium text-foreground">
                        {gt("{from} → {to}", {
                          from: assigneeName(handoff.from),
                          to: assigneeName(handoff.to),
                        })}
                      </span>
                      <span>{dateFormat.format(new Date(handoff.createdAt))}</span>
                    </div>
                    {handoff.note ? (
                      <p className="mt-1 whitespace-pre-wrap text-xs text-muted-foreground">
                        {handoff.note}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {/* Pinned Bottom Decision / Approval / Reply Footer */}
        {showReplyFooter && !botItemIsTerminal(selectedItem) ? (
          <div className="shrink-0 border-t border-border/60 bg-background/95 p-3">
            <BotItemInteractiveControls
              environmentId={environmentId}
              item={selectedItem}
              targetThreadId={selectedItem.sourceThreadId ?? null}
              canOperate={canEdit}
              busy={busyItemId === selectedItem.id}
              onTextReply={(text) =>
                void submitReply(
                  selectedItem,
                  `${selectedItem.id}:text:${text.trim()}`,
                  (requestId) => botGroupItemReplyInput(selectedItem.id, text.trim(), requestId),
                )
              }
              onApprovalReply={(decision: ProviderApprovalDecision, text?: string) =>
                void submitReply(
                  selectedItem,
                  `${selectedItem.id}:approval:${decision}:${text?.trim() ?? ""}`,
                  (requestId) =>
                    botGroupItemApprovalReplyInput(selectedItem.id, decision, {
                      ...(text && text.trim().length > 0 ? { text: text.trim() } : {}),
                      clientRequestId: requestId,
                    }),
                )
              }
              onUserInputReply={(answers: ProviderUserInputAnswers) =>
                void submitReply(
                  selectedItem,
                  `${selectedItem.id}:user_input:${JSON.stringify(answers)}`,
                  (requestId) =>
                    botGroupItemUserInputReplyInput(selectedItem.id, answers, {
                      clientRequestId: requestId,
                    }),
                )
              }
              onResume={(text?: string) =>
                void submitReply(
                  selectedItem,
                  `${selectedItem.id}:resume:${text?.trim() ?? ""}`,
                  (requestId) =>
                    botGroupItemResumeInput(selectedItem.id, {
                      ...(text && text.trim().length > 0 ? { text: text.trim() } : {}),
                      clientRequestId: requestId,
                    }),
                )
              }
            />
          </div>
        ) : null}

        {dialog?.kind === "edit" ? (
          <BotGroupItemDialog
            groupId={group.id}
            item={dialog.item}
            members={members}
            rooms={rooms}
            defaultRoomId={selectedRoomId ?? ""}
            onClose={() => setDialog(null)}
            onSave={handleSaveItem}
          />
        ) : null}

        {dialog?.kind === "handoff" ? (
          <BotGroupItemHandoffDialog
            item={dialog.item}
            members={members}
            onClose={() => setDialog(null)}
            onConfirm={(to, note, requestId) => handleHandoff(dialog.item, to, note, requestId)}
          />
        ) : null}
      </div>
    );
  }

  // Level-1 Compact Group Items List
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 px-3 py-2">
        <div
          className="flex flex-wrap items-center gap-1"
          role="group"
          aria-label={gt("Filter items")}
        >
          {filterOptions.map((option) => (
            <button
              key={option.id}
              type="button"
              aria-pressed={filter === option.id}
              onClick={() => setFilter(option.id)}
              className={cn(
                "cursor-pointer rounded-full px-2 py-0.5 text-2xs font-medium transition-colors",
                filter === option.id
                  ? "bg-primary/15 text-foreground"
                  : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
        <Button
          size="xs"
          variant="outline"
          disabled={!canEdit}
          onClick={() => setDialog({ kind: "create" })}
        >
          <PlusIcon className="size-3.5" />
          <T>New item</T>
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {filteredItems.length === 0 ? (
          <p className="py-6 text-center text-xs text-muted-foreground">
            <T>No group items in this view.</T>
          </p>
        ) : (
          <ul className="space-y-1.5">
            {filteredItems.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => onSelectItem(item.id)}
                  className="flex w-full cursor-pointer flex-col gap-1 rounded-lg border border-border/60 bg-card/50 px-3 py-2 text-left transition-colors hover:bg-accent/50"
                >
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        "size-2 shrink-0 rounded-full",
                        statusDotClassName(item.status),
                      )}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
                      {item.title}
                    </span>
                    <Badge variant={botItemStatusBadgeVariant(item.status)} size="sm">
                      {messages(BOT_ITEM_STATUS_LABELS[item.status])}
                    </Badge>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 pl-4 text-2xs text-muted-foreground">
                    <span>{assigneeName(item.assignee)}</span>
                    <span>·</span>
                    <span>{roomName(item.roomId)}</span>
                    {item.waitingReason ? (
                      <>
                        <span>·</span>
                        <span className="truncate text-warning">{item.waitingReason}</span>
                      </>
                    ) : null}
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {dialog?.kind === "create" ? (
        <BotGroupItemDialog
          groupId={group.id}
          item={null}
          members={members}
          rooms={rooms}
          defaultRoomId={selectedRoomId ?? ""}
          onClose={() => setDialog(null)}
          onSave={handleSaveItem}
        />
      ) : null}
    </div>
  );
}

function GroupRightMembersTab({
  environmentId,
  group,
  members,
  bots,
  memberStates,
  onGroupChanged,
}: {
  readonly environmentId: EnvironmentId;
  readonly group: BotGroup;
  readonly members: ReadonlyArray<BotGroupMember>;
  readonly bots: ReadonlyArray<Bot>;
  readonly memberStates: ReadonlyArray<BotGroupMemberExecutionState>;
  readonly onGroupChanged: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [selectedBotToAdd, setSelectedBotToAdd] = useState<string>("");
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const canAddMember = useAtomValue(
    serverEnvironment.botsGroupMemberAdd.permissionAtom(environmentId),
  );
  const canRemoveMember = useAtomValue(
    serverEnvironment.botsGroupMemberRemove.permissionAtom(environmentId),
  );
  const canUpsertGroup = useAtomValue(
    serverEnvironment.botsGroupUpsert.permissionAtom(environmentId),
  );

  const addMemberCommand = useAtomCommand(serverEnvironment.botsGroupMemberAdd, {
    label: "bot group member add",
    reportFailure: false,
  });
  const removeMemberCommand = useAtomCommand(serverEnvironment.botsGroupMemberRemove, {
    label: "bot group member remove",
    reportFailure: false,
  });
  const upsertGroupCommand = useAtomCommand(serverEnvironment.botsGroupUpsert, {
    label: "bot group reply mode update",
    reportFailure: false,
  });

  const botById = new Map(bots.map((bot) => [bot.id, bot]));
  const memberIds = new Set(members.map((member) => member.botId));
  const memberStateList = botGroupMemberExecutionStates(
    members.map((member) => member.botId),
    memberStates,
  );
  const stateByMember = new Map(memberStateList.map((state) => [state.botId, state]));
  const availableBots = bots.filter((bot) => !memberIds.has(bot.id));

  const handleAddMember = async () => {
    if (
      busyAction !== null ||
      selectedBotToAdd.length === 0 ||
      !canAddMember ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    setBusyAction("add");
    const result = await addMemberCommand({
      environmentId,
      input: { groupId: group.id, botId: selectedBotToAdd as BotId },
    });
    setBusyAction(null);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt("Could not add member"),
            description: botActionErrorText(squashAtomCommandFailure(result)),
          }),
        );
      }
      return;
    }
    setSelectedBotToAdd("");
    onGroupChanged();
  };

  const handleRemoveMember = async (member: BotGroupMember) => {
    if (
      busyAction !== null ||
      !canRemoveMember ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    const message = `${gt('Remove "{name}" from "{group}"?', { name: member.name, group: group.name })}\n${gt("Their active runs in this group are interrupted, items assigned to them move to you, and their group automations are paused.")}`;
    const confirmed =
      (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message);
    if (!confirmed) return;
    setBusyAction(`remove:${member.botId}`);
    const result = await removeMemberCommand({
      environmentId,
      input: { groupId: group.id, botId: member.botId },
    });
    setBusyAction(null);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt("Could not remove member"),
            description: botActionErrorText(squashAtomCommandFailure(result)),
          }),
        );
      }
      return;
    }
    onGroupChanged();
  };

  const handleToggleMentionOnly = async (mentionOnly: boolean) => {
    if (
      busyAction !== null ||
      !canUpsertGroup ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    setBusyAction("mentionOnly");
    const result = await upsertGroupCommand({
      environmentId,
      input: {
        id: group.id,
        name: group.name,
        homeProjectId: group.homeProjectId,
        settings: {
          ...group.settings,
          mentionOnly,
        },
      },
    });
    setBusyAction(null);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt("Could not update reply mode"),
            description: botActionErrorText(squashAtomCommandFailure(result)),
          }),
        );
      }
      return;
    }
    onGroupChanged();
  };

  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
      {/* Group Reply Mode Quick Switch */}
      <div className="flex items-center justify-between gap-3 rounded-lg border border-border/60 bg-card/50 px-3 py-2.5">
        <div className="min-w-0 space-y-0.5">
          <div className="text-xs font-medium text-foreground">
            <T>Only reply when @mentioned</T>
          </div>
          <p className="text-2xs text-muted-foreground">
            {group.settings.mentionOnly ? (
              <T>Members wake only when mentioned with @name, @slug, or @all.</T>
            ) : (
              <T>Unmentioned messages wake all members in the room.</T>
            )}
          </p>
        </div>
        <Switch
          aria-label={gt("Only reply when @mentioned")}
          disabled={!canUpsertGroup || busyAction !== null}
          checked={group.settings.mentionOnly}
          onCheckedChange={(checked) => void handleToggleMentionOnly(Boolean(checked))}
        />
      </div>

      {/* Add Member Picker */}
      {availableBots.length > 0 && members.length < BOT_GROUP_MAX_MEMBERS && canAddMember ? (
        <div className="flex items-center gap-2">
          <Select
            value={selectedBotToAdd}
            onValueChange={(value) => setSelectedBotToAdd(value ?? "")}
          >
            <SelectTrigger size="sm" aria-label={gt("Select a bot to add")}>
              <SelectValue>
                {selectedBotToAdd
                  ? (availableBots.find((bot) => bot.id === selectedBotToAdd)?.name ??
                    selectedBotToAdd)
                  : gt("Add a member bot…")}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {availableBots.map((bot) => (
                <SelectItem key={bot.id} value={bot.id}>
                  {bot.name}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          <Button
            size="xs"
            variant="outline"
            disabled={selectedBotToAdd.length === 0 || busyAction !== null}
            onClick={() => void handleAddMember()}
          >
            <PlusIcon className="size-3.5" />
            <T>Add</T>
          </Button>
        </div>
      ) : null}

      {/* Member Roster */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
          <span>
            <T>Members</T>
          </span>
          <span>
            {members.length} / {BOT_GROUP_MAX_MEMBERS}
          </span>
        </div>

        {members.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            <T>No bots in this group yet.</T>
          </p>
        ) : (
          <ul className="space-y-1.5">
            {members.map((member) => {
              const bot = botById.get(member.botId);
              const state = stateByMember.get(member.botId);
              const status = state?.status ?? "idle";
              const avatarStatus =
                status === "needs_you" ? "needs_you" : status === "running" ? "running" : null;
              const slug = bot?.slug ?? member.slug;
              return (
                <li
                  key={member.botId}
                  className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-card/50 px-2.5 py-2"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <BotAvatar
                      bot={bot}
                      avatar={member.avatar}
                      seed={{ id: member.botId, slug, name: member.name }}
                      size="sm"
                      status={avatarStatus}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-medium text-foreground">
                          {member.name}
                        </span>
                        <Badge variant={botGroupMemberStatusVariant(status)} size="sm">
                          {messages(BOT_GROUP_MEMBER_STATUS_LABELS[status])}
                        </Badge>
                      </div>
                      {slug ? (
                        <span className="block truncate text-2xs text-muted-foreground">
                          @{slug}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      size="xs"
                      variant="ghost"
                      render={
                        <Link
                          to="/bots/$environmentId/$botId"
                          params={buildBotHomeRouteParams(environmentId, member.botId)}
                        />
                      }
                    >
                      <T>Open bot</T>
                    </Button>
                    {canRemoveMember ? (
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        disabled={busyAction !== null}
                        aria-label={gt("Remove {name}", { name: member.name })}
                        onClick={() => void handleRemoveMember(member)}
                      >
                        <UserMinusIcon className="size-3.5" />
                      </Button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
