import * as Schema from "effect/Schema";

import {
  BotHandoffId,
  BotId,
  BotItemId,
  BotRunId,
  CommandId,
  ForwardCompatibleArray,
  IsoDateTime,
  MessageId,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  RunId,
  ScheduledTaskId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";
import {
  OrchestrationV2Actor,
  OrchestrationV2CreationSource,
  OrchestrationV2RunStatus,
  OrchestrationV2ThreadLaunchWorkspaceStrategy,
} from "./orchestrationV2.ts";
import { ProviderInteractionMode, RuntimeMode } from "./providerPolicy.ts";

export const BOT_SOUL_MAX_CHARS = 64_000;
export const BOT_MEMORY_MAX_CHARS = 128_000;
export const BOT_MEMORY_APPEND_MAX_CHARS = 32_000;
export const BOT_CONTEXT_SOUL_MAX_CHARS = 12_000;
export const BOT_CONTEXT_MEMORY_MAX_CHARS = 16_000;
export const BOT_ITEM_TITLE_MAX_CHARS = 200;
export const BOT_ITEM_BODY_MAX_CHARS = 20_000;
export const BOT_ITEM_WAITING_REASON_MAX_CHARS = 1_000;
export const BOT_ITEM_SUGGESTED_REPLIES_MAX = 5;
export const BOT_ITEM_SUGGESTED_REPLY_MAX_CHARS = 500;
export const BOT_HANDOFF_NOTE_MAX_CHARS = 1_000;

export const BotHomeFileKind = Schema.Literals(["soul", "memory"]);
export type BotHomeFileKind = typeof BotHomeFileKind.Type;

export const BotThreadKind = Schema.Literals(["home", "worker", "scheduled"]);
export type BotThreadKind = typeof BotThreadKind.Type;

export const BotHomeFileSource = Schema.Literals(["user", "agent"]);
export type BotHomeFileSource = typeof BotHomeFileSource.Type;

export const BotSettings = Schema.Record(Schema.String, Schema.Json);
export type BotSettings = typeof BotSettings.Type;

export const BotClientRequestId = TrimmedNonEmptyString.check(Schema.isMaxLength(256)).annotate({
  description: "Reuse it to retry the same call. A new call gets a new key.",
});
export type BotClientRequestId = typeof BotClientRequestId.Type;

export const BotFollowUpPolicy = Schema.Literals(["queue", "steer"]);
export type BotFollowUpPolicy = typeof BotFollowUpPolicy.Type;

export const Bot = Schema.Struct({
  id: BotId,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(100)),
  purpose: Schema.String.check(Schema.isMaxLength(4_000)),
  homeProjectId: ProjectId,
  modelSelection: ModelSelection,
  runtimeMode: RuntimeMode,
  interactionMode: ProviderInteractionMode,
  workspaceStrategy: OrchestrationV2ThreadLaunchWorkspaceStrategy,
  followUpPolicy: Schema.optional(BotFollowUpPolicy),
  settings: Schema.optional(BotSettings),
  homeThreadId: Schema.optional(Schema.NullOr(ThreadId)),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type Bot = typeof Bot.Type;

export const BotThreadAssociation = Schema.Struct({
  botId: BotId,
  threadId: ThreadId,
  kind: BotThreadKind,
  contextHash: Schema.optional(Schema.NullOr(Schema.String)),
  sourceThreadId: Schema.optional(Schema.NullOr(ThreadId)),
  updatedAt: IsoDateTime,
});
export type BotThreadAssociation = typeof BotThreadAssociation.Type;

export const BotHomeFile = Schema.Struct({
  botId: BotId,
  kind: BotHomeFileKind,
  content: Schema.String,
  revision: NonNegativeInt,
  contentHash: Schema.String,
  updatedAt: IsoDateTime,
});
export type BotHomeFile = typeof BotHomeFile.Type;

export const BotHomeFileRevision = Schema.Struct({
  botId: BotId,
  kind: BotHomeFileKind,
  revision: PositiveInt,
  content: Schema.String,
  contentHash: Schema.String,
  createdAt: IsoDateTime,
  source: BotHomeFileSource,
  threadId: Schema.optional(ThreadId),
});
export type BotHomeFileRevision = typeof BotHomeFileRevision.Type;

export const BotListInput = Schema.Struct({});
export type BotListInput = typeof BotListInput.Type;

const canonicalModelOptions = (options: ModelSelection["options"]): string => {
  if (options === undefined || options.length === 0) return "[]";
  return JSON.stringify(
    options
      .map((option) => [option.id, option.value] as const)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)),
  );
};

