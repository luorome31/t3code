import {
  botGroupItemApprovalReplyInput,
  botGroupItemReplyInput,
  botGroupItemResumeInput,
  botGroupItemsForRoom,
  botGroupItemUserInputReplyInput,
  botGroupMemberNameMap,
  botItemCanResume,
  botItemHasLiveRuntimeRequest,
  botItemIsTerminal,
  botItemStatusTransitions,
} from "@t3tools/client-runtime/bots";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  BOT_HANDOFF_NOTE_MAX_CHARS,
  BOT_ITEM_BODY_MAX_CHARS,
  BOT_ITEM_SUGGESTED_REPLIES_MAX,
  BOT_ITEM_SUGGESTED_REPLY_MAX_CHARS,
  BOT_ITEM_TITLE_MAX_CHARS,
  BOT_ITEM_WAITING_REASON_MAX_CHARS,
  type Bot,
  type BotGroupId,
  type BotGroupItem,
  type BotGroupItemAssignee,
  type BotGroupItemReplyInput,
  type BotGroupItemUpsertInput,
  type BotGroupMember,
  type BotGroupRoom,
  type BotGroupRoomId,
  type BotItemStatus,
  type EnvironmentId,
  type ProviderApprovalDecision,
  type ProviderUserInputAnswers,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT, useLocale, useMessages } from "gt-react";
import {
  ArrowRightLeftIcon,
  CheckCircle2Icon,
  CircleDotIcon,
  ClockIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
  RotateCcwIcon,
  Trash2Icon,
} from "lucide-react";
import { useRef, useState } from "react";
import { requestConfirmDialog } from "../../confirmDialog";
import { m } from "../../i18n/messages";
import { randomUUID } from "../../lib/utils";
import { useEnvironmentQuery } from "../../state/query";
import { readEnvironmentScope } from "../../state/session";
import { serverEnvironment } from "../../state/server";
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
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { stackedThreadToast, toastManager } from "../ui/toast";
import {
  BOT_ITEM_ASSIGNEE_LABELS,
  BOT_ITEM_STATUS_LABELS,
  botItemStatusBadgeVariant,
} from "./botPanelLabels";
import { BotItemInteractiveControls } from "./BotItemInteractiveControls";
import {
  botGroupHandoffsByItem,
  botGroupItemDraftIssues,
  botGroupItemDraftToUpsertInput,
  botGroupItemHandoffTargets,
  botGroupItemIsWaiting,
  botGroupItemStatusChangeInput,
  botGroupItemToDraft,
  emptyBotGroupItemDraft,
  groupBotGroupItems,
  type BotGroupItemDraftIssue,
  type BotGroupItemDraftState,
  WHOLE_GROUP_ROOM_VALUE,
} from "./botGroups.logic";

const STATUS_OPTIONS: ReadonlyArray<BotItemStatus> = [
  "open",
  "in_progress",
  "waiting",
  "needs_you",
  "done",
  "closed",
];

function errorText(cause: unknown) {
  return cause instanceof Error ? (thrownErrorMessage(cause, m) ?? cause.message) : String(cause);
}

function reportFailure(title: string, cause: unknown) {
  toastManager.add(stackedThreadToast({ type: "error", title, description: errorText(cause) }));
}

function itemIssueMessage(issue: BotGroupItemDraftIssue, gt: ReturnType<typeof useGT>): string {
  switch (issue) {
    case "title_required":
      return gt("Add a title.");
    case "title_too_long":
      return gt("Use at most {max} characters for the title.", { max: BOT_ITEM_TITLE_MAX_CHARS });
    case "body_too_long":
      return gt("Use at most {max} characters for notes.", { max: BOT_ITEM_BODY_MAX_CHARS });
    case "waiting_reason_required":
      return gt("Explain what this item is waiting for.");
    case "waiting_reason_too_long":
      return gt("Use at most {max} characters for the waiting reason.", {
        max: BOT_ITEM_WAITING_REASON_MAX_CHARS,
      });
    case "too_many_replies":
      return gt("Add at most {count} suggested replies.", {
        count: BOT_ITEM_SUGGESTED_REPLIES_MAX,
      });
    case "reply_too_long":
      return gt("Keep each suggested reply to at most {max} characters.", {
        max: BOT_ITEM_SUGGESTED_REPLY_MAX_CHARS,
      });
  }
}

