import * as Schema from "effect/Schema";

import {
  BotId,
  CommandId,
  ForwardCompatibleArray,
  IsoDateTime,
  MessageId,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  RunId,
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

export const Bot = Schema.Struct({
  id: BotId,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(100)),
  purpose: Schema.String.check(Schema.isMaxLength(4_000)),
  homeProjectId: ProjectId,
  modelSelection: ModelSelection,
  runtimeMode: RuntimeMode,
  interactionMode: ProviderInteractionMode,
  workspaceStrategy: OrchestrationV2ThreadLaunchWorkspaceStrategy,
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

export const BotMemoryAppendInput = Schema.Struct({
  text: TrimmedNonEmptyString.check(Schema.isMaxCodePoints(BOT_MEMORY_APPEND_MAX_CHARS)),
});
export type BotMemoryAppendInput = typeof BotMemoryAppendInput.Type;

export const BotMemoryAppendResult = Schema.Struct({
  botId: BotId,
  memory: BotHomeFile,
});
export type BotMemoryAppendResult = typeof BotMemoryAppendResult.Type;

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
