import {
  botHomeFileCharCount,
  botItemApprovalReplyInput,
  botItemCanReply,
  botItemCanResume,
  botItemHandoffBotTargets,
  botItemHandoffInput,
  botItemHandoffTargets,
  botItemHasLiveRuntimeRequest,
  botItemHasStaleRuntimeRequest,
  botItemIsTerminal,
  botItemReplyInput,
  botItemResumeInput,
  botItemStatusChangeInput,
  botItemStatusTransitions,
  botItemSuggestedReplies,
  botItemTargetThreadId,
  botItemUserInputReplyInput,
  botUpdateInput,
  buildBotFolderEntries,
  buildBotItemActivityTimeline,
  groupBotItems,
  selectBotThreads,
  type BotFolderEntryId,
  type BotItemActivityEntry,
} from "@t3tools/client-runtime/bots";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  type Bot,
  type BotHandoff,
  type BotHomeFile,
  type BotHomeFileKind,
  type BotId,
  type BotItem,
  type BotItemAssignee,
  type BotItemId,
  type BotItemReplyInput,
  type BotItemReplyRecord,
  type BotItemStatus,
  type BotItemUpsertInput,
  type BotRun,
  type BotSkillSummary,
  type BotThreadAssociation,
  type EnvironmentId,
  type ProjectId,
  type ProviderApprovalDecision,
  type ProviderUserInputAnswers,
  type ThreadId,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT, useLocale, useMessages } from "gt-react";
import { maskMarkdownFrontmatter } from "@t3tools/shared/markdownFrontmatter";
import {
  AlertCircleIcon,
  ArrowLeftIcon,
  ArrowRightLeftIcon,
  ArrowUpRightIcon,
  BookOpenIcon,
  CalendarClockIcon,
  CheckCircle2Icon,
  ClockIcon,
  Code2Icon,
  EyeIcon,
  FileCode2Icon,
  FileTextIcon,
  FolderInputIcon,
  GitBranchIcon,
  HistoryIcon,
  HomeIcon,
  MessageSquareIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  SendIcon,
  SettingsIcon,
  SlidersHorizontalIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import {
  BOT_RIGHT_PANEL_TABS,
  selectBotRightPanelState,
  useBotRightPanelStore,
  type BotRightPanelTab,
} from "../../botRightPanelStore";
import { requestConfirmDialog } from "../../confirmDialog";
import { m } from "../../i18n/messages";
import { randomUUID } from "../../lib/utils";
import { useProjects, useThreadShells } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { stackedThreadToast, toastManager } from "../ui/toast";
import ChatMarkdown from "../ChatMarkdown";
import { BotAgentControls } from "./BotAgentControls";
import { BotAutomationsPanel } from "./BotAutomationsPanel";
import { BotAvatar } from "./BotAvatar";
import { BotAvatarPickerDialog } from "./BotAvatarPickerDialog";
import { BotDecisionTimelinePanel } from "./BotDecisionTimelinePanel";
import { BotHomeFileEditor } from "./BotHomeFilesSection";
import { BotItemInteractiveControls } from "./BotItemInteractiveControls";
import { BotItemDialog, BotItemHandoffDialog } from "./BotItemsPanel";
import { BotLookAroundPanel } from "./BotLookAroundPanel";
import { BotMemoryUpkeepPanel } from "./BotMemoryUpkeepPanel";
import { BotRunHistoryPanel } from "./BotRunHistoryPanel";
import { BotSkillEditorDialog, BotSkillsPanel } from "./BotSkillsPanel";
import { BotSuggestionsPanel } from "./BotSuggestionsPanel";
import { BotToolPolicyPanel } from "./BotToolPolicyPanel";
import { botHandleLabel, readBotAvatar } from "./botIdentity";
import { botActionErrorText } from "./botPanelHelpers";
import {
  BOT_ITEM_ASSIGNEE_LABELS,
  BOT_ITEM_STATUS_LABELS,
  botItemStatusBadgeVariant,
} from "./botPanelLabels";

type HomeItemsFilter = "active" | "planned" | "closed";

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

export function BotRightPanel({
  environmentId,
  bot,
  botKey,
  associations,
  soul,
  memory,
  onBotChanged,
  onImport,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly botKey: string;
  readonly associations: ReadonlyArray<BotThreadAssociation>;
  readonly soul: BotHomeFile | null;
  readonly memory: BotHomeFile | null;
  readonly onBotChanged: () => void;
  readonly onImport: () => void;
  readonly onClose?: (() => void) | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const byBotKey = useBotRightPanelStore((state) => state.byBotKey);
  const setBotTab = useBotRightPanelStore((state) => state.setBotTab);
  const openBotItem = useBotRightPanelStore((state) => state.openBotItem);
  const closeBotItem = useBotRightPanelStore((state) => state.closeBotItem);
  const selectBotFile = useBotRightPanelStore((state) => state.selectBotFile);
  const panelState = selectBotRightPanelState(byBotKey, botKey);

  const itemsQuery = useEnvironmentQuery(
    serverEnvironment.botItemsLive({ environmentId, input: { botId: bot.id } }),
    messages,
  );
  const items = itemsQuery.data?.items ?? [];
  const replies = itemsQuery.data?.replies ?? [];
  const handoffs = itemsQuery.data?.handoffs ?? [];
  const sections = groupBotItems(items);
  const needsYouCount = sections.needsYou.length;

  const tabMeta: Readonly<
    Record<
      BotRightPanelTab,
      {
        readonly label: string;
        readonly icon: typeof HomeIcon;
        readonly badge?: number | undefined;
      }
    >
  > = {
    home: { label: gt("Home"), icon: HomeIcon, badge: needsYouCount },
    automations: { label: gt("Automations"), icon: CalendarClockIcon },
    chats: { label: gt("Chats"), icon: MessageSquareIcon },
    files: { label: gt("Files"), icon: FileTextIcon },
  };
  const tabs = BOT_RIGHT_PANEL_TABS.map((id) => ({ id, ...tabMeta[id] }));

  return (
    <aside
      data-testid="bot-right-panel"
      aria-label={gt("Bot workspace panel")}
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-card/40"
    >
      <div className="flex shrink-0 items-center justify-between gap-1 border-b border-border/60 px-2 py-1.5">
        <div
          role="tablist"
          aria-label={gt("Bot panel tabs")}
          className="flex min-w-0 items-center gap-0.5"
        >
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = panelState.tab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setBotTab(botKey, tab.id)}
                className={
                  active
                    ? "inline-flex items-center gap-1.5 rounded-md bg-accent px-2 py-1 text-xs font-medium text-foreground"
                    : "inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
                }
              >
                <Icon className="size-3.5 shrink-0" />
                <span className="truncate">{tab.label}</span>
                {tab.badge && tab.badge > 0 ? (
                  <Badge variant="warning" size="sm">
                    {tab.badge}
                  </Badge>
                ) : null}
              </button>
            );
          })}
        </div>
        {onClose ? (
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt("Close bot panel")}
            onClick={onClose}
          >
            <XIcon className="size-3.5" />
          </Button>
        ) : null}
      </div>

      {panelState.tab === "home" ? (
        <BotRightPanelHomeTab
          environmentId={environmentId}
          bot={bot}
          items={items}
          itemsLoaded={itemsQuery.data !== null}
          itemsError={itemsQuery.error}
          replies={replies}
          handoffs={handoffs}
          selectedItemId={panelState.selectedItemId}
          onSelectItem={(itemId) => openBotItem(botKey, itemId)}
          onCloseItem={() => closeBotItem(botKey)}
        />
      ) : panelState.tab === "automations" ? (
        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-3">
          <BotAutomationsPanel environmentId={environmentId} bot={bot} />
          <BotLookAroundPanel environmentId={environmentId} bot={bot} />
          <BotMemoryUpkeepPanel environmentId={environmentId} bot={bot} />
        </div>
      ) : panelState.tab === "chats" ? (
        <BotRightPanelChatsTab
          environmentId={environmentId}
          bot={bot}
          associations={associations}
        />
      ) : (
        <BotRightPanelFilesTab
          environmentId={environmentId}
          bot={bot}
          soul={soul}
          memory={memory}
          selectedFileId={panelState.selectedFileId}
          decisionCount={replies.length + handoffs.length}
          onSelectFile={(fileId) => selectBotFile(botKey, fileId)}
          onBotChanged={onBotChanged}
          onImport={onImport}
        />
      )}
    </aside>
  );
}

