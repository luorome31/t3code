import {
  botItemApprovalReplyInput,
  botItemCanReply,
  botItemCanResume,
  botItemHandoffBotTargets,
  botItemHandoffInput,
  botItemHandoffTargets,
  botItemHasLiveRuntimeRequest,
  botItemHasStaleRuntimeRequest,
  botItemReplyInput,
  botItemResumeInput,
  botItemStatusChangeInput,
  botItemSuggestedReplies,
  botItemTargetThreadId,
  botItemUserInputReplyInput,
  botUpdateInput,
  buildBotDecisionTimeline,
  buildBotItemActivityTimeline,
  groupBotItems,
  isTerminalBotRunStatus,
  orderBotRuns,
  selectBotThreads,
  type BotDecisionTimelineEntry,
} from "@t3tools/client-runtime/bots";
import { resolveMobileBotFollowUpPolicy } from "../bots/botPresentation";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  SCHEDULED_TASK_CLIENT_CAPABILITIES,
  scheduledTaskSkipPrecheckSupported,
} from "@t3tools/client-runtime/scheduled-task-capabilities";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  type Bot,
  type BotFollowUpPolicy,
  type BotId,
  type BotItem,
  type BotItemStatus,
  type BotItemUpsertInput,
  type BotRun,
  type BotRunAutomationKind,
  type BotRunSourceKind,
  type BotRunStatus,
  type EnvironmentId,
  type ProjectId,
  type ProviderApprovalDecision,
  type ScheduledTask,
  type ThreadId,
} from "@t3tools/contracts";
import { msg, T, useGT, useLocale, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListRow } from "../../components/ui/ListRow";
import { Notice } from "../../components/ui/Notice";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { uuidv4 } from "../../lib/uuid";
import { useThreadShells } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { readEnvironmentScope } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { SettingsSection } from "./components/SettingsSection";
import { precheckConfigSummary, precheckResultLabel } from "./scheduledTaskPresentation";

const ITEM_STATUS_LABELS: Record<BotItemStatus, string> = {
  open: msg("Planned", { $context: "bot item status" }),
  in_progress: msg("In progress", { $context: "bot item status" }),
  waiting: msg("Waiting", { $context: "bot item status" }),
  needs_you: msg("Needs you", { $context: "bot item status" }),
  done: msg("Done", { $context: "bot item status" }),
  closed: msg("Closed", { $context: "bot item status" }),
};

const ITEM_ASSIGNEE_LABELS: Record<BotItem["assignee"], string> = {
  bot: msg("Bot", { $context: "bot item assignee" }),
  user: msg("You", { $context: "bot item assignee" }),
};

const RUN_SOURCE_LABELS: Record<BotRunSourceKind, string> = {
  manual: msg("Manual", { $context: "bot run source" }),
  automation: msg("Automation", { $context: "bot run source" }),
  mention: msg("Mention", { $context: "bot run source" }),
  handoff: msg("Handoff", { $context: "bot run source" }),
};

const RUN_STATUS_LABELS: Record<BotRunStatus, string> = {
  queued: msg("Queued", { $context: "bot run status" }),
  running: msg("Running", { $context: "bot run status" }),
  needs_you: msg("Needs you", { $context: "bot run status" }),
  waiting: msg("Waiting", { $context: "bot run status" }),
  succeeded: msg("Succeeded", { $context: "bot run status" }),
  failed: msg("Failed", { $context: "bot run status" }),
  skipped: msg("Skipped", { $context: "bot run status" }),
  cancelled: msg("Cancelled", { $context: "bot run status" }),
};

const TASK_STATUS_LABELS: Record<ScheduledTask["lastRunStatus"], string> = {
  never: msg("Never run", { $context: "bot automation status" }),
  running: msg("Running", { $context: "bot automation status" }),
  succeeded: msg("Succeeded", { $context: "bot automation status" }),
  failed: msg("Failed", { $context: "bot automation status" }),
  skipped: msg("Skipped", { $context: "bot automation status" }),
};

const RUN_AUTOMATION_KIND_LABELS: Record<BotRunAutomationKind, string> = {
  look_around: msg("Look around", { $context: "bot automation kind" }),
  memory_upkeep: msg("Memory upkeep", { $context: "bot automation kind" }),
};

const ACTIVE_LABEL = msg("Active", { $context: "bot run state" });

const FOLLOW_UP_LABELS: Record<BotFollowUpPolicy, string> = {
  queue: msg("Queue", { $context: "bot busy follow-up policy" }),
  steer: msg("Steer", { $context: "bot busy follow-up policy" }),
};

const CREATE_STATUS_OPTIONS: ReadonlyArray<BotItemStatus> = [
  "open",
  "in_progress",
  "waiting",
  "needs_you",
];

type BotItemFilter = "active" | "planned" | "closed";

const ITEM_FILTERS: ReadonlyArray<BotItemFilter> = ["active", "planned", "closed"];

const ITEM_FILTER_LABELS: Record<BotItemFilter, string> = {
  active: msg("Active", { $context: "bot items filter" }),
  planned: msg("Planned", { $context: "bot items filter" }),
  closed: msg("Closed", { $context: "bot items filter" }),
};

type BotTimelineFilter = "all" | "decisions" | "files" | "handoffs";

const TIMELINE_FILTERS: ReadonlyArray<BotTimelineFilter> = [
  "all",
  "decisions",
  "files",
  "handoffs",
];

const TIMELINE_FILTER_LABELS: Record<BotTimelineFilter, string> = {
  all: msg("All", { $context: "bot decision timeline filter" }),
  decisions: msg("Decisions", { $context: "bot decision timeline filter" }),
  files: msg("Memory & soul", { $context: "bot decision timeline filter" }),
  handoffs: msg("Handoffs", { $context: "bot decision timeline filter" }),
};

const TIMELINE_REVISION_SOURCE_LABELS: Record<string, string> = {
  agent: msg("Bot", { $context: "bot revision source" }),
  bot: msg("Bot", { $context: "bot revision source" }),
  upkeep: msg("Upkeep", { $context: "bot revision source" }),
  user: msg("You", { $context: "bot revision source" }),
  import: msg("Import", { $context: "bot revision source" }),
  template: msg("Template", { $context: "bot revision source" }),
};

const TIMELINE_HANDOFF_STATUS_LABELS: Record<string, string> = {
  delivered: msg("Delivered", { $context: "bot handoff status" }),
  queued: msg("Queued", { $context: "bot handoff status" }),
  failed: msg("Failed", { $context: "bot handoff status" }),
};

function matchesTimelineFilter(
  entry: BotDecisionTimelineEntry,
  filter: BotTimelineFilter,
): boolean {
  if (filter === "all") return true;
  if (filter === "decisions") return entry.kind === "decision";
  if (filter === "files") return entry.kind === "memory" || entry.kind === "soul";
  return entry.kind === "handoff";
}

function isWaitingStatus(status: BotItemStatus) {
  return status === "waiting" || status === "needs_you";
}