export function botModelSelectionEquals(left: ModelSelection, right: ModelSelection): boolean {
  return (
    left.instanceId === right.instanceId &&
    left.model === right.model &&
    canonicalModelOptions(left.options) === canonicalModelOptions(right.options)
  );
}

export const BotListResult = Schema.Struct({
  bots: ForwardCompatibleArray(Bot),
  threads: ForwardCompatibleArray(BotThreadAssociation),
});
export type BotListResult = typeof BotListResult.Type;

export const BotGetInput = Schema.Struct({ botId: BotId });
export type BotGetInput = typeof BotGetInput.Type;

export const BotGetResult = Schema.Struct({
  bot: Bot,
  threads: ForwardCompatibleArray(BotThreadAssociation),
  soul: BotHomeFile,
  memory: BotHomeFile,
});
export type BotGetResult = typeof BotGetResult.Type;

export const BotUpsertInput = Schema.Struct({
  id: Schema.optional(BotId),
  requireExisting: Schema.optional(Schema.Boolean),
  clientRequestId: Schema.optional(BotClientRequestId),
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(100)),
  purpose: Schema.String.check(Schema.isMaxLength(4_000)),
  homeProjectId: ProjectId,
  modelSelection: ModelSelection,
  runtimeMode: RuntimeMode,
  interactionMode: ProviderInteractionMode,
  workspaceStrategy: OrchestrationV2ThreadLaunchWorkspaceStrategy,
  followUpPolicy: Schema.optional(BotFollowUpPolicy),
  settings: Schema.optional(BotSettings),
});
export type BotUpsertInput = typeof BotUpsertInput.Type;

/** Server-internal bot upsert input carrying trusted provenance and idempotency keys. */
export const BotUpsertServiceInput = Schema.Struct({
  ...BotUpsertInput.fields,
  commandId: Schema.optional(CommandId),
  createdBy: Schema.optional(OrchestrationV2Actor),
  creationSource: Schema.optional(OrchestrationV2CreationSource),
});
export type BotUpsertServiceInput = typeof BotUpsertServiceInput.Type;

export const BotMutationResult = Schema.Struct({ bot: Bot });
export type BotMutationResult = typeof BotMutationResult.Type;

export const BotDeleteInput = Schema.Struct({ botId: BotId });
export type BotDeleteInput = typeof BotDeleteInput.Type;

export const BotDeleteResult = Schema.Struct({ botId: BotId });
export type BotDeleteResult = typeof BotDeleteResult.Type;

export const BotHomeFileReadInput = Schema.Struct({
  botId: BotId,
  kind: BotHomeFileKind,
});
export type BotHomeFileReadInput = typeof BotHomeFileReadInput.Type;

export const BotHomeFileWriteInput = Schema.Union([
  Schema.Struct({
    botId: BotId,
    kind: Schema.Literal("soul"),
    content: Schema.String.check(Schema.isMaxCodePoints(BOT_SOUL_MAX_CHARS)),
    expectedRevision: Schema.optional(NonNegativeInt),
  }),
  Schema.Struct({
    botId: BotId,
    kind: Schema.Literal("memory"),
    content: Schema.String.check(Schema.isMaxCodePoints(BOT_MEMORY_MAX_CHARS)),
    expectedRevision: Schema.optional(NonNegativeInt),
  }),
]);
export type BotHomeFileWriteInput = typeof BotHomeFileWriteInput.Type;