function BotRightPanelHomeTab({
  environmentId,
  bot,
  items,
  itemsLoaded,
  itemsError,
  replies,
  handoffs,
  selectedItemId,
  onSelectItem,
  onCloseItem,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly items: ReadonlyArray<BotItem>;
  readonly itemsLoaded: boolean;
  readonly itemsError: string | null;
  readonly replies: ReadonlyArray<BotItemReplyRecord>;
  readonly handoffs: ReadonlyArray<BotHandoff>;
  readonly selectedItemId: BotItemId | null;
  readonly onSelectItem: (itemId: BotItemId) => void;
  readonly onCloseItem: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const canOperate = useAtomValue(serverEnvironment.upsertBotItem.permissionAtom(environmentId));
  const botsQuery = useEnvironmentQuery(
    serverEnvironment.botsLive({ environmentId, input: {} }),
    messages,
  );
  const runsQuery = useEnvironmentQuery(
    selectedItemId !== null
      ? serverEnvironment.botRunsLive({ environmentId, input: { botId: bot.id } })
      : null,
    messages,
  );
  const threadShells = useThreadShells();
  const bots = botsQuery.data?.bots ?? [bot];
  const botsById = new Map(bots.map((entry) => [entry.id, entry.name] as const));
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

  const [filter, setFilter] = useState<HomeItemsFilter>("active");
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

  const dateFormat = new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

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
        setActionError(botActionErrorText(squashAtomCommandFailure(result)));
      }
      return;
    }
    success?.();
  };

  const submitReply = async (
    item: BotItem,
    replyKey: string,
    buildInput: (requestId: string) => BotItemReplyInput,
  ): Promise<boolean> => {
    if (!guard()) return false;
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
        setActionError(botActionErrorText(squashAtomCommandFailure(result)));
      }
      return false;
    }
    replyRequestIds.current.delete(replyKey);
    return true;
  };

  const handleTextReply = async (item: BotItem, text: string): Promise<boolean> => {
    const trimmed = text.trim();
    if (trimmed.length === 0) return false;
    return submitReply(item, `${item.id}:text:${trimmed}`, (requestId) =>
      botItemReplyInput(item.id, trimmed, requestId),
    );
  };

  const handleApprovalReply = async (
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

  const handleUserInputReply = async (item: BotItem, answers: ProviderUserInputAnswers) => {
    await submitReply(item, `${item.id}:user_input:${JSON.stringify(answers)}`, (requestId) =>
      botItemUserInputReplyInput(item.id, answers, { clientRequestId: requestId }),
    );
  };

  const handleResume = async (item: BotItem, text?: string) => {
    if (!botItemCanResume(item)) return;
    const trimmed = text?.trim() ?? "";
    await submitReply(item, `${item.id}:resume:${trimmed}`, (requestId) =>
      botItemResumeInput(item.id, {
        ...(trimmed.length > 0 ? { text: trimmed } : {}),
        clientRequestId: requestId,
      }),
    );
  };

  const handleDelete = async (item: BotItem) => {
    if (!guard()) return;
    const message = `${gt('Delete "{title}"?', { title: item.title })}\n${gt("This cannot be undone.")}`;
    const confirmed =
      (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message);
    if (!confirmed) return;
    setBusyItemId(item.id);
    setActionError(null);
    const result = await deleteItem({ environmentId, input: { itemId: item.id } });
    setBusyItemId(null);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt("Could not delete item"),
            description: botActionErrorText(squashAtomCommandFailure(result)),
          }),
        );
      }
      return;
    }
    if (selectedItemId === item.id) {
      onCloseItem();
    }
  };

  const handleConfirmHandoff = async (
    item: BotItem,
    to: BotItemAssignee,
    note: string,
    targetBotId?: BotId,
  ) => {
    if (!guard()) return;
    const key = `${item.id}:${to}:${targetBotId ?? ""}:${note.trim()}`;
    const requestId =
      handoffRequest.current?.key === key ? handoffRequest.current.id : randomUUID();
    handoffRequest.current = { key, id: requestId };
    setBusyItemId(item.id);
    setActionError(null);
    const result = await handoffItem({
      environmentId,
      input: botItemHandoffInput(item.id, to, note, requestId, targetBotId),
    });
    setBusyItemId(null);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setActionError(botActionErrorText(squashAtomCommandFailure(result)));
      }
      return;
    }
    handoffRequest.current = null;
    setDialog(null);
  };

  const sections = groupBotItems(items);
  const activeCount =
    sections.needsYou.length + sections.inProgress.length + sections.waiting.length;
  const selectedItem =
    selectedItemId !== null ? (items.find((entry) => entry.id === selectedItemId) ?? null) : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {selectedItemId !== null ? (
        <BotItemDetailDrawer
          key={selectedItemId}
          environmentId={environmentId}
          bot={bot}
          bots={bots}
          botsById={botsById}
          item={selectedItem}
          itemsLoaded={itemsLoaded}
          replies={replies}
          handoffs={handoffs}
          runs={runsQuery.data?.runs ?? []}
          canOperate={canOperate}
          busy={busyItemId !== null}
          actionError={actionError}
          resolveItemProjectId={resolveItemProjectId}
          onBack={onCloseItem}
          onEdit={(item) => setDialog({ kind: "edit", item })}
          onHandoff={(item, to) => setDialog({ kind: "handoff", item, to })}
          onDelete={(item) => void handleDelete(item)}
          onStatus={(item, status) => {
            const input = botItemStatusChangeInput(item, status);
            if (input !== null) void submitUpsert(input);
          }}
          onTextReply={handleTextReply}
          onApprovalReply={(item, decision, text) => void handleApprovalReply(item, decision, text)}
          onUserInputReply={(item, answers) => void handleUserInputReply(item, answers)}
          onResume={(item, text) => void handleResume(item, text)}
        />
      ) : (
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-3">
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1" role="group" aria-label={gt("Item filter")}>
                {(
                  [
                    { id: "active", label: gt("Active {count}", { count: activeCount }) },
                    {
                      id: "planned",
                      label: gt("Planned {count}", { count: sections.planned.length }),
                    },
                    {
                      id: "closed",
                      label: gt("Closed {count}", { count: sections.closed.length }),
                    },
                  ] as const
                ).map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={filter === option.id}
                    onClick={() => setFilter(option.id)}
                    className={
                      filter === option.id
                        ? "rounded-md bg-accent px-2 py-1 text-xs font-medium text-foreground"
                        : "rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
                    }
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <Button
                size="xs"
                variant="outline"
                disabled={!canOperate || busyItemId !== null}
                onClick={() => setDialog({ kind: "create" })}
              >
                <PlusIcon className="size-3" />
                <T>New item</T>
              </Button>
            </div>

            {itemsError ? (
              <p className="text-xs text-destructive" role="status">
                {itemsError}
              </p>
            ) : !itemsLoaded ? (
              <p className="text-xs text-muted-foreground" role="status">
                <T>Loading items…</T>
              </p>
            ) : filter === "active" ? (
              activeCount === 0 ? (
                <p className="text-xs text-muted-foreground">
                  <T>No active items.</T>
                </p>
              ) : (
                <div className="space-y-3">
                  {sections.needsYou.length > 0 ? (
                    <CompactItemGroup
                      title={gt("Needs you")}
                      items={sections.needsYou}
                      dateFormat={dateFormat}
                      onSelect={onSelectItem}
                    />
                  ) : null}
                  {sections.inProgress.length > 0 ? (
                    <CompactItemGroup
                      title={gt("In progress")}
                      items={sections.inProgress}
                      dateFormat={dateFormat}
                      onSelect={onSelectItem}
                    />
                  ) : null}
                  {sections.waiting.length > 0 ? (
                    <CompactItemGroup
                      title={gt("Waiting")}
                      items={sections.waiting}
                      dateFormat={dateFormat}
                      onSelect={onSelectItem}
                    />
                  ) : null}
                </div>
              )
            ) : filter === "planned" ? (
              sections.planned.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  <T>No planned items.</T>
                </p>
              ) : (
                <CompactItemGroup
                  title={gt("Planned")}
                  items={sections.planned}
                  dateFormat={dateFormat}
                  onSelect={onSelectItem}
                />
              )
            ) : sections.closed.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                <T>No closed items.</T>
              </p>
            ) : (
              <CompactItemGroup
                title={gt("Closed")}
                items={sections.closed}
                dateFormat={dateFormat}
                onSelect={onSelectItem}
              />
            )}

            {actionError ? (
              <p className="text-xs text-destructive" role="alert">
                {actionError}
              </p>
            ) : null}
          </section>

          <div className="border-t border-border/60 pt-4">
            <BotSuggestionsPanel environmentId={environmentId} bot={bot} compact />
          </div>
        </div>
      )}

      {dialog?.kind === "create" ? (
        <BotItemDialog
          botId={bot.id}
          item={null}
          busy={busyItemId !== null}
          onClose={() => setDialog(null)}
          onSave={(input) => void submitUpsert(input, () => setDialog(null))}
        />
      ) : null}
      {dialog?.kind === "edit" ? (
        <BotItemDialog
          botId={bot.id}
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
          onConfirm={(note, targetBotId) =>
            void handleConfirmHandoff(dialog.item, dialog.to, note, targetBotId)
          }
        />
      ) : null}
    </div>
  );
}