export function BotItemsSection({
  environmentId,
  botId,
  bot,
  selectedItemId,
  onSelectItem,
  onCloseItem,
  onOpenThread,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: Bot["id"];
  readonly bot?: Bot | null;
  readonly selectedItemId: string | null;
  readonly onSelectItem: (itemId: string) => void;
  readonly onCloseItem: () => void;
  readonly onOpenThread?: (threadId: ThreadId) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const selectDetail = useSelectWorkspaceDetail();
  const canOperate = useAtomValue(serverEnvironment.upsertBotItem.permissionAtom(environmentId));
  const itemsQuery = useEnvironmentQuery(
    serverEnvironment.botItemsLive({ environmentId, input: { botId } }),
  );
  const botsQuery = useEnvironmentQuery(serverEnvironment.botsLive({ environmentId, input: {} }));
  const runsQuery = useEnvironmentQuery(
    selectedItemId !== null
      ? serverEnvironment.botRunsLive({ environmentId, input: { botId, limit: 20 } })
      : null,
  );
  const upsertItem = useAtomCommand(serverEnvironment.upsertBotItem, {
    reportFailure: false,
  });
  const deleteItem = useAtomCommand(serverEnvironment.deleteBotItem, {
    reportFailure: false,
  });
  const handoffItem = useAtomCommand(serverEnvironment.handoffBotItem, {
    reportFailure: false,
  });
  const replyItem = useAtomCommand(serverEnvironment.replyToBotItem, {
    reportFailure: false,
  });
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [itemFilter, setItemFilter] = useState<BotItemFilter>("active");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [waitingReason, setWaitingReason] = useState("");
  const [createStatus, setCreateStatus] = useState<BotItemStatus>("open");
  const [replyDrafts, setReplyDrafts] = useState<Readonly<Record<string, string>>>({});
  const [declineFeedback, setDeclineFeedback] = useState<Readonly<Record<string, string>>>({});
  const [userInputDrafts, setUserInputDrafts] = useState<
    Readonly<Record<string, Readonly<Record<string, string>>>>
  >({});
  const requestRef = useRef<string | null>(null);
  const replyRequestRef = useRef(new Map<string, string>());
  const handoffRequestRef = useRef(new Map<string, string>());

  const items = itemsQuery.data?.items ?? [];
  const replies = itemsQuery.data?.replies ?? [];
  const handoffs = itemsQuery.data?.handoffs ?? [];
  const runs = runsQuery.data?.runs ?? [];
  const allBots = botsQuery.data?.bots ?? [];
  const botsById = new Map(allBots.map((entry) => [entry.id, entry] as const));
  const botNamesById = new Map(allBots.map((entry) => [entry.id, entry.name] as const));
  const threadShells = useThreadShells();
  const threadProjectById = new Map<ThreadId, ProjectId>();
  for (const shell of threadShells) {
    if (shell.environmentId === environmentId && shell.deletedAt === null) {
      threadProjectById.set(shell.id, shell.projectId);
    }
  }
  const sections = groupBotItems(items);
  const dateFormat = new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  const openThread = (threadId: ThreadId) => {
    if (onOpenThread) {
      onOpenThread(threadId);
      return;
    }
    selectDetail({
      name: "Thread",
      params: {
        environmentId: String(environmentId),
        threadId: String(threadId),
      },
    });
  };
  const guard = () =>
    busyKey === null &&
    canOperate &&
    readEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const describe = (cause: unknown) =>
    cause instanceof Error ? (errorDisplayMessage(cause, m) ?? cause.message) : String(cause);

  const upsert = async (input: BotItemUpsertInput, busy: string, onDone?: () => void) => {
    if (!guard()) return false;
    setBusyKey(busy);
    setError(null);
    const result = await upsertItem({ environmentId, input });
    setBusyKey(null);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(describe(squashAtomCommandFailure(result)));
      }
      return false;
    }
    onDone?.();
    return true;
  };

  const changeStatus = (item: BotItem, status: BotItemStatus) => {
    const input = botItemStatusChangeInput(item, status);
    if (input === null) {
      setError(gt("Explain what this item is waiting for."));
      return;
    }
    void upsert({ ...input, clientRequestId: uuidv4() }, `item:${item.id}`);
  };

  const createItem = async () => {
    const trimmedTitle = title.trim();
    const reason = waitingReason.trim();
    if (trimmedTitle.length === 0) {
      setError(gt("Add a title."));
      return;
    }
    if (isWaitingStatus(createStatus) && reason.length === 0) {
      setError(gt("Explain what this item is waiting for."));
      return;
    }
    if (requestRef.current === null) {
      requestRef.current = uuidv4();
    }
    await upsert(
      {
        botId,
        title: trimmedTitle,
        body,
        status: createStatus,
        ...(isWaitingStatus(createStatus) ? { waitingReason: reason } : {}),
        clientRequestId: requestRef.current,
      },
      "new-item",
      () => {
        requestRef.current = null;
        setTitle("");
        setBody("");
        setWaitingReason("");
        setCreateStatus("open");
      },
    );
  };

  const reply = async (item: BotItem, text: string) => {
    if (!guard()) return;
    const trimmed = text.trim();
    if (trimmed.length === 0) return;
    setBusyKey(`item:${item.id}`);
    setError(null);
    const replyKey = `${item.id}:${trimmed}`;
    const requestId = replyRequestRef.current.get(replyKey) ?? uuidv4();
    replyRequestRef.current.set(replyKey, requestId);
    const result = await replyItem({
      environmentId,
      input: botItemReplyInput(item.id, trimmed, requestId),
    });
    setBusyKey(null);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(describe(squashAtomCommandFailure(result)));
      }
      return;
    }
    replyRequestRef.current.delete(replyKey);
    setReplyDrafts((current) => {
      if (!(item.id in current)) return current;
      const next = { ...current };
      delete next[item.id];
      return next;
    });
  };

  const replyApproval = async (
    item: BotItem,
    decision: ProviderApprovalDecision,
    feedback?: string,
  ) => {
    if (!guard()) return;
    setBusyKey(`item:${item.id}`);
    setError(null);
    const trimmedFeedback = decision === "decline" ? feedback?.trim() : undefined;
    const replyKey = `${item.id}:approval:${decision}:${trimmedFeedback ?? ""}`;
    const requestId = replyRequestRef.current.get(replyKey) ?? uuidv4();
    replyRequestRef.current.set(replyKey, requestId);
    const result = await replyItem({
      environmentId,
      input: botItemApprovalReplyInput(item.id, decision, {
        text: trimmedFeedback,
        clientRequestId: requestId,
      }),
    });
    setBusyKey(null);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(describe(squashAtomCommandFailure(result)));
      }
      return;
    }
    replyRequestRef.current.delete(replyKey);
    setDeclineFeedback((current) => {
      if (!(item.id in current)) return current;
      const next = { ...current };
      delete next[item.id];
      return next;
    });
  };

  const replyUserInput = async (item: BotItem) => {
    if (!guard()) return;
    const questions = item.userInputQuestions ?? [];
    const draftAnswers = userInputDrafts[item.id] ?? {};
    const answers: Record<string, string> = {};
    for (const question of questions) {
      const value = (draftAnswers[question.id] ?? "").trim();
      if (value.length === 0) {
        setError(gt("Answer all required questions before submitting."));
        return;
      }
      answers[question.id] = value;
    }
    setBusyKey(`item:${item.id}`);
    setError(null);
    const replyKey = `${item.id}:user_input:${JSON.stringify(answers)}`;
    const requestId = replyRequestRef.current.get(replyKey) ?? uuidv4();
    replyRequestRef.current.set(replyKey, requestId);
    const result = await replyItem({
      environmentId,
      input: botItemUserInputReplyInput(item.id, answers, { clientRequestId: requestId }),
    });
    setBusyKey(null);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(describe(squashAtomCommandFailure(result)));
      }
      return;
    }
    replyRequestRef.current.delete(replyKey);
    setUserInputDrafts((current) => {
      if (!(item.id in current)) return current;
      const next = { ...current };
      delete next[item.id];
      return next;
    });
  };

  const resume = async (item: BotItem) => {
    if (!guard()) return;
    setBusyKey(`item:${item.id}`);
    setError(null);
    const replyKey = `${item.id}:resume`;
    const requestId = replyRequestRef.current.get(replyKey) ?? uuidv4();
    replyRequestRef.current.set(replyKey, requestId);
    const result = await replyItem({
      environmentId,
      input: botItemResumeInput(item.id, { clientRequestId: requestId }),
    });
    setBusyKey(null);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(describe(squashAtomCommandFailure(result)));
      }
      return;
    }
    replyRequestRef.current.delete(replyKey);
  };

  const handoff = async (item: BotItem, to: BotItem["assignee"], targetBotId?: BotId) => {
    if (!guard()) return;
    setBusyKey(`item:${item.id}`);
    setError(null);
    const key = `${item.id}:${to}:${targetBotId ?? ""}`;
    const requestId = handoffRequestRef.current.get(key) ?? uuidv4();
    handoffRequestRef.current.set(key, requestId);
    const result = await handoffItem({
      environmentId,
      input: botItemHandoffInput(item.id, to, undefined, requestId, targetBotId),
    });
    setBusyKey(null);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(describe(squashAtomCommandFailure(result)));
      }
      return;
    }
    handoffRequestRef.current.delete(key);
  };

  const removeItem = (item: BotItem) => {
    if (!guard()) return;
    Dialog.confirm({
      title: gt('Delete "{title}"?', { title: item.title }),
      message: gt("This cannot be undone."),
      confirmText: gt("Delete"),
      destructive: true,
      onConfirm: () => {
        void (async () => {
          if (!guard()) return;
          setBusyKey(`item:${item.id}`);
          setError(null);
          const result = await deleteItem({ environmentId, input: { itemId: item.id } });
          setBusyKey(null);
          if (result._tag === "Failure") {
            if (!isAtomCommandInterrupted(result)) {
              setError(describe(squashAtomCommandFailure(result)));
            }
            return;
          }
          if (selectedItemId === item.id) {
            onCloseItem();
          }
        })();
      },
    });
  };

  if (selectedItemId !== null) {
    const selectedItem = items.find((entry) => entry.id === selectedItemId) ?? null;
    const backLabel = `← ${gt("Home · {name}", { name: bot?.name ?? gt("Bot") })}`;

    if (!selectedItem) {
      return (
        <SettingsSection>
          <View className="gap-3 px-4 py-3">
            <View className="self-start">
              <Button size="compact" label={backLabel} onPress={onCloseItem} />
            </View>
            <Text className="text-sm text-foreground-muted">
              {itemsQuery.data !== null
                ? gt("This item is no longer available.")
                : gt("Loading item…")}
            </Text>
            <Button size="compact" label={gt("Back to Home")} onPress={onCloseItem} />
          </View>
        </SettingsSection>
      );
    }

    const busy = busyKey === `item:${selectedItem.id}` || busyKey === "new-item";
    const terminal = selectedItem.status === "done" || selectedItem.status === "closed";
    const canReply = botItemCanReply(selectedItem);
    const hasLiveRequest = botItemHasLiveRuntimeRequest(selectedItem);
    const hasStaleRequest = botItemHasStaleRuntimeRequest(selectedItem);
    const canResumeItem = botItemCanResume(selectedItem);
    const targetThreadId = botItemTargetThreadId(selectedItem, bot);
    const suggestedReplies =
      !canReply || hasLiveRequest || hasStaleRequest ? [] : botItemSuggestedReplies(selectedItem);
    const replyPlaceholder =
      selectedItem.status === "needs_you" || selectedItem.status === "waiting"
        ? gt("Reply in your own words…")
        : gt("Send a follow-up to this item…");
    const handoffTargets = hasLiveRequest ? [] : botItemHandoffTargets(selectedItem);
    const effectiveProjectId =
      (selectedItem.sourceThreadId
        ? threadProjectById.get(selectedItem.sourceThreadId)
        : undefined) ??
      (selectedItem.workerThreadId
        ? threadProjectById.get(selectedItem.workerThreadId)
        : undefined);
    const handoffBots = hasLiveRequest
      ? []
      : botItemHandoffBotTargets(selectedItem, allBots, effectiveProjectId);
    const queuedTargetBot = selectedItem.pendingHandoffTargetBotId
      ? (botsById.get(selectedItem.pendingHandoffTargetBotId)?.name ??
        selectedItem.pendingHandoffTargetBotId)
      : null;
    const itemReplyDraft = replyDrafts[selectedItem.id] ?? "";
    const itemDeclineFeedback = declineFeedback[selectedItem.id] ?? "";
    const itemQuestionAnswers = userInputDrafts[selectedItem.id] ?? {};
    const timeline = buildBotItemActivityTimeline({
      item: selectedItem,
      replies,
      handoffs,
      runs,
      botName: bot?.name,
      botNamesById,
      resolve: m,
    });

    return (
      <>
        <SettingsSection>
          <View className="gap-3 px-4 py-3">
            <View className="self-start">
              <Button size="compact" label={backLabel} onPress={onCloseItem} />
            </View>
            <Text className="text-lg font-t3-semibold text-foreground">{selectedItem.title}</Text>
            <View className="flex-row flex-wrap gap-1.5">
              <View className="rounded-full bg-subtle px-2.5 py-1">
                <Text className="text-xs font-t3-medium text-foreground">
                  {m(ITEM_STATUS_LABELS[selectedItem.status])}
                </Text>
              </View>
              <View className="rounded-full bg-subtle px-2.5 py-1">
                <Text className="text-xs text-foreground-secondary">
                  {m(ITEM_ASSIGNEE_LABELS[selectedItem.assignee])}
                </Text>
              </View>
              {queuedTargetBot ? (
                <View className="rounded-full bg-subtle px-2.5 py-1">
                  <Text className="text-xs text-foreground-secondary">
                    {gt("Queued → {target}", { target: queuedTargetBot })}
                  </Text>
                </View>
              ) : null}
            </View>
            {selectedItem.body.trim().length > 0 ? (
              <Text className="text-sm text-foreground-secondary">{selectedItem.body}</Text>
            ) : null}
            {queuedTargetBot ? (
              <Notice
                message={gt("Handoff queued for {name} once the active run finishes.", {
                  name: queuedTargetBot,
                })}
              />
            ) : null}
            <View className="flex-row flex-wrap gap-2">
              {selectedItem.workerThreadId ? (
                <Button
                  size="compact"
                  label={gt("Worker · Diff")}
                  disabled={busy || busyKey !== null}
                  onPress={() => openThread(selectedItem.workerThreadId!)}
                />
              ) : null}
              {selectedItem.sourceThreadId &&
              selectedItem.sourceThreadId !== selectedItem.workerThreadId ? (
                <Button
                  size="compact"
                  label={gt("Source thread")}
                  disabled={busy || busyKey !== null}
                  onPress={() => openThread(selectedItem.sourceThreadId!)}
                />
              ) : null}
              {!selectedItem.workerThreadId && !selectedItem.sourceThreadId && targetThreadId ? (
                <Button
                  size="compact"
                  label={gt("View thread")}
                  disabled={busy || busyKey !== null}
                  onPress={() => openThread(targetThreadId)}
                />
              ) : null}
              {terminal ? (
                <Button
                  size="compact"
                  label={gt("Reopen")}
                  disabled={!canOperate || busy || busyKey !== null}
                  onPress={() => changeStatus(selectedItem, "open")}
                />
              ) : (
                <>
                  {selectedItem.status === "open" && !hasLiveRequest ? (
                    <Button
                      size="compact"
                      label={gt("Start")}
                      disabled={!canOperate || busy || busyKey !== null}
                      onPress={() => changeStatus(selectedItem, "in_progress")}
                    />
                  ) : null}
                  <Button
                    size="compact"
                    label={gt("Close item")}
                    disabled={!canOperate || busy || busyKey !== null}
                    onPress={() => changeStatus(selectedItem, "closed")}
                  />
                  {handoffTargets.map((to) => (
                    <Button
                      key={to}
                      size="compact"
                      label={to === "user" ? gt("Hand off to user") : gt("Hand off to bot")}
                      disabled={!canOperate || busy || busyKey !== null}
                      onPress={() => void handoff(selectedItem, to)}
                    />
                  ))}
                  {handoffBots.map((targetBot) => (
                    <Button
                      key={`bot:${targetBot.id}`}
                      size="compact"
                      label={gt("Hand off to {name}", { name: targetBot.name })}
                      disabled={!canOperate || busy || busyKey !== null}
                      onPress={() => void handoff(selectedItem, "bot", targetBot.id)}
                    />
                  ))}
                </>
              )}
              <Button
                size="compact"
                tone="danger"
                label={gt("Delete")}
                disabled={!canOperate || busy || busyKey !== null}
                onPress={() => removeItem(selectedItem)}
              />
            </View>
          </View>
        </SettingsSection>

        <SettingsSection title={gt("Activity & decisions")}>
          {timeline.map((entry, index) => {
            const parsedDate = new Date(entry.timestamp);
            const timestamp = Number.isNaN(parsedDate.getTime())
              ? entry.timestamp
              : dateFormat.format(parsedDate);
            return (
              <View
                key={entry.id}
                className={
                  index === 0
                    ? "gap-1.5 px-4 py-3"
                    : "gap-1.5 border-t border-border-subtle px-4 py-3"
                }
              >
                <View className="flex-row items-center justify-between gap-2">
                  <Text className="min-w-0 flex-1 text-sm font-t3-medium text-foreground">
                    {entry.actorLabel ? `${entry.summary} · ${entry.actorLabel}` : entry.summary}
                  </Text>
                  <Text className="text-xs text-foreground-muted">{timestamp}</Text>
                </View>
                {entry.detail ? (
                  <Text className="text-sm text-foreground-secondary">{entry.detail}</Text>
                ) : null}
                {entry.threadId ? (
                  <View className="self-start pt-0.5">
                    <Button
                      size="compact"
                      label={gt("View thread")}
                      disabled={busy || busyKey !== null}
                      onPress={() => openThread(entry.threadId!)}
                    />
                  </View>
                ) : null}
              </View>
            );
          })}
        </SettingsSection>

        {hasLiveRequest ? (
          <SettingsSection title={gt("Needs your response")}>
            <View className="gap-2.5 px-4 py-3">
              {selectedItem.requestPrompt ? (
                <Text className="text-sm text-foreground">{selectedItem.requestPrompt}</Text>
              ) : null}
              {selectedItem.requestKind === "approval" &&
              selectedItem.approvalOptions &&
              selectedItem.approvalOptions.length > 0 ? (
                <>
                  {selectedItem.approvalSupportsFeedback === true ? (
                    <AppTextInput
                      accessibilityLabel={gt("Decline feedback for {title}", {
                        title: selectedItem.title,
                      })}
                      value={itemDeclineFeedback}
                      editable={canOperate && !busy && busyKey === null}
                      placeholder={gt("Optional feedback if declining…")}
                      onChangeText={(value) =>
                        setDeclineFeedback((current) => ({ ...current, [selectedItem.id]: value }))
                      }
                    />
                  ) : null}
                  <View className="flex-row flex-wrap gap-2">
                    {selectedItem.approvalOptions.map((option) => (
                      <Button
                        key={option.decision}
                        size="compact"
                        tone={option.decision === "decline" ? "danger" : undefined}
                        label={option.label}
                        disabled={!canOperate || busy || busyKey !== null}
                        onPress={() =>
                          void replyApproval(selectedItem, option.decision, itemDeclineFeedback)
                        }
                      />
                    ))}
                  </View>
                </>
              ) : null}
              {selectedItem.requestKind === "user_input" &&
              selectedItem.userInputQuestions &&
              selectedItem.userInputQuestions.length > 0 ? (
                <View className="gap-2">
                  {selectedItem.userInputQuestions.map((question) => {
                    const value = itemQuestionAnswers[question.id] ?? "";
                    return (
                      <View key={question.id} className="gap-1.5">
                        <Text className="text-sm font-t3-medium text-foreground">
                          {question.question}
                        </Text>
                        {question.options && question.options.length > 0 ? (
                          <View className="flex-row flex-wrap gap-2">
                            {question.options.map((option) => (
                              <Button
                                key={option.label}
                                size="compact"
                                tone={value === option.label ? "primary" : undefined}
                                label={option.label}
                                disabled={!canOperate || busy || busyKey !== null}
                                onPress={() =>
                                  setUserInputDrafts((current) => ({
                                    ...current,
                                    [selectedItem.id]: {
                                      ...current[selectedItem.id],
                                      [question.id]: option.label,
                                    },
                                  }))
                                }
                              />
                            ))}
                          </View>
                        ) : null}
                        <AppTextInput
                          accessibilityLabel={gt("Answer for {question}", {
                            question: question.header || question.question,
                          })}
                          value={value}
                          editable={canOperate && !busy && busyKey === null}
                          placeholder={gt("Enter your answer…")}
                          onChangeText={(next) =>
                            setUserInputDrafts((current) => ({
                              ...current,
                              [selectedItem.id]: {
                                ...current[selectedItem.id],
                                [question.id]: next,
                              },
                            }))
                          }
                        />
                      </View>
                    );
                  })}
                  <Button
                    size="compact"
                    tone="primary"
                    label={gt("Submit answers")}
                    disabled={!canOperate || busy || busyKey !== null}
                    onPress={() => void replyUserInput(selectedItem)}
                  />
                </View>
              ) : null}
            </View>
          </SettingsSection>
        ) : null}

        {hasStaleRequest ? (
          <Notice
            message={gt(
              "This runtime request is no longer active. Open the thread or resume to continue.",
            )}
          />
        ) : null}

        {suggestedReplies.length > 0 ? (
          <SettingsSection title={gt("Suggested replies")}>
            <View className="flex-row flex-wrap gap-2 px-4 py-3">
              {suggestedReplies.map((replyText) => (
                <Button
                  key={replyText}
                  size="compact"
                  label={replyText}
                  disabled={!canOperate || busy || busyKey !== null}
                  onPress={() => void reply(selectedItem, replyText)}
                />
              ))}
            </View>
          </SettingsSection>
        ) : null}

        {canReply && !hasLiveRequest ? (
          <SettingsSection title={gt("Reply")}>
            <View className="gap-2.5 px-4 py-3">
              <AppTextInput
                accessibilityLabel={gt("Reply to item")}
                value={itemReplyDraft}
                editable={canOperate && !busy && busyKey === null}
                placeholder={replyPlaceholder}
                onChangeText={(value) =>
                  setReplyDrafts((current) => ({ ...current, [selectedItem.id]: value }))
                }
              />
              {itemReplyDraft.trim().length === 0 &&
              canResumeItem &&
              (selectedItem.status === "waiting" || selectedItem.status === "needs_you") ? (
                <Button
                  size="compact"
                  label={gt("Resume")}
                  disabled={!canOperate || busy || busyKey !== null}
                  onPress={() => void resume(selectedItem)}
                />
              ) : (
                <Button
                  size="compact"
                  tone="primary"
                  label={gt("Send")}
                  disabled={
                    !canOperate || busy || busyKey !== null || itemReplyDraft.trim().length === 0
                  }
                  onPress={() => void reply(selectedItem, itemReplyDraft)}
                />
              )}
            </View>
          </SettingsSection>
        ) : null}

        {error ? <Notice tone="danger" message={error} /> : null}
      </>
    );
  }

  const renderCompactItemRow = (item: BotItem, index: number) => {
    const parsedDate = new Date(item.updatedAt);
    const updatedLabel = Number.isNaN(parsedDate.getTime())
      ? item.updatedAt
      : dateFormat.format(parsedDate);
    const subtitle = `${item.workerThreadId ? gt("Worker") : m(ITEM_ASSIGNEE_LABELS[item.assignee])} · ${updatedLabel}`;
    return (
      <View key={item.id} className={index === 0 ? undefined : "border-t border-border-subtle"}>
        <ListRow
          label={item.title}
          description={item.waitingReason ?? subtitle}
          detail={item.waitingReason ? subtitle : undefined}
          onPress={() => onSelectItem(item.id)}
        />
      </View>
    );
  };

  const activeCount =
    sections.needsYou.length + sections.inProgress.length + sections.waiting.length;

  const activeBuckets: ReadonlyArray<{
    readonly key: string;
    readonly title: string;
    readonly items: ReadonlyArray<BotItem>;
  }> = [
    { key: "needs_you", title: gt("Needs you"), items: sections.needsYou },
    { key: "in_progress", title: gt("In progress"), items: sections.inProgress },
    { key: "waiting", title: gt("Waiting"), items: sections.waiting },
  ].filter((bucket) => bucket.items.length > 0);

  const visibleBuckets: ReadonlyArray<{
    readonly key: string;
    readonly title: string;
    readonly items: ReadonlyArray<BotItem>;
  }> =
    itemFilter === "active"
      ? activeBuckets
      : itemFilter === "planned"
        ? sections.planned.length > 0
          ? [{ key: "planned", title: gt("Planned"), items: sections.planned }]
          : []
        : sections.closed.length > 0
          ? [{ key: "closed", title: gt("Closed"), items: sections.closed }]
          : [];

  const filterCount = (filter: BotItemFilter) =>
    filter === "active"
      ? activeCount
      : filter === "planned"
        ? sections.planned.length
        : sections.closed.length;

  const emptyMessage =
    itemFilter === "active"
      ? gt("No active items right now.")
      : itemFilter === "planned"
        ? gt("No planned items.")
        : gt("No closed items.");

  return (
    <>
      <SettingsSection title={gt("Items")}>
        <View className="px-4 py-3">
          <SegmentedControl
            variant="card"
            size="compact"
            options={ITEM_FILTERS.map((option) => ({
              value: option,
              label: `${m(ITEM_FILTER_LABELS[option])} ${filterCount(option)}`,
            }))}
            selected={itemFilter}
            onSelect={(value) => setItemFilter(value as BotItemFilter)}
          />
        </View>
        {itemsQuery.error ? (
          <View className="border-t border-border-subtle px-4 py-3">
            <Notice tone="danger" message={itemsQuery.error} />
          </View>
        ) : itemsQuery.data === null ? (
          <Text className="border-t border-border-subtle px-4 py-3 text-base text-foreground-muted">
            <T>Loading items…</T>
          </Text>
        ) : visibleBuckets.length === 0 ? (
          <Text className="border-t border-border-subtle px-4 py-3 text-sm text-foreground-muted">
            {emptyMessage}
          </Text>
        ) : null}
      </SettingsSection>
      {itemsQuery.data !== null
        ? visibleBuckets.map((bucket) => (
            <SettingsSection key={bucket.key} title={`${bucket.title} · ${bucket.items.length}`}>
              {bucket.items.map(renderCompactItemRow)}
            </SettingsSection>
          ))
        : null}
      <SettingsSection title={gt("New item")}>
        <View className="gap-2 px-4 py-3">
          <Text className="text-sm text-foreground-muted">
            <T>Title</T>
          </Text>
          <AppTextInput
            accessibilityLabel={gt("Item title")}
            value={title}
            editable={canOperate && busyKey === null}
            onChangeText={(value) => {
              requestRef.current = null;
              setTitle(value);
            }}
            placeholder={gt("e.g. Review failing CI")}
          />
          <Text className="text-sm text-foreground-muted">
            <T>Notes</T>
          </Text>
          <AppTextInput
            accessibilityLabel={gt("Item notes")}
            value={body}
            editable={canOperate && busyKey === null}
            onChangeText={(value) => {
              requestRef.current = null;
              setBody(value);
            }}
            multiline
            textAlignVertical="top"
            className="min-h-20"
          />
          <Text className="text-sm text-foreground-muted">
            <T>Status</T>
          </Text>
          <SegmentedControl
            variant="card"
            options={CREATE_STATUS_OPTIONS.map((option) => ({
              value: option,
              label: m(ITEM_STATUS_LABELS[option]),
            }))}
            selected={createStatus}
            onSelect={(value) => {
              requestRef.current = null;
              setCreateStatus(value as BotItemStatus);
            }}
          />
          {isWaitingStatus(createStatus) ? (
            <>
              <Text className="text-sm text-foreground-muted">
                <T>Waiting reason</T>
              </Text>
              <AppTextInput
                accessibilityLabel={gt("Waiting reason")}
                value={waitingReason}
                editable={canOperate && busyKey === null}
                onChangeText={(value) => {
                  requestRef.current = null;
                  setWaitingReason(value);
                }}
                placeholder={gt("What is blocking this item?")}
              />
            </>
          ) : null}
        </View>
        <View className="border-t border-border-subtle px-4 py-3">
          <Button
            tone="primary"
            fullWidth
            label={busyKey === "new-item" ? gt("Adding…") : gt("Add item")}
            loading={busyKey === "new-item"}
            disabled={!canOperate || busyKey !== null || title.trim().length === 0}
            onPress={() => void createItem()}
          />
        </View>
      </SettingsSection>
      {error ? <Notice tone="danger" message={error} /> : null}
    </>
  );
}