export const BotHomeFileRevisionsInput = Schema.Struct({
  botId: BotId,
  kind: BotHomeFileKind,
});
export type BotHomeFileRevisionsInput = typeof BotHomeFileRevisionsInput.Type;

export const BotHomeFileRevisionsResult = Schema.Struct({
  revisions: ForwardCompatibleArray(BotHomeFileRevision),
});
export type BotHomeFileRevisionsResult = typeof BotHomeFileRevisionsResult.Type;

export const BotSendMode = Schema.Literals(["auto", "queue", "steer", "restart"]);
export type BotSendMode = typeof BotSendMode.Type;

export const BotSendInput = Schema.Struct({
  botId: BotId,
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(120_000)),
  mode: Schema.optional(BotSendMode),
  clientRequestId: Schema.optional(BotClientRequestId),
});
export type BotSendInput = typeof BotSendInput.Type;

/** Server-internal bot send input carrying trusted provenance and message/command ids. */
export const BotSendServiceInput = Schema.Struct({
  ...BotSendInput.fields,
  commandId: Schema.optional(CommandId),
  messageId: Schema.optional(MessageId),
  createdBy: Schema.optional(OrchestrationV2Actor),
  creationSource: Schema.optional(OrchestrationV2CreationSource),
});
export type BotSendServiceInput = typeof BotSendServiceInput.Type;

export const BotSendResult = Schema.Struct({
  botId: BotId,
  threadId: ThreadId,
  messageId: MessageId,
  runId: Schema.NullOr(RunId),
  status: OrchestrationV2RunStatus,
  delivery: Schema.Literals(["started", "queued", "steered", "restarted"]),
});
export type BotSendResult = typeof BotSendResult.Type;

export const BotAgentSwitchInput = Schema.Struct({
  botId: BotId,
  modelSelection: ModelSelection,
  runtimeMode: Schema.optional(RuntimeMode),
  interactionMode: Schema.optional(ProviderInteractionMode),
  clientRequestId: Schema.optional(BotClientRequestId),
});
export type BotAgentSwitchInput = typeof BotAgentSwitchInput.Type;

/** Server-internal agent switch input carrying trusted provenance and idempotency keys. */
export const BotAgentSwitchServiceInput = Schema.Struct({
  ...BotAgentSwitchInput.fields,
  commandId: Schema.optional(CommandId),
  createdBy: Schema.optional(OrchestrationV2Actor),
  creationSource: Schema.optional(OrchestrationV2CreationSource),
});
export type BotAgentSwitchServiceInput = typeof BotAgentSwitchServiceInput.Type;

export const BotAgentSwitchResult = Schema.Struct({
  bot: Bot,
  threadId: Schema.NullOr(ThreadId),
  appliedToThread: Schema.Boolean,
});
export type BotAgentSwitchResult = typeof BotAgentSwitchResult.Type;

export const BotRunSourceKind = Schema.Literals(["manual", "automation", "mention", "handoff"]);
export type BotRunSourceKind = typeof BotRunSourceKind.Type;

export const BotRunStatus = Schema.Literals([
  "queued",
  "running",
  "needs_you",
  "waiting",
  "succeeded",
  "failed",
  "skipped",
  "cancelled",
]);
export type BotRunStatus = typeof BotRunStatus.Type;

