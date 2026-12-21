import * as Schema from "effect/Schema";

import {
  BotGroupId,
  BotGroupItemHandoffId,
  BotGroupItemId,
  BotGroupMessageId,
  BotGroupRoomId,
  BotHandoffId,
  BotId,
  BotItemId,
  BotRunId,
  BotSuggestionId,
  CommandId,
  ForwardCompatibleArray,
  IsoDateTime,
  MessageId,
  NodeId,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  RunId,
  RuntimeRequestId,
  ScheduledTaskId,
  ThreadId,
  TrimmedNonEmptyString,
  TrimmedString,
} from "./baseSchemas.ts";
import { ScheduledTask } from "./scheduledTask.ts";
import { ModelSelection } from "./modelSelection.ts";
import {
  OrchestrationV2Actor,
  OrchestrationV2CreationSource,
  OrchestrationV2RunStatus,
  OrchestrationV2ThreadLaunchWorkspaceStrategy,
  OrchestrationV2UserInputQuestion,
} from "./orchestrationV2.ts";
import {
  ProviderApprovalDecision,
  ProviderApprovalOption,
  ProviderInteractionMode,
  ProviderUserInputAnswers,
  RuntimeMode,
} from "./providerPolicy.ts";

export const BOT_SOUL_MAX_CHARS = 64_000;
export const BOT_MEMORY_MAX_CHARS = 128_000;
export const BOT_MEMORY_APPEND_MAX_CHARS = 32_000;
export const BOT_CONTEXT_SOUL_MAX_CHARS = 12_000;
export const BOT_CONTEXT_MEMORY_MAX_CHARS = 16_000;
export const BOT_CONTEXT_MEMORY_MAX_LINES = 200;
export const BOT_SYSTEM_PROMPT_MAX_CHARS = 32_000;
export const BOT_ITEM_TITLE_MAX_CHARS = 200;
export const BOT_ITEM_BODY_MAX_CHARS = 20_000;
export const BOT_ITEM_WAITING_REASON_MAX_CHARS = 1_000;
export const BOT_ITEM_SUGGESTED_REPLIES_MAX = 5;
export const BOT_ITEM_SUGGESTED_REPLY_MAX_CHARS = 500;
export const BOT_HANDOFF_NOTE_MAX_CHARS = 1_000;
export const BOT_SUGGESTION_TITLE_MAX_CHARS = 200;
export const BOT_SUGGESTION_SUMMARY_MAX_CHARS = 8_000;
export const BOT_SUGGESTION_ACTION_MAX_CHARS = 1_000;
export const BOT_SUGGESTION_EVIDENCE_MAX = 20;
export const BOT_SKILL_NAME_MAX_CHARS = 64;
export const BOT_SKILL_FILE_MAX_CHARS = 128_000;
export const BOT_SKILL_FILE_MAX_BYTES = 256_000;
export const BOT_SKILL_MAX_SKILLS = 100;
export const BOT_IMPORT_MAX_FILES = 200;
export const BOT_IMPORT_MAX_FILE_BYTES = 1_000_000;
export const BOT_IMPORT_MAX_TOTAL_BYTES = 5_000_000;
export const BOT_SLUG_MAX_CHARS = 64;
export const BOT_AVATAR_MAX_CHARS = 196_608;
export const BOT_GROUP_NAME_MAX_CHARS = 100;
export const BOT_GROUP_MESSAGE_MAX_CHARS = 120_000;
export const BOT_GROUP_MAX_MEMBERS = 20;
export const BOT_GROUP_MAX_FANOUT = 5;
export const BOT_GROUP_MAX_CHAIN_DEPTH = 4;
export const BOT_GROUP_MAX_BOT_MESSAGES_PER_CHAIN = 8;
export const BOT_GROUP_MAX_MENTION_TARGETS = 5;

export const BotHomeFileKind = Schema.Literals(["soul", "memory"]);
export type BotHomeFileKind = typeof BotHomeFileKind.Type;

export const BotThreadKind = Schema.Literals(["home", "worker", "scheduled"]);
export type BotThreadKind = typeof BotThreadKind.Type;

export const BotContextSurface = Schema.Literals([
  "home",
  "group",
  "mention",
  "worker",
  "automation",
]);
export type BotContextSurface = typeof BotContextSurface.Type;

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

export const BotUnlinkedAutomationsMode = Schema.Literals(["pause", "keep_running"]);
export type BotUnlinkedAutomationsMode = typeof BotUnlinkedAutomationsMode.Type;

export const BotSlug = TrimmedNonEmptyString.check(
  Schema.isMaxLength(BOT_SLUG_MAX_CHARS),
  Schema.makeFilter((value) =>
    /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(value)
      ? true
      : "Expected a lowercase slug using letters, numbers, and hyphens.",
  ),
);
export type BotSlug = typeof BotSlug.Type;

const SAFE_RASTER_DATA_IMAGE_PATTERN =
  /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;

export const BotAvatar = TrimmedNonEmptyString.check(
  Schema.isMaxLength(BOT_AVATAR_MAX_CHARS),
  Schema.makeFilter((value) => {
    if (/[\r\n\u0000]/.test(value)) {
      return "Avatar cannot contain control characters.";
    }
    if (/^\s*(?:javascript|vbscript):/i.test(value)) {
      return "Avatar URL protocol is not allowed.";
    }
    if (/^\s*data:/i.test(value) && !SAFE_RASTER_DATA_IMAGE_PATTERN.test(value)) {
      return "Only base64 raster image data URLs (png, jpeg, webp, gif) are allowed for avatars.";
    }
    return true;
  }),
);
export type BotAvatar = typeof BotAvatar.Type;

export const BotReference = TrimmedNonEmptyString.check(Schema.isMaxLength(100)).annotate({
  description: "A bot id, slug, or name.",
});
export type BotReference = typeof BotReference.Type;

export function slugifyBotName(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/^@+/, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, BOT_SLUG_MAX_CHARS)
    .replace(/-+$/g, "");
  return slug.length > 0 ? slug : "bot";
}

export type BotReferenceResolution<T extends Pick<Bot, "id" | "name" | "slug">> =
  | { readonly _tag: "found"; readonly bot: T }
  | { readonly _tag: "not_found" }
  | { readonly _tag: "ambiguous"; readonly candidates: ReadonlyArray<T> };

/**
 * Resolves a bot by id, slug, or name without ambiguity.
 * Precedence: exact id > exact slug > unique case-insensitive name > unique case-insensitive slug.
 */
export function resolveBotReference<T extends Pick<Bot, "id" | "name" | "slug">>(
  bots: ReadonlyArray<T>,
  reference: string,
): BotReferenceResolution<T> {
  const trimmed = reference.trim();
  if (trimmed.length === 0) return { _tag: "not_found" };

  const byId = bots.find((bot) => bot.id === trimmed);
  if (byId !== undefined) return { _tag: "found", bot: byId };

  const exactSlug = bots.filter((bot) => bot.slug !== undefined && bot.slug === trimmed);
  if (exactSlug.length === 1) return { _tag: "found", bot: exactSlug[0]! };
  if (exactSlug.length > 1) return { _tag: "ambiguous", candidates: exactSlug };

  const lower = trimmed.toLowerCase();
  const byName = bots.filter((bot) => bot.name.trim().toLowerCase() === lower);
  if (byName.length === 1) return { _tag: "found", bot: byName[0]! };
  if (byName.length > 1) return { _tag: "ambiguous", candidates: byName };

  const bySlugCaseInsensitive = bots.filter(
    (bot) => bot.slug !== undefined && bot.slug.toLowerCase() === lower,
  );
  if (bySlugCaseInsensitive.length === 1) return { _tag: "found", bot: bySlugCaseInsensitive[0]! };
  if (bySlugCaseInsensitive.length > 1) {
    return { _tag: "ambiguous", candidates: bySlugCaseInsensitive };
  }

  return { _tag: "not_found" };
}

