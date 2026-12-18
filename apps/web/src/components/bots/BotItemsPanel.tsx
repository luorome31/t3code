import {
  botItemApprovalReplyInput,
  botItemCanResume,
  botItemHandoffBotTargets,
  botItemHandoffInput,
  botItemHandoffTargets,
  botItemHasLiveRuntimeRequest,
  botItemReplyInput,
  botItemResumeInput,
  botItemStatusChangeInput,
  botItemStatusTransitions,
  botItemTargetThreadId,
  botItemUserInputReplyInput,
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
  type BotId,
  type BotItem,
  type BotItemAssignee,
  type BotItemReplyInput,
  type BotItemStatus,
  type BotItemUpsertInput,
  type EnvironmentId,
  type ProjectId,
  type ProviderApprovalDecision,
  type ProviderUserInputAnswers,
  type ThreadId,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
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
import { useThreadShells } from "../../state/entities";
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
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import {
  BOT_ITEM_ASSIGNEE_LABELS as ASSIGNEE_LABELS,
  BOT_ITEM_STATUS_LABELS as STATUS_LABELS,
  botItemStatusBadgeVariant as itemStatusBadgeVariant,
} from "./botPanelLabels";
import { BotItemInteractiveControls } from "./BotItemInteractiveControls";

const STATUS_OPTIONS: ReadonlyArray<BotItemStatus> = [
  "open",
  "in_progress",
  "waiting",
  "needs_you",
  "done",
  "closed",
];

type BotItemsFilter = "active" | "planned" | "closed" | "all";
const BOT_ITEMS_FILTERS: ReadonlyArray<BotItemsFilter> = ["active", "planned", "closed", "all"];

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

export function BotItemsPanel({
  environmentId,
  botId,
  bot,
  highlightedItemId,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: Bot["id"];
  readonly bot?: Bot | null | undefined;
  readonly highlightedItemId?: BotItem["id"] | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const canOperate = useAtomValue(serverEnvironment.upsertBotItem.permissionAtom(environmentId));
  const itemsQuery = useEnvironmentQuery(
    serverEnvironment.botItemsLive({ environmentId, input: { botId } }),
    messages,
  );
  const botsQuery = useEnvironmentQuery(
    serverEnvironment.botsLive({ environmentId, input: {} }),
    messages,
  );
  const bots = botsQuery.data?.bots ?? (bot ? [bot] : []);
  const currentBot = bot ?? bots.find((candidate) => candidate.id === botId) ?? null;
  const threadShells = useThreadShells();
  const threadProjectById = new Map<ThreadId, ProjectId>();
  for (const shell of threadShells) {
    if (shell.environmentId === environmentId && shell.deletedAt === null) {
      threadProjectById.set(shell.id, shell.projectId);
    }
  }
  const resolveItemProjectId = (item: Pick<BotItem, "sourceThreadId" | "workerThreadId">) =>
    (item.sourceThreadId ? threadProjectById.get(item.sourceThreadId) : undefined) ??
    (item.workerThreadId ? threadProjectById.get(item.workerThreadId) : undefined);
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
  const replyItem = useAtomCommand(serverEnvironment.replyToBotItem, {
    label: "bot item reply",
    reportFailure: false,
  });
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [selectedFilter, setSelectedFilter] = useState<BotItemsFilter | null>(null);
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
  const activeCount =
    sections.needsYou.length + sections.inProgress.length + sections.waiting.length;
  const defaultFilter: BotItemsFilter =
    highlightedItemId !== undefined
      ? sections.planned.some((item) => item.id === highlightedItemId)
        ? "planned"
        : sections.closed.some((item) => item.id === highlightedItemId)
          ? "closed"
          : "active"
      : "active";
  const effectiveFilter = selectedFilter ?? defaultFilter;
  const filterLabel = (filter: BotItemsFilter): string => {
    switch (filter) {
      case "active":
        return gt("Active {count}", { count: activeCount });
      case "planned":
        return gt("Planned {count}", { count: sections.planned.length });
      case "closed":
        return gt("Closed {count}", { count: sections.closed.length });
      case "all":
        return gt("All {count}", { count: items.length });
    }
  };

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

  const submitReply = async (
    item: BotItem,
    replyKey: string,
    buildInput: (requestId: string) => BotItemReplyInput,
  ) => {
    if (!guard()) return;
    setBusyItemId(item.id);
    setActionError(null);
    const requestId = replyRequestIds.current.get(replyKey) ?? randomUUID();
    replyRequestIds.current.set(replyKey, requestId);
    const result = await replyItem({
      environmentId,
      input: buildInput(requestId),
    });
    setBusyItemId(null);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setActionError(errorText(squashAtomCommandFailure(result)));
      }
      return;
    }
    replyRequestIds.current.delete(replyKey);
  };

  const reply = async (item: BotItem, text: string) => {
    const trimmed = text.trim();
    if (trimmed.length === 0) return;
    await submitReply(item, `${item.id}:text:${trimmed}`, (requestId) =>
      botItemReplyInput(item.id, trimmed, requestId),
    );
  };

  const replyApproval = async (
    item: BotItem,
    decision: ProviderApprovalDecision,
    text?: string,
  ) => {
    const trimmed = text?.trim() ?? "";
    await submitReply(item, `${item.id}:approval:${decision}:${trimmed}`, (requestId) =>
      botItemApprovalReplyInput(item.id, decision, {
        ...(trimmed.length > 0 ? { text: trimmed } : {}),
        clientRequestId: requestId,
      }),
    );
  };

  const replyUserInput = async (item: BotItem, answers: ProviderUserInputAnswers) => {
    await submitReply(item, `${item.id}:user_input:${JSON.stringify(answers)}`, (requestId) =>
      botItemUserInputReplyInput(item.id, answers, { clientRequestId: requestId }),
    );
  };

  const resumeItem = async (item: BotItem, text?: string) => {
    if (!botItemCanResume(item)) return;
    const trimmed = text?.trim() ?? "";
    await submitReply(item, `${item.id}:resume:${trimmed}`, (requestId) =>
      botItemResumeInput(item.id, {
        ...(trimmed.length > 0 ? { text: trimmed } : {}),
        clientRequestId: requestId,
      }),
    );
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
      bot={currentBot}
      bots={bots}
      resolveItemProjectId={resolveItemProjectId}
      highlightedItemId={highlightedItemId}
      busyItemId={busyItemId}
      canOperate={canOperate}
      onEdit={(item) => setDialog({ kind: "edit", item })}
      onHandoff={(item, to) => setDialog({ kind: "handoff", item, to })}
      onDelete={(item) => void remove(item)}
      onReply={(item, text) => void reply(item, text)}
      onApprovalReply={(item, decision, text) => void replyApproval(item, decision, text)}
      onUserInputReply={(item, answers) => void replyUserInput(item, answers)}
      onResume={(item, text) => void resumeItem(item, text)}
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
          {items.length > 0 || selectedFilter !== null ? (
            <ToggleGroup
              aria-label={gt("Item status filter")}
              value={[effectiveFilter]}
              onValueChange={(values) => {
                const next = values[0] as BotItemsFilter | undefined;
                if (next && BOT_ITEMS_FILTERS.includes(next)) {
                  setSelectedFilter(next);
                }
              }}
            >
              {BOT_ITEMS_FILTERS.map((filter) => (
                <Toggle key={filter} value={filter}>
                  {filterLabel(filter)}
                </Toggle>
              ))}
            </ToggleGroup>
          ) : null}

          {sections.needsYou.length > 0 && effectiveFilter !== "active" && effectiveFilter !== "all"
            ? describeSection(gt("Needs you"), sections.needsYou, gt("Nothing needs your reply."))
            : null}

          {effectiveFilter === "active" ? (
            activeCount === 0 ? (
              <p className="text-xs text-muted-foreground">
                <T>Nothing needs you right now.</T>
              </p>
            ) : (
              <div className="space-y-4">
                {sections.needsYou.length > 0
                  ? describeSection(
                      gt("Needs you"),
                      sections.needsYou,
                      gt("Nothing needs your reply."),
                    )
                  : null}
                {sections.inProgress.length > 0
                  ? describeSection(
                      gt("In progress"),
                      sections.inProgress,
                      gt("No items in progress."),
                    )
                  : null}
                {sections.waiting.length > 0
                  ? describeSection(gt("Waiting"), sections.waiting, gt("No items are waiting."))
                  : null}
              </div>
            )
          ) : effectiveFilter === "planned" ? (
            sections.planned.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                <T>No planned items.</T>
              </p>
            ) : (
              describeSection(gt("Planned"), sections.planned, gt("No planned items."))
            )
          ) : effectiveFilter === "closed" ? (
            sections.closed.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                <T>No closed items.</T>
              </p>
            ) : (
              describeSection(gt("Closed"), sections.closed, gt("No closed items."))
            )
          ) : items.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              <T>Nothing needs you right now.</T>
            </p>
          ) : (
            <div className="space-y-4">
              {sections.needsYou.length > 0
                ? describeSection(
                    gt("Needs you"),
                    sections.needsYou,
                    gt("Nothing needs your reply."),
                  )
                : null}
              {sections.inProgress.length > 0
                ? describeSection(
                    gt("In progress"),
                    sections.inProgress,
                    gt("No items in progress."),
                  )
                : null}
              {sections.waiting.length > 0
                ? describeSection(gt("Waiting"), sections.waiting, gt("No items are waiting."))
                : null}
              {sections.planned.length > 0
                ? describeSection(gt("Planned"), sections.planned, gt("No planned items."))
                : null}
              {sections.closed.length > 0
                ? describeSection(gt("Closed"), sections.closed, gt("No closed items."))
                : null}
            </div>
          )}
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
          targetBots={botItemHandoffBotTargets(
            dialog.item,
            bots,
            resolveItemProjectId(dialog.item),
          )}
          busy={busyItemId !== null}
          onClose={() => setDialog(null)}
          onConfirm={async (note, targetBotId) => {
            if (!guard()) return;
            setBusyItemId(dialog.item.id);
            setActionError(null);
            const key = `${dialog.item.id}:${dialog.to}:${targetBotId ?? ""}:${note.trim()}`;
            const requestId =
              handoffRequest.current?.key === key ? handoffRequest.current.id : randomUUID();
            handoffRequest.current = { key, id: requestId };
            const result = await handoffItem({
              environmentId,
              input: botItemHandoffInput(dialog.item.id, dialog.to, note, requestId, targetBotId),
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
  bot,
  bots,
  resolveItemProjectId,
  highlightedItemId,
  busyItemId,
  canOperate,
  onEdit,
  onHandoff,
  onDelete,
  onReply,
  onApprovalReply,
  onUserInputReply,
  onResume,
  onStatus,
}: {
  readonly title: string;
  readonly items: ReadonlyArray<BotItem>;
  readonly empty: string;
  readonly environmentId: EnvironmentId;
  readonly bot: Bot | null;
  readonly bots: ReadonlyArray<Bot>;
  readonly resolveItemProjectId: (
    item: Pick<BotItem, "sourceThreadId" | "workerThreadId">,
  ) => ProjectId | undefined;
  readonly highlightedItemId?: BotItem["id"] | undefined;
  readonly busyItemId: string | null;
  readonly canOperate: boolean;
  readonly onEdit: (item: BotItem) => void;
  readonly onHandoff: (item: BotItem, to: BotItemAssignee) => void;
  readonly onDelete: (item: BotItem) => void;
  readonly onReply: (item: BotItem, text: string) => void;
  readonly onApprovalReply: (
    item: BotItem,
    decision: ProviderApprovalDecision,
    text?: string,
  ) => void;
  readonly onUserInputReply: (item: BotItem, answers: ProviderUserInputAnswers) => void;
  readonly onResume: (item: BotItem, text?: string) => void;
  readonly onStatus: (item: BotItem, status: BotItemStatus) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const botNamesById = new Map(bots.map((entry) => [entry.id, entry.name] as const));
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
            const liveRequest = botItemHasLiveRuntimeRequest(item);
            const handoffTargets = botItemHandoffTargets(item);
            const handoffBotTargets = botItemHandoffBotTargets(
              item,
              bots,
              resolveItemProjectId(item),
            );
            const canHandoffToAnotherBot = !terminal && handoffBotTargets.length > 0;
            const targetThreadId = botItemTargetThreadId(item, bot);
            const highlighted = highlightedItemId === item.id;
            const pendingHandoffName = item.pendingHandoffTargetBotId
              ? (botNamesById.get(item.pendingHandoffTargetBotId) ?? item.pendingHandoffTargetBotId)
              : null;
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
                      <Badge variant={itemStatusBadgeVariant(item.status)} size="sm">
                        {messages(STATUS_LABELS[item.status])}
                      </Badge>
                      <Badge variant="outline" size="sm">
                        {messages(ASSIGNEE_LABELS[item.assignee])}
                      </Badge>
                      {pendingHandoffName ? (
                        <Badge variant="outline" size="sm">
                          {gt("Handoff queued → {name}", { name: pendingHandoffName })}
                        </Badge>
                      ) : null}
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
                          {item.status !== "in_progress" && !liveRequest ? (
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
                          {canHandoffToAnotherBot && !handoffTargets.includes("bot") ? (
                            <MenuItem onClick={() => onHandoff(item, "bot")}>
                              <ArrowRightLeftIcon />
                              <T>Hand off to another bot</T>
                            </MenuItem>
                          ) : null}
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
                <BotItemInteractiveControls
                  environmentId={environmentId}
                  item={item}
                  targetThreadId={targetThreadId}
                  canOperate={canOperate}
                  busy={busy || busyItemId !== null}
                  onTextReply={(text) => onReply(item, text)}
                  onApprovalReply={(decision, text) => onApprovalReply(item, decision, text)}
                  onUserInputReply={(answers) => onUserInputReply(item, answers)}
                  onResume={(text) => onResume(item, text)}
                />
                {!terminal && (handoffTargets.includes("bot") || canHandoffToAnotherBot) ? (
                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      size="xs"
                      variant="ghost-muted"
                      disabled={!canOperate || busy || busyItemId !== null}
                      onClick={() => onHandoff(item, "bot")}
                    >
                      {handoffTargets.includes("bot") ? (
                        <T>Return to bot</T>
                      ) : (
                        <T>Hand off to another bot</T>
                      )}
                    </Button>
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
  const liveRequest = item !== null && botItemHasLiveRuntimeRequest(item);
  const statusOptions =
    item === null
      ? STATUS_OPTIONS
      : STATUS_OPTIONS.filter((option) => {
          if (liveRequest && (option === "in_progress" || option === "open")) return false;
          return option === status || botItemStatusTransitions(item.status).includes(option);
        });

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
    if (requestIdRef.current === null) {
      requestIdRef.current = randomUUID();
    }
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
  targetBots,
  busy,
  onClose,
  onConfirm,
}: {
  readonly item: BotItem;
  readonly to: BotItemAssignee;
  readonly targetBots: ReadonlyArray<Bot>;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onConfirm: (note: string, targetBotId?: BotId) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [note, setNote] = useState("");
  const currentBotValue = "__current_bot__";
  const allowCurrentBot = item.assignee !== "bot";
  const [selectedBot, setSelectedBot] = useState<string>(() =>
    allowCurrentBot ? currentBotValue : (targetBots[0]?.id ?? currentBotValue),
  );
  const resolvedTargetBotId =
    to === "bot" && selectedBot !== currentBotValue ? (selectedBot as BotId) : undefined;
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
          <div className="space-y-3">
            {to === "bot" && targetBots.length > 0 ? (
              <div className="space-y-1.5">
                <Label htmlFor="bot-item-handoff-target-bot">
                  <T>Target bot</T>
                </Label>
                <Select
                  value={selectedBot}
                  onValueChange={(value) => setSelectedBot(value ?? currentBotValue)}
                >
                  <SelectTrigger size="sm" id="bot-item-handoff-target-bot">
                    <SelectValue>
                      {selectedBot === currentBotValue
                        ? gt("Current bot")
                        : (targetBots.find((candidate) => candidate.id === selectedBot)?.name ??
                          selectedBot)}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {allowCurrentBot ? (
                      <SelectItem value={currentBotValue}>{gt("Current bot")}</SelectItem>
                    ) : null}
                    {targetBots.map((candidate) => (
                      <SelectItem key={candidate.id} value={candidate.id}>
                        {candidate.name}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            ) : null}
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
          </div>
        </DialogPanel>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" size="sm" disabled={busy} />}>
            <T>Cancel</T>
          </DialogClose>
          <Button
            size="sm"
            disabled={
              busy || (to === "bot" && !allowCurrentBot && resolvedTargetBotId === undefined)
            }
            onClick={() => onConfirm(note, resolvedTargetBotId)}
          >
            <T>Hand off</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
