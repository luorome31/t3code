import {
  botGroupItemApprovalReplyInput,
  botGroupItemReplyInput,
  botGroupItemResumeInput,
  botGroupItemUserInputReplyInput,
  botGroupItemsForRoom,
  botGroupMemberNameMap,
  botItemCanResume,
  botItemHasLiveRuntimeRequest,
  botItemHasStaleRuntimeRequest,
  botItemIsTerminal,
  botItemStatusTransitions,
} from "@t3tools/client-runtime/bots";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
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
  type BotGroupItemUpsertInput,
  type BotGroupMember,
  type BotGroupRoom,
  type BotGroupRoomId,
  type BotItemStatus,
  type EnvironmentId,
  type ProviderApprovalDecision,
  type ThreadId,
} from "@t3tools/contracts";
import { T, useGT, useLocale, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";

import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { Notice } from "../../components/ui/Notice";
import { uuidv4 } from "../../lib/uuid";
import { useEnvironmentQuery } from "../../state/query";
import { readEnvironmentScope } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { GROUP_ITEM_ASSIGNEE_LABELS, GROUP_ITEM_STATUS_LABELS } from "./botGroupLabels";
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
} from "./botGroups.logic";
import { botKeyedEntries } from "./botIntelligence.logic";
import { SettingsChoiceChip } from "./components/SettingsChoiceChip";
import { SettingsSection } from "./components/SettingsSection";

const STATUS_OPTIONS: ReadonlyArray<BotItemStatus> = [
  "open",
  "in_progress",
  "waiting",
  "needs_you",
  "done",
  "closed",
];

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

function describeFailure(cause: unknown, resolve: ReturnType<typeof useMessages>): string {
  return cause instanceof Error
    ? (errorDisplayMessage(cause, resolve) ?? cause.message)
    : String(cause);
}

