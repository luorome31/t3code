import {
  botItemHandoffInput,
  botItemHandoffTargets,
  botItemReplyPlan,
  botItemStatusChangeInput,
  botItemStatusTransitions,
  botItemSuggestedReplies,
  groupBotItems,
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
  BOT_ITEM_SUGGESTED_REPLIES_MAX,
  type Bot,
  type BotItem,
  type BotItemAssignee,
  type BotItemStatus,
  type BotItemUpsertInput,
  type EnvironmentId,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { msg, T, useGT, useMessages } from "gt-react";
import {
  CheckCircle2Icon,
  CircleDotIcon,
  ClockIcon,
  ArrowRightLeftIcon,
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
import { stackedThreadToast, toastManager } from "../ui/toast";
import { Textarea } from "../ui/textarea";

const STATUS_LABELS: Record<BotItemStatus, string> = {
  open: msg("Planned", { $context: "bot item status" }),
  in_progress: msg("In progress", { $context: "bot item status" }),
  waiting: msg("Waiting", { $context: "bot item status" }),
  needs_you: msg("Needs you", { $context: "bot item status" }),
  done: msg("Done", { $context: "bot item status" }),
  closed: msg("Closed", { $context: "bot item status" }),
};

const ASSIGNEE_LABELS: Record<BotItemAssignee, string> = {
  bot: msg("Bot", { $context: "bot item assignee" }),
  user: msg("You", { $context: "bot item assignee" }),
};

const STATUS_OPTIONS: ReadonlyArray<BotItemStatus> = [
  "open",
  "in_progress",
  "waiting",
  "needs_you",
  "done",
  "closed",
];

const isWaitingStatus = (status: BotItemStatus) => status === "waiting" || status === "needs_you";

function errorText(cause: unknown) {
  return cause instanceof Error ? (thrownErrorMessage(cause, m) ?? cause.message) : String(cause);
}

function reportFailure(title: string, cause: unknown) {
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title,
      description: errorText(cause),
    }),
  );
}

function itemStatusBadgeVariant(status: BotItemStatus) {
  if (status === "needs_you") return "warning" as const;
  if (status === "in_progress") return "info" as const;
  if (status === "waiting") return "outline" as const;
  if (status === "done" || status === "closed") return "success" as const;
  return "secondary" as const;
}