export const BotRun = Schema.Struct({
  id: BotRunId,
  botId: BotId,
  itemId: Schema.optional(BotItemId),
  sourceKind: BotRunSourceKind,
  sourceTaskId: Schema.optional(ScheduledTaskId),
  sourceMessageId: Schema.optional(MessageId),
  sourceThreadId: Schema.optional(ThreadId),
  commandId: CommandId,
  threadId: Schema.optional(ThreadId),
  modelSelection: ModelSelection,
  contextHash: Schema.optional(Schema.NullOr(Schema.String)),
  status: BotRunStatus,
  startedAt: IsoDateTime,
  finishedAt: Schema.optional(IsoDateTime),
  error: Schema.optional(Schema.String),
});
export type BotRun = typeof BotRun.Type;

export const BotRunListInput = Schema.Struct({
  botId: Schema.optional(BotId),
  limit: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 200 }))),
});
export type BotRunListInput = typeof BotRunListInput.Type;

export const BotRunListResult = Schema.Struct({
  runs: ForwardCompatibleArray(BotRun),
});
export type BotRunListResult = typeof BotRunListResult.Type;

export const BotMemoryAppendInput = Schema.Struct({
  text: TrimmedNonEmptyString.check(Schema.isMaxCodePoints(BOT_MEMORY_APPEND_MAX_CHARS)),
});
export type BotMemoryAppendInput = typeof BotMemoryAppendInput.Type;

export const BotMemoryAppendResult = Schema.Struct({
  botId: BotId,
  memory: BotHomeFile,
});
export type BotMemoryAppendResult = typeof BotMemoryAppendResult.Type;

export const BotItemStatus = Schema.Literals([
  "open",
  "in_progress",
  "waiting",
  "needs_you",
  "done",
  "closed",
]);
export type BotItemStatus = typeof BotItemStatus.Type;

export const BotItemAssignee = Schema.Literals(["bot", "user"]);
export type BotItemAssignee = typeof BotItemAssignee.Type;

const BotItemTitle = TrimmedNonEmptyString.check(Schema.isMaxLength(BOT_ITEM_TITLE_MAX_CHARS));
const BotItemBody = Schema.String.check(Schema.isMaxLength(BOT_ITEM_BODY_MAX_CHARS));
const BotItemWaitingReason = TrimmedNonEmptyString.check(
  Schema.isMaxLength(BOT_ITEM_WAITING_REASON_MAX_CHARS),
);
const BotItemSuggestedReply = TrimmedNonEmptyString.check(
  Schema.isMaxLength(BOT_ITEM_SUGGESTED_REPLY_MAX_CHARS),
);
const BotItemSuggestedReplies = Schema.Array(BotItemSuggestedReply).check(
  Schema.isMaxLength(BOT_ITEM_SUGGESTED_REPLIES_MAX),
);
const BotHandoffNote = TrimmedNonEmptyString.check(Schema.isMaxLength(BOT_HANDOFF_NOTE_MAX_CHARS));

const isBotItemWaitingStatus = (status: BotItemStatus) =>
  status === "waiting" || status === "needs_you";

/** Returns why an item's waiting fields are invalid, or null when they are consistent. */
export function botItemValidationMessage(value: {
  readonly status: BotItemStatus;
  readonly waitingReason?: string | undefined;
  readonly suggestedReplies?: ReadonlyArray<string> | undefined;
}): string | null {
  const waiting = isBotItemWaitingStatus(value.status);
  if (waiting && (value.waitingReason === undefined || value.waitingReason.trim().length === 0)) {
    return `Items with status "${value.status}" need a waiting reason.`;
  }
  if (!waiting && value.waitingReason !== undefined) {
    return "Only waiting items can have a waiting reason.";
  }
  if (!waiting && (value.suggestedReplies?.length ?? 0) > 0) {
    return "Suggested replies are only allowed while an item is waiting.";
  }
  if (value.suggestedReplies !== undefined) {
    if (value.suggestedReplies.length > BOT_ITEM_SUGGESTED_REPLIES_MAX) {
      return `An item can have at most ${BOT_ITEM_SUGGESTED_REPLIES_MAX} suggested replies.`;
    }
    if (value.suggestedReplies.some((reply) => reply.length > BOT_ITEM_SUGGESTED_REPLY_MAX_CHARS)) {
      return `A suggested reply can be at most ${BOT_ITEM_SUGGESTED_REPLY_MAX_CHARS} characters.`;
    }
  }
  return null;
}