function CompactItemGroup({
  title,
  items,
  dateFormat,
  onSelect,
}: {
  readonly title: string;
  readonly items: ReadonlyArray<BotItem>;
  readonly dateFormat: Intl.DateTimeFormat;
  readonly onSelect: (itemId: BotItemId) => void;
}) {
  const messages = useMessages();
  const gt = useGT();
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-2xs font-medium uppercase tracking-wide text-muted-foreground">
          {title}
        </h3>
        <span className="text-2xs text-muted-foreground">{items.length}</span>
      </div>
      <div className="space-y-1">
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelect(item.id)}
            className="flex w-full items-start gap-2 rounded-md border border-border/60 bg-background/50 px-2.5 py-2 text-left transition-colors hover:bg-accent/50"
          >
            <span
              aria-hidden
              className={`mt-1.5 size-2 shrink-0 rounded-full ${statusDotClassName(item.status)}`}
            />
            <span className="min-w-0 flex-1 space-y-0.5">
              <span className="block truncate text-xs font-medium text-foreground">
                {item.title}
              </span>
              <span className="flex items-center gap-1.5 text-2xs text-muted-foreground">
                <span className="truncate">
                  {item.workerThreadId
                    ? gt("Worker")
                    : messages(BOT_ITEM_ASSIGNEE_LABELS[item.assignee])}
                </span>
                <span aria-hidden>·</span>
                <span className="shrink-0">{dateFormat.format(new Date(item.updatedAt))}</span>
              </span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