export function BotItemsPanel({
  environmentId,
  botId,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: Bot["id"];
}) {
  const gt = useGT();
  const messages = useMessages();
  const canOperate = useAtomValue(serverEnvironment.upsertBotItem.permissionAtom(environmentId));
  const itemsQuery = useEnvironmentQuery(
    serverEnvironment.botItemsLive({ environmentId, input: { botId } }),
    messages,
  );
  const upsertItem = useAtomCommand(serverEnvironment.upsertBotItem, {
    label: "bot item upsert",
    reportFailure: false,
  });
  const deleteItem = useAtomCommand(serverEnvironment.deleteBotItem, {
    label: "bot item delete",
    reportFailure: false,
  });
  const handoffItem = useAtomCommand(serverEnvironment.handoffBotItem, {
    label: "bot item handoff",
    reportFailure: false,
  });
  const sendMessage = useAtomCommand(serverEnvironment.sendBotMessage, {
    label: "bot item reply",
    reportFailure: false,
  });
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const replyRequestIds = useRef(new Map<string, string>());
  const handoffRequest = useRef<{ readonly key: string; readonly id: string } | null>(null);
  const [dialog, setDialog] = useState<
    | { readonly kind: "create" }
    | { readonly kind: "edit"; readonly item: BotItem }
    | { readonly kind: "handoff"; readonly item: BotItem; readonly to: BotItemAssignee }
    | null
  >(null);

  const items = itemsQuery.data?.items ?? [];
  const sections = groupBotItems(items);

  const guard = () =>
    !busyItemId && canOperate && readEnvironmentScope(environmentId, AuthOrchestrationOperateScope);

  const submitUpsert = async (input: BotItemUpsertInput, success?: () => void) => {
    if (!guard()) return;
    setBusyItemId(input.id ?? "new");
    setActionError(null);
    const result = await upsertItem({
      environmentId,
      input: { ...input, clientRequestId: input.clientRequestId ?? randomUUID() },
    });
    setBusyItemId(null);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setActionError(errorText(squashAtomCommandFailure(result)));
      }
      return;
    }
    success?.();
  };

  const reply = async (item: BotItem, text: string) => {
    if (!guard()) return;
    const plan = botItemReplyPlan(item, text);
    if (plan === null) return;
    setBusyItemId(item.id);
    setActionError(null);
    const replyKey = `${item.id}:${text}`;
    const requestId = replyRequestIds.current.get(replyKey) ?? randomUUID();
    replyRequestIds.current.set(replyKey, requestId);
    const sent = await sendMessage({
      environmentId,
      input: { botId: plan.send.botId, text: plan.send.text, clientRequestId: requestId },
    });
    if (sent._tag === "Failure") {
      setBusyItemId(null);
      if (!isAtomCommandInterrupted(sent)) {
        setActionError(errorText(squashAtomCommandFailure(sent)));
      }
      return;
    }
    const transition = plan.handoff
      ? await handoffItem({
          environmentId,
          input: botItemHandoffInput(
            plan.handoff.itemId,
            plan.handoff.to,
            plan.handoff.note,
            requestId,
          ),
        })
      : plan.upsert
        ? await upsertItem({
            environmentId,
            input: { ...plan.upsert, clientRequestId: requestId },
          })
        : null;
    setBusyItemId(null);
    if (transition?._tag === "Failure") {
      if (!isAtomCommandInterrupted(transition)) {
        setActionError(errorText(squashAtomCommandFailure(transition)));
      }
      return;
    }
    replyRequestIds.current.delete(replyKey);
  };

  const remove = async (item: BotItem) => {
    if (!guard()) return;
    const message = `${gt('Delete "{title}"?', { title: item.title })}\n${gt("This cannot be undone.")}`;
    const confirmed =
      (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message);
    if (!confirmed) return;
    setBusyItemId(item.id);
    setActionError(null);
    const result = await deleteItem({ environmentId, input: { itemId: item.id } });
    setBusyItemId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      reportFailure(gt("Could not delete item"), squashAtomCommandFailure(result));
    }
  };

  const describeSection = (title: string, sectionItems: ReadonlyArray<BotItem>, empty: string) => (
    <BotItemSection
      title={title}
      items={sectionItems}
      empty={empty}
      environmentId={environmentId}
      busyItemId={busyItemId}
      canOperate={canOperate}
      onEdit={(item) => setDialog({ kind: "edit", item })}
      onHandoff={(item, to) => setDialog({ kind: "handoff", item, to })}
      onDelete={(item) => void remove(item)}
      onReply={(item, text) => void reply(item, text)}
      onStatus={(item, status) => {
        const input = botItemStatusChangeInput(item, status);
        if (input !== null) void submitUpsert(input);
      }}
    />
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
          disabled={!canOperate || busyItemId !== null}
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
      ) : (
        <div className="space-y-4">
          {describeSection(gt("Needs you"), sections.needsYou, gt("Nothing needs your reply."))}
          {describeSection(gt("In progress"), sections.inProgress, gt("No items in progress."))}
          {describeSection(gt("Waiting"), sections.waiting, gt("No items are waiting."))}
          {describeSection(gt("Planned"), sections.planned, gt("No planned items."))}
          {describeSection(gt("Closed"), sections.closed, gt("No closed items."))}
        </div>
      )}
      {actionError ? (
        <p className="text-sm text-destructive" role="alert">
          {actionError}
        </p>
      ) : null}
      {dialog?.kind === "create" ? (
        <BotItemDialog
          botId={botId}
          item={null}
          busy={busyItemId !== null}
          onClose={() => setDialog(null)}
          onSave={(input) => void submitUpsert(input, () => setDialog(null))}
        />
      ) : null}
      {dialog?.kind === "edit" ? (
        <BotItemDialog
          key={dialog.item.id}
          botId={botId}
          item={dialog.item}
          busy={busyItemId !== null}
          onClose={() => setDialog(null)}
          onSave={(input) => void submitUpsert(input, () => setDialog(null))}
        />
      ) : null}
      {dialog?.kind === "handoff" ? (
        <BotItemHandoffDialog
          item={dialog.item}
          to={dialog.to}
          busy={busyItemId !== null}
          onClose={() => setDialog(null)}
          onConfirm={async (note) => {
            if (!guard()) return;
            setBusyItemId(dialog.item.id);
            setActionError(null);
            const key = `${dialog.item.id}:${dialog.to}:${note.trim()}`;
            const requestId =
              handoffRequest.current?.key === key ? handoffRequest.current.id : randomUUID();
            handoffRequest.current = { key, id: requestId };
            const result = await handoffItem({
              environmentId,
              input: botItemHandoffInput(dialog.item.id, dialog.to, note, requestId),
            });
            setBusyItemId(null);
            if (result._tag === "Failure") {
              if (!isAtomCommandInterrupted(result)) {
                setActionError(errorText(squashAtomCommandFailure(result)));
              }
              return;
            }
            handoffRequest.current = null;
            setDialog(null);
          }}
        />
      ) : null}
    </section>
  );
}