export const Bot = Schema.Struct({
  id: BotId,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(100)),
  slug: Schema.optional(BotSlug),
  avatar: Schema.optional(BotAvatar),
  purpose: Schema.String.check(Schema.isMaxLength(4_000)),
  homeProjectId: ProjectId,
  managedProjectIds: Schema.optional(Schema.Array(ProjectId)),
  allProjects: Schema.optional(Schema.Boolean),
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

export function botCoversProject(
  bot: Pick<Bot, "homeProjectId" | "managedProjectIds" | "allProjects">,
  projectId: ProjectId,
): boolean {
  return (
    bot.allProjects === true ||
    bot.homeProjectId === projectId ||
    (bot.managedProjectIds?.includes(projectId) ?? false)
  );
}

export function resolveBotHandoffProjectId(
  owner: Pick<Bot, "homeProjectId" | "managedProjectIds" | "allProjects">,
  candidate: Pick<Bot, "homeProjectId" | "managedProjectIds" | "allProjects">,
  effectiveProjectId?: ProjectId | null,
): ProjectId | null {
  if (effectiveProjectId != null) {
    return botCoversProject(candidate, effectiveProjectId) ? effectiveProjectId : null;
  }
  if (botCoversProject(candidate, owner.homeProjectId)) {
    return owner.homeProjectId;
  }
  if (botCoversProject(owner, candidate.homeProjectId)) {
    return candidate.homeProjectId;
  }
  return null;
}

export function canHandoffBotItemBetween(
  owner: Pick<Bot, "id" | "homeProjectId" | "managedProjectIds" | "allProjects">,
  candidate: Pick<Bot, "id" | "homeProjectId" | "managedProjectIds" | "allProjects">,
  effectiveProjectId?: ProjectId | null,
): boolean {
  return (
    owner.id !== candidate.id &&
    resolveBotHandoffProjectId(owner, candidate, effectiveProjectId) !== null
  );
}

export const BotThreadAssociation = Schema.Struct({
  botId: BotId,
  threadId: ThreadId,
  kind: BotThreadKind,
  contextSurface: Schema.optional(Schema.NullOr(BotContextSurface)),
  contextHash: Schema.optional(Schema.NullOr(Schema.String)),
  sourceThreadId: Schema.optional(Schema.NullOr(ThreadId)),
  groupId: Schema.optional(BotGroupId),
  roomId: Schema.optional(BotGroupRoomId),
  quiet: Schema.optional(Schema.Boolean),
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
  slug: Schema.optional(Schema.NullOr(BotSlug)),
  avatar: Schema.optional(Schema.NullOr(BotAvatar)),
  purpose: Schema.String.check(Schema.isMaxLength(4_000)),
  homeProjectId: ProjectId,
  managedProjectIds: Schema.optional(Schema.NullOr(Schema.Array(ProjectId))),
  allProjects: Schema.optional(Schema.NullOr(Schema.Boolean)),
  modelSelection: ModelSelection,
  runtimeMode: RuntimeMode,
  interactionMode: ProviderInteractionMode,
  workspaceStrategy: OrchestrationV2ThreadLaunchWorkspaceStrategy,
  followUpPolicy: Schema.optional(BotFollowUpPolicy),
  settings: Schema.optional(BotSettings),
  unlinkedAutomations: Schema.optional(BotUnlinkedAutomationsMode),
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

export const BotDeleteInput = Schema.Struct({
  botId: BotId,
  unlinkedAutomations: Schema.optional(BotUnlinkedAutomationsMode),
});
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

export const BotRotateHomeSessionInput = Schema.Struct({
  botId: BotId,
  clientRequestId: Schema.optional(BotClientRequestId),
  distillMemory: Schema.optional(Schema.Boolean),
});
export type BotRotateHomeSessionInput = typeof BotRotateHomeSessionInput.Type;

export const BotRotateHomeSessionResult = Schema.Struct({
  bot: Bot,
  previousHomeThreadId: Schema.NullOr(ThreadId),
  memoryUpkeepTriggered: Schema.Boolean,
});
export type BotRotateHomeSessionResult = typeof BotRotateHomeSessionResult.Type;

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

export const BotRunAutomationKind = Schema.Literals(["look_around", "memory_upkeep"]);
export type BotRunAutomationKind = typeof BotRunAutomationKind.Type;

export const BotRun = Schema.Struct({
  id: BotRunId,
  botId: BotId,
  itemId: Schema.optional(BotItemId),
  sourceKind: BotRunSourceKind,
  sourceTaskId: Schema.optional(ScheduledTaskId),
  sourceMessageId: Schema.optional(MessageId),
  sourceThreadId: Schema.optional(ThreadId),
  groupId: Schema.optional(BotGroupId),
  roomId: Schema.optional(BotGroupRoomId),
  groupMessageId: Schema.optional(BotGroupMessageId),
  commandId: CommandId,
  threadId: Schema.optional(ThreadId),
  orchestrationRunId: Schema.optional(RunId),
  modelSelection: ModelSelection,
  contextHash: Schema.optional(Schema.NullOr(Schema.String)),
  automationKind: Schema.optional(BotRunAutomationKind),
  status: BotRunStatus,
  startedAt: IsoDateTime,
  finishedAt: Schema.optional(IsoDateTime),
  error: Schema.optional(Schema.String),
});
export type BotRun = typeof BotRun.Type;

export const BotRunListInput = Schema.Struct({
  botId: Schema.optional(BotId),
  groupId: Schema.optional(BotGroupId),
  roomId: Schema.optional(BotGroupRoomId),
  groupMessageId: Schema.optional(BotGroupMessageId),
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

export const BotItemRequestKind = Schema.Literals(["approval", "user_input"]);
export type BotItemRequestKind = typeof BotItemRequestKind.Type;

export const BotItemRequestState = Schema.Literals(["pending", "answered", "stale", "cancelled"]);
export type BotItemRequestState = typeof BotItemRequestState.Type;

export const BotHandoffStatus = Schema.Literals(["queued", "delivered", "cancelled", "failed"]);
export type BotHandoffStatus = typeof BotHandoffStatus.Type;

const BotItemRequestMetadataFields = {
  runtimeRequestId: Schema.optional(RuntimeRequestId),
  runtimeRequestThreadId: Schema.optional(ThreadId),
  requestKind: Schema.optional(BotItemRequestKind),
  requestState: Schema.optional(BotItemRequestState),
  requestPrompt: Schema.optional(Schema.String.check(Schema.isMaxLength(BOT_ITEM_BODY_MAX_CHARS))),
  approvalOptions: Schema.optional(Schema.Array(ProviderApprovalOption)),
  approvalSupportsFeedback: Schema.optional(Schema.Boolean),
  userInputQuestions: Schema.optional(Schema.Array(OrchestrationV2UserInputQuestion)),
} as const;

const BotItemReplyText = TrimmedNonEmptyString.check(Schema.isMaxLength(120_000));

function botItemReplyValidationMessage(input: {
  readonly text?: string | undefined;
  readonly decision?: ProviderApprovalDecision | undefined;
  readonly answers?: ProviderUserInputAnswers | undefined;
  readonly resume?: boolean | undefined;
}): string | null {
  if (input.decision !== undefined && input.answers !== undefined) {
    return "A reply cannot include both an approval decision and user-input answers.";
  }
  if (input.resume === true && (input.decision !== undefined || input.answers !== undefined)) {
    return "Resume cannot be combined with a native request decision or answers.";
  }
  const hasText = input.text !== undefined && input.text.trim().length > 0;
  if (
    !hasText &&
    input.decision === undefined &&
    input.answers === undefined &&
    input.resume !== true
  ) {
    return "A reply needs text, a decision, answers, or resume.";
  }
  return null;
}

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
  workerThreadId: Schema.optional(ThreadId),
  ...BotItemRequestMetadataFields,
  pendingHandoffId: Schema.optional(BotHandoffId),
  pendingHandoffTargetBotId: Schema.optional(BotId),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  closedAt: Schema.optional(IsoDateTime),
}).check(Schema.makeFilter((item) => botItemValidationMessage(item) ?? true));
export type BotItem = typeof BotItem.Type;

export const BotHandoff = Schema.Struct({
  id: BotHandoffId,
  itemId: BotItemId,
  botId: BotId,
  fromBotId: Schema.optional(BotId),
  targetBotId: Schema.optional(BotId),
  from: BotItemAssignee,
  to: BotItemAssignee,
  status: Schema.optional(BotHandoffStatus),
  targetThreadId: Schema.optional(ThreadId),
  deliveredAt: Schema.optional(IsoDateTime),
  note: Schema.optional(BotHandoffNote),
  createdAt: IsoDateTime,
});
export type BotHandoff = typeof BotHandoff.Type;

export const BotItemReplyRecord = Schema.Struct({
  id: TrimmedNonEmptyString,
  itemId: BotItemId,
  botId: BotId,
  text: TrimmedString,
  resolvedRuntimeRequestId: Schema.optional(RuntimeRequestId),
  createdAt: IsoDateTime,
});
export type BotItemReplyRecord = typeof BotItemReplyRecord.Type;

export const BotItemListInput = Schema.Struct({ botId: Schema.optional(BotId) });
export type BotItemListInput = typeof BotItemListInput.Type;

export const BotItemListResult = Schema.Struct({
  items: ForwardCompatibleArray(BotItem),
  handoffs: ForwardCompatibleArray(BotHandoff),
  replies: Schema.optional(ForwardCompatibleArray(BotItemReplyRecord)),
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
  workerThreadId: Schema.optional(ThreadId),
  runtimeRequestId: Schema.optional(RuntimeRequestId),
  runtimeRequestThreadId: Schema.optional(ThreadId),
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
  targetBotId: Schema.optional(BotId),
  note: Schema.optional(BotHandoffNote),
  clientRequestId: Schema.optional(BotClientRequestId),
}).check(
  Schema.makeFilter((input) =>
    input.to === "user" && input.targetBotId !== undefined
      ? "targetBotId is only allowed when handing off to a bot."
      : true,
  ),
);
export type BotItemHandoffInput = typeof BotItemHandoffInput.Type;

export const BotItemHandoffResult = Schema.Struct({
  item: BotItem,
  handoff: BotHandoff,
  queued: Schema.optional(Schema.Boolean),
  send: Schema.optional(BotSendResult),
});
export type BotItemHandoffResult = typeof BotItemHandoffResult.Type;

export const BotItemReplyInput = Schema.Struct({
  itemId: BotItemId,
  text: Schema.optional(BotItemReplyText),
  decision: Schema.optional(ProviderApprovalDecision),
  answers: Schema.optional(ProviderUserInputAnswers),
  resume: Schema.optional(Schema.Boolean),
  clientRequestId: Schema.optional(BotClientRequestId),
}).check(Schema.makeFilter((input) => botItemReplyValidationMessage(input) ?? true));
export type BotItemReplyInput = typeof BotItemReplyInput.Type;

export const BotItemReplyResult = Schema.Struct({
  item: BotItem,
  handoff: Schema.optional(BotHandoff),
  send: Schema.optional(BotSendResult),
  resolvedRuntimeRequestId: Schema.optional(RuntimeRequestId),
});
export type BotItemReplyResult = typeof BotItemReplyResult.Type;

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
  itemId: BotItemId,
});
export type BotMentionResult = typeof BotMentionResult.Type;

export const BotDispatchWorkInput = Schema.Struct({
  title: BotItemTitle,
  task: TrimmedNonEmptyString.check(Schema.isMaxLength(120_000)),
  projectId: Schema.optional(ProjectId),
  itemId: Schema.optional(BotItemId),
  isolation: Schema.optional(Schema.Literals(["shared", "worktree"])),
  modelSelection: Schema.optional(ModelSelection),
  runtimeMode: Schema.optional(RuntimeMode),
  interactionMode: Schema.optional(ProviderInteractionMode),
  clientRequestId: Schema.optional(BotClientRequestId),
});
export type BotDispatchWorkInput = typeof BotDispatchWorkInput.Type;

/** Server-internal dispatch work input carrying trusted caller thread and provenance. */
export const BotDispatchWorkServiceInput = Schema.Struct({
  ...BotDispatchWorkInput.fields,
  callerThreadId: ThreadId,
  createdBy: Schema.optional(OrchestrationV2Actor),
  creationSource: Schema.optional(OrchestrationV2CreationSource),
});
export type BotDispatchWorkServiceInput = typeof BotDispatchWorkServiceInput.Type;

export const BotDispatchWorkResult = Schema.Struct({
  botId: BotId,
  itemId: BotItemId,
  taskId: NodeId,
  threadId: ThreadId,
  projectId: ProjectId,
  runId: Schema.NullOr(RunId),
  status: OrchestrationV2RunStatus,
  next: Schema.String,
  link: Schema.optional(Schema.String),
});
export type BotDispatchWorkResult = typeof BotDispatchWorkResult.Type;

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
  "invalid_reply",
  "reply_failed",
  "source_thread_not_found",
  "bots_disabled",
  "suggestion_not_found",
  "invalid_suggestion",
  "invalid_memory_proposal",
  "invalid_config",
  "upkeep_nothing_to_undo",
  "template_not_found",
  "import_confirmation_required",
  "import_changed",
  "import_failed",
  "skill_not_found",
  "invalid_skill",
  "invalid_tool_policy",
  "tool_denied",
  "bot_exists",
  "invalid_content",
  "storage",
  "group_not_found",
  "room_not_found",
  "group_message_not_found",
  "group_item_not_found",
  "invalid_group",
  "invalid_room",
  "invalid_member",
  "not_group_member",
  "member_removed",
  "run_cancelled",
  "invalid_group_item",
  "invalid_group_handoff",
  "invalid_group_automation",
  "mention_budget_exceeded",
  "bot_loop_detected",
  "slug_conflict",
  "ambiguous_bot",
  "home_thread_protected",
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
      case "invalid_reply":
        return "This reply cannot answer the item's pending request.";
      case "reply_failed":
        return "Could not deliver the reply to the bot.";
      case "source_thread_not_found":
        return "The source thread was not found or has been deleted.";
      case "bots_disabled":
        return "Bots are disabled in Settings.";
      case "suggestion_not_found":
        return "The bot suggestion was not found.";
      case "invalid_suggestion":
        return "The bot suggestion is invalid or cannot make that transition.";
      case "invalid_memory_proposal":
        return "The memory proposal is empty, malformed, or too large.";
      case "invalid_config":
        return "The bot automation config is invalid.";
      case "upkeep_nothing_to_undo":
        return "There is no previous bot memory revision to restore.";
      case "template_not_found":
        return "The bot template was not found.";
      case "import_confirmation_required":
        return "Bot import requires explicit confirmation before writing files.";
      case "import_changed":
        return "The import folder changed since it was previewed.";
      case "import_failed":
        return "Could not read the selected bot folder.";
      case "skill_not_found":
        return "The bot skill was not found.";
      case "invalid_skill":
        return "The bot skill name or content is invalid.";
      case "invalid_tool_policy":
        return "The bot tool policy is invalid.";
      case "tool_denied":
        return "The bot's tool policy does not allow this action.";
      case "bot_exists":
        return "A bot with this id or request already exists.";
      case "invalid_content":
        return "The bot file contains unsupported content.";
      case "storage":
        return "Could not store the bot data.";
      case "group_not_found":
        return "The bot group was not found.";
      case "room_not_found":
        return "The bot group room was not found.";
      case "group_message_not_found":
        return "The bot group message was not found.";
      case "group_item_not_found":
        return "The bot group item was not found.";
      case "invalid_group":
        return "The bot group is invalid.";
      case "invalid_room":
        return "The bot group room is invalid.";
      case "invalid_member":
        return "The bot group member is invalid or its name is already used in this group.";
      case "not_group_member":
        return "That bot is not a member of the group.";
      case "member_removed":
        return "The bot member was removed from the group.";
      case "run_cancelled":
        return "The bot run was cancelled.";
      case "invalid_group_item":
        return "The bot group item is invalid. Waiting items need a waiting reason, and suggested replies only apply while waiting.";
      case "invalid_group_handoff":
        return "A group item handoff must move an open item between the user and group members.";
      case "invalid_group_automation":
        return "The group automation is invalid. It needs a group member bot and a room in that group.";
      case "mention_budget_exceeded":
        return "The group mention turn budget for this message is exhausted.";
      case "bot_loop_detected":
        return "The group mention would create a bot loop or exceed the mention depth limit.";
      case "slug_conflict":
        return "A bot with this slug already exists.";
      case "ambiguous_bot":
        return "Multiple bots matched that reference. Use the bot's slug or id.";
      case "home_thread_protected":
        return "A bot's home chat stays open permanently and cannot be settled, snoozed, or archived.";
    }
  }
}