export function BotAgentSection({
  environmentId,
  bot,
  onChanged,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly onChanged: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const canSwitch = useAtomValue(serverEnvironment.switchBotAgent.permissionAtom(environmentId));
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? [];
  const switchAgent = useAtomCommand(serverEnvironment.switchBotAgent, { reportFailure: false });
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const choices = providers.flatMap((provider) =>
    provider.enabled && provider.installed && provider.auth?.status !== "unauthenticated"
      ? provider.models
          .filter((model) => model.isLegacy !== true)
          .map((model) => ({
            key: `${provider.instanceId}:${model.slug}`,
            providerName: provider.displayName ?? provider.instanceId,
            instanceId: provider.instanceId,
            model: model.slug,
            label: model.name,
            current:
              provider.instanceId === bot.modelSelection.instanceId &&
              model.slug === bot.modelSelection.model,
          }))
      : [],
  );
  const current = choices.find((choice) => choice.current);
  const describe = (cause: unknown) =>
    cause instanceof Error ? (errorDisplayMessage(cause, m) ?? cause.message) : String(cause);

  const switchTo = async (instanceId: typeof bot.modelSelection.instanceId, model: string) => {
    if (busy || !canSwitch || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
      return;
    }
    if (instanceId === bot.modelSelection.instanceId && model === bot.modelSelection.model) {
      setExpanded(false);
      return;
    }
    setBusy(true);
    setError(null);
    const result = await switchAgent({
      environmentId,
      input: {
        botId: bot.id,
        modelSelection: { instanceId, model },
        clientRequestId: uuidv4(),
      },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const cause = squashAtomCommandFailure(result);
        setError(describe(cause));
      }
      return;
    }
    setExpanded(false);
    onChanged();
  };

  return (
    <>
      <SettingsSection title={gt("Agent")}>
        <View className="gap-2 px-4 py-3">
          <Text className="text-base text-foreground">{bot.name}</Text>
          <Text className="text-sm text-foreground-muted">
            {current
              ? `${current.providerName} · ${current.label}`
              : `${bot.modelSelection.instanceId} / ${bot.modelSelection.model}`}
          </Text>
          <Button
            size="compact"
            label={expanded ? gt("Hide agents") : gt("Change agent")}
            disabled={!canSwitch || busy}
            onPress={() => setExpanded((value) => !value)}
          />
        </View>
        {expanded
          ? choices.map((choice) => (
              <View key={choice.key} className="border-t border-border-subtle">
                <ListRow
                  label={`${choice.providerName} · ${choice.label}`}
                  description={choice.model}
                  selected={choice.current}
                  disabled={busy}
                  onPress={() => void switchTo(choice.instanceId, choice.model)}
                />
              </View>
            ))
          : null}
        {expanded && choices.length === 0 ? (
          <Text className="border-t border-border-subtle px-4 py-3 text-sm text-foreground-muted">
            <T>No available models.</T>
          </Text>
        ) : null}
      </SettingsSection>
      {error ? <Notice tone="danger" message={error} /> : null}
    </>
  );
}

export function BotFollowUpSection({
  environmentId,
  bot,
  onChanged,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly onChanged: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const canUpdate = useAtomValue(serverEnvironment.upsertBot.permissionAtom(environmentId));
  const updateBot = useAtomCommand(serverEnvironment.upsertBot, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selected = resolveMobileBotFollowUpPolicy(bot);
  const describe = (cause: unknown) =>
    cause instanceof Error ? (errorDisplayMessage(cause, m) ?? cause.message) : String(cause);
  const save = async (policy: BotFollowUpPolicy) => {
    if (
      busy ||
      policy === selected ||
      !canUpdate ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    const result = await updateBot({
      environmentId,
      input: botUpdateInput(bot, { followUpPolicy: policy }, { clientRequestId: uuidv4() }),
    });
    setBusy(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(describe(squashAtomCommandFailure(result)));
      }
      return;
    }
    onChanged();
  };
  return (
    <>
      <SettingsSection
        title={gt("While busy")}
        footer={gt(
          "New messages wait for the current turn to finish, or steer into the running turn.",
        )}
      >
        <View className="px-4 py-3">
          <SegmentedControl
            variant="card"
            options={(["steer", "queue"] as const).map((policy) => ({
              value: policy,
              label: m(FOLLOW_UP_LABELS[policy]),
            }))}
            selected={selected}
            onSelect={(value) => void save(value as BotFollowUpPolicy)}
          />
        </View>
      </SettingsSection>
      {error ? <Notice tone="danger" message={error} /> : null}
    </>
  );
}

export function BotAutomationsSection({
  environmentId,
  botId,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: Bot["id"];
}) {
  const gt = useGT();
  const m = useMessages();
  const canOperate = useAtomValue(
    serverEnvironment.setScheduledTaskEnabled.permissionAtom(environmentId),
  );
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const offersSkipPrecheck = scheduledTaskSkipPrecheckSupported(config?.environment.capabilities);
  const tasksQuery = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({
      environmentId,
      input: { capabilities: SCHEDULED_TASK_CLIENT_CAPABILITIES },
    }),
  );
  const setTaskEnabled = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    reportFailure: false,
  });
  const runTaskNow = useAtomCommand(serverEnvironment.runScheduledTaskNow, {
    reportFailure: false,
  });
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const tasks = (tasksQuery.data?.tasks ?? []).filter((task) => task.botId === botId);
  const describe = (cause: unknown) =>
    cause instanceof Error ? (errorDisplayMessage(cause, m) ?? cause.message) : String(cause);
  const guard = () =>
    busyTaskId === null &&
    canOperate &&
    readEnvironmentScope(environmentId, AuthOrchestrationOperateScope);

  const toggle = async (task: ScheduledTask, enabled: boolean) => {
    if (!guard()) return;
    setBusyTaskId(task.id);
    setError(null);
    const result = await setTaskEnabled({
      environmentId,
      input: { id: task.id, enabled, capabilities: SCHEDULED_TASK_CLIENT_CAPABILITIES },
    });
    setBusyTaskId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      setError(describe(squashAtomCommandFailure(result)));
    }
  };

  const runNow = async (task: ScheduledTask, skipPrecheck = false) => {
    if (!guard()) return;
    setBusyTaskId(task.id);
    setError(null);
    const result = await runTaskNow({
      environmentId,
      input: {
        id: task.id,
        capabilities: SCHEDULED_TASK_CLIENT_CAPABILITIES,
        ...(skipPrecheck ? { skipPrecheck: true } : {}),
      },
    });
    setBusyTaskId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      setError(describe(squashAtomCommandFailure(result)));
    }
  };

  return (
    <>
      <SettingsSection
        title={gt("Automations")}
        footer={
          tasksQuery.data !== null && tasks.length === 0
            ? gt("No scheduled tasks belong to this bot yet.")
            : undefined
        }
      >
        {tasksQuery.error ? (
          <Text className="p-4 text-base text-danger-foreground">{tasksQuery.error}</Text>
        ) : tasksQuery.data === null ? (
          <Text className="p-4 text-base text-foreground-muted">
            <T>Loading automations…</T>
          </Text>
        ) : (
          tasks.map((task) => (
            <View key={task.id} className="gap-2 border-t border-border-subtle px-4 py-3">
              <Text className="text-base text-foreground">{task.title}</Text>
              <Text className="text-sm text-foreground-muted">
                {`${task.enabled ? gt("Active") : gt("Paused")} · ${m(TASK_STATUS_LABELS[task.lastRunStatus])}`}
                {task.lastPrecheck ? ` · ${precheckResultLabel(task.lastPrecheck, m)}` : ""}
                {task.precheck ? ` · ${precheckConfigSummary(task.precheck, m)}` : ""}
                {task.missedRunGraceMinutes !== undefined
                  ? ` · ${gt("Grace: {minutes}m", { minutes: task.missedRunGraceMinutes })}`
                  : ""}
                {task.lastRunError ? ` · ${task.lastRunError}` : ""}
              </Text>
              <View className="flex-row flex-wrap gap-2">
                <Button
                  size="compact"
                  label={task.enabled ? gt("Pause") : gt("Resume")}
                  disabled={!canOperate || busyTaskId !== null}
                  onPress={() => void toggle(task, !task.enabled)}
                />
                {task.schedule.type !== "webhook" ? (
                  <Button
                    size="compact"
                    label={gt("Run now")}
                    disabled={!canOperate || busyTaskId !== null}
                    onPress={() => void runNow(task)}
                  />
                ) : null}
                {offersSkipPrecheck &&
                task.precheck !== undefined &&
                task.schedule.type !== "webhook" ? (
                  <Button
                    size="compact"
                    label={gt("Run (skip precheck)")}
                    disabled={!canOperate || busyTaskId !== null}
                    onPress={() => void runNow(task, true)}
                  />
                ) : null}
              </View>
            </View>
          ))
        )}
      </SettingsSection>
      {error ? <Notice tone="danger" message={error} /> : null}
    </>
  );
}