function BotItemSection({
  title,
  items,
  empty,
  environmentId,
  busyItemId,
  canOperate,
  onEdit,
  onHandoff,
  onDelete,
  onReply,
  onStatus,
}: {
  readonly title: string;
  readonly items: ReadonlyArray<BotItem>;
  readonly empty: string;
  readonly environmentId: EnvironmentId;
  readonly busyItemId: string | null;
  readonly canOperate: boolean;
  readonly onEdit: (item: BotItem) => void;
  readonly onHandoff: (item: BotItem, to: BotItemAssignee) => void;
  readonly onDelete: (item: BotItem) => void;
  readonly onReply: (item: BotItem, text: string) => void;
  readonly onStatus: (item: BotItem, status: BotItemStatus) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  return (
    <div className="space-y-1.5">
      <h4 className="text-xs font-medium text-muted-foreground">
        {title} · {items.length}
      </h4>
      {items.length === 0 ? (
        <p className="text-xs text-muted-foreground">{empty}</p>
      ) : (
        <div className="space-y-2">
          {items.map((item) => {
            const busy = busyItemId === item.id;
            const terminal = item.status === "done" || item.status === "closed";
            const suggestedReplies = botItemSuggestedReplies(item);
            const handoffTargets = botItemHandoffTargets(item);
            return (
              <article
                key={item.id}
                className="space-y-2 rounded-md border border-border/60 px-3 py-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <p className="text-sm font-medium text-foreground">{item.title}</p>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant={itemStatusBadgeVariant(item.status)} size="sm">
                        {messages(STATUS_LABELS[item.status])}
                      </Badge>
                      <Badge variant="outline" size="sm">
                        {messages(ASSIGNEE_LABELS[item.assignee])}
                      </Badge>
                      {item.sourceThreadId ? (
                        <Link
                          to="/$environmentId/$threadId"
                          params={buildThreadRouteParams(
                            scopeThreadRef(environmentId, item.sourceThreadId),
                          )}
                          className="text-xs text-muted-foreground underline-offset-2 hover:underline"
                        >
                          <T>Source thread</T>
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
                          disabled={!canOperate || busy || busyItemId !== null}
                          aria-label={gt("Actions for {title}", { title: item.title })}
                        />
                      }
                    >
                      <MoreHorizontalIcon className="size-4" />
                    </MenuTrigger>
                    <MenuPopup align="end">
                      <MenuItem onClick={() => onEdit(item)}>
                        <PencilIcon />
                        <T>Edit</T>
                      </MenuItem>
                      {terminal ? (
                        <MenuItem onClick={() => onStatus(item, "open")}>
                          <RotateCcwIcon />
                          <T>Reopen</T>
                        </MenuItem>
                      ) : (
                        <>
                          {item.status !== "in_progress" ? (
                            <MenuItem onClick={() => onStatus(item, "in_progress")}>
                              <CircleDotIcon />
                              <T>Mark in progress</T>
                            </MenuItem>
                          ) : null}
                          <MenuItem onClick={() => onStatus(item, "closed")}>
                            <CheckCircle2Icon />
                            <T>Close item</T>
                          </MenuItem>
                          {handoffTargets.map((to) => (
                            <MenuItem key={to} onClick={() => onHandoff(item, to)}>
                              <ArrowRightLeftIcon />
                              {to === "user" ? <T>Hand off to user</T> : <T>Hand off to bot</T>}
                            </MenuItem>
                          ))}
                        </>
                      )}
                      <MenuSeparator />
                      <MenuItem onClick={() => onDelete(item)}>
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
                {suggestedReplies.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {suggestedReplies.map((reply) => (
                      <Button
                        key={reply}
                        size="xs"
                        variant="outline"
                        disabled={!canOperate || busy || busyItemId !== null}
                        onClick={() => onReply(item, reply)}
                      >
                        {reply}
                      </Button>
                    ))}
                  </div>
                ) : null}
                {!terminal &&
                (item.status === "waiting" ||
                  item.status === "needs_you" ||
                  item.status === "in_progress") ? (
                  <div className="flex flex-wrap gap-1.5">
                    {item.status !== "in_progress" ? (
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={!canOperate || busy || busyItemId !== null}
                        onClick={() => onStatus(item, "in_progress")}
                      >
                        <T>Resume</T>
                      </Button>
                    ) : null}
                    {handoffTargets.includes("bot") ? (
                      <Button
                        size="xs"
                        variant="ghost-muted"
                        disabled={!canOperate || busy || busyItemId !== null}
                        onClick={() => onHandoff(item, "bot")}
                      >
                        <T>Return to bot</T>
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

function BotItemDialog({
  botId,
  item,
  busy,
  onClose,
  onSave,
}: {
  readonly botId: Bot["id"];
  readonly item: BotItem | null;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onSave: (input: BotItemUpsertInput) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [title, setTitle] = useState(item?.title ?? "");
  const [body, setBody] = useState(item?.body ?? "");
  const [status, setStatus] = useState<BotItemStatus>(item?.status ?? "open");
  const [waitingReason, setWaitingReason] = useState(item?.waitingReason ?? "");
  const [replies, setReplies] = useState((item?.suggestedReplies ?? []).join("\n"));
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef<string | null>(null);
  const waiting = isWaitingStatus(status);
  const statusOptions =
    item === null
      ? STATUS_OPTIONS
      : STATUS_OPTIONS.filter(
          (option) => option === status || botItemStatusTransitions(item.status).includes(option),
        );

  const submit = () => {
    const trimmedTitle = title.trim();
    if (trimmedTitle.length === 0) {
      setError(gt("Add a title."));
      return;
    }
    if (waiting && waitingReason.trim().length === 0) {
      setError(gt("Explain what this item is waiting for."));
      return;
    }
    const suggestedReplies = waiting
      ? replies
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => line.length > 0)
      : [];
    if (suggestedReplies.length > BOT_ITEM_SUGGESTED_REPLIES_MAX) {
      setError(
        gt("Add at most {count} suggested replies.", {
          count: BOT_ITEM_SUGGESTED_REPLIES_MAX,
        }),
      );
      return;
    }
    setError(null);
    requestIdRef.current ??= randomUUID();
    onSave({
      botId,
      ...(item === null ? {} : { id: item.id }),
      title: trimmedTitle,
      body,
      status,
      ...(item?.sourceThreadId === undefined ? {} : { sourceThreadId: item.sourceThreadId }),
      ...(waiting ? { waitingReason: waitingReason.trim(), suggestedReplies } : {}),
      clientRequestId: requestIdRef.current,
    });
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{item === null ? gt("New item") : gt("Edit item")}</DialogTitle>
          <DialogDescription>
            <T>Items track bot work and handoffs. Conversations stay in threads.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <fieldset disabled={busy} className="min-w-0 space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="bot-item-title">
                <T>Title</T>
              </Label>
              <Input
                id="bot-item-title"
                value={title}
                placeholder={gt("e.g. Review failing CI")}
                onChange={(event) => {
                  requestIdRef.current = null;
                  setTitle(event.target.value);
                }}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bot-item-body">
                <T>Notes</T>
              </Label>
              <Textarea
                id="bot-item-body"
                rows={3}
                value={body}
                onChange={(event) => {
                  requestIdRef.current = null;
                  setBody(event.target.value);
                }}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bot-item-status">
                <T>Status</T>
              </Label>
              <Select value={status} onValueChange={(value) => setStatus(value as BotItemStatus)}>
                <SelectTrigger size="sm" id="bot-item-status">
                  <SelectValue>{messages(STATUS_LABELS[status])}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {statusOptions.map((option) => (
                    <SelectItem key={option} value={option}>
                      {messages(STATUS_LABELS[option])}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
            {waiting ? (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="bot-item-waiting-reason">
                    <T>Waiting reason</T>
                  </Label>
                  <Input
                    id="bot-item-waiting-reason"
                    value={waitingReason}
                    placeholder={gt("What is blocking this item?")}
                    onChange={(event) => {
                      requestIdRef.current = null;
                      setWaitingReason(event.target.value);
                    }}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="bot-item-suggested-replies">
                    <T>Suggested replies</T>
                  </Label>
                  <Textarea
                    id="bot-item-suggested-replies"
                    rows={2}
                    value={replies}
                    placeholder={gt("One reply per line")}
                    onChange={(event) => {
                      requestIdRef.current = null;
                      setReplies(event.target.value);
                    }}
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
          <DialogClose render={<Button variant="outline" size="sm" disabled={busy} />}>
            <T>Cancel</T>
          </DialogClose>
          <Button size="sm" disabled={busy} onClick={submit}>
            {item === null ? gt("Create item") : gt("Save item")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function BotItemHandoffDialog({
  item,
  to,
  busy,
  onClose,
  onConfirm,
}: {
  readonly item: BotItem;
  readonly to: BotItemAssignee;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onConfirm: (note: string) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [note, setNote] = useState("");
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            {to === "user" ? gt("Hand off to user") : gt("Hand off to bot")}
          </DialogTitle>
          <DialogDescription>{item.title}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-1.5">
            <Label htmlFor="bot-item-handoff-note">
              <T>Note (optional)</T>
            </Label>
            <Textarea
              id="bot-item-handoff-note"
              rows={3}
              value={note}
              placeholder={gt("Add context for whoever picks this up.")}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          <p className="text-xs text-muted-foreground">{messages(ASSIGNEE_LABELS[to])}</p>
        </DialogPanel>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" size="sm" disabled={busy} />}>
            <T>Cancel</T>
          </DialogClose>
          <Button size="sm" disabled={busy} onClick={() => onConfirm(note)}>
            <T>Hand off</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