export const isBotError = Schema.is(BotError);

export const BotSkillManifestEntry = Schema.Struct({
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(BOT_SKILL_NAME_MAX_CHARS)),
  description: Schema.optional(Schema.String.check(Schema.isMaxLength(1_000))),
  path: Schema.String,
  contentHash: Schema.String,
  bytes: NonNegativeInt,
});
export type BotSkillManifestEntry = typeof BotSkillManifestEntry.Type;

export const BotSkillsSnapshot = Schema.Struct({
  revision: NonNegativeInt,
  manifestHash: Schema.String,
  entries: Schema.Array(BotSkillManifestEntry),
});
export type BotSkillsSnapshot = typeof BotSkillsSnapshot.Type;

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
  skills: Schema.optional(BotSkillsSnapshot),
  hash: Schema.String,
  truncated: Schema.Boolean,
});
export type BotContextSnapshot = typeof BotContextSnapshot.Type;

export const BOT_LOOK_AROUND_DEFAULT_CADENCE = {
  weekdays: [1, 2, 3, 4, 5],
  startHour: 8,
  endHour: 20,
  intervalHours: 4,
} as const;

export const BotLookAroundCadence = Schema.Struct({
  weekdays: Schema.Array(
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 })).annotate({
      description: "Weekday. 0 is Sunday, 6 is Saturday.",
    }),
  ).check(Schema.isMaxLength(7)),
  startHour: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 23 })),
  endHour: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 23 })),
  intervalHours: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 12 })),
}).check(
  Schema.makeFilter((cadence) =>
    cadence.endHour < cadence.startHour
      ? "endHour must be at least startHour."
      : cadence.weekdays.length === 0
        ? "Pick at least one weekday."
        : true,
  ),
);
export type BotLookAroundCadence = typeof BotLookAroundCadence.Type;

export const BotLookAroundConfig = Schema.Struct({
  enabled: Schema.Boolean,
  cadence: BotLookAroundCadence,
});
export type BotLookAroundConfig = typeof BotLookAroundConfig.Type;

export const BotAutomationRunStatus = Schema.Literals(["succeeded", "failed", "skipped"]);
export type BotAutomationRunStatus = typeof BotAutomationRunStatus.Type;

export const BotAutomationRunTrigger = Schema.Literals(["manual", "scheduled", "catch_up"]);
export type BotAutomationRunTrigger = typeof BotAutomationRunTrigger.Type;

export const BotLookAroundReadOnly = Schema.Struct({
  mode: Schema.Literal("server-read-only"),
  enforcedBy: Schema.String,
  constraints: Schema.Array(Schema.String),
});
export type BotLookAroundReadOnly = typeof BotLookAroundReadOnly.Type;

export const BotLookAroundStatus = Schema.Struct({
  lastRunAt: Schema.optional(IsoDateTime),
  lastStatus: Schema.optional(BotAutomationRunStatus),
  lastReason: Schema.optional(Schema.String),
  lastSuggestionCount: Schema.optional(NonNegativeInt),
  lastRunId: Schema.optional(BotRunId),
  lastAttemptAt: Schema.optional(IsoDateTime),
  readOnly: Schema.optional(BotLookAroundReadOnly),
});
export type BotLookAroundStatus = typeof BotLookAroundStatus.Type;