export const BotItem = Schema.Struct({
  id: BotItemId,
  botId: BotId,
  title: BotItemTitle,
  body: BotItemBody,
  status: BotItemStatus,
  waitingReason: Schema.optional(BotItemWaitingReason),
  suggestedReplies: BotItemSuggestedReplies,
  assignee: BotItemAssignee,
  sourceThreadId: Schema.optional(ThreadId),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  closedAt: Schema.optional(IsoDateTime),
}).check(Schema.makeFilter((item) => botItemValidationMessage(item) ?? true));
export type BotItem = typeof BotItem.Type;

export const BotHandoff = Schema.Struct({
  id: BotHandoffId,
  itemId: BotItemId,
  botId: BotId,
  from: BotItemAssignee,
  to: BotItemAssignee,
  note: Schema.optional(BotHandoffNote),
  createdAt: IsoDateTime,
});
export type BotHandoff = typeof BotHandoff.Type;

export const BotItemListInput = Schema.Struct({ botId: Schema.optional(BotId) });
export type BotItemListInput = typeof BotItemListInput.Type;

export const BotItemListResult = Schema.Struct({
  items: ForwardCompatibleArray(BotItem),
  handoffs: ForwardCompatibleArray(BotHandoff),
});
export type BotItemListResult = typeof BotItemListResult.Type;

export const BotItemUpsertInput = Schema.Struct({
  botId: BotId,
  id: Schema.optional(BotItemId),
  title: BotItemTitle,
  body: Schema.optional(BotItemBody),
  status: BotItemStatus,
  waitingReason: Schema.optional(BotItemWaitingReason),
  suggestedReplies: Schema.optional(BotItemSuggestedReplies),
  sourceThreadId: Schema.optional(ThreadId),
  clientRequestId: Schema.optional(BotClientRequestId),
}).check(Schema.makeFilter((input) => botItemValidationMessage(input) ?? true));
export type BotItemUpsertInput = typeof BotItemUpsertInput.Type;

/** Server-internal item upsert input carrying trusted provenance and idempotency keys. */
export const BotItemUpsertServiceInput = Schema.Struct({
  ...BotItemUpsertInput.fields,
  commandId: Schema.optional(CommandId),
  createdBy: Schema.optional(OrchestrationV2Actor),
  creationSource: Schema.optional(OrchestrationV2CreationSource),
});
export type BotItemUpsertServiceInput = typeof BotItemUpsertServiceInput.Type;

export const BotItemUpsertResult = Schema.Struct({ item: BotItem });
export type BotItemUpsertResult = typeof BotItemUpsertResult.Type;

export const BotItemDeleteInput = Schema.Struct({ itemId: BotItemId });
export type BotItemDeleteInput = typeof BotItemDeleteInput.Type;

export const BotItemDeleteResult = Schema.Struct({ itemId: BotItemId });
export type BotItemDeleteResult = typeof BotItemDeleteResult.Type;

export const BotItemHandoffInput = Schema.Struct({
  itemId: BotItemId,
  to: BotItemAssignee,
  note: Schema.optional(BotHandoffNote),
  clientRequestId: Schema.optional(BotClientRequestId),
});
export type BotItemHandoffInput = typeof BotItemHandoffInput.Type;

export const BotItemHandoffResult = Schema.Struct({
  item: BotItem,
  handoff: BotHandoff,
});
export type BotItemHandoffResult = typeof BotItemHandoffResult.Type;

export const BotMentionInput = Schema.Struct({
  targetBotId: BotId,
  sourceThreadId: ThreadId,
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(120_000)),
  clientRequestId: Schema.optional(BotClientRequestId),
});
export type BotMentionInput = typeof BotMentionInput.Type;