export function BotGroupItemsSection({
  environmentId,
  groupId,
  members,
  bots,
  rooms,
  selectedRoomId,
  focusedItemId,
  onOpenThread,
}: {
  readonly environmentId: EnvironmentId;
  readonly groupId: BotGroupId;
  readonly members: ReadonlyArray<BotGroupMember>;
  readonly bots: ReadonlyArray<Bot>;
  readonly rooms: ReadonlyArray<BotGroupRoom>;
  readonly selectedRoomId: BotGroupRoomId | null;
  readonly focusedItemId?: string | undefined;
  readonly onOpenThread?: (threadId: ThreadId) => void;
}) {
  const gt = useGT();
  const m = useMessages();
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
  const replyRequestRef = useRef(new Map<string, string>());
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [replyDrafts, setReplyDrafts] = useState<Readonly<Record<string, string>>>({});
  const [declineFeedback, setDeclineFeedback] = useState<Readonly<Record<string, string>>>({});
  const [userInputDrafts, setUserInputDrafts] = useState<
    Readonly<Record<string, Readonly<Record<string, string>>>>
  >({});
  const [editor, setEditor] = useState<
    | { readonly kind: "item"; readonly item: BotGroupItem | null }
    | { readonly kind: "handoff"; readonly item: BotGroupItem }
    | null
  >(null);
  const memberNames = botGroupMemberNameMap(members, bots);
  const assigneeName = (assignee: BotGroupItemAssignee): string =>
    assignee.kind === "user"
      ? m(GROUP_ITEM_ASSIGNEE_LABELS.user)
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
    busyKey === null &&
    allowed &&
    readEnvironmentScope(environmentId, AuthOrchestrationOperateScope);

  const changeStatus = async (item: BotGroupItem, status: BotItemStatus) => {
    if (!guard(canEdit)) return;
    const input = botGroupItemStatusChangeInput(item, status);
    if (input === null) {
      setActionError(gt("This item needs a waiting reason first."));
      return;
    }
    setBusyKey(`item:${item.id}`);
    setActionError(null);
    const result = await upsertItem({ environmentId, input });
    setBusyKey(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      setActionError(describeFailure(squashAtomCommandFailure(result), m));
    }
  };

  const confirmDelete = (item: BotGroupItem) => {
    if (!guard(canDelete)) return;
    Dialog.confirm({
      title: gt('Delete "{title}"?', { title: item.title }),
      message: gt("This also deletes its handoff history and cannot be undone."),
      confirmText: gt("Delete"),
      destructive: true,
      onConfirm: () => void remove(item),
    });
  };

  const remove = async (item: BotGroupItem) => {
    if (!guard(canDelete)) return;
    setBusyKey(`item:${item.id}`);
    setActionError(null);
    const result = await deleteItem({ environmentId, input: { itemId: item.id } });
    setBusyKey(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      setActionError(describeFailure(squashAtomCommandFailure(result), m));
    }
  };

  const saveItem = async (input: BotGroupItemUpsertInput): Promise<string | null | undefined> => {
    if (!guard(canEdit)) return gt("You cannot edit group items.");
    setActionError(null);
    const result = await upsertItem({ environmentId, input });
    if (result._tag === "Failure") {
      return isAtomCommandInterrupted(result)
        ? undefined
        : describeFailure(squashAtomCommandFailure(result), m);
    }
    return null;
  };

  const reply = async (item: BotGroupItem, text: string) => {
    if (!guard(canEdit)) return;
    const trimmed = text.trim();
    if (trimmed.length === 0) return;
    setBusyKey(`item:${item.id}`);
    setActionError(null);
    const key = `${item.id}:${trimmed}`;
    const requestId = replyRequestRef.current.get(key) ?? uuidv4();
    replyRequestRef.current.set(key, requestId);
    const result = await replyItem({
      environmentId,
      input: botGroupItemReplyInput(item.id, trimmed, requestId),
    });
    setBusyKey(null);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setActionError(describeFailure(squashAtomCommandFailure(result), m));
      }
      return;
    }
    replyRequestRef.current.delete(key);
    setReplyDrafts((current) => {
      if (!(item.id in current)) return current;
      const next = { ...current };
      delete next[item.id];
      return next;
    });
  };

  const replyApproval = async (
    item: BotGroupItem,
    decision: ProviderApprovalDecision,
    feedback?: string,
  ) => {
    if (!guard(canEdit)) return;
    setBusyKey(`item:${item.id}`);
    setActionError(null);
    const trimmedFeedback = decision === "decline" ? feedback?.trim() : undefined;
    const key = `${item.id}:approval:${decision}:${trimmedFeedback ?? ""}`;
    const requestId = replyRequestRef.current.get(key) ?? uuidv4();
    replyRequestRef.current.set(key, requestId);
    const result = await replyItem({
      environmentId,
      input: botGroupItemApprovalReplyInput(item.id, decision, {
        text: trimmedFeedback,
        clientRequestId: requestId,
      }),
    });
    setBusyKey(null);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setActionError(describeFailure(squashAtomCommandFailure(result), m));
      }
      return;
    }
    replyRequestRef.current.delete(key);
    setDeclineFeedback((current) => {
      if (!(item.id in current)) return current;
      const next = { ...current };
      delete next[item.id];
      return next;
    });
  };

  const replyUserInput = async (item: BotGroupItem) => {
    if (!guard(canEdit)) return;
    const questions = item.userInputQuestions ?? [];
    const draftAnswers = userInputDrafts[item.id] ?? {};
    const answers: Record<string, string> = {};
    for (const question of questions) {
      const value = (draftAnswers[question.id] ?? "").trim();
      if (value.length === 0) {
        setActionError(gt("Answer all required questions before submitting."));
        return;
      }
      answers[question.id] = value;
    }
    setBusyKey(`item:${item.id}`);
    setActionError(null);
    const key = `${item.id}:user_input:${JSON.stringify(answers)}`;
    const requestId = replyRequestRef.current.get(key) ?? uuidv4();
    replyRequestRef.current.set(key, requestId);
    const result = await replyItem({
      environmentId,
      input: botGroupItemUserInputReplyInput(item.id, answers, { clientRequestId: requestId }),
    });
    setBusyKey(null);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setActionError(describeFailure(squashAtomCommandFailure(result), m));
      }
      return;
    }
    replyRequestRef.current.delete(key);
    setUserInputDrafts((current) => {
      if (!(item.id in current)) return current;
      const next = { ...current };
      delete next[item.id];
      return next;
    });
  };

  const resume = async (item: BotGroupItem) => {
    if (!guard(canEdit)) return;
    setBusyKey(`item:${item.id}`);
    setActionError(null);
    const key = `${item.id}:resume`;
    const requestId = replyRequestRef.current.get(key) ?? uuidv4();
    replyRequestRef.current.set(key, requestId);
    const result = await replyItem({
      environmentId,
      input: botGroupItemResumeInput(item.id, { clientRequestId: requestId }),
    });
    setBusyKey(null);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setActionError(describeFailure(squashAtomCommandFailure(result), m));
      }
      return;
    }
    replyRequestRef.current.delete(key);
  };

  const confirmHandoff = async (
    item: BotGroupItem,
    to: BotGroupItemAssignee,
    note: string,
    clientRequestId: string,
  ): Promise<string | null | undefined> => {
    if (!guard(canHandoff)) return gt("You cannot hand off group items.");
    setActionError(null);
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
        : describeFailure(squashAtomCommandFailure(result), m);
    }
    return null;
  };

  const describeSection = (
    title: string,
    sectionItems: ReadonlyArray<BotGroupItem>,
    empty: string,
  ) => (
    <SettingsSection
      key={title}
      title={`${title} · ${sectionItems.length}`}
      footer={sectionItems.length === 0 ? empty : undefined}
    >
      {sectionItems.map((item) => {
        const terminal = botItemIsTerminal(item);
        const hasLiveRequest = botItemHasLiveRuntimeRequest(item);
        const hasStaleRequest = botItemHasStaleRuntimeRequest(item);
        const canResumeItem = botItemCanResume(item);
        const targetThreadId = item.runtimeRequestThreadId ?? item.sourceThreadId ?? null;
        const handoffTargets = hasLiveRequest ? [] : botGroupItemHandoffTargets(item, members);
        const handoffs = handoffsByItem.get(item.id) ?? [];
        const busy = busyKey !== null;
        const focused = focusedItemId !== undefined && item.id === focusedItemId;
        const itemReplyDraft = replyDrafts[item.id] ?? "";
        const itemDeclineFeedback = declineFeedback[item.id] ?? "";
        const itemQuestionAnswers = userInputDrafts[item.id] ?? {};
        const isManualWaiting =
          !hasLiveRequest &&
          !hasStaleRequest &&
          (item.status === "needs_you" || item.status === "waiting");
        return (
          <View
            key={item.id}
            className={
              focused
                ? "gap-2 border-t border-l-2 border-t-border-subtle border-l-primary bg-primary/5 px-4 py-3"
                : "gap-2 border-t border-border-subtle px-4 py-3"
            }
          >
            <View className="flex-row items-center justify-between gap-2">
              <Text className="flex-1 text-base font-t3-medium text-foreground">{item.title}</Text>
              {focused ? (
                <Text className="text-xs font-t3-semibold text-primary">
                  <T>Focused</T>
                </Text>
              ) : null}
            </View>
            <Text className="text-sm text-foreground-muted">
              {`${m(GROUP_ITEM_STATUS_LABELS[item.status])} · ${assigneeName(item.assignee)} · ${roomName(item.roomId)}`}
            </Text>
            {item.body.trim().length > 0 ? (
              <Text numberOfLines={3} className="text-sm text-foreground-muted">
                {item.body}
              </Text>
            ) : null}
            {item.waitingReason ? (
              <Text className="text-sm text-foreground">{item.waitingReason}</Text>
            ) : null}
            {hasLiveRequest ? (
              <View className="gap-2 rounded-xl border border-border-subtle bg-subtle/40 p-3">
                {item.requestPrompt ? (
                  <Text className="text-sm text-foreground">{item.requestPrompt}</Text>
                ) : null}
                {item.requestKind === "approval" &&
                item.approvalOptions &&
                item.approvalOptions.length > 0 ? (
                  <>
                    {item.approvalSupportsFeedback === true ? (
                      <AppTextInput
                        accessibilityLabel={gt("Decline feedback for {title}", {
                          title: item.title,
                        })}
                        value={itemDeclineFeedback}
                        editable={canEdit && !busy}
                        placeholder={gt("Optional feedback if declining…")}
                        onChangeText={(value) =>
                          setDeclineFeedback((current) => ({ ...current, [item.id]: value }))
                        }
                      />
                    ) : null}
                    <View className="flex-row flex-wrap gap-2">
                      {item.approvalOptions.map((option) => (
                        <Button
                          key={option.decision}
                          size="compact"
                          tone={option.decision === "decline" ? "danger" : undefined}
                          label={option.label}
                          disabled={!canEdit || busy}
                          onPress={() =>
                            void replyApproval(item, option.decision, itemDeclineFeedback)
                          }
                        />
                      ))}
                    </View>
                  </>
                ) : null}
                {item.requestKind === "user_input" &&
                item.userInputQuestions &&
                item.userInputQuestions.length > 0 ? (
                  <View className="gap-2">
                    {item.userInputQuestions.map((question) => {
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
                                  disabled={!canEdit || busy}
                                  onPress={() =>
                                    setUserInputDrafts((current) => ({
                                      ...current,
                                      [item.id]: {
                                        ...current[item.id],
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
                            editable={canEdit && !busy}
                            placeholder={gt("Enter your answer…")}
                            onChangeText={(next) =>
                              setUserInputDrafts((current) => ({
                                ...current,
                                [item.id]: {
                                  ...current[item.id],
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
                      disabled={!canEdit || busy}
                      onPress={() => void replyUserInput(item)}
                    />
                  </View>
                ) : null}
              </View>
            ) : null}
            {hasStaleRequest ? (
              <Notice
                message={gt(
                  "This runtime request is no longer active. Open the thread or resume to continue.",
                )}
              />
            ) : null}
            {!hasLiveRequest && !hasStaleRequest && item.suggestedReplies.length > 0 ? (
              <View className="flex-row flex-wrap gap-2">
                {botKeyedEntries(item.suggestedReplies, (suggestedReply) => suggestedReply).map(
                  ({ key, item: suggestedReply }) => (
                    <Button
                      key={key}
                      size="compact"
                      label={suggestedReply}
                      disabled={!canEdit || busy}
                      onPress={() => void reply(item, suggestedReply)}
                    />
                  ),
                )}
              </View>
            ) : null}
            {isManualWaiting ? (
              <View className="gap-2">
                <AppTextInput
                  accessibilityLabel={gt("Reply to {title}", { title: item.title })}
                  value={itemReplyDraft}
                  editable={canEdit && !busy}
                  placeholder={gt("Write a reply…")}
                  onChangeText={(value) =>
                    setReplyDrafts((current) => ({ ...current, [item.id]: value }))
                  }
                />
                {itemReplyDraft.trim().length > 0 ? (
                  <Button
                    size="compact"
                    tone="primary"
                    label={gt("Send reply")}
                    disabled={!canEdit || busy}
                    onPress={() => void reply(item, itemReplyDraft)}
                  />
                ) : null}
              </View>
            ) : null}
            {handoffs.length > 0 ? (
              <View className="gap-1 border-t border-border-subtle pt-2">
                <Text className="text-sm font-t3-medium text-foreground-muted">
                  <T>Handoff history</T>
                </Text>
                {handoffs.map((handoff) => (
                  <Text key={handoff.id} className="text-sm text-foreground-muted">
                    {`${assigneeName(handoff.from)} → ${assigneeName(handoff.to)}${handoff.note ? ` · ${handoff.note}` : ""} · ${dateFormat.format(new Date(handoff.createdAt))}`}
                  </Text>
                ))}
              </View>
            ) : null}
            <View className="flex-row flex-wrap gap-2">
              {targetThreadId && onOpenThread ? (
                <Button
                  size="compact"
                  label={gt("View thread")}
                  disabled={busy}
                  onPress={() => onOpenThread(targetThreadId)}
                />
              ) : null}
              <Button
                size="compact"
                label={gt("Edit")}
                accessibilityLabel={gt("Edit {name}", { name: item.title })}
                disabled={!canEdit || busy}
                onPress={() => setEditor({ kind: "item", item })}
              />
              {terminal ? (
                <Button
                  size="compact"
                  label={gt("Reopen")}
                  accessibilityLabel={gt("Reopen {name}", { name: item.title })}
                  disabled={!canEdit || busy}
                  onPress={() => void changeStatus(item, "open")}
                />
              ) : (
                <>
                  {(item.status === "waiting" || item.status === "needs_you") && canResumeItem ? (
                    <Button
                      size="compact"
                      label={gt("Resume")}
                      accessibilityLabel={gt("Resume {name}", { name: item.title })}
                      disabled={!canEdit || busy}
                      onPress={() => void resume(item)}
                    />
                  ) : null}
                  {item.status !== "in_progress" && !hasLiveRequest ? (
                    <Button
                      size="compact"
                      label={gt("Mark in progress")}
                      accessibilityLabel={gt("Mark {name} in progress", { name: item.title })}
                      disabled={!canEdit || busy}
                      onPress={() => void changeStatus(item, "in_progress")}
                    />
                  ) : null}
                  <Button
                    size="compact"
                    label={gt("Close item")}
                    accessibilityLabel={gt("Close {name}", { name: item.title })}
                    disabled={!canEdit || busy}
                    onPress={() => void changeStatus(item, "closed")}
                  />
                </>
              )}
              {handoffTargets.length > 0 && canHandoff ? (
                <Button
                  size="compact"
                  label={gt("Hand off item")}
                  accessibilityLabel={gt("Hand off {name}", { name: item.title })}
                  disabled={busy}
                  onPress={() => setEditor({ kind: "handoff", item })}
                />
              ) : null}
              <Button
                size="compact"
                tone="danger"
                label={gt("Delete")}
                accessibilityLabel={gt("Delete {name}", { name: item.title })}
                disabled={!canDelete || busy}
                onPress={() => confirmDelete(item)}
              />
            </View>
          </View>
        );
      })}
    </SettingsSection>
  );

  return (
    <>
      {!canEdit ? (
        <Notice message={gt("You don't have permission to edit items in this group.")} />
      ) : null}
      <SettingsSection
        title={gt("Items")}
        footer={
          itemsQuery.data !== null && visibleItems.length === 0 ? gt("No items yet.") : undefined
        }
      >
        <View className="px-4 py-3">
          <Button
            size="compact"
            label={gt("New item")}
            icon="plus"
            disabled={!canEdit}
            onPress={() => setEditor({ kind: "item", item: null })}
          />
        </View>
        {itemsQuery.error ? (
          <Text className="border-t border-border-subtle p-4 text-sm text-danger-foreground">
            {itemsQuery.error}
          </Text>
        ) : itemsQuery.data === null ? (
          <Text className="border-t border-border-subtle p-4 text-sm text-foreground-muted">
            <T>Loading items…</T>
          </Text>
        ) : null}
      </SettingsSection>
      {editor?.kind === "item" ? (
        <BotGroupItemForm
          key={editor.item?.id ?? "new"}
          groupId={groupId}
          item={editor.item}
          members={members}
          rooms={rooms}
          defaultRoomId={selectedRoomId ?? ""}
          onCancel={() => setEditor(null)}
          onSaved={() => setEditor(null)}
          onSave={saveItem}
        />
      ) : null}
      {editor?.kind === "handoff" ? (
        <BotGroupItemHandoffForm
          key={editor.item.id}
          item={editor.item}
          members={members}
          onCancel={() => setEditor(null)}
          onSaved={() => setEditor(null)}
          onConfirm={confirmHandoff}
        />
      ) : null}
      {itemsQuery.data !== null && visibleItems.length > 0 ? (
        <>
          {describeSection(gt("Needs you"), sections.needsYou, gt("Nothing needs your reply."))}
          {describeSection(gt("In progress"), sections.inProgress, gt("No items in progress."))}
          {describeSection(gt("Waiting"), sections.waiting, gt("No items are waiting."))}
          {describeSection(gt("Planned"), sections.planned, gt("No planned items."))}
          {describeSection(gt("Closed"), sections.closed, gt("No closed items."))}
        </>
      ) : null}
      {actionError ? <Notice tone="danger" message={actionError} /> : null}
    </>
  );
}

function BotGroupItemForm({
  groupId,
  item,
  members,
  rooms,
  defaultRoomId,
  onCancel,
  onSaved,
  onSave,
}: {
  readonly groupId: BotGroupId;
  readonly item: BotGroupItem | null;
  readonly members: ReadonlyArray<BotGroupMember>;
  readonly rooms: ReadonlyArray<BotGroupRoom>;
  readonly defaultRoomId: string;
  readonly onCancel: () => void;
  readonly onSaved: () => void;
  readonly onSave: (input: BotGroupItemUpsertInput) => Promise<string | null | undefined>;
}) {
  const gt = useGT();
  const m = useMessages();
  const [draft, setDraftState] = useState<BotGroupItemDraftState>(() =>
    item ? botGroupItemToDraft(item) : emptyBotGroupItemDraft(defaultRoomId, "user"),
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const requestIdRef = useRef<string | null>(null);
  const waiting = botGroupItemIsWaiting(draft.status);
  const statusOptions =
    item === null
      ? STATUS_OPTIONS
      : STATUS_OPTIONS.filter(
          (option) =>
            option === draft.status || botItemStatusTransitions(item.status).includes(option),
        );
  const update = (patch: Partial<BotGroupItemDraftState>) => {
    requestIdRef.current = null;
    setError(null);
    setDraftState((current) => ({ ...current, ...patch }));
  };
  const submit = async () => {
    if (saving) return;
    const issues = botGroupItemDraftIssues(draft);
    if (issues.length > 0) {
      setError(itemIssueMessage(issues[0]!, gt));
      return;
    }
    if (requestIdRef.current === null) {
      requestIdRef.current = uuidv4();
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
    onSaved();
  };
  return (
    <SettingsSection title={item === null ? gt("New item") : gt("Edit item")}>
      <View className="gap-2 px-4 py-3">
        <Text className="text-sm text-foreground-muted">
          <T>Title</T>
        </Text>
        <AppTextInput
          accessibilityLabel={gt("Item title")}
          value={draft.title}
          maxLength={BOT_ITEM_TITLE_MAX_CHARS}
          editable={!saving}
          placeholder={gt("e.g. Review failing CI")}
          onChangeText={(title) => update({ title })}
        />
        <Text className="mt-2 text-sm text-foreground-muted">
          <T>Notes</T>
        </Text>
        <AppTextInput
          accessibilityLabel={gt("Item notes")}
          value={draft.body}
          maxLength={BOT_ITEM_BODY_MAX_CHARS}
          editable={!saving}
          multiline
          textAlignVertical="top"
          className="min-h-20"
          onChangeText={(body) => update({ body })}
        />
        <Text className="mt-2 text-sm text-foreground-muted">
          <T>Status</T>
        </Text>
        <View className="flex-row flex-wrap gap-2">
          {statusOptions.map((option) => (
            <SettingsChoiceChip
              key={option}
              label={m(GROUP_ITEM_STATUS_LABELS[option])}
              selected={draft.status === option}
              disabled={saving}
              onPress={() => update({ status: option })}
            />
          ))}
        </View>
        <Text className="mt-2 text-sm text-foreground-muted">
          <T>Assignee</T>
        </Text>
        <View className="flex-row flex-wrap gap-2">
          <SettingsChoiceChip
            label={m(GROUP_ITEM_ASSIGNEE_LABELS.user)}
            selected={draft.assignee === "user"}
            disabled={saving}
            onPress={() => update({ assignee: "user" })}
          />
          {members.map((member) => (
            <SettingsChoiceChip
              key={member.botId}
              label={member.name}
              selected={draft.assignee === member.botId}
              disabled={saving}
              onPress={() => update({ assignee: member.botId })}
            />
          ))}
        </View>
        {item === null ? (
          <>
            <Text className="mt-2 text-sm text-foreground-muted">
              <T>Room</T>
            </Text>
            <View className="flex-row flex-wrap gap-2">
              <SettingsChoiceChip
                label={gt("Whole group")}
                selected={draft.roomId.length === 0}
                disabled={saving}
                onPress={() => update({ roomId: "" })}
              />
              {rooms.map((room) => (
                <SettingsChoiceChip
                  key={room.id}
                  label={room.name}
                  selected={draft.roomId === room.id}
                  disabled={saving}
                  onPress={() => update({ roomId: room.id })}
                />
              ))}
            </View>
          </>
        ) : null}
        {waiting ? (
          <>
            <Text className="mt-2 text-sm text-foreground-muted">
              <T>Waiting reason</T>
            </Text>
            <AppTextInput
              accessibilityLabel={gt("Waiting reason")}
              value={draft.waitingReason}
              maxLength={BOT_ITEM_WAITING_REASON_MAX_CHARS}
              editable={!saving}
              placeholder={gt("What is blocking this item?")}
              onChangeText={(waitingReason) => update({ waitingReason })}
            />
            <Text className="mt-2 text-sm text-foreground-muted">
              <T>Suggested replies</T>
            </Text>
            <AppTextInput
              accessibilityLabel={gt("Suggested replies")}
              value={draft.suggestedRepliesText}
              editable={!saving}
              multiline
              textAlignVertical="top"
              className="min-h-16"
              placeholder={gt("One reply per line")}
              onChangeText={(suggestedRepliesText) => update({ suggestedRepliesText })}
            />
          </>
        ) : null}
        {error ? (
          <Text className="text-sm text-danger-foreground" role="alert">
            {error}
          </Text>
        ) : null}
      </View>
      <View className="flex-row flex-wrap gap-2 border-t border-border-subtle px-4 py-3">
        <Button
          tone="primary"
          label={saving ? gt("Saving…") : item === null ? gt("Create item") : gt("Save item")}
          loading={saving}
          onPress={() => void submit()}
        />
        <Button label={gt("Cancel")} disabled={saving} onPress={onCancel} />
      </View>
    </SettingsSection>
  );
}

function BotGroupItemHandoffForm({
  item,
  members,
  onCancel,
  onSaved,
  onConfirm,
}: {
  readonly item: BotGroupItem;
  readonly members: ReadonlyArray<BotGroupMember>;
  readonly onCancel: () => void;
  readonly onSaved: () => void;
  readonly onConfirm: (
    item: BotGroupItem,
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
      requestIdRef.current = uuidv4();
    }
    setError(null);
    setSaving(true);
    const failure = await onConfirm(item, selectedTarget, note, requestIdRef.current);
    setSaving(false);
    if (failure === undefined) return;
    if (failure !== null) {
      setError(failure);
      return;
    }
    onSaved();
  };
  return (
    <SettingsSection title={gt("Hand off item")}>
      <View className="gap-2 px-4 py-3">
        <Text className="text-sm text-foreground-muted">{item.title}</Text>
        <Text className="mt-2 text-sm text-foreground-muted">
          <T>Assign to</T>
        </Text>
        <View className="flex-row flex-wrap gap-2">
          {targets.map((target) => {
            const key = targetKey(target);
            return (
              <SettingsChoiceChip
                key={key}
                label={targetLabel(target)}
                selected={selectedKey === key}
                disabled={saving}
                onPress={() => {
                  requestIdRef.current = null;
                  setError(null);
                  setSelectedKey(key);
                }}
              />
            );
          })}
        </View>
        <Text className="mt-2 text-sm text-foreground-muted">
          <T>Note (optional)</T>
        </Text>
        <AppTextInput
          accessibilityLabel={gt("Handoff note")}
          value={note}
          maxLength={BOT_HANDOFF_NOTE_MAX_CHARS}
          editable={!saving}
          multiline
          textAlignVertical="top"
          className="min-h-20"
          placeholder={gt("Add context for whoever picks this up.")}
          onChangeText={(value) => {
            requestIdRef.current = null;
            setError(null);
            setNote(value);
          }}
        />
        <Text className="text-sm text-foreground-muted">
          <T>
            Handing off updates the assignee and status. Waiting items resume when handed to a bot.
          </T>
        </Text>
        {error ? (
          <Text className="text-sm text-danger-foreground" role="alert">
            {error}
          </Text>
        ) : null}
      </View>
      <View className="flex-row flex-wrap gap-2 border-t border-border-subtle px-4 py-3">
        <Button
          tone="primary"
          label={saving ? gt("Handing off…") : gt("Hand off")}
          loading={saving}
          disabled={selectedTarget === undefined}
          onPress={() => void submit()}
        />
        <Button label={gt("Cancel")} disabled={saving} onPress={onCancel} />
      </View>
    </SettingsSection>
  );
}