export const BotLookAroundGetInput = Schema.Struct({ botId: BotId });
export type BotLookAroundGetInput = typeof BotLookAroundGetInput.Type;

export const BotLookAroundView = Schema.Struct({
  botId: BotId,
  config: BotLookAroundConfig,
  status: BotLookAroundStatus,
  nextRunAt: Schema.optional(Schema.NullOr(IsoDateTime)),
});
export type BotLookAroundView = typeof BotLookAroundView.Type;

export const BotLookAroundSetInput = Schema.Struct({
  botId: BotId,
  enabled: Schema.optional(Schema.Boolean),
  cadence: Schema.optional(BotLookAroundCadence),
});
export type BotLookAroundSetInput = typeof BotLookAroundSetInput.Type;

export const BotLookAroundRunInput = Schema.Struct({
  botId: BotId,
  trigger: Schema.optional(BotAutomationRunTrigger),
});
export type BotLookAroundRunInput = typeof BotLookAroundRunInput.Type;

export const BotLookAroundRunResult = Schema.Struct({
  botId: BotId,
  status: BotAutomationRunStatus,
  reason: Schema.optional(Schema.String),
  runId: Schema.optional(BotRunId),
  suggestionIds: Schema.Array(BotSuggestionId),
  readOnly: BotLookAroundReadOnly,
});
export type BotLookAroundRunResult = typeof BotLookAroundRunResult.Type;

export const BotSuggestionStatus = Schema.Literals(["new", "dismissed", "converted"]);
export type BotSuggestionStatus = typeof BotSuggestionStatus.Type;

export const BotSuggestionEvidenceKind = Schema.Literals([
  "thread",
  "item",
  "project",
  "pull_request",
  "issue",
  "note",
]);
export type BotSuggestionEvidenceKind = typeof BotSuggestionEvidenceKind.Type;

export const BotSuggestionEvidence = Schema.Struct({
  kind: BotSuggestionEvidenceKind,
  label: TrimmedNonEmptyString.check(Schema.isMaxLength(300)),
  url: Schema.optional(Schema.String.check(Schema.isMaxLength(2_000))),
  threadId: Schema.optional(ThreadId),
  itemId: Schema.optional(BotItemId),
});
export type BotSuggestionEvidence = typeof BotSuggestionEvidence.Type;

export const BotSuggestionActionKind = Schema.Literals([
  "create_item",
  "start_thread",
  "review",
  "none",
]);
export type BotSuggestionActionKind = typeof BotSuggestionActionKind.Type;

export const BotSuggestionSource = Schema.Literals(["user", "look_around", "model"]);
export type BotSuggestionSource = typeof BotSuggestionSource.Type;

const BotSuggestionTitle = TrimmedNonEmptyString.check(
  Schema.isMaxLength(BOT_SUGGESTION_TITLE_MAX_CHARS),
);
const BotSuggestionSummary = Schema.String.check(
  Schema.isMaxLength(BOT_SUGGESTION_SUMMARY_MAX_CHARS),
);
const BotSuggestionAction = TrimmedNonEmptyString.check(
  Schema.isMaxLength(BOT_SUGGESTION_ACTION_MAX_CHARS),
);
const BotSuggestionEvidenceList = Schema.Array(BotSuggestionEvidence).check(
  Schema.isMaxLength(BOT_SUGGESTION_EVIDENCE_MAX),
);

export const BotSuggestion = Schema.Struct({
  id: BotSuggestionId,
  botId: BotId,
  title: BotSuggestionTitle,
  summary: BotSuggestionSummary,
  evidence: BotSuggestionEvidenceList,
  suggestedAction: BotSuggestionAction,
  suggestedActionKind: Schema.optional(BotSuggestionActionKind),
  status: BotSuggestionStatus,
  source: Schema.optional(BotSuggestionSource),
  runId: Schema.optional(BotRunId),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  dismissedAt: Schema.optional(IsoDateTime),
  convertedAt: Schema.optional(IsoDateTime),
  convertedItemId: Schema.optional(BotItemId),
  convertedThreadId: Schema.optional(ThreadId),
});
export type BotSuggestion = typeof BotSuggestion.Type;

export const BotSuggestionListInput = Schema.Struct({
  botId: Schema.optional(BotId),
  status: Schema.optional(BotSuggestionStatus),
  limit: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 200 }))),
});
export type BotSuggestionListInput = typeof BotSuggestionListInput.Type;

export const BotSuggestionListResult = Schema.Struct({
  suggestions: ForwardCompatibleArray(BotSuggestion),
});
export type BotSuggestionListResult = typeof BotSuggestionListResult.Type;

export const BotSuggestionCreateInput = Schema.Struct({
  botId: BotId,
  title: BotSuggestionTitle,
  summary: BotSuggestionSummary,
  evidence: Schema.optional(BotSuggestionEvidenceList),
  suggestedAction: BotSuggestionAction,
  suggestedActionKind: Schema.optional(BotSuggestionActionKind),
  source: Schema.optional(BotSuggestionSource),
  clientRequestId: Schema.optional(BotClientRequestId),
});
export type BotSuggestionCreateInput = typeof BotSuggestionCreateInput.Type;

export const BotSuggestionCreateResult = Schema.Struct({ suggestion: BotSuggestion });
export type BotSuggestionCreateResult = typeof BotSuggestionCreateResult.Type;

export const BotSuggestionUpdateInput = Schema.Struct({
  suggestionId: BotSuggestionId,
  title: Schema.optional(BotSuggestionTitle),
  summary: Schema.optional(BotSuggestionSummary),
  evidence: Schema.optional(BotSuggestionEvidenceList),
  suggestedAction: Schema.optional(BotSuggestionAction),
  suggestedActionKind: Schema.optional(BotSuggestionActionKind),
});
export type BotSuggestionUpdateInput = typeof BotSuggestionUpdateInput.Type;

export const BotSuggestionUpdateResult = Schema.Struct({ suggestion: BotSuggestion });
export type BotSuggestionUpdateResult = typeof BotSuggestionUpdateResult.Type;

export const BotSuggestionDismissInput = Schema.Struct({ suggestionId: BotSuggestionId });
export type BotSuggestionDismissInput = typeof BotSuggestionDismissInput.Type;

export const BotSuggestionDismissResult = Schema.Struct({ suggestion: BotSuggestion });
export type BotSuggestionDismissResult = typeof BotSuggestionDismissResult.Type;

export const BotSuggestionConvertTarget = Schema.Literals(["item", "thread"]);
export type BotSuggestionConvertTarget = typeof BotSuggestionConvertTarget.Type;

export const BotSuggestionConvertInput = Schema.Struct({
  suggestionId: BotSuggestionId,
  target: BotSuggestionConvertTarget,
  title: Schema.optional(BotSuggestionTitle),
  body: Schema.optional(BotSuggestionSummary),
  clientRequestId: Schema.optional(BotClientRequestId),
});
export type BotSuggestionConvertInput = typeof BotSuggestionConvertInput.Type;

export const BotSuggestionConvertResult = Schema.Struct({
  suggestion: BotSuggestion,
  item: Schema.optional(BotItem),
  threadId: Schema.optional(ThreadId),
  messageId: Schema.optional(MessageId),
  runId: Schema.optional(RunId),
});
export type BotSuggestionConvertResult = typeof BotSuggestionConvertResult.Type;

export const BotUpkeepFrequency = Schema.Literals(["off", "daily", "weekly"]);
export type BotUpkeepFrequency = typeof BotUpkeepFrequency.Type;

export const BOT_UPKEEP_DEFAULT_CONFIG = {
  enabled: true,
  frequency: "daily",
  hour: 3,
} as const;

export const BotUpkeepConfig = Schema.Struct({
  enabled: Schema.Boolean,
  frequency: BotUpkeepFrequency,
  hour: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 23 })),
  weekday: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 }))),
});
export type BotUpkeepConfig = typeof BotUpkeepConfig.Type;

export const BotUpkeepStatus = Schema.Struct({
  lastRunAt: Schema.optional(IsoDateTime),
  lastStatus: Schema.optional(BotAutomationRunStatus),
  lastReason: Schema.optional(Schema.String),
  lastAppliedRevision: Schema.optional(NonNegativeInt),
  lastAppliedAt: Schema.optional(IsoDateTime),
  lastRunId: Schema.optional(BotRunId),
  lastAttemptAt: Schema.optional(IsoDateTime),
});
export type BotUpkeepStatus = typeof BotUpkeepStatus.Type;

export const BotUpkeepGetInput = Schema.Struct({ botId: BotId });
export type BotUpkeepGetInput = typeof BotUpkeepGetInput.Type;

export const BotUpkeepView = Schema.Struct({
  botId: BotId,
  config: BotUpkeepConfig,
  status: BotUpkeepStatus,
  nextRunAt: Schema.optional(Schema.NullOr(IsoDateTime)),
});
export type BotUpkeepView = typeof BotUpkeepView.Type;

export const BotUpkeepSetInput = Schema.Struct({
  botId: BotId,
  enabled: Schema.optional(Schema.Boolean),
  frequency: Schema.optional(BotUpkeepFrequency),
  hour: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 23 }))),
  weekday: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 }))),
});
export type BotUpkeepSetInput = typeof BotUpkeepSetInput.Type;