export function BotGroupItemsPanel({
  environmentId,
  groupId,
  members,
  rooms,
  bots,
  selectedRoomId,
  highlightedItemId,
}: {
  readonly environmentId: EnvironmentId;
  readonly groupId: BotGroupId;
  readonly members: ReadonlyArray<BotGroupMember>;
  readonly rooms: ReadonlyArray<BotGroupRoom>;
  readonly bots: ReadonlyArray<Bot>;
  readonly selectedRoomId: BotGroupRoomId | null;
  readonly highlightedItemId?: BotGroupItem["id"] | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const canEdit = useAtomValue(serverEnvironment.botsGroupItemUpsert.permissionAtom(environmentId));
  const canHandoff = useAtomValue(
    serverEnvironment.botsGroupItemHandoff.permissionAtom(environmentId),
  );
  const canDelete = useAtomValue(
    serverEnvironment.botsGroupItemDelete.permissionAtom(environmentId),
  );
  const itemsQuery = useEnvironmentQuery(
    serverEnvironment.botsGroupItemsSubscribe({ environmentId, input: { groupId } }),
    messages,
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
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const replyRequestIds = useRef(new Map<string, string>());
  const [dialog, setDialog] = useState<
    | { readonly kind: "create" }
    | { readonly kind: "edit"; readonly item: BotGroupItem }
    | { readonly kind: "handoff"; readonly item: BotGroupItem }
    | null
  >(null);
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
  const items = itemsQuery.data?.items ?? [];
  const visibleItems = selectedRoomId ? botGroupItemsForRoom(items, selectedRoomId) : items;
  const sections = groupBotGroupItems(visibleItems);
  const handoffsByItem = botGroupHandoffsByItem(itemsQuery.data?.handoffs ?? []);
  const guard = (allowed: boolean) =>
    allowed && readEnvironmentScope(environmentId, AuthOrchestrationOperateScope);

  const changeStatus = async (item: BotGroupItem, status: BotItemStatus) => {
    if (!guard(canEdit)) return;
    const input = botGroupItemStatusChangeInput(item, status);
    if (input === null) {
      reportFailure(gt("Could not update item"), gt("This item needs a waiting reason first."));
      return;
    }
    const result = await upsertItem({ environmentId, input });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      reportFailure(gt("Could not update item"), squashAtomCommandFailure(result));
    }
  };

  const remove = async (item: BotGroupItem) => {
    if (!guard(canDelete)) return;
    const message = `${gt('Delete "{title}"?', { title: item.title })}\n${gt("This also deletes its handoff history and cannot be undone.")}`;
    const confirmed =
      (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message);
    if (!confirmed) return;
    const result = await deleteItem({ environmentId, input: { itemId: item.id } });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      reportFailure(gt("Could not delete item"), squashAtomCommandFailure(result));
    }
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
        reportFailure(gt("Could not reply to item"), squashAtomCommandFailure(result));
      }
      return;
    }
    replyRequestIds.current.delete(key);
  };

  const reply = async (item: BotGroupItem, text: string) => {
    const trimmed = text.trim();
    if (trimmed.length === 0) return;
    await submitReply(item, `${item.id}:text:${trimmed}`, (requestId) =>
      botGroupItemReplyInput(item.id, trimmed, requestId),
    );
  };

  const replyApproval = async (
    item: BotGroupItem,
    decision: ProviderApprovalDecision,
    text?: string,
  ) => {
    const trimmed = text?.trim() ?? "";
    await submitReply(item, `${item.id}:approval:${decision}:${trimmed}`, (requestId) =>
      botGroupItemApprovalReplyInput(item.id, decision, {
        ...(trimmed.length > 0 ? { text: trimmed } : {}),
        clientRequestId: requestId,
      }),
    );
  };

  const replyUserInput = async (item: BotGroupItem, answers: ProviderUserInputAnswers) => {
    await submitReply(item, `${item.id}:user_input:${JSON.stringify(answers)}`, (requestId) =>
      botGroupItemUserInputReplyInput(item.id, answers, { clientRequestId: requestId }),
    );
  };

  const resumeItem = async (item: BotGroupItem, text?: string) => {
    if (!botItemCanResume(item)) return;
    const trimmed = text?.trim() ?? "";
    await submitReply(item, `${item.id}:resume:${trimmed}`, (requestId) =>
      botGroupItemResumeInput(item.id, {
        ...(trimmed.length > 0 ? { text: trimmed } : {}),
        clientRequestId: requestId,
      }),
    );
  };

  const saveItem = async (input: BotGroupItemUpsertInput): Promise<string | null | undefined> => {
    if (!guard(canEdit)) return gt("You cannot edit group items.");
    const result = await upsertItem({ environmentId, input });
    if (result._tag === "Failure") {
      return isAtomCommandInterrupted(result)
        ? undefined
        : errorText(squashAtomCommandFailure(result));
    }
    return null;
  };

  const confirmHandoff = async (
    item: BotGroupItem,
    to: BotGroupItemAssignee,
    note: string,
    clientRequestId: string,
  ): Promise<string | null | undefined> => {
    if (!guard(canHandoff)) return gt("You cannot hand off group items.");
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
      return isAtomCommandInterrupted(result)
        ? undefined
        : errorText(squashAtomCommandFailure(result));
    }
    return null;
  };

  const describeSection = (
    title: string,
    sectionItems: ReadonlyArray<BotGroupItem>,
    empty: string,
  ) => (
    <div className="space-y-1.5">
      <h4 className="text-xs font-medium text-muted-foreground">
        {title} · {sectionItems.length}
      </h4>
      {sectionItems.length === 0 ? (
        <p className="text-xs text-muted-foreground">{empty}</p>
      ) : (
        <div className="space-y-2">
          {sectionItems.map((item) => {
            const terminal = botItemIsTerminal(item);
            const liveRequest = botItemHasLiveRuntimeRequest(item);
            const handoffTargets = botGroupItemHandoffTargets(item, members);
            const handoffs = handoffsByItem.get(item.id) ?? [];
            const targetThreadId = item.runtimeRequestThreadId ?? item.sourceThreadId ?? null;
            const highlighted = highlightedItemId === item.id;
            return (
              <article
                key={item.id}
                data-highlighted={highlighted ? "true" : undefined}
                ref={
                  highlighted
                    ? (node) => {
                        node?.scrollIntoView({ block: "nearest", behavior: "smooth" });
                      }
                    : undefined
                }
                className={
                  highlighted
                    ? "space-y-2 rounded-md border border-primary/60 bg-accent/30 px-3 py-2 ring-2 ring-primary/30"
                    : "space-y-2 rounded-md border border-border/60 px-3 py-2"
                }
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <p className="text-sm font-medium text-foreground">{item.title}</p>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant={botItemStatusBadgeVariant(item.status)} size="sm">
                        {messages(BOT_ITEM_STATUS_LABELS[item.status])}
                      </Badge>
                      <Badge variant="outline" size="sm">
                        {assigneeName(item.assignee)}
                      </Badge>
                      <Badge variant="outline" size="sm">
                        {roomName(item.roomId)}
                      </Badge>
                      {targetThreadId ? (
                        <Link
                          to="/$environmentId/$threadId"
                          params={buildThreadRouteParams(
                            scopeThreadRef(environmentId, targetThreadId),
                          )}
                          className="text-xs text-muted-foreground underline-offset-2 hover:underline"
                        >
                          <T>View thread</T>
                        </Link>
                      ) : null}
                    </div>
                  </div>
                  <Menu>
                    <MenuTrigger
                      render={
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          disabled={!canEdit && !canDelete && !canHandoff}
                          aria-label={gt("Actions for {title}", { title: item.title })}
                        />
                      }
                    >
                      <MoreHorizontalIcon className="size-4" />
                    </MenuTrigger>
                    <MenuPopup align="end">
                      <MenuItem
                        disabled={!canEdit}
                        onClick={() => setDialog({ kind: "edit", item })}
                      >
                        <PencilIcon />
                        <T>Edit</T>
                      </MenuItem>
                      {terminal ? (
                        <MenuItem
                          disabled={!canEdit}
                          onClick={() => void changeStatus(item, "open")}
                        >
                          <RotateCcwIcon />
                          <T>Reopen</T>
                        </MenuItem>
                      ) : (
                        <>
                          {item.status !== "in_progress" && !liveRequest ? (
                            <MenuItem
                              disabled={!canEdit}
                              onClick={() => void changeStatus(item, "in_progress")}
                            >
                              <CircleDotIcon />
                              <T>Mark in progress</T>
                            </MenuItem>
                          ) : null}
                          <MenuItem
                            disabled={!canEdit}
                            onClick={() => void changeStatus(item, "closed")}
                          >
                            <CheckCircle2Icon />
                            <T>Close item</T>
                          </MenuItem>
                        </>
                      )}
                      {handoffTargets.length > 0 && canHandoff ? (
                        <MenuItem onClick={() => setDialog({ kind: "handoff", item })}>
                          <ArrowRightLeftIcon />
                          <T>Hand off item</T>
                        </MenuItem>
                      ) : null}
                      <MenuSeparator />
                      <MenuItem disabled={!canDelete} onClick={() => void remove(item)}>
                        <Trash2Icon />
                        <T>Delete</T>
                      </MenuItem>
                    </MenuPopup>
                  </Menu>
                </div>
                {item.body.trim().length > 0 ? (
                  <p className="whitespace-pre-wrap text-xs text-muted-foreground">{item.body}</p>
                ) : null}
                {item.waitingReason ? (
                  <p className="flex items-start gap-1.5 text-xs text-foreground">
                    <ClockIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                    <span>{item.waitingReason}</span>
                  </p>
                ) : null}
                <BotItemInteractiveControls
                  environmentId={environmentId}
                  item={item}
                  targetThreadId={targetThreadId}
                  canOperate={canEdit}
                  busy={busyItemId !== null}
                  onTextReply={(text) => void reply(item, text)}
                  onApprovalReply={(decision, text) => void replyApproval(item, decision, text)}
                  onUserInputReply={(answers) => void replyUserInput(item, answers)}
                  onResume={(text) => void resumeItem(item, text)}
                />
                {handoffs.length > 0 ? (
                  <div className="space-y-0.5 border-t border-border/60 pt-1.5">
                    <p className="text-2xs font-medium text-muted-foreground">
                      <T>Handoff history</T>
                    </p>
                    {handoffs.map((handoff) => (
                      <p key={handoff.id} className="text-2xs text-muted-foreground">
                        {assigneeName(handoff.from)} → {assigneeName(handoff.to)}
                        {handoff.note ? ` · ${handoff.note}` : ""} ·{" "}
                        {dateFormat.format(new Date(handoff.createdAt))}
                      </p>
                    ))}
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium">
          <T>Items</T>
        </h3>
        <Button
          size="xs"
          variant="outline"
          disabled={!canEdit}
          onClick={() => setDialog({ kind: "create" })}
        >
          <PlusIcon />
          <T>New item</T>
        </Button>
      </div>
      {itemsQuery.error ? (
        <p className="text-sm text-destructive" role="status">
          {itemsQuery.error}
        </p>
      ) : itemsQuery.data === null ? (
        <p className="text-sm text-muted-foreground" role="status">
          <T>Loading items…</T>
        </p>
      ) : visibleItems.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          <T>No items yet.</T>
        </p>
      ) : (
        <div className="space-y-4">
          {describeSection(gt("Needs you"), sections.needsYou, gt("Nothing needs your reply."))}
          {describeSection(gt("In progress"), sections.inProgress, gt("No items in progress."))}
          {describeSection(gt("Waiting"), sections.waiting, gt("No items are waiting."))}
          {describeSection(gt("Planned"), sections.planned, gt("No planned items."))}
          {describeSection(gt("Closed"), sections.closed, gt("No closed items."))}
        </div>
      )}
      {dialog?.kind === "create" ? (
        <BotGroupItemDialog
          groupId={groupId}
          item={null}
          members={members}
          rooms={rooms}
          defaultRoomId={selectedRoomId ?? ""}
          onClose={() => setDialog(null)}
          onSave={saveItem}
        />
      ) : null}
      {dialog?.kind === "edit" ? (
        <BotGroupItemDialog
          key={dialog.item.id}
          groupId={groupId}
          item={dialog.item}
          members={members}
          rooms={rooms}
          defaultRoomId={dialog.item.roomId ?? ""}
          onClose={() => setDialog(null)}
          onSave={saveItem}
        />
      ) : null}
      {dialog?.kind === "handoff" ? (
        <BotGroupItemHandoffDialog
          item={dialog.item}
          members={members}
          onClose={() => setDialog(null)}
          onConfirm={(to, note, clientRequestId) =>
            confirmHandoff(dialog.item, to, note, clientRequestId)
          }
        />
      ) : null}
    </section>
  );
}

function BotGroupItemDialog({
  groupId,
  item,
  members,
  rooms,
  defaultRoomId,
  onClose,
  onSave,
}: {
  readonly groupId: BotGroupId;
  readonly item: BotGroupItem | null;
  readonly members: ReadonlyArray<BotGroupMember>;
  readonly rooms: ReadonlyArray<BotGroupRoom>;
  readonly defaultRoomId: string;
  readonly onClose: () => void;
  readonly onSave: (input: BotGroupItemUpsertInput) => Promise<string | null | undefined>;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [draft, setDraft] = useState<BotGroupItemDraftState>(() =>
    item ? botGroupItemToDraft(item) : emptyBotGroupItemDraft(defaultRoomId, "user"),
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const requestIdRef = useRef<string | null>(null);
  const waiting = botGroupItemIsWaiting(draft.status);
  const liveRequest = item !== null && botItemHasLiveRuntimeRequest(item);
  const statusOptions =
    item === null
      ? STATUS_OPTIONS
      : STATUS_OPTIONS.filter((option) => {
          if (liveRequest && (option === "in_progress" || option === "open")) return false;
          return option === draft.status || botItemStatusTransitions(item.status).includes(option);
        });
  const update = (patch: Partial<BotGroupItemDraftState>) => {
    requestIdRef.current = null;
    setDraft((current) => ({ ...current, ...patch }));
  };
  const submit = async () => {
    if (saving) return;
    const issues = botGroupItemDraftIssues(draft);
    if (issues.length > 0) {
      setError(itemIssueMessage(issues[0]!, gt));
      return;
    }
    if (requestIdRef.current === null) {
      requestIdRef.current = randomUUID();
    }
    const input = botGroupItemDraftToUpsertInput(
      draft,
      groupId,
      item === null ? requestIdRef.current : undefined,
    );
    if (input === null) {
      setError(gt("Could not save this item."));
      return;
    }
    setError(null);
    setSaving(true);
    const failure = await onSave(input);
    setSaving(false);
    if (failure === undefined) return;
    if (failure !== null) {
      setError(failure);
      return;
    }
    onClose();
  };
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : !saving && onClose())}>
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{item === null ? gt("New item") : gt("Edit item")}</DialogTitle>
          <DialogDescription>
            <T>Shared group items track work and handoffs between members and you.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <fieldset disabled={saving} className="min-w-0 space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="bot-group-item-title">
                <T>Title</T>
              </Label>
              <Input
                id="bot-group-item-title"
                maxLength={BOT_ITEM_TITLE_MAX_CHARS}
                value={draft.title}
                placeholder={gt("e.g. Review failing CI")}
                onChange={(event) => update({ title: event.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bot-group-item-body">
                <T>Notes</T>
              </Label>
              <Textarea
                id="bot-group-item-body"
                rows={3}
                maxLength={BOT_ITEM_BODY_MAX_CHARS}
                value={draft.body}
                onChange={(event) => update({ body: event.target.value })}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="bot-group-item-status">
                  <T>Status</T>
                </Label>
                <Select
                  value={draft.status}
                  onValueChange={(value) => update({ status: value as BotItemStatus })}
                >
                  <SelectTrigger size="sm" id="bot-group-item-status">
                    <SelectValue>{messages(BOT_ITEM_STATUS_LABELS[draft.status])}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {statusOptions.map((option) => (
                      <SelectItem key={option} value={option}>
                        {messages(BOT_ITEM_STATUS_LABELS[option])}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="bot-group-item-assignee">
                  <T>Assignee</T>
                </Label>
                <Select
                  value={draft.assignee}
                  onValueChange={(value) => update({ assignee: value ?? "user" })}
                >
                  <SelectTrigger size="sm" id="bot-group-item-assignee">
                    <SelectValue>
                      {draft.assignee === "user"
                        ? messages(BOT_ITEM_ASSIGNEE_LABELS.user)
                        : (members.find((member) => member.botId === draft.assignee)?.name ??
                          draft.assignee)}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value="user">{messages(BOT_ITEM_ASSIGNEE_LABELS.user)}</SelectItem>
                    {members.map((member) => (
                      <SelectItem key={member.botId} value={member.botId}>
                        {member.name}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            </div>
            {item === null ? (
              <div className="space-y-1.5">
                <Label htmlFor="bot-group-item-room">
                  <T>Room</T>
                </Label>
                <Select
                  value={draft.roomId.length === 0 ? WHOLE_GROUP_ROOM_VALUE : draft.roomId}
                  onValueChange={(value) =>
                    update({ roomId: value === WHOLE_GROUP_ROOM_VALUE ? "" : (value ?? "") })
                  }
                >
                  <SelectTrigger size="sm" id="bot-group-item-room">
                    <SelectValue>
                      {draft.roomId.length === 0
                        ? gt("Whole group")
                        : (rooms.find((room) => room.id === draft.roomId)?.name ?? draft.roomId)}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value={WHOLE_GROUP_ROOM_VALUE}>{gt("Whole group")}</SelectItem>
                    {rooms.map((room) => (
                      <SelectItem key={room.id} value={room.id}>
                        {room.name}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            ) : null}
            {waiting ? (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="bot-group-item-waiting-reason">
                    <T>Waiting reason</T>
                  </Label>
                  <Input
                    id="bot-group-item-waiting-reason"
                    maxLength={BOT_ITEM_WAITING_REASON_MAX_CHARS}
                    value={draft.waitingReason}
                    placeholder={gt("What is blocking this item?")}
                    onChange={(event) => update({ waitingReason: event.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="bot-group-item-suggested-replies">
                    <T>Suggested replies</T>
                  </Label>
                  <Textarea
                    id="bot-group-item-suggested-replies"
                    rows={2}
                    value={draft.suggestedRepliesText}
                    placeholder={gt("One reply per line")}
                    onChange={(event) => update({ suggestedRepliesText: event.target.value })}
                  />
                </div>
              </>
            ) : null}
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
            {saving ? gt("Saving…") : item === null ? gt("Create item") : gt("Save item")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function BotGroupItemHandoffDialog({
  item,
  members,
  onClose,
  onConfirm,
}: {
  readonly item: BotGroupItem;
  readonly members: ReadonlyArray<BotGroupMember>;
  readonly onClose: () => void;
  readonly onConfirm: (
    to: BotGroupItemAssignee,
    note: string,
    clientRequestId: string,
  ) => Promise<string | null | undefined>;
}) {
  const gt = useGT();
  const targets = botGroupItemHandoffTargets(item, members);
  const targetKey = (target: BotGroupItemAssignee): string =>
    target.kind === "user" ? "user" : target.botId;
  const targetLabel = (target: BotGroupItemAssignee): string =>
    target.kind === "user"
      ? gt("You")
      : (members.find((member) => member.botId === target.botId)?.name ?? target.botId);
  const [selectedKey, setSelectedKey] = useState(() => {
    const first = targets[0];
    return first === undefined ? "user" : targetKey(first);
  });
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const requestIdRef = useRef<string | null>(null);
  const selectedTarget = targets.find((target) => targetKey(target) === selectedKey) ?? targets[0];
  const submit = async () => {
    if (saving || selectedTarget === undefined) return;
    if (requestIdRef.current === null) {
      requestIdRef.current = randomUUID();
    }
    setError(null);
    setSaving(true);
    const failure = await onConfirm(selectedTarget, note, requestIdRef.current);
    setSaving(false);
    if (failure === undefined) return;
    if (failure !== null) {
      setError(failure);
      return;
    }
    onClose();
  };
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : !saving && onClose())}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            <T>Hand off item</T>
          </DialogTitle>
          <DialogDescription>{item.title}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="bot-group-handoff-target">
                <T>Assign to</T>
              </Label>
              <Select
                value={selectedKey}
                onValueChange={(value) => {
                  requestIdRef.current = null;
                  setSelectedKey(value ?? "user");
                }}
              >
                <SelectTrigger size="sm" id="bot-group-handoff-target">
                  <SelectValue>
                    {selectedTarget === undefined ? "" : targetLabel(selectedTarget)}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {targets.map((target) => (
                    <SelectItem key={targetKey(target)} value={targetKey(target)}>
                      {targetLabel(target)}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bot-group-handoff-note">
                <T>Note (optional)</T>
              </Label>
              <Textarea
                id="bot-group-handoff-note"
                rows={3}
                maxLength={BOT_HANDOFF_NOTE_MAX_CHARS}
                value={note}
                placeholder={gt("Add context for whoever picks this up.")}
                onChange={(event) => {
                  requestIdRef.current = null;
                  setNote(event.target.value);
                }}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              <T>
                Handing off updates the assignee and status. Waiting items resume when handed to a
                bot.
              </T>
            </p>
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
          <Button
            size="sm"
            disabled={saving || selectedTarget === undefined}
            onClick={() => void submit()}
          >
            {saving ? gt("Handing off…") : gt("Hand off")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