/** Server-internal mention input carrying trusted provenance and message/command ids. */
export const BotMentionServiceInput = Schema.Struct({
  ...BotMentionInput.fields,
  commandId: Schema.optional(CommandId),
  messageId: Schema.optional(MessageId),
  createdBy: Schema.optional(OrchestrationV2Actor),
  creationSource: Schema.optional(OrchestrationV2CreationSource),
});
export type BotMentionServiceInput = typeof BotMentionServiceInput.Type;

export const BotMentionResult = Schema.Struct({
  botId: BotId,
  threadId: ThreadId,
  messageId: MessageId,
  runId: Schema.NullOr(RunId),
  status: OrchestrationV2RunStatus,
  delivery: Schema.Literals(["started", "queued", "steered", "restarted"]),
  sourceThreadId: ThreadId,
});
export type BotMentionResult = typeof BotMentionResult.Type;

export const BotErrorReason = Schema.Literals([
  "not_found",
  "project_not_found",
  "project_mismatch",
  "path_unsafe",
  "file_too_large",
  "revision_conflict",
  "not_bot_thread",
  "bot_thread_conflict",
  "worktree_unavailable",
  "mode_ceiling",
  "context_too_large",
  "send_failed",
  "agent_switch_failed",
  "item_not_found",
  "item_conflict",
  "invalid_item",
  "invalid_handoff",
  "source_thread_not_found",
  "bots_disabled",
  "storage",
]);
export type BotErrorReason = typeof BotErrorReason.Type;

export class BotError extends Schema.TaggedError<BotError>()("BotError", {
  reason: BotErrorReason,
  botId: Schema.optional(BotId),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    switch (this.reason) {
      case "not_found":
        return this.botId === undefined ? "Bot not found." : `Bot ${this.botId} was not found.`;
      case "project_not_found":
        return "The bot's home project was not found.";
      case "project_mismatch":
        return "Bot tasks must run in the bot's home project.";
      case "path_unsafe":
        return "The bot home path is not safe to access.";
      case "file_too_large":
        return "The bot home file exceeds its size limit.";
      case "revision_conflict":
        return "The bot home file changed since it was last read.";
      case "not_bot_thread":
        return "This thread does not belong to a bot.";
      case "bot_thread_conflict":
        return "This thread already belongs to another bot.";
      case "worktree_unavailable":
        return "The bot's project is not a Git repository, so a worktree cannot be used.";
      case "mode_ceiling":
        return "The bot's home thread runs in a mode above this caller's limit.";
      case "context_too_large":
        return "The bot context and message exceed the provider input limit.";
      case "send_failed":
        return "Could not send the message to the bot.";
      case "agent_switch_failed":
        return "Could not switch the bot's agent.";
      case "item_not_found":
        return "The bot item was not found.";
      case "item_conflict":
        return "This item belongs to another bot.";
      case "invalid_item":
        return "The bot item is invalid. Waiting items need a waiting reason, and suggested replies only apply while waiting.";
      case "invalid_handoff":
        return "A handoff must move an open item between the bot and the user.";
      case "source_thread_not_found":
        return "The source thread was not found or has been deleted.";
      case "bots_disabled":
        return "Bots are disabled in Settings.";
      case "storage":
        return "Could not store the bot data.";
    }
  }
}

export const isBotError = Schema.is(BotError);

export const BotContextSnapshot = Schema.Struct({
  botId: BotId,
  name: Schema.String,
  purpose: Schema.String,
  soul: Schema.Struct({
    content: Schema.String,
    revision: NonNegativeInt,
  }),
  memory: Schema.Struct({
    content: Schema.String,
    revision: NonNegativeInt,
  }),
  hash: Schema.String,
  truncated: Schema.Boolean,
});
export type BotContextSnapshot = typeof BotContextSnapshot.Type;