export const BotUpkeepRunInput = Schema.Struct({
  botId: BotId,
  trigger: Schema.optional(BotAutomationRunTrigger),
  content: Schema.optional(Schema.String.check(Schema.isMaxCodePoints(BOT_MEMORY_MAX_CHARS))),
  clientRequestId: Schema.optional(BotClientRequestId),
});
export type BotUpkeepRunInput = typeof BotUpkeepRunInput.Type;

export const BotUpkeepApplyInput = Schema.Struct({
  botId: BotId,
  content: Schema.String.check(Schema.isMaxCodePoints(BOT_MEMORY_MAX_CHARS)),
  trigger: Schema.optional(BotAutomationRunTrigger),
  expectedRevision: Schema.optional(NonNegativeInt),
  clientRequestId: Schema.optional(BotClientRequestId),
});
export type BotUpkeepApplyInput = typeof BotUpkeepApplyInput.Type;

export const BotUpkeepRunResult = Schema.Struct({
  botId: BotId,
  status: BotAutomationRunStatus,
  reason: Schema.optional(Schema.String),
  runId: Schema.optional(BotRunId),
  applied: Schema.Boolean,
  memory: Schema.optional(BotHomeFile),
});
export type BotUpkeepRunResult = typeof BotUpkeepRunResult.Type;

export const BotUpkeepUndoInput = Schema.Struct({
  botId: BotId,
  expectedRevision: Schema.optional(NonNegativeInt),
});
export type BotUpkeepUndoInput = typeof BotUpkeepUndoInput.Type;

export const BotUpkeepUndoResult = Schema.Struct({
  botId: BotId,
  memory: BotHomeFile,
  restoredFromRevision: NonNegativeInt,
  runId: Schema.optional(BotRunId),
});
export type BotUpkeepUndoResult = typeof BotUpkeepUndoResult.Type;

export const BotTemplateTaskSchedule = Schema.Union([
  Schema.Struct({ type: Schema.Literal("interval"), everyMs: PositiveInt }),
  Schema.Struct({
    type: Schema.Literal("fixed_time"),
    timeOfDay: TrimmedNonEmptyString.check(
      Schema.isMaxLength(5),
      Schema.isPattern(/^([01]?\d|2[0-3]):([0-5]\d)$/),
    ),
    weekdays: Schema.optional(
      Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 }))).check(
        Schema.isMaxLength(7),
      ),
    ),
  }),
]);
export type BotTemplateTaskSchedule = typeof BotTemplateTaskSchedule.Type;

export const BotTemplateCategory = Schema.Literals([
  "review",
  "release",
  "triage",
  "development",
  "maintenance",
]);
export type BotTemplateCategory = typeof BotTemplateCategory.Type;

export const BotTemplateSummary = Schema.Struct({
  id: TrimmedNonEmptyString.check(Schema.isMaxLength(100)),
  version: PositiveInt,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(100)),
  description: Schema.String,
  purpose: Schema.String,
  category: Schema.optional(BotTemplateCategory),
  avatar: Schema.optional(BotAvatar),
});
export type BotTemplateSummary = typeof BotTemplateSummary.Type;

export const BotTemplateListInput = Schema.Struct({});
export type BotTemplateListInput = typeof BotTemplateListInput.Type;

export const BotTemplateListResult = Schema.Struct({
  templates: ForwardCompatibleArray(BotTemplateSummary),
});
export type BotTemplateListResult = typeof BotTemplateListResult.Type;

export const BotTemplateFile = Schema.Struct({
  path: TrimmedNonEmptyString.check(Schema.isMaxLength(300)),
  content: Schema.String,
  bytes: NonNegativeInt,
});
export type BotTemplateFile = typeof BotTemplateFile.Type;

export const BotTemplateTask = Schema.Struct({
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  prompt: TrimmedNonEmptyString.check(Schema.isMaxLength(20_000)),
  schedule: BotTemplateTaskSchedule,
  enabled: Schema.Boolean,
});
export type BotTemplateTask = typeof BotTemplateTask.Type;

export const BotTemplatePreviewInput = Schema.Struct({
  templateId: TrimmedNonEmptyString.check(Schema.isMaxLength(100)),
  name: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(100))),
});
export type BotTemplatePreviewInput = typeof BotTemplatePreviewInput.Type;

export const BotTemplatePreviewResult = Schema.Struct({
  template: BotTemplateSummary,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(100)),
  purpose: Schema.String.check(Schema.isMaxLength(4_000)),
  files: ForwardCompatibleArray(BotTemplateFile),
  tasks: ForwardCompatibleArray(BotTemplateTask),
  requiresHomeProjectId: Schema.Boolean,
});
export type BotTemplatePreviewResult = typeof BotTemplatePreviewResult.Type;

export const BotTemplateCreateInput = Schema.Struct({
  templateId: TrimmedNonEmptyString.check(Schema.isMaxLength(100)),
  id: Schema.optional(BotId),
  name: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(100))),
  slug: Schema.optional(BotSlug),
  avatar: Schema.optional(BotAvatar),
  homeProjectId: ProjectId,
  managedProjectIds: Schema.optional(Schema.NullOr(Schema.Array(ProjectId))),
  allProjects: Schema.optional(Schema.NullOr(Schema.Boolean)),
  modelSelection: ModelSelection,
  runtimeMode: Schema.optional(RuntimeMode),
  interactionMode: Schema.optional(ProviderInteractionMode),
  workspaceStrategy: Schema.optional(OrchestrationV2ThreadLaunchWorkspaceStrategy),
  clientRequestId: Schema.optional(BotClientRequestId),
});
export type BotTemplateCreateInput = typeof BotTemplateCreateInput.Type;

export const BotTemplateCreateResult = Schema.Struct({
  bot: Bot,
  preview: BotTemplatePreviewResult,
  soul: BotHomeFile,
  memory: BotHomeFile,
  createdTaskIds: Schema.Array(ScheduledTaskId),
});
export type BotTemplateCreateResult = typeof BotTemplateCreateResult.Type;

export const BotImportLayout = Schema.Literals([
  "orca",
  "openclaw",
  "hermes",
  "generic",
  "unknown",
]);
export type BotImportLayout = typeof BotImportLayout.Type;

export const BotImportFileKind = Schema.Literals(["soul", "memory", "skill"]);
export type BotImportFileKind = typeof BotImportFileKind.Type;

export const BotImportPlannedFile = Schema.Struct({
  kind: BotImportFileKind,
  sourcePath: Schema.String,
  targetPath: Schema.String,
  content: Schema.String,
  bytes: NonNegativeInt,
});
export type BotImportPlannedFile = typeof BotImportPlannedFile.Type;

export const BotImportPlannedTask = Schema.Struct({
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  prompt: TrimmedNonEmptyString.check(Schema.isMaxLength(20_000)),
  schedule: BotTemplateTaskSchedule,
});
export type BotImportPlannedTask = typeof BotImportPlannedTask.Type;

export const BotImportSkippedEntry = Schema.Struct({
  sourcePath: Schema.String,
  reason: Schema.String,
});
export type BotImportSkippedEntry = typeof BotImportSkippedEntry.Type;

export const BotImportEntryAction = Schema.Literals(["add", "update", "unchanged", "conflict"]);
export type BotImportEntryAction = typeof BotImportEntryAction.Type;

export const BotImportConflictStrategy = Schema.Literals(["keep_local", "overwrite"]);
export type BotImportConflictStrategy = typeof BotImportConflictStrategy.Type;

export const BotImportFileDiff = Schema.Struct({
  kind: BotImportFileKind,
  sourcePath: Schema.String,
  targetPath: Schema.String,
  action: BotImportEntryAction,
  userModified: Schema.Boolean,
  incomingContentHash: Schema.String,
  existingContentHash: Schema.optional(Schema.String),
  lastImportedContentHash: Schema.optional(Schema.String),
});
export type BotImportFileDiff = typeof BotImportFileDiff.Type;

export const BotImportTaskDiff = Schema.Struct({
  taskKey: Schema.String,
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  action: BotImportEntryAction,
  userModified: Schema.Boolean,
  existingTaskId: Schema.optional(ScheduledTaskId),
});
export type BotImportTaskDiff = typeof BotImportTaskDiff.Type;

export const BotImportIncrementalPreview = Schema.Struct({
  botId: BotId,
  isReimport: Schema.Boolean,
  lastImportedAt: Schema.optional(IsoDateTime),
  lastPlanHash: Schema.optional(Schema.String),
  files: ForwardCompatibleArray(BotImportFileDiff),
  tasks: ForwardCompatibleArray(BotImportTaskDiff),
  hasConflicts: Schema.Boolean,
});
export type BotImportIncrementalPreview = typeof BotImportIncrementalPreview.Type;

export const BotImportPlan = Schema.Struct({
  sourcePath: Schema.String,
  layout: BotImportLayout,
  files: ForwardCompatibleArray(BotImportPlannedFile),
  tasks: ForwardCompatibleArray(BotImportPlannedTask),
  skipped: ForwardCompatibleArray(BotImportSkippedEntry),
  warnings: Schema.Array(Schema.String),
  planHash: Schema.String,
  untrusted: Schema.Literal(true),
  requiresConfirmation: Schema.Literal(true),
  incremental: Schema.optional(BotImportIncrementalPreview),
});
export type BotImportPlan = typeof BotImportPlan.Type;

export const BotImportInspectInput = Schema.Struct({
  path: TrimmedNonEmptyString.check(Schema.isMaxLength(4_096)),
  botId: Schema.optional(BotId),
});
export type BotImportInspectInput = typeof BotImportInspectInput.Type;