export function BotRunHistorySection({
  environmentId,
  botId,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: Bot["id"];
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const selectDetail = useSelectWorkspaceDetail();
  const runsQuery = useEnvironmentQuery(
    serverEnvironment.botRunsLive({ environmentId, input: { botId, limit: 20 } }),
  );
  const dateFormat = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const runs = orderBotRuns(runsQuery.data?.runs ?? []).slice(0, 10);
  return (
    <SettingsSection title={gt("Run history")}>
      {runsQuery.error ? (
        <Text className="p-4 text-base text-danger-foreground">{runsQuery.error}</Text>
      ) : runsQuery.data === null ? (
        <Text className="p-4 text-base text-foreground-muted">
          <T>Loading runs…</T>
        </Text>
      ) : runs.length === 0 ? (
        <Text className="p-4 text-base text-foreground-muted">
          <T>No runs recorded yet.</T>
        </Text>
      ) : (
        runs.map((run: BotRun, index) => (
          <View
            key={run.id}
            className={
              index === 0 ? "gap-2 px-4 py-3" : "gap-2 border-t border-border-subtle px-4 py-3"
            }
          >
            <Text className="text-base text-foreground">
              {`${m(RUN_SOURCE_LABELS[run.sourceKind])}${run.automationKind ? ` · ${m(RUN_AUTOMATION_KIND_LABELS[run.automationKind])}` : ""} · ${m(RUN_STATUS_LABELS[run.status])}`}
            </Text>
            <Text className="text-sm text-foreground-muted">
              {`${dateFormat.format(new Date(run.startedAt))} · ${run.modelSelection.instanceId} / ${run.modelSelection.model}${isTerminalBotRunStatus(run.status) ? "" : ` · ${m(ACTIVE_LABEL)}`}`}
            </Text>
            {run.error ? <Text className="text-sm text-danger-foreground">{run.error}</Text> : null}
            {run.threadId ? (
              <Button
                size="compact"
                label={gt("Open thread")}
                onPress={() =>
                  selectDetail({
                    name: "Thread",
                    params: {
                      environmentId: String(environmentId),
                      threadId: String(run.threadId),
                    },
                  })
                }
              />
            ) : null}
          </View>
        ))
      )}
    </SettingsSection>
  );
}

const MAX_DISPATCH_CHIPS = 4;

/** Compact live strip shown in Bot Chat when active items or running workers exist. */
export function BotActiveDispatchStrip({
  environmentId,
  bot,
  onOpenItem,
  onOpenThread,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly onOpenItem: (itemId: string) => void;
  readonly onOpenThread: (threadId: ThreadId) => void;
}) {
  const gt = useGT();
  const itemsQuery = useEnvironmentQuery(
    serverEnvironment.botItemsLive({ environmentId, input: { botId: bot.id } }),
  );
  const botsQuery = useEnvironmentQuery(serverEnvironment.botsLive({ environmentId, input: {} }));
  const threads = useThreadShells();

  const grouped = groupBotItems(itemsQuery.data?.items ?? []);
  const activeItems = [...grouped.needsYou, ...grouped.inProgress, ...grouped.waiting];
  const envThreads = threads.filter((thread) => thread.environmentId === environmentId);
  const botThreads = selectBotThreads(bot.id, botsQuery.data?.threads ?? [], envThreads);
  const runningWorkers = botThreads.workers.filter(
    (entry) => entry.thread?.runtime?.status === "running",
  );

  if (activeItems.length === 0 && runningWorkers.length === 0) {
    return null;
  }

  const visibleItems = activeItems.slice(0, MAX_DISPATCH_CHIPS);
  const linkedThreadIds = new Set<ThreadId>();
  for (const item of visibleItems) {
    if (item.workerThreadId) linkedThreadIds.add(item.workerThreadId);
    if (item.runtimeRequestThreadId) linkedThreadIds.add(item.runtimeRequestThreadId);
  }
  const visibleWorkers = runningWorkers
    .filter((entry) => !linkedThreadIds.has(entry.association.threadId))
    .slice(0, Math.max(0, MAX_DISPATCH_CHIPS - visibleItems.length));

  return (
    <SettingsSection title={gt("Active work")}>
      <View className="gap-2.5 px-4 py-3">
        <View className="flex-row flex-wrap gap-1.5">
          {grouped.needsYou.length > 0 ? (
            <View className="rounded-full bg-warning/20 px-2.5 py-0.5">
              <Text className="text-xs font-t3-semibold text-warning-foreground">
                {gt("{count} needs you", { count: grouped.needsYou.length })}
              </Text>
            </View>
          ) : null}
          {grouped.inProgress.length > 0 ? (
            <View className="rounded-full bg-primary/15 px-2.5 py-0.5">
              <Text className="text-xs font-t3-medium text-primary">
                {gt("{count} in progress", { count: grouped.inProgress.length })}
              </Text>
            </View>
          ) : null}
          {grouped.waiting.length > 0 ? (
            <View className="rounded-full bg-subtle px-2.5 py-0.5">
              <Text className="text-xs font-t3-medium text-foreground-secondary">
                {gt("{count} waiting", { count: grouped.waiting.length })}
              </Text>
            </View>
          ) : null}
          {runningWorkers.length > 0 && grouped.inProgress.length === 0 ? (
            <View className="rounded-full bg-primary/15 px-2.5 py-0.5">
              <Text className="text-xs font-t3-medium text-primary">
                {gt("{count} running", { count: runningWorkers.length })}
              </Text>
            </View>
          ) : null}
        </View>

        <View className="flex-row flex-wrap gap-2">
          {visibleItems.map((item) => (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              onPress={() => onOpenItem(item.id)}
              className="rounded-full border border-border-subtle bg-subtle px-3 py-1.5 active:opacity-70"
            >
              <Text className="text-xs font-t3-medium text-foreground" numberOfLines={1}>
                {item.title}
              </Text>
            </Pressable>
          ))}
          {visibleWorkers.map((entry) => (
            <Pressable
              key={entry.association.threadId}
              accessibilityRole="button"
              onPress={() => onOpenThread(entry.association.threadId)}
              className="rounded-full border border-border-subtle bg-subtle px-3 py-1.5 active:opacity-70"
            >
              <Text className="text-xs font-t3-medium text-foreground" numberOfLines={1}>
                {entry.thread?.title.trim() || gt("Worker thread")}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>
    </SettingsSection>
  );
}

/** Decisions, memory/soul revisions, and handoffs timeline under Soul & memory. */
export function BotDecisionTimelineSection({
  environmentId,
  botId,
  onOpenThread,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
  readonly onOpenThread: (threadId: ThreadId) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const [filter, setFilter] = useState<BotTimelineFilter>("all");

  const itemsQuery = useEnvironmentQuery(
    serverEnvironment.botItemsLive({ environmentId, input: { botId } }),
  );
  const memoryRevisionsQuery = useEnvironmentQuery(
    serverEnvironment.botHomeFileRevisions({ environmentId, input: { botId, kind: "memory" } }),
  );
  const soulRevisionsQuery = useEnvironmentQuery(
    serverEnvironment.botHomeFileRevisions({ environmentId, input: { botId, kind: "soul" } }),
  );
  const botsQuery = useEnvironmentQuery(serverEnvironment.botsLive({ environmentId, input: {} }));

  const botNamesById = new Map((botsQuery.data?.bots ?? []).map((entry) => [entry.id, entry.name]));
  const entries = buildBotDecisionTimeline({
    items: itemsQuery.data?.items ?? [],
    replies: itemsQuery.data?.replies,
    handoffs: itemsQuery.data?.handoffs,
    memoryRevisions: memoryRevisionsQuery.data?.revisions,
    soulRevisions: soulRevisionsQuery.data?.revisions,
    botNamesById,
  });
  const filteredEntries = entries.filter((entry) => matchesTimelineFilter(entry, filter));
  const loading =
    itemsQuery.data === null &&
    memoryRevisionsQuery.data === null &&
    soulRevisionsQuery.data === null &&
    !itemsQuery.error &&
    !memoryRevisionsQuery.error &&
    !soulRevisionsQuery.error;
  const error = itemsQuery.error ?? memoryRevisionsQuery.error ?? soulRevisionsQuery.error;
  const dateFormat = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });

  const formatParticipant = (label: string) => {
    if (label === "user") return gt("You");
    if (label === "bot") return gt("Bot");
    return label;
  };

  return (
    <SettingsSection
      title={gt("Decisions & memory log")}
      footer={gt("Timeline of approvals, replies, memory and soul updates, and handoffs.")}
    >
      <View className="px-4 py-3">
        <SegmentedControl
          variant="card"
          size="compact"
          options={TIMELINE_FILTERS.map((option) => ({
            value: option,
            label: m(TIMELINE_FILTER_LABELS[option]),
          }))}
          selected={filter}
          onSelect={(value) => setFilter(value as BotTimelineFilter)}
        />
      </View>
      {error ? (
        <Text className="border-t border-border-subtle px-4 py-3 text-sm text-danger-foreground">
          {error}
        </Text>
      ) : loading ? (
        <Text className="border-t border-border-subtle px-4 py-3 text-sm text-foreground-muted">
          <T>Loading log…</T>
        </Text>
      ) : filteredEntries.length === 0 ? (
        <Text className="border-t border-border-subtle px-4 py-3 text-sm text-foreground-muted">
          <T>No recorded decisions, memory updates, or handoffs yet.</T>
        </Text>
      ) : (
        filteredEntries.map((entry) => {
          const createdDate = new Date(entry.createdAt);
          const timestamp = Number.isNaN(createdDate.getTime())
            ? entry.createdAt
            : dateFormat.format(createdDate);

          if (entry.kind === "decision") {
            return (
              <View key={entry.id} className="gap-1.5 border-t border-border-subtle px-4 py-3">
                <View className="flex-row items-center justify-between gap-2">
                  <Text className="min-w-0 flex-1 text-sm font-t3-medium text-foreground">
                    {entry.itemTitle}
                  </Text>
                  <Text className="text-xs text-foreground-muted">{timestamp}</Text>
                </View>
                <Text className="text-xs text-foreground-muted">
                  {entry.answeredRuntimeRequest ? gt("Approved / Answered") : gt("Reply")}
                </Text>
                {entry.prompt ? (
                  <Text className="text-xs text-foreground-muted">
                    {gt("Prompt: {prompt}", { prompt: entry.prompt })}
                  </Text>
                ) : null}
                <Text className="text-sm text-foreground">{entry.replyText}</Text>
                {entry.threadId ? (
                  <View className="pt-1">
                    <Button
                      size="compact"
                      label={gt("View thread")}
                      onPress={() => onOpenThread(entry.threadId!)}
                    />
                  </View>
                ) : null}
              </View>
            );
          }

          if (entry.kind !== "handoff") {
            const sourceLabel = TIMELINE_REVISION_SOURCE_LABELS[entry.source];
            return (
              <View key={entry.id} className="gap-1.5 border-t border-border-subtle px-4 py-3">
                <View className="flex-row items-center justify-between gap-2">
                  <Text className="min-w-0 flex-1 text-sm font-t3-medium text-foreground">
                    {entry.kind === "memory"
                      ? gt("MEMORY.md · Revision #{revision}", { revision: entry.revision })
                      : gt("SOUL.md · Revision #{revision}", { revision: entry.revision })}
                  </Text>
                  <Text className="text-xs text-foreground-muted">{timestamp}</Text>
                </View>
                <Text className="text-xs text-foreground-muted">
                  {sourceLabel ? m(sourceLabel) : entry.source}
                </Text>
                {entry.threadId ? (
                  <View className="pt-1">
                    <Button
                      size="compact"
                      label={gt("View thread")}
                      onPress={() => onOpenThread(entry.threadId!)}
                    />
                  </View>
                ) : null}
              </View>
            );
          }

          const statusLabel = entry.status ? TIMELINE_HANDOFF_STATUS_LABELS[entry.status] : null;
          return (
            <View key={entry.id} className="gap-1.5 border-t border-border-subtle px-4 py-3">
              <View className="flex-row items-center justify-between gap-2">
                <Text className="min-w-0 flex-1 text-sm font-t3-medium text-foreground">
                  {entry.itemTitle}
                </Text>
                <Text className="text-xs text-foreground-muted">{timestamp}</Text>
              </View>
              <Text className="text-xs text-foreground-muted">
                {gt("{from} → {to}", {
                  from: formatParticipant(entry.fromLabel),
                  to: formatParticipant(entry.toLabel),
                })}
                {entry.status ? ` · ${statusLabel ? m(statusLabel) : entry.status}` : ""}
              </Text>
              {entry.note ? (
                <Text className="text-xs text-foreground-muted">{entry.note}</Text>
              ) : null}
              {entry.targetThreadId ? (
                <View className="pt-1">
                  <Button
                    size="compact"
                    label={gt("View thread")}
                    onPress={() => onOpenThread(entry.targetThreadId!)}
                  />
                </View>
              ) : null}
            </View>
          );
        })
      )}
    </SettingsSection>
  );
}