function BotItemDetailDrawer({
  environmentId,
  bot,
  bots,
  botsById,
  item,
  itemsLoaded,
  replies,
  handoffs,
  runs,
  canOperate,
  busy,
  actionError,
  resolveItemProjectId,
  onBack,
  onEdit,
  onHandoff,
  onDelete,
  onStatus,
  onTextReply,
  onApprovalReply,
  onUserInputReply,
  onResume,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly bots: ReadonlyArray<Bot>;
  readonly botsById: ReadonlyMap<BotId, string>;
  readonly item: BotItem | null;
  readonly itemsLoaded: boolean;
  readonly replies: ReadonlyArray<BotItemReplyRecord>;
  readonly handoffs: ReadonlyArray<BotHandoff>;
  readonly runs: ReadonlyArray<BotRun>;
  readonly canOperate: boolean;
  readonly busy: boolean;
  readonly actionError: string | null;
  readonly resolveItemProjectId: (
    item: Pick<BotItem, "sourceThreadId" | "workerThreadId">,
  ) => ProjectId | undefined;
  readonly onBack: () => void;
  readonly onEdit: (item: BotItem) => void;
  readonly onHandoff: (item: BotItem, to: BotItemAssignee) => void;
  readonly onDelete: (item: BotItem) => void;
  readonly onStatus: (item: BotItem, status: BotItemStatus) => void;
  readonly onTextReply: (item: BotItem, text: string) => Promise<boolean>;
  readonly onApprovalReply: (
    item: BotItem,
    decision: ProviderApprovalDecision,
    text?: string,
  ) => void;
  readonly onUserInputReply: (item: BotItem, answers: ProviderUserInputAnswers) => void;
  readonly onResume: (item: BotItem, text?: string) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const [replyDraft, setReplyDraft] = useState("");
  const dateFormat = new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

  if (!item) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 px-2.5 py-2">
          <Button size="xs" variant="ghost" onClick={onBack}>
            <ArrowLeftIcon className="size-3.5" />
            {gt("Home · {name}", { name: bot.name })}
          </Button>
        </div>
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-4 text-center">
          <p className="text-xs text-muted-foreground">
            {itemsLoaded ? gt("This item is no longer available.") : gt("Loading item…")}
          </p>
          <Button size="xs" variant="outline" onClick={onBack}>
            <T>Back to Home</T>
          </Button>
        </div>
      </div>
    );
  }

  const terminal = botItemIsTerminal(item);
  const canReply = botItemCanReply(item);
  const liveRequest = botItemHasLiveRuntimeRequest(item);
  const staleRequest = botItemHasStaleRuntimeRequest(item);
  const canResume = botItemCanResume(item);
  const suggestedReplies = botItemSuggestedReplies(item);
  const showReplyForm = canReply && !liveRequest && !staleRequest;
  const showSuggestedReplies =
    !liveRequest && !staleRequest && canReply && suggestedReplies.length > 0;
  const showFooter =
    liveRequest || staleRequest || showSuggestedReplies || Boolean(actionError) || showReplyForm;
  const replyPlaceholder =
    item.status === "needs_you" || item.status === "waiting"
      ? gt("Reply in your own words…")
      : gt("Send a follow-up to this item…");
  const targetThreadId = botItemTargetThreadId(item, bot);
  const transitions = botItemStatusTransitions(item.status).filter(
    (nextStatus) =>
      !(liveRequest && (nextStatus === "in_progress" || nextStatus === "open")) &&
      botItemStatusChangeInput(item, nextStatus) !== null,
  );
  const handoffTargets = botItemHandoffTargets(item);
  const otherBots = botItemHandoffBotTargets(item, bots, resolveItemProjectId(item));
  const canHandoffToBot = handoffTargets.includes("bot") || otherBots.length > 0;
  const pendingTargetBotName = item.pendingHandoffTargetBotId
    ? (botsById.get(item.pendingHandoffTargetBotId) ?? item.pendingHandoffTargetBotId)
    : null;

  const timeline = buildBotItemActivityTimeline({
    item,
    replies,
    handoffs,
    runs,
    botName: bot.name,
    botNamesById: botsById,
    resolve: m,
  });

  const submitReplyDraft = async () => {
    const trimmed = replyDraft.trim();
    if (trimmed.length === 0 || !canOperate || busy) return;
    if (await onTextReply(item, trimmed)) {
      setReplyDraft("");
    }
  };

  return (
    <div data-testid="bot-item-detail-drawer" className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 px-2.5 py-2">
        <Button size="xs" variant="ghost" onClick={onBack}>
          <ArrowLeftIcon className="size-3.5" />
          {gt("Home · {name}", { name: bot.name })}
        </Button>
        <Menu>
          <MenuTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                disabled={!canOperate || busy}
                aria-label={gt("Item actions")}
              />
            }
          >
            <MoreHorizontalIcon className="size-3.5" />
          </MenuTrigger>
          <MenuPopup align="end">
            {transitions.map((nextStatus) => (
              <MenuItem key={nextStatus} onClick={() => onStatus(item, nextStatus)}>
                {gt("Mark {status}", { status: messages(BOT_ITEM_STATUS_LABELS[nextStatus]) })}
              </MenuItem>
            ))}
            {transitions.length > 0 ? <MenuSeparator /> : null}
            {!terminal && handoffTargets.includes("user") ? (
              <MenuItem onClick={() => onHandoff(item, "user")}>
                <ArrowRightLeftIcon />
                <T>Hand off to user…</T>
              </MenuItem>
            ) : null}
            {!terminal && canHandoffToBot ? (
              <MenuItem onClick={() => onHandoff(item, "bot")}>
                <ArrowRightLeftIcon />
                <T>Hand off to bot…</T>
              </MenuItem>
            ) : null}
            <MenuItem onClick={() => onEdit(item)}>
              <PencilIcon />
              <T>Edit…</T>
            </MenuItem>
            <MenuSeparator />
            <MenuItem onClick={() => onDelete(item)}>
              <Trash2Icon />
              <T>Delete…</T>
            </MenuItem>
          </MenuPopup>
        </Menu>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
        <div className="space-y-2">
          <h2 className="text-sm font-semibold text-foreground">{item.title}</h2>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant={botItemStatusBadgeVariant(item.status)} size="sm">
              {messages(BOT_ITEM_STATUS_LABELS[item.status])}
            </Badge>
            <Badge variant="outline" size="sm">
              {messages(BOT_ITEM_ASSIGNEE_LABELS[item.assignee])}
            </Badge>
            {pendingTargetBotName ? (
              <Badge variant="secondary" size="sm">
                {gt("Queued → {target}", { target: pendingTargetBotName })}
              </Badge>
            ) : null}
            {item.workerThreadId ? (
              <Button
                size="xs"
                variant="outline"
                render={
                  <Link
                    to="/$environmentId/$threadId"
                    params={buildThreadRouteParams(
                      scopeThreadRef(environmentId, item.workerThreadId),
                    )}
                  />
                }
              >
                <ArrowUpRightIcon className="size-3" />
                <T>Worker · Diff</T>
              </Button>
            ) : null}
            {item.sourceThreadId && item.sourceThreadId !== item.workerThreadId ? (
              <Button
                size="xs"
                variant="ghost"
                render={
                  <Link
                    to="/$environmentId/$threadId"
                    params={buildThreadRouteParams(
                      scopeThreadRef(environmentId, item.sourceThreadId),
                    )}
                  />
                }
              >
                <ArrowUpRightIcon className="size-3" />
                <T>Source thread</T>
              </Button>
            ) : null}
          </div>
        </div>

        {item.body.trim().length > 0 ? (
          <p className="whitespace-pre-wrap text-xs text-muted-foreground">{item.body}</p>
        ) : null}

        <section className="space-y-2">
          <h3 className="text-2xs font-medium uppercase tracking-wide text-muted-foreground">
            <T>Activity &amp; decisions</T>
          </h3>
          <ol className="space-y-2.5 border-l border-border/60 pl-3">
            {timeline.map((entry) => (
              <li key={entry.id} className="space-y-0.5 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <ActivityIcon kind={entry.kind} />
                  <span className="font-medium text-foreground">{entry.summary}</span>
                  {entry.actorLabel ? (
                    <span className="text-2xs text-muted-foreground">· {entry.actorLabel}</span>
                  ) : null}
                  <span className="ml-auto text-2xs text-muted-foreground">
                    {dateFormat.format(new Date(entry.timestamp))}
                  </span>
                </div>
                {entry.detail ? (
                  <p className="whitespace-pre-wrap pl-5 text-xs text-muted-foreground">
                    {entry.detail}
                  </p>
                ) : null}
                {entry.threadId ? (
                  <div className="pl-5">
                    <Link
                      to="/$environmentId/$threadId"
                      params={buildThreadRouteParams(scopeThreadRef(environmentId, entry.threadId))}
                      className="inline-flex items-center gap-1 text-2xs text-muted-foreground hover:text-foreground"
                    >
                      <ArrowUpRightIcon className="size-3" />
                      <T>View thread</T>
                    </Link>
                  </div>
                ) : null}
              </li>
            ))}
          </ol>
        </section>
      </div>

      {showFooter ? (
        <div
          data-testid="bot-item-detail-footer"
          className="mt-auto max-h-[45%] shrink-0 space-y-2 overflow-y-auto border-t border-border/60 bg-background/60 p-2.5"
        >
          {liveRequest || staleRequest ? (
            <BotItemInteractiveControls
              environmentId={environmentId}
              item={item}
              targetThreadId={targetThreadId}
              canOperate={canOperate}
              busy={busy}
              onTextReply={(text) => onTextReply(item, text)}
              onApprovalReply={(decision, text) => onApprovalReply(item, decision, text)}
              onUserInputReply={(answers) => onUserInputReply(item, answers)}
              onResume={(text) => onResume(item, text)}
            />
          ) : showSuggestedReplies ? (
            <div className="space-y-1.5 rounded-md border border-border/60 bg-muted/20 p-2.5">
              <p className="text-2xs font-medium text-muted-foreground">
                <T>Suggested replies</T>
              </p>
              <div className="flex flex-wrap gap-1.5">
                {suggestedReplies.map((reply) => (
                  <Button
                    key={reply}
                    size="xs"
                    variant="outline"
                    disabled={!canOperate || busy}
                    onClick={() => void onTextReply(item, reply)}
                  >
                    {reply}
                  </Button>
                ))}
              </div>
            </div>
          ) : null}

          {actionError ? (
            <p className="text-xs text-destructive" role="alert">
              {actionError}
            </p>
          ) : null}

          {showReplyForm ? (
            <form
              className="flex items-center gap-1.5"
              onSubmit={(event) => {
                event.preventDefault();
                void submitReplyDraft();
              }}
            >
              <div className="min-w-0 flex-1">
                <Input
                  size="sm"
                  disabled={!canOperate || busy}
                  value={replyDraft}
                  placeholder={replyPlaceholder}
                  aria-label={gt("Reply to item")}
                  onChange={(event) => setReplyDraft(event.target.value)}
                />
              </div>
              {replyDraft.trim().length === 0 &&
              canResume &&
              (item.status === "waiting" || item.status === "needs_you") ? (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={!canOperate || busy}
                  onClick={() => onResume(item)}
                >
                  <PlayIcon className="size-3" />
                  <T>Resume</T>
                </Button>
              ) : (
                <Button
                  type="submit"
                  size="xs"
                  disabled={!canOperate || busy || replyDraft.trim().length === 0}
                >
                  <SendIcon className="size-3" />
                  <T>Send</T>
                </Button>
              )}
            </form>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function ActivityIcon({ kind }: { readonly kind: BotItemActivityEntry["kind"] }) {
  switch (kind) {
    case "created":
      return <PlusIcon className="size-3.5 shrink-0 text-muted-foreground" />;
    case "worker_started":
      return <PlayIcon className="size-3.5 shrink-0 text-info" />;
    case "worker_completed":
      return <CheckCircle2Icon className="size-3.5 shrink-0 text-success" />;
    case "worker_failed":
      return <AlertCircleIcon className="size-3.5 shrink-0 text-destructive" />;
    case "handoff":
      return <ArrowRightLeftIcon className="size-3.5 shrink-0 text-muted-foreground" />;
    case "request_waiting":
      return <ClockIcon className="size-3.5 shrink-0 text-warning" />;
    case "decision":
      return <CheckCircle2Icon className="size-3.5 shrink-0 text-foreground" />;
  }
}

function BotRightPanelChatsTab({
  environmentId,
  bot,
  associations,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly associations: ReadonlyArray<BotThreadAssociation>;
}) {
  const gt = useGT();
  const threadShells = useThreadShells();
  const [query, setQuery] = useState("");
  const envThreads = threadShells.filter((thread) => thread.environmentId === environmentId);
  const groups = selectBotThreads(bot.id, associations, envThreads);
  const normalizedQuery = query.trim().toLowerCase();

  const matchesQuery = (title: string | undefined, branch: string | null | undefined) => {
    if (normalizedQuery.length === 0) return true;
    return (
      (title ?? "").toLowerCase().includes(normalizedQuery) ||
      (branch ?? "").toLowerCase().includes(normalizedQuery)
    );
  };

  const workerEntries = groups.workers.filter(
    (entry) =>
      entry.association.kind !== "scheduled" &&
      matchesQuery(entry.thread?.title, entry.thread?.branch),
  );
  const scheduledEntries = groups.workers.filter(
    (entry) =>
      entry.association.kind === "scheduled" &&
      matchesQuery(entry.thread?.title, entry.thread?.branch),
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="shrink-0 border-b border-border/60 p-2.5">
        <Input
          size="sm"
          value={query}
          aria-label={gt("Filter chats")}
          placeholder={gt("Filter chats…")}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-3">
        <section className="space-y-1.5">
          <h3 className="text-2xs font-medium uppercase tracking-wide text-muted-foreground">
            <T>Home chat</T>
          </h3>
          {groups.home.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              <T>No home thread yet. Send a message in the center pane to start one.</T>
            </p>
          ) : (
            <div className="space-y-1">
              {groups.home.map(({ association, thread }) => (
                <div
                  key={association.threadId}
                  className="flex items-center justify-between gap-2 rounded-md border border-border/60 bg-background/50 px-2.5 py-2 text-xs"
                >
                  <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                    {thread?.title.trim() || gt("Untitled thread")}
                  </span>
                  <Badge variant="secondary" size="sm">
                    <T>Active</T>
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="space-y-1.5">
          <h3 className="text-2xs font-medium uppercase tracking-wide text-muted-foreground">
            <T>Workers &amp; mentions</T>
          </h3>
          {workerEntries.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              <T>No worker threads yet.</T>
            </p>
          ) : (
            <div className="space-y-1">
              {workerEntries.map(({ association, thread }) => (
                <Link
                  key={association.threadId}
                  to="/$environmentId/$threadId"
                  params={buildThreadRouteParams(
                    scopeThreadRef(environmentId, association.threadId),
                  )}
                  className="flex min-w-0 items-center justify-between gap-2 rounded-md border border-border/60 bg-background/50 px-2.5 py-2 text-xs text-foreground transition-colors hover:bg-accent/50"
                >
                  <span className="min-w-0 flex-1 space-y-0.5">
                    <span className="block truncate font-medium">
                      {thread?.title.trim() || gt("Untitled thread")}
                    </span>
                    {thread?.branch ? (
                      <span className="flex items-center gap-1 truncate text-2xs text-muted-foreground">
                        <GitBranchIcon className="size-3 shrink-0" />
                        <span className="truncate">{thread.branch}</span>
                      </span>
                    ) : null}
                  </span>
                  <span className="flex shrink-0 items-center gap-1">
                    {thread?.runtime?.status === "running" ? (
                      <Badge variant="info" size="sm">
                        <T>Running</T>
                      </Badge>
                    ) : null}
                    <ArrowUpRightIcon className="size-3 text-muted-foreground" />
                  </span>
                </Link>
              ))}
            </div>
          )}
        </section>

        {scheduledEntries.length > 0 ? (
          <section className="space-y-1.5">
            <h3 className="text-2xs font-medium uppercase tracking-wide text-muted-foreground">
              <T>Scheduled runs</T>
            </h3>
            <div className="space-y-1">
              {scheduledEntries.map(({ association, thread }) => (
                <Link
                  key={association.threadId}
                  to="/$environmentId/$threadId"
                  params={buildThreadRouteParams(
                    scopeThreadRef(environmentId, association.threadId),
                  )}
                  className="flex min-w-0 items-center justify-between gap-2 rounded-md border border-border/60 bg-background/50 px-2.5 py-2 text-xs text-foreground transition-colors hover:bg-accent/50"
                >
                  <span className="min-w-0 flex-1 truncate font-medium">
                    {thread?.title.trim() || gt("Scheduled run")}
                  </span>
                  <Badge variant="outline" size="sm">
                    <T>Scheduled</T>
                  </Badge>
                </Link>
              ))}
            </div>
          </section>
        ) : null}

        <div className="border-t border-border/60 pt-4">
          <BotRunHistoryPanel environmentId={environmentId} botId={bot.id} />
        </div>
      </div>
    </div>
  );
}

function BotRightPanelFilesTab({
  environmentId,
  bot,
  soul,
  memory,
  selectedFileId,
  decisionCount,
  onSelectFile,
  onBotChanged,
  onImport,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly soul: BotHomeFile | null;
  readonly memory: BotHomeFile | null;
  readonly selectedFileId: BotFolderEntryId;
  readonly decisionCount: number;
  readonly onSelectFile: (fileId: BotFolderEntryId) => void;
  readonly onBotChanged: () => void;
  readonly onImport: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const projects = useProjects();
  const homeProjectCwd = projects.find(
    (project) => project.environmentId === environmentId && project.id === bot.homeProjectId,
  )?.workspaceRoot;
  const canUpdateBot = useAtomValue(serverEnvironment.upsertBot.permissionAtom(environmentId));
  const upsertBot = useAtomCommand(serverEnvironment.upsertBot, {
    label: "bot avatar update",
    reportFailure: false,
  });
  const [avatarPickerOpen, setAvatarPickerOpen] = useState(false);
  const [savingAvatar, setSavingAvatar] = useState(false);

  const handleAvatarSave = async (nextAvatar: string) => {
    if (
      savingAvatar ||
      !canUpdateBot ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    const trimmed = nextAvatar.trim();
    setSavingAvatar(true);
    const result = await upsertBot({
      environmentId,
      input: {
        ...botUpdateInput(bot, {}, { clientRequestId: randomUUID() }),
        avatar: trimmed.length > 0 ? trimmed : null,
      },
    });
    setSavingAvatar(false);
    if (result._tag === "Success") {
      onBotChanged();
    }
  };
  const skillsQuery = useEnvironmentQuery(
    serverEnvironment.botsSkillsList({ environmentId, input: { botId: bot.id } }),
    messages,
  );
  const canWriteSkill = useAtomValue(
    serverEnvironment.botsSkillWrite.permissionAtom(environmentId),
  );
  const [creatingSkill, setCreatingSkill] = useState(false);

  const skills = skillsQuery.data?.skills ?? [];
  const skillsLoaded = skillsQuery.data !== null && skillsQuery.error === null;
  const folderEntries = buildBotFolderEntries({
    soul,
    memory,
    skills: skills.map((skill) => ({ name: skill.name, sizeBytes: skill.bytes })),
    decisionCount,
    resolve: m,
  });

  const folderLabel = `bots/${bot.slug ?? bot.id}/`;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/60 px-3 py-2">
        <span className="truncate font-mono text-2xs text-muted-foreground">{folderLabel}</span>
        <div className="flex items-center gap-1">
          <Button
            size="xs"
            variant="outline"
            disabled={!canWriteSkill || !skillsLoaded}
            onClick={() => setCreatingSkill(true)}
          >
            <PlusIcon className="size-3" />
            <T>New skill</T>
          </Button>
          <Button size="xs" variant="ghost" onClick={onImport}>
            <FolderInputIcon className="size-3" />
            <T>Import folder…</T>
          </Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        <div className="space-y-4">
          <nav aria-label={gt("Bot folder files")} className="space-y-1">
            {folderEntries.map((entry) => {
              const selected = entry.id === selectedFileId;
              return (
                <button
                  key={entry.id}
                  type="button"
                  aria-current={selected ? "page" : undefined}
                  onClick={() => onSelectFile(entry.id)}
                  className={
                    selected
                      ? "flex w-full items-center justify-between gap-2 rounded-md bg-accent px-2.5 py-1.5 text-left text-xs font-medium text-foreground"
                      : "flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
                  }
                >
                  <span className="flex min-w-0 items-center gap-2">
                    {entry.kind === "skill" ? (
                      <FileCode2Icon className="size-3.5 shrink-0" />
                    ) : entry.kind === "decisions" ? (
                      <HistoryIcon className="size-3.5 shrink-0" />
                    ) : entry.kind === "config" ? (
                      <SlidersHorizontalIcon className="size-3.5 shrink-0" />
                    ) : (
                      <BookOpenIcon className="size-3.5 shrink-0" />
                    )}
                    <span className="truncate">{entry.title}</span>
                  </span>
                  <span className="shrink-0 text-2xs text-muted-foreground">
                    {entry.revision !== undefined
                      ? gt("Rev {revision}", { revision: entry.revision })
                      : entry.count !== undefined && entry.count > 0
                        ? String(entry.count)
                        : null}
                  </span>
                </button>
              );
            })}
          </nav>

          <div className="border-t border-border/60 pt-4">
            {selectedFileId === "soul" || selectedFileId === "memory" ? (
              <BotHomeFileReadFirstViewer
                key={selectedFileId}
                environmentId={environmentId}
                botId={bot.id}
                kind={selectedFileId}
                cwd={homeProjectCwd}
                onSaved={onBotChanged}
              />
            ) : selectedFileId.startsWith("skill:") ? (
              <BotSkillReadFirstViewer
                key={selectedFileId}
                environmentId={environmentId}
                bot={bot}
                skillName={selectedFileId.slice("skill:".length)}
                cwd={homeProjectCwd}
                skills={skills}
                skillsLoaded={skillsQuery.data !== null}
                skillsError={skillsQuery.error}
                onSkillsChanged={() => skillsQuery.refresh()}
                onSelectSoul={() => onSelectFile("soul")}
                onDeleted={() => {
                  skillsQuery.refresh();
                  onSelectFile("soul");
                }}
              />
            ) : selectedFileId === "decisions" ? (
              <BotDecisionTimelinePanel environmentId={environmentId} botId={bot.id} />
            ) : (
              <div className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-medium text-foreground">
                    <T>Bot configuration</T>
                  </h3>
                  <div className="flex items-center gap-1.5">
                    <Button size="xs" variant="outline" onClick={onImport}>
                      <FolderInputIcon className="size-3" />
                      <T>Import folder…</T>
                    </Button>
                    <Button size="xs" variant="outline" render={<Link to="/settings/bots" />}>
                      <SettingsIcon className="size-3" />
                      <T>Edit in settings</T>
                    </Button>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/60 bg-muted/20 px-3 py-2.5">
                  <div className="flex min-w-0 items-center gap-3">
                    <BotAvatar bot={bot} size="lg" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-foreground">{bot.name}</p>
                      {botHandleLabel(bot) ? (
                        <p className="truncate text-xs text-muted-foreground">
                          {botHandleLabel(bot)}
                        </p>
                      ) : null}
                    </div>
                  </div>
                  {canUpdateBot ? (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={savingAvatar}
                      onClick={() => setAvatarPickerOpen(true)}
                    >
                      <T>Change avatar</T>
                    </Button>
                  ) : null}
                </div>
                <BotAgentControls
                  environmentId={environmentId}
                  bot={bot}
                  onChanged={onBotChanged}
                />
                <BotSkillsPanel environmentId={environmentId} bot={bot} />
                <BotToolPolicyPanel environmentId={environmentId} bot={bot} />
              </div>
            )}
          </div>
        </div>
      </div>

      {creatingSkill ? (
        <BotSkillEditorDialog
          environmentId={environmentId}
          botId={bot.id}
          skill={null}
          existingNames={skillsLoaded ? skills.map((skill) => skill.name) : null}
          listError={skillsQuery.error}
          onClose={() => setCreatingSkill(false)}
          onSaved={() => {
            setCreatingSkill(false);
            skillsQuery.refresh();
          }}
        />
      ) : null}

      <BotAvatarPickerDialog
        open={avatarPickerOpen}
        onOpenChange={setAvatarPickerOpen}
        value={readBotAvatar(bot)}
        seed={{ id: bot.id, slug: bot.slug, name: bot.name }}
        onSelect={(nextAvatar) => void handleAvatarSave(nextAvatar)}
      />
    </div>
  );
}

function BotHomeFileReadFirstViewer({
  environmentId,
  botId,
  kind,
  cwd,
  onSaved,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
  readonly kind: BotHomeFileKind;
  readonly cwd: string | undefined;
  readonly onSaved?: (() => void) | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const [viewMode, setViewMode] = useState<"read" | "edit" | "history">("read");
  const [showSource, setShowSource] = useState(false);
  const fileQuery = useEnvironmentQuery(
    serverEnvironment.botHomeFile({ environmentId, input: { botId, kind } }),
    messages,
  );
  const file = fileQuery.data;
  const filename = kind === "soul" ? "SOUL.md" : "MEMORY.md";
  const numberFormat = new Intl.NumberFormat(locale);
  const hasContent = file !== null && file.content.trim().length > 0;
  const sourceToggleLabel = showSource ? gt("Show rendered markdown") : gt("Show markdown source");

  if (viewMode !== "read") {
    return (
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-xs font-medium text-foreground">{filename}</span>
          <div className="flex items-center gap-1">
            {viewMode === "edit" ? (
              <Button size="xs" variant="ghost" onClick={() => setViewMode("history")}>
                <HistoryIcon className="size-3" />
                <T>History</T>
              </Button>
            ) : (
              <Button size="xs" variant="ghost" onClick={() => setViewMode("edit")}>
                <PencilIcon className="size-3" />
                <T>Edit</T>
              </Button>
            )}
            <Button size="xs" variant="outline" onClick={() => setViewMode("read")}>
              <T>Done</T>
            </Button>
          </div>
        </div>
        <BotHomeFileEditor
          environmentId={environmentId}
          botId={botId}
          kind={kind}
          mode={viewMode}
          onSaved={onSaved}
        />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="font-mono text-xs font-medium text-foreground">{filename}</span>
          {file ? (
            <Badge variant="outline" size="sm">
              {gt("Rev {revision}", { revision: file.revision })}
            </Badge>
          ) : null}
          {file ? (
            <span className="text-2xs text-muted-foreground">
              {gt("{count} chars", {
                count: numberFormat.format(botHomeFileCharCount(file.content)),
              })}
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-1">
          {hasContent ? (
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={sourceToggleLabel}
              aria-pressed={showSource}
              title={sourceToggleLabel}
              onClick={() => setShowSource((current) => !current)}
            >
              {showSource ? <EyeIcon className="size-3.5" /> : <Code2Icon className="size-3.5" />}
            </Button>
          ) : null}
          <Button size="xs" variant="outline" onClick={() => setViewMode("edit")}>
            <PencilIcon className="size-3" />
            <T>Edit</T>
          </Button>
          <Button size="xs" variant="ghost" onClick={() => setViewMode("history")}>
            <HistoryIcon className="size-3" />
            <T>History</T>
          </Button>
        </div>
      </div>

      {fileQuery.error ? (
        <p className="text-xs text-destructive" role="status">
          {fileQuery.error}
        </p>
      ) : !file ? (
        <p className="text-xs text-muted-foreground" role="status">
          <T>Loading file…</T>
        </p>
      ) : file.content.trim().length === 0 ? (
        <p className="rounded-md border border-dashed border-border/60 p-3 text-xs text-muted-foreground">
          <T>Empty. Click Edit to define this file.</T>
        </p>
      ) : showSource ? (
        <pre className="max-h-[32rem] overflow-auto whitespace-pre-wrap break-words rounded-md border border-border/60 bg-background/60 p-3 font-mono text-xs text-foreground">
          {file.content}
        </pre>
      ) : (
        <div className="max-h-[32rem] overflow-auto rounded-md border border-border/60 bg-background/60 p-3.5">
          <ChatMarkdown
            text={maskMarkdownFrontmatter(file.content)}
            cwd={cwd}
            environmentId={environmentId}
            headingLevelOffset={2}
            className="text-xs leading-relaxed"
          />
        </div>
      )}
    </div>
  );
}

function BotSkillReadFirstViewer({
  environmentId,
  bot,
  skillName,
  cwd,
  skills,
  skillsLoaded,
  skillsError,
  onSkillsChanged,
  onSelectSoul,
  onDeleted,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly skillName: string;
  readonly cwd: string | undefined;
  readonly skills: ReadonlyArray<BotSkillSummary>;
  readonly skillsLoaded: boolean;
  readonly skillsError: string | null;
  readonly onSkillsChanged: () => void;
  readonly onSelectSoul: () => void;
  readonly onDeleted: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const canWrite = useAtomValue(serverEnvironment.botsSkillWrite.permissionAtom(environmentId));
  const canDelete = useAtomValue(serverEnvironment.botsSkillDelete.permissionAtom(environmentId));
  const deleteSkill = useAtomCommand(serverEnvironment.botsSkillDelete, {
    label: "bot skill delete",
    reportFailure: false,
  });
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [showSource, setShowSource] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const summary = skills.find((entry) => entry.name === skillName) ?? null;
  const skillQuery = useEnvironmentQuery(
    summary !== null
      ? serverEnvironment.botsSkillRead({
          environmentId,
          input: { botId: bot.id, name: skillName },
        })
      : null,
    messages,
  );
  const hasContent = skillQuery.data !== null && skillQuery.data.content.trim().length > 0;
  const sourceToggleLabel = showSource ? gt("Show rendered markdown") : gt("Show markdown source");

  const handleDelete = async () => {
    if (
      deleting ||
      !canDelete ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    const message = `${gt('Delete skill "{name}"?', { name: skillName })}\n${gt(
      "This cannot be undone.",
    )}`;
    const confirmed =
      (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message);
    if (!confirmed) return;
    setDeleting(true);
    setError(null);
    const result = await deleteSkill({
      environmentId,
      input: { botId: bot.id, name: skillName },
    });
    setDeleting(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(botActionErrorText(squashAtomCommandFailure(result)));
      }
      return;
    }
    onDeleted();
  };

  if (skillsError) {
    return (
      <p className="text-xs text-destructive" role="alert">
        {skillsError}
      </p>
    );
  }

  if (!summary) {
    if (!skillsLoaded) {
      return (
        <p className="text-xs text-muted-foreground" role="status">
          <T>Loading skill…</T>
        </p>
      );
    }
    return (
      <div className="space-y-2">
        <p className="text-xs text-muted-foreground">
          <T>This skill is no longer available.</T>
        </p>
        <Button size="xs" variant="outline" onClick={onSelectSoul}>
          {gt("Soul (soul.md)")}
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-mono text-xs font-medium text-foreground">{summary.path}</p>
          {summary.description ? (
            <p className="truncate text-2xs text-muted-foreground">{summary.description}</p>
          ) : null}
        </div>
        <div className="flex items-center gap-1">
          {hasContent ? (
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={sourceToggleLabel}
              aria-pressed={showSource}
              title={sourceToggleLabel}
              onClick={() => setShowSource((current) => !current)}
            >
              {showSource ? <EyeIcon className="size-3.5" /> : <Code2Icon className="size-3.5" />}
            </Button>
          ) : null}
          <Button
            size="xs"
            variant="outline"
            disabled={!canWrite || deleting}
            onClick={() => setEditing(true)}
          >
            <PencilIcon className="size-3" />
            <T>Edit</T>
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            disabled={!canDelete || deleting}
            aria-label={gt("Delete skill {name}", { name: skillName })}
            onClick={() => void handleDelete()}
          >
            <Trash2Icon className="size-3.5" />
          </Button>
        </div>
      </div>

      {skillQuery.error ? (
        <p className="text-xs text-destructive" role="status">
          {skillQuery.error}
        </p>
      ) : !skillQuery.data ? (
        <p className="text-xs text-muted-foreground" role="status">
          <T>Loading skill…</T>
        </p>
      ) : showSource ? (
        <pre className="max-h-[32rem] overflow-auto whitespace-pre-wrap break-words rounded-md border border-border/60 bg-background/60 p-3 font-mono text-xs text-foreground">
          {skillQuery.data.content}
        </pre>
      ) : (
        <div className="max-h-[32rem] overflow-auto rounded-md border border-border/60 bg-background/60 p-3.5">
          <ChatMarkdown
            text={maskMarkdownFrontmatter(skillQuery.data.content)}
            cwd={cwd}
            environmentId={environmentId}
            headingLevelOffset={2}
            className="text-xs leading-relaxed"
          />
        </div>
      )}

      {error ? (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      ) : null}

      {editing ? (
        <BotSkillEditorDialog
          environmentId={environmentId}
          botId={bot.id}
          skill={summary}
          existingNames={[]}
          listError={null}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            skillQuery.refresh();
            onSkillsChanged();
          }}
        />
      ) : null}
    </div>
  );
}