export const BotImportApplyInput = Schema.Struct({
  botId: BotId,
  path: TrimmedNonEmptyString.check(Schema.isMaxLength(4_096)),
  confirmed: Schema.Boolean,
  expectedPlanHash: Schema.optional(Schema.String.check(Schema.isMaxLength(128))),
  conflictStrategy: Schema.optional(BotImportConflictStrategy),
  overwritePaths: Schema.optional(
    Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(300))).check(
      Schema.isMaxLength(BOT_IMPORT_MAX_FILES),
    ),
  ),
  overwriteTaskKeys: Schema.optional(
    Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(200))).check(
      Schema.isMaxLength(BOT_IMPORT_MAX_FILES),
    ),
  ),
});
export type BotImportApplyInput = typeof BotImportApplyInput.Type;

export const BotImportApplyResult = Schema.Struct({
  botId: BotId,
  importId: TrimmedNonEmptyString,
  plan: BotImportPlan,
  appliedFiles: Schema.Array(Schema.String),
  preservedFiles: Schema.optional(Schema.Array(Schema.String)),
  unchangedFiles: Schema.optional(Schema.Array(Schema.String)),
  createdTaskIds: Schema.Array(ScheduledTaskId),
  updatedTaskIds: Schema.optional(Schema.Array(ScheduledTaskId)),
  preservedTaskIds: Schema.optional(Schema.Array(ScheduledTaskId)),
  skippedTaskIds: Schema.optional(Schema.Array(ScheduledTaskId)),
});
export type BotImportApplyResult = typeof BotImportApplyResult.Type;

export const BotSkillName = TrimmedNonEmptyString.check(
  Schema.isMaxLength(BOT_SKILL_NAME_MAX_CHARS),
  Schema.makeFilter((value) =>
    /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value)
      ? true
      : "Expected a skill name containing letters, numbers, dot, underscore, or dash.",
  ),
);
export type BotSkillName = typeof BotSkillName.Type;

export const BotSkillSummary = Schema.Struct({
  name: BotSkillName,
  description: Schema.optional(Schema.String.check(Schema.isMaxLength(1_000))),
  path: Schema.String,
  bytes: NonNegativeInt,
  contentHash: Schema.String,
});
export type BotSkillSummary = typeof BotSkillSummary.Type;

export const BotSkillListInput = Schema.Struct({ botId: BotId });
export type BotSkillListInput = typeof BotSkillListInput.Type;

export const BotSkillListResult = Schema.Struct({
  botId: BotId,
  revision: NonNegativeInt,
  manifestHash: Schema.String,
  skills: ForwardCompatibleArray(BotSkillSummary),
});
export type BotSkillListResult = typeof BotSkillListResult.Type;

export const BotSkillReadInput = Schema.Struct({ botId: BotId, name: BotSkillName });
export type BotSkillReadInput = typeof BotSkillReadInput.Type;

export const BotSkillReadResult = Schema.Struct({
  botId: BotId,
  name: BotSkillName,
  content: Schema.String,
  contentHash: Schema.String,
  revision: NonNegativeInt,
});
export type BotSkillReadResult = typeof BotSkillReadResult.Type;

export const BotSkillWriteInput = Schema.Struct({
  botId: BotId,
  name: BotSkillName,
  content: Schema.String.check(Schema.isMaxLength(BOT_SKILL_FILE_MAX_CHARS)),
});
export type BotSkillWriteInput = typeof BotSkillWriteInput.Type;

export const BotSkillWriteResult = Schema.Struct({
  botId: BotId,
  skill: BotSkillSummary,
  revision: NonNegativeInt,
  manifestHash: Schema.String,
});
export type BotSkillWriteResult = typeof BotSkillWriteResult.Type;

export const BotSkillDeleteInput = Schema.Struct({ botId: BotId, name: BotSkillName });
export type BotSkillDeleteInput = typeof BotSkillDeleteInput.Type;

export const BotSkillDeleteResult = Schema.Struct({
  botId: BotId,
  name: BotSkillName,
  revision: NonNegativeInt,
  manifestHash: Schema.String,
});
export type BotSkillDeleteResult = typeof BotSkillDeleteResult.Type;

export const BotToolCapability = Schema.Literals([
  "look_around",
  "memory_upkeep",
  "skills",
  "items",
  "messaging",
  "templates",
  "suggestions",
  "threads",
  "tool_policy",
]);
export type BotToolCapability = typeof BotToolCapability.Type;

export const BotToolPolicyMode = Schema.Literals(["inherit", "override"]);
export type BotToolPolicyMode = typeof BotToolPolicyMode.Type;

const BotToolNameList = Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(100))).check(
  Schema.isMaxLength(200),
);
const BotToolServerList = Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(100))).check(
  Schema.isMaxLength(50),
);
const BotToolCapabilityList = Schema.Array(BotToolCapability).check(Schema.isMaxLength(20));

export const BotToolPolicy = Schema.Struct({
  mode: BotToolPolicyMode,
  readOnly: Schema.optional(Schema.Boolean),
  allowedTools: Schema.optional(BotToolNameList),
  allowedMcpServers: Schema.optional(BotToolServerList),
  allowedCapabilities: Schema.optional(BotToolCapabilityList),
  deniedCapabilities: Schema.optional(BotToolCapabilityList),
});
export type BotToolPolicy = typeof BotToolPolicy.Type;

export const BOT_DEFAULT_TOOL_POLICY = {
  mode: "inherit",
  readOnly: false,
} as const satisfies BotToolPolicy;

export const EffectiveBotToolPolicy = Schema.Struct({
  mode: BotToolPolicyMode,
  readOnly: Schema.Boolean,
  allowedTools: Schema.optional(BotToolNameList),
  allowedMcpServers: Schema.optional(BotToolServerList),
  allowedCapabilities: Schema.Array(BotToolCapability),
  deniedCapabilities: Schema.Array(BotToolCapability),
});
export type EffectiveBotToolPolicy = typeof EffectiveBotToolPolicy.Type;

export const BotToolPolicyEnforcement = Schema.Struct({
  enforced: Schema.Array(Schema.String),
  sandboxDependent: Schema.Array(Schema.String),
});
export type BotToolPolicyEnforcement = typeof BotToolPolicyEnforcement.Type;

export const BotToolPolicyGetInput = Schema.Struct({ botId: BotId });
export type BotToolPolicyGetInput = typeof BotToolPolicyGetInput.Type;

export const BotToolPolicySetInput = Schema.Struct({
  botId: BotId,
  policy: BotToolPolicy,
});
export type BotToolPolicySetInput = typeof BotToolPolicySetInput.Type;

export const BotToolPolicyResult = Schema.Struct({
  botId: BotId,
  policy: BotToolPolicy,
  effective: EffectiveBotToolPolicy,
  enforcement: BotToolPolicyEnforcement,
});
export type BotToolPolicyResult = typeof BotToolPolicyResult.Type;

export const BotCreateSkillInput = Schema.Struct({
  name: BotSkillName,
  content: Schema.String.check(Schema.isMaxLength(BOT_SKILL_FILE_MAX_CHARS)),
});
export type BotCreateSkillInput = typeof BotCreateSkillInput.Type;

export const BotCreateScheduleInput = Schema.Struct({
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(160)),
  prompt: TrimmedNonEmptyString.check(Schema.isMaxLength(20_000)),
  schedule: BotTemplateTaskSchedule,
});
export type BotCreateScheduleInput = typeof BotCreateScheduleInput.Type;

export const BotCreateInput = Schema.Struct({
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(100)),
  purpose: TrimmedNonEmptyString.check(Schema.isMaxLength(4_000)),
  id: Schema.optional(BotId),
  clientRequestId: Schema.optional(BotClientRequestId),
  slug: Schema.optional(BotSlug),
  avatar: Schema.optional(BotAvatar),
  homeProjectId: Schema.optional(ProjectId),
  managedProjectIds: Schema.optional(Schema.NullOr(Schema.Array(ProjectId))),
  allProjects: Schema.optional(Schema.NullOr(Schema.Boolean)),
  modelSelection: Schema.optional(ModelSelection),
  runtimeMode: Schema.optional(RuntimeMode),
  interactionMode: Schema.optional(ProviderInteractionMode),
  workspaceStrategy: Schema.optional(OrchestrationV2ThreadLaunchWorkspaceStrategy),
  soul: Schema.optional(Schema.String.check(Schema.isMaxLength(BOT_SOUL_MAX_CHARS))),
  memory: Schema.optional(Schema.String.check(Schema.isMaxLength(BOT_MEMORY_MAX_CHARS))),
  skills: Schema.optional(Schema.Array(BotCreateSkillInput).check(Schema.isMaxLength(20))),
  schedules: Schema.optional(Schema.Array(BotCreateScheduleInput).check(Schema.isMaxLength(10))),
  toolPolicy: Schema.optional(BotToolPolicy),
});
export type BotCreateInput = typeof BotCreateInput.Type;

export const BotCreateServiceInput = Schema.Struct({
  ...BotCreateInput.fields,
  homeProjectId: ProjectId,
  modelSelection: ModelSelection,
  runtimeMode: RuntimeMode,
  interactionMode: ProviderInteractionMode,
  createdBy: Schema.optional(OrchestrationV2Actor),
  creationSource: Schema.optional(OrchestrationV2CreationSource),
});
export type BotCreateServiceInput = typeof BotCreateServiceInput.Type;

export const BotCreateResult = Schema.Struct({
  bot: Bot,
  soul: BotHomeFile,
  memory: BotHomeFile,
  skills: Schema.Array(BotSkillSummary),
  createdTaskIds: Schema.Array(ScheduledTaskId),
  toolPolicy: BotToolPolicyResult,
});
export type BotCreateResult = typeof BotCreateResult.Type;

export const BotGroupSettings = Schema.Struct({
  mentionOnly: Schema.Boolean.annotate({
    description: "Only trigger members explicitly mentioned in a room message.",
  }),
  quietByDefault: Schema.Boolean.annotate({
    description:
      "Keep group member worker threads quiet in the thread list and notifications unless they need attention.",
  }),
  followUpPolicy: Schema.optional(BotFollowUpPolicy),
});
export type BotGroupSettings = typeof BotGroupSettings.Type;

export const BotGroupSettingsInput = Schema.Struct({
  mentionOnly: Schema.optional(Schema.Boolean),
  quietByDefault: Schema.optional(Schema.Boolean),
  followUpPolicy: Schema.optional(Schema.NullOr(BotFollowUpPolicy)),
});
export type BotGroupSettingsInput = typeof BotGroupSettingsInput.Type;

export const BotGroupRoomSettings = Schema.Struct({
  followUpPolicy: Schema.optional(BotFollowUpPolicy),
});
export type BotGroupRoomSettings = typeof BotGroupRoomSettings.Type;

export const BotGroupRoomSettingsInput = Schema.Struct({
  followUpPolicy: Schema.optional(Schema.NullOr(BotFollowUpPolicy)),
});
export type BotGroupRoomSettingsInput = typeof BotGroupRoomSettingsInput.Type;

const BotGroupName = TrimmedNonEmptyString.check(Schema.isMaxLength(BOT_GROUP_NAME_MAX_CHARS));
const BotGroupMemberBotIds = Schema.Array(BotId).check(Schema.isMaxLength(BOT_GROUP_MAX_MEMBERS));

export const BotGroup = Schema.Struct({
  id: BotGroupId,
  name: BotGroupName,
  avatar: Schema.optional(BotAvatar),
  mainRoomId: Schema.optional(BotGroupRoomId),
  homeProjectId: ProjectId,
  memberBotIds: BotGroupMemberBotIds,
  settings: BotGroupSettings,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type BotGroup = typeof BotGroup.Type;

export const BotGroupMember = Schema.Struct({
  botId: BotId,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(100)),
  slug: Schema.optional(BotSlug),
  avatar: Schema.optional(BotAvatar),
  addedAt: IsoDateTime,
});
export type BotGroupMember = typeof BotGroupMember.Type;

export const BotGroupRoom = Schema.Struct({
  id: BotGroupRoomId,
  groupId: BotGroupId,
  name: BotGroupName,
  settings: BotGroupRoomSettings,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type BotGroupRoom = typeof BotGroupRoom.Type;

export const BotGroupListInput = Schema.Struct({});
export type BotGroupListInput = typeof BotGroupListInput.Type;

export const BotGroupListResult = Schema.Struct({
  groups: ForwardCompatibleArray(BotGroup),
});
export type BotGroupListResult = typeof BotGroupListResult.Type;

export const BotGroupGetInput = Schema.Struct({ groupId: BotGroupId });
export type BotGroupGetInput = typeof BotGroupGetInput.Type;

export const BotGroupGetResult = Schema.Struct({
  group: BotGroup,
  members: ForwardCompatibleArray(BotGroupMember),
  rooms: ForwardCompatibleArray(BotGroupRoom),
});
export type BotGroupGetResult = typeof BotGroupGetResult.Type;

export const BotGroupUpsertInput = Schema.Struct({
  id: Schema.optional(BotGroupId),
  clientRequestId: Schema.optional(BotClientRequestId),
  name: BotGroupName,
  avatar: Schema.optional(Schema.NullOr(BotAvatar)),
  mainRoomId: Schema.optional(Schema.NullOr(BotGroupRoomId)),
  homeProjectId: ProjectId,
  memberBotIds: Schema.optional(BotGroupMemberBotIds),
  settings: Schema.optional(BotGroupSettingsInput),
});
export type BotGroupUpsertInput = typeof BotGroupUpsertInput.Type;

export const BotGroupCreateInput = BotGroupUpsertInput;
export type BotGroupCreateInput = typeof BotGroupCreateInput.Type;

export const BotGroupUpdateInput = Schema.Struct({
  ...BotGroupUpsertInput.fields,
  id: BotGroupId,
});
export type BotGroupUpdateInput = typeof BotGroupUpdateInput.Type;

export const BotGroupMutationResult = Schema.Struct({ group: BotGroup });
export type BotGroupMutationResult = typeof BotGroupMutationResult.Type;

export const BotGroupDeleteInput = Schema.Struct({ groupId: BotGroupId });
export type BotGroupDeleteInput = typeof BotGroupDeleteInput.Type;

export const BotGroupDeleteResult = Schema.Struct({ groupId: BotGroupId });
export type BotGroupDeleteResult = typeof BotGroupDeleteResult.Type;

export const BotGroupMemberAddInput = Schema.Struct({
  groupId: BotGroupId,
  botId: BotId,
  clientRequestId: Schema.optional(BotClientRequestId),
});
export type BotGroupMemberAddInput = typeof BotGroupMemberAddInput.Type;

export const BotGroupMemberRemoveInput = Schema.Struct({
  groupId: BotGroupId,
  botId: BotId,
});
export type BotGroupMemberRemoveInput = typeof BotGroupMemberRemoveInput.Type;

export const BotGroupMemberMutationResult = Schema.Struct({ group: BotGroup });
export type BotGroupMemberMutationResult = typeof BotGroupMemberMutationResult.Type;

export const BotGroupRoomUpsertInput = Schema.Struct({
  id: Schema.optional(BotGroupRoomId),
  groupId: BotGroupId,
  name: Schema.optional(BotGroupName),
  settings: Schema.optional(BotGroupRoomSettingsInput),
  clientRequestId: Schema.optional(BotClientRequestId),
});
export type BotGroupRoomUpsertInput = typeof BotGroupRoomUpsertInput.Type;

export const BotGroupRoomMutationResult = Schema.Struct({ room: BotGroupRoom });
export type BotGroupRoomMutationResult = typeof BotGroupRoomMutationResult.Type;

export const BotGroupRoomDeleteInput = Schema.Struct({ roomId: BotGroupRoomId });
export type BotGroupRoomDeleteInput = typeof BotGroupRoomDeleteInput.Type;

export const BotGroupRoomDeleteResult = Schema.Struct({ roomId: BotGroupRoomId });
export type BotGroupRoomDeleteResult = typeof BotGroupRoomDeleteResult.Type;

export const BotGroupRoomListInput = Schema.Struct({
  groupId: Schema.optional(BotGroupId),
});
export type BotGroupRoomListInput = typeof BotGroupRoomListInput.Type;

export const BotGroupMemberExecutionStatus = Schema.Literals([
  "idle",
  "queued",
  "running",
  "needs_you",
  "waiting",
]);
export type BotGroupMemberExecutionStatus = typeof BotGroupMemberExecutionStatus.Type;

export const BotGroupMemberExecutionState = Schema.Struct({
  botId: BotId,
  status: BotGroupMemberExecutionStatus,
  runId: Schema.optional(BotRunId),
  threadId: Schema.optional(ThreadId),
  updatedAt: Schema.optional(IsoDateTime),
});
export type BotGroupMemberExecutionState = typeof BotGroupMemberExecutionState.Type;

export const BotGroupItemAssignee = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("user") }),
  Schema.Struct({ kind: Schema.Literal("bot"), botId: BotId }),
]);
export type BotGroupItemAssignee = typeof BotGroupItemAssignee.Type;

export function botGroupItemAssigneeEquals(
  left: BotGroupItemAssignee,
  right: BotGroupItemAssignee,
): boolean {
  if (left.kind !== right.kind) return false;
  return left.kind === "user" || left.botId === (right as { readonly botId: BotId }).botId;
}

export const BotGroupItem = Schema.Struct({
  id: BotGroupItemId,
  groupId: BotGroupId,
  roomId: Schema.optional(BotGroupRoomId),
  title: BotItemTitle,
  body: BotItemBody,
  status: BotItemStatus,
  waitingReason: Schema.optional(BotItemWaitingReason),
  suggestedReplies: BotItemSuggestedReplies,
  assignee: BotGroupItemAssignee,
  sourceThreadId: Schema.optional(ThreadId),
  ...BotItemRequestMetadataFields,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  closedAt: Schema.optional(IsoDateTime),
}).check(Schema.makeFilter((item) => botItemValidationMessage(item) ?? true));
export type BotGroupItem = typeof BotGroupItem.Type;

export const BotGroupItemHandoff = Schema.Struct({
  id: BotGroupItemHandoffId,
  itemId: BotGroupItemId,
  groupId: BotGroupId,
  from: BotGroupItemAssignee,
  to: BotGroupItemAssignee,
  note: Schema.optional(BotHandoffNote),
  createdAt: IsoDateTime,
});
export type BotGroupItemHandoff = typeof BotGroupItemHandoff.Type;

export const BotGroupItemListInput = Schema.Struct({
  groupId: Schema.optional(BotGroupId),
  roomId: Schema.optional(BotGroupRoomId),
});
export type BotGroupItemListInput = typeof BotGroupItemListInput.Type;

export const BotGroupItemListResult = Schema.Struct({
  items: ForwardCompatibleArray(BotGroupItem),
  handoffs: ForwardCompatibleArray(BotGroupItemHandoff),
});
export type BotGroupItemListResult = typeof BotGroupItemListResult.Type;

export const BotGroupItemUpsertInput = Schema.Struct({
  groupId: BotGroupId,
  roomId: Schema.optional(BotGroupRoomId),
  id: Schema.optional(BotGroupItemId),
  title: BotItemTitle,
  body: Schema.optional(BotItemBody),
  status: BotItemStatus,
  waitingReason: Schema.optional(BotItemWaitingReason),
  suggestedReplies: Schema.optional(BotItemSuggestedReplies),
  assignee: Schema.optional(BotGroupItemAssignee),
  sourceThreadId: Schema.optional(ThreadId),
  runtimeRequestId: Schema.optional(RuntimeRequestId),
  runtimeRequestThreadId: Schema.optional(ThreadId),
  clientRequestId: Schema.optional(BotClientRequestId),
}).check(Schema.makeFilter((input) => botItemValidationMessage(input) ?? true));
export type BotGroupItemUpsertInput = typeof BotGroupItemUpsertInput.Type;

export const BotGroupItemUpsertResult = Schema.Struct({ item: BotGroupItem });
export type BotGroupItemUpsertResult = typeof BotGroupItemUpsertResult.Type;

export const BotGroupItemDeleteInput = Schema.Struct({ itemId: BotGroupItemId });
export type BotGroupItemDeleteInput = typeof BotGroupItemDeleteInput.Type;

export const BotGroupItemDeleteResult = Schema.Struct({ itemId: BotGroupItemId });
export type BotGroupItemDeleteResult = typeof BotGroupItemDeleteResult.Type;

export const BotGroupItemHandoffInput = Schema.Struct({
  itemId: BotGroupItemId,
  to: BotGroupItemAssignee,
  note: Schema.optional(BotHandoffNote),
  clientRequestId: Schema.optional(BotClientRequestId),
});
export type BotGroupItemHandoffInput = typeof BotGroupItemHandoffInput.Type;

export const BotGroupItemHandoffResult = Schema.Struct({
  item: BotGroupItem,
  handoff: BotGroupItemHandoff,
});
export type BotGroupItemHandoffResult = typeof BotGroupItemHandoffResult.Type;

export const BotGroupMessageSenderKind = Schema.Literals(["user", "bot"]);
export type BotGroupMessageSenderKind = typeof BotGroupMessageSenderKind.Type;

export const BotGroupMessageSourceKind = Schema.Literals([
  "user",
  "mention",
  "reply",
  "automation",
  "handoff",
]);
export type BotGroupMessageSourceKind = typeof BotGroupMessageSourceKind.Type;

export const BotGroupDelivery = Schema.Struct({
  botId: BotId,
  threadId: Schema.optional(ThreadId),
  botRunId: Schema.optional(BotRunId),
  runId: Schema.optional(Schema.NullOr(RunId)),
  status: BotRunStatus,
  delivery: Schema.optional(Schema.Literals(["started", "queued", "steered", "restarted"])),
  error: Schema.optional(Schema.String),
});
export type BotGroupDelivery = typeof BotGroupDelivery.Type;

export const BotGroupMessage = Schema.Struct({
  id: BotGroupMessageId,
  groupId: BotGroupId,
  roomId: BotGroupRoomId,
  senderKind: BotGroupMessageSenderKind,
  senderBotId: Schema.optional(BotId),
  text: Schema.String.check(Schema.isMaxLength(BOT_GROUP_MESSAGE_MAX_CHARS)),
  mentionBotIds: Schema.Array(BotId),
  targetBotIds: Schema.Array(BotId),
  clientRequestId: Schema.optional(BotClientRequestId),
  replyToMessageId: Schema.optional(BotGroupMessageId),
  rootMessageId: Schema.optional(BotGroupMessageId),
  chainDepth: NonNegativeInt,
  sourceThreadId: Schema.optional(ThreadId),
  sourceRunId: Schema.optional(RunId),
  sourceKind: Schema.optional(BotGroupMessageSourceKind),
  sourceBotRunId: Schema.optional(BotRunId),
  sourceTaskId: Schema.optional(ScheduledTaskId),
  status: Schema.optional(BotRunStatus),
  error: Schema.optional(Schema.String),
  deliveries: Schema.optional(ForwardCompatibleArray(BotGroupDelivery)),
  createdAt: IsoDateTime,
});
export type BotGroupMessage = typeof BotGroupMessage.Type;

export const BotGroupMessageSendInput = Schema.Struct({
  roomId: BotGroupRoomId,
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(BOT_GROUP_MESSAGE_MAX_CHARS)),
  mentionBotIds: Schema.optional(
    Schema.Array(BotId).check(Schema.isMaxLength(BOT_GROUP_MAX_MEMBERS)),
  ),
  clientRequestId: Schema.optional(BotClientRequestId),
});
export type BotGroupMessageSendInput = typeof BotGroupMessageSendInput.Type;

export const BotGroupMessageSendResult = Schema.Struct({
  message: BotGroupMessage,
  deliveries: ForwardCompatibleArray(BotGroupDelivery),
});
export type BotGroupMessageSendResult = typeof BotGroupMessageSendResult.Type;

export const BotGroupItemReplyInput = Schema.Struct({
  itemId: BotGroupItemId,
  text: Schema.optional(BotItemReplyText),
  decision: Schema.optional(ProviderApprovalDecision),
  answers: Schema.optional(ProviderUserInputAnswers),
  resume: Schema.optional(Schema.Boolean),
  clientRequestId: Schema.optional(BotClientRequestId),
}).check(Schema.makeFilter((input) => botItemReplyValidationMessage(input) ?? true));
export type BotGroupItemReplyInput = typeof BotGroupItemReplyInput.Type;

export const BotGroupItemReplyResult = Schema.Struct({
  item: BotGroupItem,
  handoff: Schema.optional(BotGroupItemHandoff),
  message: Schema.optional(BotGroupMessageSendResult),
  resolvedRuntimeRequestId: Schema.optional(RuntimeRequestId),
});
export type BotGroupItemReplyResult = typeof BotGroupItemReplyResult.Type;

export const BotGroupMessageListInput = Schema.Struct({
  roomId: BotGroupRoomId,
  limit: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 200 }))),
});
export type BotGroupMessageListInput = typeof BotGroupMessageListInput.Type;

export const BotGroupMessageListResult = Schema.Struct({
  messages: ForwardCompatibleArray(BotGroupMessage),
});
export type BotGroupMessageListResult = typeof BotGroupMessageListResult.Type;

export const BotGroupMentionInput = Schema.Struct({
  roomId: Schema.optional(BotGroupRoomId),
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(BOT_GROUP_MESSAGE_MAX_CHARS)),
  mentionBotIds: Schema.Array(BotId).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(BOT_GROUP_MAX_MENTION_TARGETS),
  ),
  clientRequestId: Schema.optional(BotClientRequestId),
});
export type BotGroupMentionInput = typeof BotGroupMentionInput.Type;

export const BotGroupMentionServiceInput = Schema.Struct({
  ...BotGroupMentionInput.fields,
  callerThreadId: ThreadId,
  createdBy: Schema.optional(OrchestrationV2Actor),
  creationSource: Schema.optional(OrchestrationV2CreationSource),
});
export type BotGroupMentionServiceInput = typeof BotGroupMentionServiceInput.Type;

export const BotGroupMentionResult = BotGroupMessageSendResult;
export type BotGroupMentionResult = typeof BotGroupMentionResult.Type;

export const BotGroupRoomView = Schema.Struct({
  room: BotGroupRoom,
  memberStates: ForwardCompatibleArray(BotGroupMemberExecutionState),
  items: ForwardCompatibleArray(BotGroupItem),
  handoffs: ForwardCompatibleArray(BotGroupItemHandoff),
  automations: ForwardCompatibleArray(ScheduledTask),
});
export type BotGroupRoomView = typeof BotGroupRoomView.Type;

export const BotGroupRoomListResult = Schema.Struct({
  rooms: ForwardCompatibleArray(BotGroupRoomView),
});
export type BotGroupRoomListResult = typeof BotGroupRoomListResult.Type;

export const BotGroupUpsertServiceInput = Schema.Struct({
  ...BotGroupUpsertInput.fields,
  commandId: Schema.optional(CommandId),
  createdBy: Schema.optional(OrchestrationV2Actor),
  creationSource: Schema.optional(OrchestrationV2CreationSource),
});
export type BotGroupUpsertServiceInput = typeof BotGroupUpsertServiceInput.Type;

export const BotGroupItemUpsertServiceInput = Schema.Struct({
  ...BotGroupItemUpsertInput.fields,
  commandId: Schema.optional(CommandId),
  createdBy: Schema.optional(OrchestrationV2Actor),
  creationSource: Schema.optional(OrchestrationV2CreationSource),
});
export type BotGroupItemUpsertServiceInput = typeof BotGroupItemUpsertServiceInput.Type;
