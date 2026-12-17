import {
  BOT_CONTEXT_MEMORY_MAX_CHARS,
  BOT_HANDOFF_NOTE_MAX_CHARS,
  BOT_CONTEXT_SOUL_MAX_CHARS,
  BOT_MEMORY_MAX_CHARS,
  BOT_SKILL_FILE_MAX_BYTES,
  BOT_SKILL_FILE_MAX_CHARS,
  BOT_SKILL_MAX_SKILLS,
  BOT_SOUL_MAX_CHARS,
  BotError,
  BotHandoffId,
  BotGroupId,
  BotGroupMessageId,
  BotGroupRoomId,
  BotItemId,
  BotRunId,
  BotSettings,
  BotSkillSummary,
  BotSuggestionEvidence,
  BotToolPolicy,
  ModelSelection,
  OrchestrationV2ThreadLaunchWorkspaceStrategy,
  botItemValidationMessage,
  botModelSelectionEquals,
  isBotError,
  type Bot,
  type BotContextSnapshot,
  type BotDeleteInput,
  type BotDeleteResult,
  type BotGetResult,
  type BotHandoff,
  type BotHomeFile,
  type BotHomeFileKind,
  type BotHomeFileReadInput,
  type BotHomeFileRevision,
  type BotHomeFileRevisionsInput,
  type BotHomeFileRevisionsResult,
  type BotHomeFileSource,
  type BotHomeFileWriteInput,
  type BotId,
  type BotImportLayout,
  type BotItem,
  type BotItemAssignee,
  type BotItemDeleteInput,
  type BotItemDeleteResult,
  type BotItemHandoffInput,
  type BotItemHandoffResult,
  type BotItemListInput,
  type BotItemListResult,
  BotItemReplyResult,
  type BotItemStatus,
  type BotItemUpsertResult,
  type BotItemUpsertServiceInput,
  type BotListResult,
  type BotMutationResult,
  type BotRun,
  type BotRunAutomationKind,
  type BotRunListInput,
  type BotRunListResult,
  type BotRunSourceKind,
  type BotRunStatus,
  type BotSendResult,
  type BotSkillDeleteResult,
  type BotSkillListResult,
  type BotSkillReadResult,
  type BotSkillWriteResult,
  type BotSuggestion,
  type BotSuggestionActionKind,
  type BotSuggestionId,
  type BotSuggestionListInput,
  type BotSuggestionListResult,
  type BotSuggestionSource,
  type BotSuggestionStatus,
  type BotThreadAssociation,
  type BotThreadKind,
  type BotUpsertServiceInput,
  type CommandId,
  type MessageId,
  type RuntimeRequestId,
  type ScheduledTaskId,
  type ThreadId,
} from "@t3tools/contracts";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import { botSkillRelativePath, isValidBotSkillName, parseBotSkillFile } from "./skills.ts";

interface BotRow {
  readonly bot_id: string;
  readonly name: string;
  readonly purpose: string;
  readonly home_project_id: string;
  readonly model_selection_json: string;
  readonly runtime_mode: string;
  readonly interaction_mode: string;
  readonly workspace_strategy_json: string;
  readonly settings_json: string;
  readonly follow_up_policy: string | null;
  readonly home_thread_id: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

interface BotHomeRevisionRow {
  readonly bot_id: string;
  readonly kind: string;
  readonly revision: number;
  readonly content: string;
  readonly content_hash: string;
  readonly created_at: string;
  readonly source: string;
  readonly thread_id: string | null;
}

interface BotThreadRow {
  readonly thread_id: string;
  readonly bot_id: string;
  readonly kind: string;
  readonly context_hash: string | null;
  readonly source_thread_id: string | null;
  readonly group_id: string | null;
  readonly room_id: string | null;
  readonly quiet?: number | null;
  readonly updated_at: string;
}

interface BotItemRow {
  readonly runtime_request_id?: string | null;
  readonly runtime_request_thread_id?: string | null;
  readonly item_id: string;
  readonly bot_id: string;
  readonly title: string;
  readonly body: string;
  readonly status: string;
  readonly waiting_reason: string | null;
  readonly suggested_replies_json: string;
  readonly assignee: string;
  readonly source_thread_id: string | null;
  readonly created_at: string;
  readonly updated_at: string;
  readonly closed_at: string | null;
}

interface BotHandoffRow {
  readonly handoff_id: string;
  readonly item_id: string;
  readonly bot_id: string;
  readonly from_assignee: string;
  readonly to_assignee: string;
  readonly note: string | null;
  readonly created_at: string;
}

interface BotRunRow {
  readonly run_id: string;
  readonly bot_id: string;
  readonly item_id: string | null;
  readonly source_kind: string;
  readonly source_task_id: string | null;
  readonly source_message_id: string | null;
  readonly source_thread_id: string | null;
  readonly group_id: string | null;
  readonly room_id: string | null;
  readonly group_message_id: string | null;
  readonly command_id: string;
  readonly thread_id: string | null;
  readonly model_selection_json: string;
  readonly context_hash: string | null;
  readonly automation_kind: string | null;
  readonly status: string;
  readonly started_at: string;
  readonly finished_at: string | null;
  readonly error: string | null;
}

interface BotAutomationRow {
  readonly bot_id: string;
  readonly kind: string;
  readonly config_json: string;
  readonly last_run_at: string | null;
  readonly last_attempt_at: string | null;
  readonly last_status: string | null;
  readonly last_reason: string | null;
  readonly last_run_id: string | null;
  readonly last_suggestion_count: number | null;
  readonly last_applied_revision: number | null;
  readonly last_applied_at: string | null;
  readonly updated_at: string;
}

export type BotAutomationKind = BotRunAutomationKind;

export interface BotAutomationState {
  readonly botId: BotId;
  readonly kind: BotAutomationKind;
  readonly configJson: string;
  readonly lastRunAt: string | null;
  readonly lastAttemptAt: string | null;
  readonly lastStatus: string | null;
  readonly lastReason: string | null;
  readonly lastRunId: string | null;
  readonly lastSuggestionCount: number | null;
  readonly lastAppliedRevision: number | null;
  readonly lastAppliedAt: string | null;
  readonly updatedAt: string;
}

interface BotSuggestionRow {
  readonly suggestion_id: string;
  readonly bot_id: string;
  readonly title: string;
  readonly summary: string;
  readonly evidence_json: string;
  readonly suggested_action: string;
  readonly suggested_action_kind: string | null;
  readonly status: string;
  readonly source: string | null;
  readonly run_id: string | null;
  readonly created_at: string;
  readonly updated_at: string;
  readonly dismissed_at: string | null;
  readonly converted_at: string | null;
  readonly converted_item_id: string | null;
  readonly converted_thread_id: string | null;
}

interface BotSkillRevisionRow {
  readonly bot_id: string;
  readonly revision: number;
  readonly manifest_json: string;
  readonly content_hash: string;
  readonly created_at: string;
}

interface BotToolPolicyRow {
  readonly bot_id: string;
  readonly policy_json: string;
  readonly updated_at: string;
}

export interface BotRunRecordInput {
  readonly botId: BotId;
  readonly itemId?: BotItemId;
  readonly sourceKind: BotRunSourceKind;
  readonly sourceTaskId?: ScheduledTaskId;
  readonly sourceMessageId?: MessageId;
  readonly sourceThreadId?: ThreadId;
  readonly groupId?: BotGroupId;
  readonly roomId?: BotGroupRoomId;
  readonly groupMessageId?: BotGroupMessageId;
  readonly commandId: CommandId;
  readonly threadId?: ThreadId;
  readonly modelSelection: ModelSelection;
  readonly contextHash?: string | null;
  readonly automationKind?: BotRunAutomationKind;
  readonly status: BotRunStatus;
  readonly startedAt: string;
  readonly finishedAt?: string;
  readonly error?: string;
}

export interface BotRunFinishInput {
  readonly botId: BotId;
  readonly commandId: CommandId;
  readonly status: BotRunStatus;
  readonly finishedAt: string;
  readonly error?: string | null;
}

export interface BotDefaultsUpdateInput {
  readonly botId: BotId;
  readonly modelSelection?: ModelSelection;
  readonly runtimeMode?: Bot["runtimeMode"];
  readonly interactionMode?: Bot["interactionMode"];
}

const botNotFound = (botId?: BotId) =>
  new BotError({ reason: "not_found", ...(botId === undefined ? {} : { botId }) });

const storageError = (cause: unknown, botId?: BotId) =>
  new BotError({
    reason: "storage",
    ...(botId === undefined ? {} : { botId }),
    cause,
  });

const mapBotError = (botId?: BotId) => (cause: unknown) =>
  isBotError(cause) ? cause : storageError(cause, botId);

const decodeModelSelectionJson = Schema.decodeUnknownEffect(Schema.fromJsonString(ModelSelection));
const decodeWorkspaceStrategyJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(OrchestrationV2ThreadLaunchWorkspaceStrategy),
);
const decodeSettingsJson = Schema.decodeUnknownEffect(Schema.fromJsonString(BotSettings));
const decodeEvidenceJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Array(BotSuggestionEvidence)),
);
const decodeToolPolicyJson = Schema.decodeUnknownEffect(Schema.fromJsonString(BotToolPolicy));
const decodeSuggestedRepliesJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Array(Schema.String)),
);
const encodeModelSelectionJson = Schema.encodeEffect(Schema.fromJsonString(ModelSelection));
const encodeWorkspaceStrategyJson = Schema.encodeEffect(
  Schema.fromJsonString(OrchestrationV2ThreadLaunchWorkspaceStrategy),
);
const encodeSettingsJson = Schema.encodeEffect(Schema.fromJsonString(BotSettings));
const encodeEvidenceJson = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Array(BotSuggestionEvidence)),
);
const encodeSkillsJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(BotSkillSummary)));
const encodeToolPolicyJson = Schema.encodeEffect(Schema.fromJsonString(BotToolPolicy));
const encodeSuggestedRepliesJson = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Array(Schema.String)),
);
const encodeItemReplyResultJson = Schema.encodeEffect(Schema.fromJsonString(BotItemReplyResult));
const decodeItemReplyResultJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(BotItemReplyResult),
);

const toRevision = (row: BotHomeRevisionRow): BotHomeFileRevision => ({
  botId: row.bot_id as BotId,
  kind: row.kind as BotHomeFileKind,
  revision: row.revision as BotHomeFileRevision["revision"],
  content: row.content,
  contentHash: row.content_hash,
  createdAt: row.created_at,
  source: row.source as BotHomeFileRevision["source"],
  ...(row.thread_id === null ? {} : { threadId: row.thread_id as ThreadId }),
});

const toAssociation = (row: BotThreadRow): BotThreadAssociation => ({
  botId: row.bot_id as BotId,
  threadId: row.thread_id as ThreadId,
  kind: row.kind as BotThreadKind,
  contextHash: row.context_hash,
  sourceThreadId: row.source_thread_id as ThreadId | null,
  ...(row.group_id === null ? {} : { groupId: row.group_id as BotGroupId }),
  ...(row.room_id === null ? {} : { roomId: row.room_id as BotGroupRoomId }),
  ...(row.quiet === undefined || row.quiet === null ? {} : { quiet: row.quiet === 1 }),
  updatedAt: row.updated_at,
});

const toHandoff = (row: BotHandoffRow): BotHandoff => ({
  id: row.handoff_id as BotHandoffId,
  itemId: row.item_id as BotItemId,
  botId: row.bot_id as BotId,
  from: row.from_assignee as BotItemAssignee,
  to: row.to_assignee as BotItemAssignee,
  ...(row.note === null ? {} : { note: row.note }),
  createdAt: row.created_at,
});

const decodeRunRow = Effect.fnUntraced(
  function* (row: BotRunRow) {
    const modelSelection = yield* decodeModelSelectionJson(row.model_selection_json);
    return {
      id: row.run_id as BotRunId,
      botId: row.bot_id as BotId,
      ...(row.item_id === null ? {} : { itemId: row.item_id as BotItemId }),
      sourceKind: row.source_kind as BotRunSourceKind,
      ...(row.source_task_id === null
        ? {}
        : { sourceTaskId: row.source_task_id as ScheduledTaskId }),
      ...(row.source_message_id === null
        ? {}
        : { sourceMessageId: row.source_message_id as MessageId }),
      ...(row.source_thread_id === null
        ? {}
        : { sourceThreadId: row.source_thread_id as ThreadId }),
      ...(row.group_id === null ? {} : { groupId: row.group_id as BotGroupId }),
      ...(row.room_id === null ? {} : { roomId: row.room_id as BotGroupRoomId }),
      ...(row.group_message_id === null
        ? {}
        : { groupMessageId: row.group_message_id as BotGroupMessageId }),
      commandId: row.command_id as CommandId,
      ...(row.thread_id === null ? {} : { threadId: row.thread_id as ThreadId }),
      modelSelection,
      contextHash: row.context_hash,
      ...(row.automation_kind === null
        ? {}
        : { automationKind: row.automation_kind as BotRunAutomationKind }),
      status: row.status as BotRunStatus,
      startedAt: row.started_at,
      ...(row.finished_at === null ? {} : { finishedAt: row.finished_at }),
      ...(row.error === null ? {} : { error: row.error }),
    } satisfies BotRun;
  },
  (effect) => effect.pipe(Effect.mapError(mapBotError())),
);

const toSuggestion = Effect.fnUntraced(function* (row: BotSuggestionRow) {
  const evidence = yield* decodeEvidenceJson(row.evidence_json);
  return {
    id: row.suggestion_id as BotSuggestionId,
    botId: row.bot_id as BotId,
    title: row.title,
    summary: row.summary,
    evidence,
    suggestedAction: row.suggested_action,
    ...(row.suggested_action_kind === null
      ? {}
      : { suggestedActionKind: row.suggested_action_kind as BotSuggestionActionKind }),
    status: row.status as BotSuggestionStatus,
    ...(row.source === null ? {} : { source: row.source as BotSuggestionSource }),
    ...(row.run_id === null ? {} : { runId: row.run_id as BotRunId }),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.dismissed_at === null ? {} : { dismissedAt: row.dismissed_at }),
    ...(row.converted_at === null ? {} : { convertedAt: row.converted_at }),
    ...(row.converted_item_id === null
      ? {}
      : { convertedItemId: row.converted_item_id as BotItemId }),
    ...(row.converted_thread_id === null
      ? {}
      : { convertedThreadId: row.converted_thread_id as ThreadId }),
  } satisfies BotSuggestion;
});

const toAutomationState = (row: BotAutomationRow): BotAutomationState => ({
  botId: row.bot_id as BotId,
  kind: row.kind as BotAutomationKind,
  configJson: row.config_json,
  lastRunAt: row.last_run_at,
  lastAttemptAt: row.last_attempt_at,
  lastStatus: row.last_status,
  lastReason: row.last_reason,
  lastRunId: row.last_run_id,
  lastSuggestionCount: row.last_suggestion_count,
  lastAppliedRevision: row.last_applied_revision,
  lastAppliedAt: row.last_applied_at,
  updatedAt: row.updated_at,
});

const iso = (value: DateTime.DateTime) => DateTime.formatIso(DateTime.toUtc(value));

const truncateContextText = (content: string, max: number) => {
  const chars = Array.from(content);
  if (chars.length <= max) return { content, truncated: false };
  return {
    content: `${chars.slice(0, max).join("")}\n[… truncated]`,
    truncated: true,
  };
};

const lengthPrefixed = (parts: ReadonlyArray<string>) =>
  parts.map((part) => `${part.length}:${part}`).join("|");

const HOME_REVISION_LIST_LIMIT = 50;
const BOT_RUN_RETENTION_LIMIT = 200;
const BOT_RUN_LIST_DEFAULT_LIMIT = 100;
const BOT_SUGGESTION_RETENTION_LIMIT = 200;
const BOT_SUGGESTION_LIST_DEFAULT_LIMIT = 100;
const BOT_SKILL_REVISION_LIMIT = 50;

export class BotStore extends Context.Service<
  BotStore,
  {
    readonly list: () => Effect.Effect<BotListResult, BotError>;
    readonly get: (botId: BotId) => Effect.Effect<BotGetResult, BotError>;
    readonly find: (botId: BotId) => Effect.Effect<Bot | null, BotError>;
    readonly subscribe: () => Stream.Stream<BotListResult, BotError>;
    readonly notifyChanged: Effect.Effect<void>;
    readonly upsert: (
      input: BotUpsertServiceInput & { readonly id: BotId },
    ) => Effect.Effect<BotMutationResult, BotError>;
    readonly updateDefaults: (
      input: BotDefaultsUpdateInput,
    ) => Effect.Effect<BotMutationResult, BotError>;
    readonly delete: (input: BotDeleteInput) => Effect.Effect<BotDeleteResult, BotError>;
    readonly readHomeFile: (input: BotHomeFileReadInput) => Effect.Effect<BotHomeFile, BotError>;
    readonly writeHomeFile: (input: BotHomeFileWriteInput) => Effect.Effect<BotHomeFile, BotError>;
    readonly appendMemory: (input: {
      readonly botId: BotId;
      readonly text: string;
      readonly threadId?: ThreadId;
    }) => Effect.Effect<BotHomeFile, BotError>;
    readonly listRevisions: (
      input: BotHomeFileRevisionsInput,
    ) => Effect.Effect<BotHomeFileRevisionsResult, BotError>;
    readonly contextSnapshot: (botId: BotId) => Effect.Effect<BotContextSnapshot, BotError>;
    readonly findThreadAssociation: (
      threadId: ThreadId,
    ) => Effect.Effect<BotThreadAssociation | null, BotError>;
    readonly findDeletedThreadBotId: (threadId: ThreadId) => Effect.Effect<BotId | null, BotError>;
    readonly recordThreadAssociation: (input: {
      readonly threadId: ThreadId;
      readonly botId: BotId;
      readonly kind: BotThreadKind;
      readonly contextHash?: string | null;
      readonly sourceThreadId?: ThreadId | null;
      readonly groupId?: BotGroupId | null;
      readonly roomId?: BotGroupRoomId | null;
    }) => Effect.Effect<void, BotError>;
    readonly removeThreadAssociation: (threadId: ThreadId) => Effect.Effect<void, BotError>;
    readonly setHomeThread: (input: {
      readonly botId: BotId;
      readonly threadId: ThreadId | null;
      readonly contextHash?: string;
      readonly sourceThreadId?: ThreadId | null;
    }) => Effect.Effect<void, BotError>;
    readonly listItems: (input: BotItemListInput) => Effect.Effect<BotItemListResult, BotError>;
    readonly findItem: (itemId: BotItemId) => Effect.Effect<BotItem | null, BotError>;
    readonly subscribeItems: (
      input: BotItemListInput,
    ) => Stream.Stream<BotItemListResult, BotError>;
    readonly upsertItem: (
      input: BotItemUpsertServiceInput & { readonly id: BotItemId },
    ) => Effect.Effect<BotItemUpsertResult, BotError>;
    readonly deleteItem: (
      input: BotItemDeleteInput,
    ) => Effect.Effect<BotItemDeleteResult, BotError>;
    readonly handoffItem: (
      input: BotItemHandoffInput,
    ) => Effect.Effect<BotItemHandoffResult, BotError>;
    readonly findHandoff: (input: {
      readonly itemId: BotItemId;
      readonly clientRequestId: string;
    }) => Effect.Effect<BotHandoff | null, BotError>;
    readonly findItemReply: (input: {
      readonly itemId: BotItemId;
      readonly clientRequestId: string;
    }) => Effect.Effect<BotItemReplyResult | null, BotError>;
    readonly findItemRequest: (itemId: BotItemId) => Effect.Effect<
      {
        readonly threadId: ThreadId;
        readonly requestId: RuntimeRequestId;
      } | null,
      BotError
    >;
    readonly listItemRequestAssociations: () => Effect.Effect<
      ReadonlyArray<{
        readonly item: BotItem;
        readonly threadId: ThreadId;
        readonly requestId: RuntimeRequestId;
      }>,
      BotError
    >;
    readonly listRuntimeRequestClaims: () => Effect.Effect<
      ReadonlyArray<{
        readonly threadId: ThreadId;
        readonly requestId: RuntimeRequestId;
        readonly ownerKind: "bot" | "group";
        readonly ownerId: string;
      }>,
      BotError
    >;
    readonly setItemRequestAssociation: (input: {
      readonly itemId: BotItemId;
      readonly association: {
        readonly threadId: ThreadId;
        readonly requestId: RuntimeRequestId;
      } | null;
    }) => Effect.Effect<void, BotError>;
    readonly reconcileItemRuntimeRequest: (input: {
      readonly itemId: BotItemId;
      readonly requestId: RuntimeRequestId;
      readonly status: "in_progress" | "open";
    }) => Effect.Effect<BotItem | null, BotError>;
    readonly completeItemReply: (input: {
      readonly itemId: BotItemId;
      readonly clientRequestId?: string;
      readonly text: string;
      readonly payload: {
        readonly send?: BotSendResult;
        readonly resolvedRuntimeRequestId?: RuntimeRequestId;
      };
    }) => Effect.Effect<BotItemReplyResult, BotError>;
    readonly recordRun: (input: BotRunRecordInput) => Effect.Effect<BotRun, BotError>;
    readonly finishRun: (input: BotRunFinishInput) => Effect.Effect<void, BotError>;
    readonly listRuns: (input: BotRunListInput) => Effect.Effect<BotRunListResult, BotError>;
    readonly subscribeRuns: (input: BotRunListInput) => Stream.Stream<BotRunListResult, BotError>;
    readonly listActiveRuns: () => Effect.Effect<ReadonlyArray<BotRun>, BotError>;
    readonly isThreadQuiet: (threadId: ThreadId) => Effect.Effect<boolean, BotError>;
    readonly listQuietThreadIds: () => Effect.Effect<ReadonlyArray<ThreadId>, BotError>;
    readonly getAutomationState: (input: {
      readonly botId: BotId;
      readonly kind: BotAutomationKind;
    }) => Effect.Effect<BotAutomationState | null, BotError>;
    readonly saveAutomationConfig: (input: {
      readonly botId: BotId;
      readonly kind: BotAutomationKind;
      readonly configJson: string;
    }) => Effect.Effect<BotAutomationState, BotError>;
    readonly recordAutomationRun: (input: {
      readonly botId: BotId;
      readonly kind: BotAutomationKind;
      readonly status: string;
      readonly reason?: string;
      readonly runId?: BotRunId;
      readonly suggestionCount?: number;
      readonly appliedRevision?: number;
      readonly appliedAt?: string;
      readonly markAttempt?: boolean;
      readonly at: string;
    }) => Effect.Effect<void, BotError>;
    readonly listSuggestions: (
      input: BotSuggestionListInput,
    ) => Effect.Effect<BotSuggestionListResult, BotError>;
    readonly findSuggestion: (
      suggestionId: BotSuggestionId,
    ) => Effect.Effect<BotSuggestion | null, BotError>;
    readonly subscribeSuggestions: (
      input: BotSuggestionListInput,
    ) => Stream.Stream<BotSuggestionListResult, BotError>;
    readonly createSuggestion: (input: {
      readonly id: BotSuggestionId;
      readonly botId: BotId;
      readonly title: string;
      readonly summary: string;
      readonly evidence: ReadonlyArray<BotSuggestionEvidence>;
      readonly suggestedAction: string;
      readonly suggestedActionKind?: BotSuggestionActionKind;
      readonly source?: BotSuggestionSource;
      readonly runId?: BotRunId;
      readonly createdAt?: string;
    }) => Effect.Effect<BotSuggestion, BotError>;
    readonly updateSuggestion: (input: {
      readonly suggestionId: BotSuggestionId;
      readonly title?: string;
      readonly summary?: string;
      readonly evidence?: ReadonlyArray<BotSuggestionEvidence>;
      readonly suggestedAction?: string;
      readonly suggestedActionKind?: BotSuggestionActionKind;
    }) => Effect.Effect<BotSuggestion, BotError>;
    readonly dismissSuggestion: (input: {
      readonly suggestionId: BotSuggestionId;
    }) => Effect.Effect<BotSuggestion, BotError>;
    readonly markSuggestionConverted: (input: {
      readonly suggestionId: BotSuggestionId;
      readonly itemId?: BotItemId;
      readonly threadId?: ThreadId;
    }) => Effect.Effect<BotSuggestion, BotError>;
    readonly writeMemoryRevision: (input: {
      readonly botId: BotId;
      readonly content: string;
      readonly source: BotHomeFileSource;
      readonly threadId?: ThreadId;
      readonly expectedRevision?: number;
    }) => Effect.Effect<BotHomeFile, BotError>;
    readonly listSkills: (botId: BotId) => Effect.Effect<BotSkillListResult, BotError>;
    readonly readSkill: (input: {
      readonly botId: BotId;
      readonly name: string;
    }) => Effect.Effect<BotSkillReadResult, BotError>;
    readonly writeSkill: (input: {
      readonly botId: BotId;
      readonly name: string;
      readonly content: string;
    }) => Effect.Effect<BotSkillWriteResult, BotError>;
    readonly deleteSkill: (input: {
      readonly botId: BotId;
      readonly name: string;
    }) => Effect.Effect<BotSkillDeleteResult, BotError>;
    readonly getToolPolicy: (botId: BotId) => Effect.Effect<BotToolPolicy | null, BotError>;
    readonly setToolPolicy: (input: {
      readonly botId: BotId;
      readonly policy: BotToolPolicy;
    }) => Effect.Effect<BotToolPolicy, BotError>;
    readonly recordImport: (input: {
      readonly botId: BotId;
      readonly sourcePath: string;
      readonly layout: BotImportLayout;
      readonly planHash: string;
    }) => Effect.Effect<{ readonly importId: string }, BotError>;
  }
>()("t3/bots/BotStore") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const digest = yield* Digest.Digest;
  const random = yield* SecureRandom.SecureRandom;
  const locks = yield* KeyedLock.make<BotId>();
  const changesPubSub = yield* PubSub.sliding<void>(1);
  const runsPubSub = yield* PubSub.sliding<void>(1);
  const suggestionsPubSub = yield* PubSub.sliding<void>(1);
  const botsRoot = path.join(config.stateDir, "bots");

  const hashText = (text: string) =>
    digest
      .digestHex(Digest.sha256, new TextEncoder().encode(text))
      .pipe(Effect.mapError((cause) => storageError(cause)));

  const notifyChanged = PubSub.publish(changesPubSub, undefined).pipe(Effect.asVoid);
  const notifyRunsChanged = PubSub.publish(runsPubSub, undefined).pipe(Effect.asVoid);
  const notifySuggestionsChanged = PubSub.publish(suggestionsPubSub, undefined).pipe(Effect.asVoid);

  const writeAtomically = (filePath: string, contents: string) =>
    writeFileStringAtomically({ filePath, contents }).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
    );

  const botHomeDir = (botId: BotId) => {
    const dir = path.resolve(botsRoot, botId);
    if (path.dirname(dir) !== path.resolve(botsRoot) || path.basename(dir) !== botId) {
      return null;
    }
    return dir;
  };

  const requireBotHomeDir = Effect.fn("BotStore.requireBotHomeDir")(function* (botId: BotId) {
    const dir = botHomeDir(botId);
    if (dir === null) return yield* new BotError({ reason: "path_unsafe" });
    return dir;
  });

  const prepareRoot = Effect.fn("BotStore.prepareRoot")(
    function* () {
      yield* fs.makeDirectory(botsRoot, { recursive: true });
      return yield* fs.realPath(botsRoot);
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError())),
  );

  const ensureBotDir = Effect.fn("BotStore.ensureBotDir")(
    function* (botId: BotId) {
      const dir = yield* requireBotHomeDir(botId);
      const realRoot = yield* prepareRoot();
      yield* fs.makeDirectory(dir, { recursive: true });
      const info = yield* fs.lstat(dir);
      if (info.type !== "Directory") {
        return yield* new BotError({ reason: "path_unsafe", botId });
      }
      const realDir = yield* fs.realPath(dir);
      if (realDir !== path.join(realRoot, botId)) {
        return yield* new BotError({ reason: "path_unsafe", botId });
      }
      return dir;
    },
    (effect, botId) => effect.pipe(Effect.mapError(mapBotError(botId))),
  );

  const lstatOptional = (target: string) =>
    fs
      .lstat(target)
      .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(null)));

  const pathExists = (target: string) =>
    lstatOptional(target).pipe(Effect.map((info) => info !== null));

  const checkBotDir = Effect.fn("BotStore.checkBotDir")(
    function* (botId: BotId) {
      const dir = yield* requireBotHomeDir(botId);
      if (!(yield* pathExists(botsRoot))) return null;
      const realRoot = yield* fs.realPath(botsRoot);
      if (!(yield* pathExists(dir))) return null;
      const info = yield* fs.lstat(dir);
      if (info.type !== "Directory") {
        return yield* new BotError({ reason: "path_unsafe", botId });
      }
      const realDir = yield* fs.realPath(dir);
      if (realDir !== path.join(realRoot, botId)) {
        return yield* new BotError({ reason: "path_unsafe", botId });
      }
      return dir;
    },
    (effect, botId) => effect.pipe(Effect.mapError(mapBotError(botId))),
  );

  const assertWritableFile = Effect.fn("BotStore.assertWritableFile")(
    function* (filePath: string, botId: BotId) {
      const info = yield* lstatOptional(filePath);
      if (info === null) return false;
      if (info.type !== "File") {
        return yield* new BotError({ reason: "path_unsafe", botId });
      }
      return true;
    },
    (effect, _filePath, botId) => effect.pipe(Effect.mapError(mapBotError(botId))),
  );

  const findRow = (botId: BotId) =>
    sql<BotRow>`
      SELECT bot_id, name, purpose, home_project_id, model_selection_json, runtime_mode,
        interaction_mode, workspace_strategy_json, settings_json, follow_up_policy,
        home_thread_id, created_at, updated_at
      FROM bots WHERE bot_id = ${botId}
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.mapError((cause) => storageError(cause, botId)),
    );

  const readLatestRevision = (botId: BotId, kind: BotHomeFileKind) =>
    sql<BotHomeRevisionRow>`
      SELECT bot_id, kind, revision, content, content_hash, created_at, source, thread_id
      FROM bot_home_revisions
      WHERE bot_id = ${botId} AND kind = ${kind}
      ORDER BY revision DESC LIMIT 1
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.mapError((cause) => storageError(cause, botId)),
    );

  const decodeBotRow = Effect.fnUntraced(
    function* (row: BotRow) {
      const modelSelection = yield* decodeModelSelectionJson(row.model_selection_json);
      const workspaceStrategy = yield* decodeWorkspaceStrategyJson(row.workspace_strategy_json);
      const settings = yield* decodeSettingsJson(row.settings_json);
      return {
        id: row.bot_id as BotId,
        name: row.name,
        purpose: row.purpose,
        homeProjectId: row.home_project_id as Bot["homeProjectId"],
        modelSelection,
        runtimeMode: row.runtime_mode as Bot["runtimeMode"],
        interactionMode: row.interaction_mode as Bot["interactionMode"],
        workspaceStrategy,
        ...(row.follow_up_policy === null
          ? {}
          : { followUpPolicy: row.follow_up_policy as Bot["followUpPolicy"] }),
        settings,
        homeThreadId: row.home_thread_id as ThreadId | null,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      } satisfies Bot;
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError())),
  );

  const readFileLocked = Effect.fn("BotStore.readFileLocked")(
    function* (bot: Bot, kind: BotHomeFileKind) {
      const dir = yield* checkBotDir(bot.id);
      let content = "";
      if (dir !== null) {
        const filePath = path.join(dir, `${kind}.md`);
        const info = yield* lstatOptional(filePath);
        if (info !== null) {
          if (info.type !== "File") {
            return yield* new BotError({ reason: "path_unsafe", botId: bot.id });
          }
          content = yield* fs.readFileString(filePath);
        }
      }
      const revisions = yield* readLatestRevision(bot.id, kind);
      const latest = revisions[0];
      const contentHash = yield* hashText(content);
      return {
        botId: bot.id,
        kind,
        content,
        revision: latest?.revision ?? 0,
        contentHash,
        updatedAt: latest?.created_at ?? bot.updatedAt,
      } satisfies BotHomeFile;
    },
    (effect, bot) => effect.pipe(Effect.mapError(mapBotError(bot.id))),
  );

  const readBot = Effect.fn("BotStore.readBot")(
    function* (botId: BotId) {
      const rows = yield* findRow(botId);
      const row = rows[0];
      if (row === undefined) return yield* botNotFound(botId);
      return yield* decodeBotRow(row);
    },
    (effect, botId) => effect.pipe(Effect.mapError(mapBotError(botId))),
  );

  const listThreads = (botId?: BotId) =>
    sql<BotThreadRow>`
      SELECT t.thread_id, t.bot_id, t.kind, t.context_hash, t.source_thread_id, t.group_id,
        t.room_id, t.updated_at,
        CASE
          WHEN t.kind = 'home' THEN 0
          WHEN t.group_id IS NULL THEN 1
          ELSE COALESCE(json_extract(g.settings_json, '$.quietByDefault'), 1)
        END AS quiet
      FROM bot_threads t
      LEFT JOIN bot_groups g ON g.group_id = t.group_id
      ${botId === undefined ? sql`` : sql`WHERE t.bot_id = ${botId}`}
      ORDER BY t.bot_id ASC, t.updated_at DESC, t.thread_id ASC
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.mapError((cause) => storageError(cause, botId)),
    );

  const list = Effect.fn("BotStore.list")(
    function* () {
      const rows = yield* sql<BotRow>`
        SELECT bot_id, name, purpose, home_project_id, model_selection_json, runtime_mode,
          interaction_mode, workspace_strategy_json, settings_json, follow_up_policy,
          home_thread_id, created_at, updated_at
        FROM bots ORDER BY created_at ASC, bot_id ASC
      `.pipe(NodeSqliteClient.readOnly);
      const bots = yield* Effect.forEach(rows, decodeBotRow, { concurrency: 1 });
      const threadRows = yield* listThreads();
      return {
        bots,
        threads: threadRows.map(toAssociation),
      } satisfies BotListResult;
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError())),
  );

  const find = Effect.fn("BotStore.find")(
    function* (botId: BotId) {
      const rows = yield* findRow(botId);
      const row = rows[0];
      return row === undefined ? null : yield* decodeBotRow(row);
    },
    (effect, botId) => effect.pipe(Effect.mapError(mapBotError(botId))),
  );

  const get = Effect.fn("BotStore.get")(
    function* (botId: BotId) {
      const bot = yield* readBot(botId);
      const threads = (yield* listThreads(botId)).map(toAssociation);
      return yield* locks.withLock(
        botId,
        Effect.gen(function* () {
          const soul = yield* readFileLocked(bot, "soul");
          const memory = yield* readFileLocked(bot, "memory");
          return { bot, threads, soul, memory } satisfies BotGetResult;
        }),
      );
    },
    (effect, botId) => effect.pipe(Effect.mapError(mapBotError(botId))),
  );

  const subscribe = () =>
    Stream.unwrap(
      Effect.gen(function* () {
        const subscription = yield* PubSub.subscribe(changesPubSub);
        return Stream.concat(
          Stream.fromEffect(list()),
          Stream.fromSubscription(subscription).pipe(Stream.mapEffect(() => list())),
        );
      }),
    );

  const propagateInheritedDefaults = (
    existing: Bot | null,
    bot: Bot,
    modelSelectionJson: string,
  ) => {
    if (
      existing === null ||
      (botModelSelectionEquals(existing.modelSelection, bot.modelSelection) &&
        existing.runtimeMode === bot.runtimeMode &&
        existing.interactionMode === bot.interactionMode)
    ) {
      return Effect.void;
    }
    return sql`
      UPDATE scheduled_tasks
      SET model_selection_json = ${modelSelectionJson},
          runtime_mode = ${bot.runtimeMode},
          interaction_mode = ${bot.interactionMode}
      WHERE bot_id = ${bot.id} AND inherits_bot_defaults = 1
    `.pipe(Effect.asVoid);
  };

  const upsert = Effect.fn("BotStore.upsert")(
    function* (input: BotUpsertServiceInput & { readonly id: BotId }) {
      const botId = input.id;
      const saved = yield* locks.withLock(
        botId,
        Effect.gen(function* () {
          const rows = yield* findRow(botId);
          const existing = rows[0] === undefined ? null : yield* decodeBotRow(rows[0]);
          if (input.requireExisting === true && existing === null) {
            return yield* botNotFound(botId);
          }
          const now = iso(yield* DateTime.now);
          const settings = input.settings ?? existing?.settings ?? {};
          const followUpPolicy = input.followUpPolicy ?? existing?.followUpPolicy;
          const bot: Bot = {
            id: botId,
            name: input.name,
            purpose: input.purpose,
            homeProjectId: input.homeProjectId,
            modelSelection: input.modelSelection,
            runtimeMode: input.runtimeMode,
            interactionMode: input.interactionMode,
            workspaceStrategy: input.workspaceStrategy,
            ...(followUpPolicy === undefined ? {} : { followUpPolicy }),
            settings,
            homeThreadId:
              existing !== null && existing.homeProjectId === input.homeProjectId
                ? (existing.homeThreadId ?? null)
                : null,
            createdAt: existing?.createdAt ?? now,
            updatedAt: now,
          };
          const modelSelectionJson = yield* encodeModelSelectionJson(bot.modelSelection);
          const workspaceStrategyJson = yield* encodeWorkspaceStrategyJson(bot.workspaceStrategy);
          const settingsJson = yield* encodeSettingsJson(settings);
          const dir = yield* requireBotHomeDir(botId);
          const dirExisted = yield* pathExists(dir);
          yield* ensureBotDir(botId);
          const save = sql.withTransaction(
            Effect.gen(function* () {
              yield* sql`
                INSERT INTO bots (
                  bot_id, name, purpose, home_project_id, model_selection_json, runtime_mode,
                  interaction_mode, workspace_strategy_json, settings_json, follow_up_policy,
                  home_thread_id, created_at, updated_at
                )
                VALUES (
                  ${bot.id}, ${bot.name}, ${bot.purpose}, ${bot.homeProjectId},
                  ${modelSelectionJson}, ${bot.runtimeMode}, ${bot.interactionMode},
                  ${workspaceStrategyJson}, ${settingsJson}, ${followUpPolicy ?? null},
                  ${bot.homeThreadId ?? null}, ${bot.createdAt}, ${bot.updatedAt}
                )
                ON CONFLICT (bot_id) DO UPDATE SET
                  name = excluded.name,
                  purpose = excluded.purpose,
                  home_project_id = excluded.home_project_id,
                  model_selection_json = excluded.model_selection_json,
                  runtime_mode = excluded.runtime_mode,
                  interaction_mode = excluded.interaction_mode,
                  workspace_strategy_json = excluded.workspace_strategy_json,
                  settings_json = excluded.settings_json,
                  follow_up_policy = excluded.follow_up_policy,
                  home_thread_id = excluded.home_thread_id,
                  updated_at = excluded.updated_at
              `;
              if (existing !== null && existing.name !== bot.name) {
                const nameCollision = yield* sql<{ readonly group_id: string }>`
                  SELECT m.group_id FROM bot_group_members m
                  JOIN bot_group_members other
                    ON other.group_id = m.group_id AND other.bot_id != m.bot_id
                  WHERE m.bot_id = ${botId}
                    AND lower(trim(other.member_name)) = lower(trim(${bot.name}))
                  LIMIT 1
                `.pipe(NodeSqliteClient.readOnly);
                if (nameCollision.length > 0) {
                  return yield* new BotError({ reason: "invalid_member", botId });
                }
                yield* sql`
                  UPDATE bot_group_members SET member_name = ${bot.name}
                  WHERE bot_id = ${botId}
                `;
              }
              if (existing !== null && existing.homeProjectId !== input.homeProjectId) {
                yield* sql`
                  DELETE FROM bot_threads
                  WHERE bot_id = ${botId} AND kind = 'home'
                `;
                yield* sql`
                  UPDATE scheduled_tasks
                  SET enabled = 0, next_run_at = NULL
                  WHERE bot_id = ${botId} AND group_id IS NOT NULL
                `;
                yield* sql`
                  UPDATE scheduled_tasks
                  SET bot_id = NULL, inherits_bot_defaults = 0
                  WHERE bot_id = ${botId}
                `;
              }
              yield* propagateInheritedDefaults(existing, bot, modelSelectionJson);
            }),
          );
          yield* save.pipe(
            Effect.catch((cause) =>
              dirExisted
                ? Effect.fail(cause)
                : fs
                    .remove(dir, { recursive: true, force: true })
                    .pipe(Effect.ignore, Effect.andThen(Effect.fail(cause))),
            ),
          );
          return bot;
        }),
      );
      yield* notifyChanged;
      return { bot: saved } satisfies BotMutationResult;
    },
    (effect, input) => effect.pipe(Effect.mapError(mapBotError(input.id))),
  );

  const updateDefaults = Effect.fn("BotStore.updateDefaults")(
    function* (input: BotDefaultsUpdateInput) {
      const botId = input.botId;
      const outcome = yield* locks.withLock(
        botId,
        Effect.gen(function* () {
          const rows = yield* findRow(botId);
          if (rows[0] === undefined) return yield* botNotFound(botId);
          const existing = yield* decodeBotRow(rows[0]);
          const modelSelection = input.modelSelection ?? existing.modelSelection;
          const runtimeMode = input.runtimeMode ?? existing.runtimeMode;
          const interactionMode = input.interactionMode ?? existing.interactionMode;
          if (
            botModelSelectionEquals(existing.modelSelection, modelSelection) &&
            existing.runtimeMode === runtimeMode &&
            existing.interactionMode === interactionMode
          ) {
            return { bot: existing, changed: false };
          }
          const bot: Bot = {
            ...existing,
            modelSelection,
            runtimeMode,
            interactionMode,
            updatedAt: iso(yield* DateTime.now),
          };
          const modelSelectionJson = yield* encodeModelSelectionJson(bot.modelSelection);
          yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* sql`
                UPDATE bots
                SET model_selection_json = ${modelSelectionJson},
                    runtime_mode = ${bot.runtimeMode},
                    interaction_mode = ${bot.interactionMode},
                    updated_at = ${bot.updatedAt}
                WHERE bot_id = ${botId}
              `;
              yield* propagateInheritedDefaults(existing, bot, modelSelectionJson);
            }),
          );
          return { bot, changed: true };
        }),
      );
      if (outcome.changed) yield* notifyChanged;
      return { bot: outcome.bot } satisfies BotMutationResult;
    },
    (effect, input) => effect.pipe(Effect.mapError(mapBotError(input.botId))),
  );

  const deleteBot = Effect.fn("BotStore.delete")(
    function* (input: BotDeleteInput) {
      const botId = input.botId;
      yield* locks.withLock(
        botId,
        Effect.gen(function* () {
          const rows = yield* findRow(botId);
          if (rows[0] === undefined) return yield* botNotFound(botId);
          const dir = yield* checkBotDir(botId);
          const now = iso(yield* DateTime.now);
          yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* sql`
                INSERT INTO bot_deleted_threads (thread_id, bot_id, deleted_at)
                SELECT thread_id, bot_id, ${now} FROM bot_threads WHERE bot_id = ${botId}
                ON CONFLICT (thread_id) DO UPDATE SET
                  bot_id = excluded.bot_id,
                  deleted_at = excluded.deleted_at
              `;
              yield* sql`
                DELETE FROM scheduled_task_webhook_deliveries
                WHERE task_id IN (
                  SELECT task_id FROM scheduled_tasks
                  WHERE bot_id = ${botId} AND group_id IS NOT NULL
                )
              `;
              yield* sql`
                DELETE FROM scheduled_tasks
                WHERE bot_id = ${botId} AND group_id IS NOT NULL
              `;
              yield* sql`
                UPDATE scheduled_tasks
                SET bot_id = NULL, inherits_bot_defaults = 0
                WHERE bot_id = ${botId}
              `;
              yield* sql`
                UPDATE bot_group_items SET
                  assignee_kind = 'user',
                  assignee_bot_id = NULL,
                  status = CASE
                    WHEN status IN ('done', 'closed') THEN status
                    ELSE 'needs_you'
                  END,
                  waiting_reason = CASE
                    WHEN status IN ('done', 'closed') THEN NULL
                    ELSE COALESCE(waiting_reason, 'Assigned bot was deleted.')
                  END,
                  updated_at = ${now}
                WHERE assignee_bot_id = ${botId}
              `;
              yield* sql`DELETE FROM bot_group_members WHERE bot_id = ${botId}`;
              yield* sql`DELETE FROM bot_handoffs WHERE bot_id = ${botId}`;
              yield* sql`DELETE FROM bot_items WHERE bot_id = ${botId}`;
              yield* sql`DELETE FROM bot_suggestions WHERE bot_id = ${botId}`;
              yield* sql`DELETE FROM bot_automations WHERE bot_id = ${botId}`;
              yield* sql`DELETE FROM bot_skill_revisions WHERE bot_id = ${botId}`;
              yield* sql`DELETE FROM bot_tool_policies WHERE bot_id = ${botId}`;
              yield* sql`DELETE FROM bot_imports WHERE bot_id = ${botId}`;
              yield* sql`DELETE FROM bot_home_revisions WHERE bot_id = ${botId}`;
              yield* sql`DELETE FROM bot_threads WHERE bot_id = ${botId}`;
              yield* sql`DELETE FROM bots WHERE bot_id = ${botId}`;
            }),
          );
          if (dir !== null) {
            yield* fs.remove(dir, { recursive: true, force: true }).pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("Could not remove deleted bot home directory.", {
                  botId,
                  cause,
                }),
              ),
            );
          }
        }),
      );
      yield* notifyChanged;
      yield* notifyRunsChanged;
      yield* notifySuggestionsChanged;
      return { botId } satisfies BotDeleteResult;
    },
    (effect, input) => effect.pipe(Effect.mapError(mapBotError(input.botId))),
  );

  const readHomeFile = Effect.fn("BotStore.readHomeFile")(
    function* (input: BotHomeFileReadInput) {
      const bot = yield* readBot(input.botId);
      return yield* locks.withLock(input.botId, readFileLocked(bot, input.kind));
    },
    (effect, input) => effect.pipe(Effect.mapError(mapBotError(input.botId))),
  );

  const writeHomeFile = Effect.fn("BotStore.writeHomeFile")(
    function* (input: BotHomeFileWriteInput) {
      const botId = input.botId;
      const kind = input.kind;
      return yield* locks.withLock(
        botId,
        Effect.gen(function* () {
          const bot = yield* readBot(botId);
          const maxChars = kind === "soul" ? BOT_SOUL_MAX_CHARS : BOT_MEMORY_MAX_CHARS;
          if (Array.from(input.content).length > maxChars) {
            return yield* new BotError({ reason: "file_too_large", botId });
          }
          if (input.content.includes("\u0000")) {
            return yield* new BotError({ reason: "invalid_content", botId });
          }
          const current = yield* readFileLocked(bot, kind);
          if (input.expectedRevision !== undefined && input.expectedRevision !== current.revision) {
            return yield* new BotError({ reason: "revision_conflict", botId });
          }
          const dir = yield* ensureBotDir(botId);
          const filePath = path.join(dir, `${kind}.md`);
          const existed = yield* assertWritableFile(filePath, botId);
          const previous = existed ? yield* fs.readFileString(filePath) : null;
          const now = iso(yield* DateTime.now);
          const revision = current.revision + 1;
          const contentHash = yield* hashText(input.content);
          const wrote = yield* Ref.make(false);
          yield* sql
            .withTransaction(
              Effect.gen(function* () {
                yield* sql`
                  INSERT INTO bot_home_revisions (
                    bot_id, kind, revision, content, content_hash, created_at, source, thread_id
                  )
                  VALUES (${botId}, ${kind}, ${revision}, ${input.content}, ${contentHash}, ${now}, 'user', NULL)
                `;
                yield* sql`UPDATE bots SET updated_at = ${now} WHERE bot_id = ${botId}`;
                yield* writeAtomically(filePath, input.content);
                yield* Ref.set(wrote, true);
              }),
            )
            .pipe(
              Effect.catch((cause) =>
                Ref.get(wrote).pipe(
                  Effect.flatMap((didWrite) =>
                    didWrite
                      ? (previous === null
                          ? fs.remove(filePath, { force: true })
                          : writeAtomically(filePath, previous)
                        ).pipe(Effect.ignore, Effect.andThen(Effect.fail(cause)))
                      : Effect.fail(cause),
                  ),
                ),
              ),
            );
          yield* notifyChanged;
          return {
            botId,
            kind,
            content: input.content,
            revision,
            contentHash,
            updatedAt: now,
          } satisfies BotHomeFile;
        }),
      );
    },
    (effect, input) => effect.pipe(Effect.mapError(mapBotError(input.botId))),
  );

  const appendMemory = Effect.fn("BotStore.appendMemory")(
    function* (input: {
      readonly botId: BotId;
      readonly text: string;
      readonly threadId?: ThreadId;
    }) {
      const botId = input.botId;
      return yield* locks.withLock(
        botId,
        Effect.gen(function* () {
          const bot = yield* readBot(botId);
          const current = yield* readFileLocked(bot, "memory");
          const separator =
            current.content.length === 0 || current.content.endsWith("\n") ? "" : "\n";
          const next = `${current.content}${separator}${input.text}`;
          if (Array.from(next).length > BOT_MEMORY_MAX_CHARS) {
            return yield* new BotError({ reason: "file_too_large", botId });
          }
          const dir = yield* ensureBotDir(botId);
          const filePath = path.join(dir, "memory.md");
          const existed = yield* assertWritableFile(filePath, botId);
          const previous = existed ? yield* fs.readFileString(filePath) : null;
          const now = iso(yield* DateTime.now);
          const revision = current.revision + 1;
          const contentHash = yield* hashText(next);
          const wrote = yield* Ref.make(false);
          yield* sql
            .withTransaction(
              Effect.gen(function* () {
                yield* sql`
                  INSERT INTO bot_home_revisions (
                    bot_id, kind, revision, content, content_hash, created_at, source, thread_id
                  )
                  VALUES (${botId}, 'memory', ${revision}, ${next}, ${contentHash}, ${now}, 'agent',
                    ${input.threadId ?? null})
                `;
                yield* sql`UPDATE bots SET updated_at = ${now} WHERE bot_id = ${botId}`;
                yield* writeAtomically(filePath, next);
                yield* Ref.set(wrote, true);
              }),
            )
            .pipe(
              Effect.catch((cause) =>
                Ref.get(wrote).pipe(
                  Effect.flatMap((didWrite) =>
                    didWrite
                      ? (previous === null
                          ? fs.remove(filePath, { force: true })
                          : writeAtomically(filePath, previous)
                        ).pipe(Effect.ignore, Effect.andThen(Effect.fail(cause)))
                      : Effect.fail(cause),
                  ),
                ),
              ),
            );
          yield* notifyChanged;
          return {
            botId,
            kind: "memory",
            content: next,
            revision,
            contentHash,
            updatedAt: now,
          } satisfies BotHomeFile;
        }),
      );
    },
    (effect, input) => effect.pipe(Effect.mapError(mapBotError(input.botId))),
  );

  const listRevisions = Effect.fn("BotStore.listRevisions")(
    function* (input: BotHomeFileRevisionsInput) {
      yield* readBot(input.botId);
      const rows = yield* sql<BotHomeRevisionRow>`
        SELECT bot_id, kind, revision, content, content_hash, created_at, source, thread_id
        FROM bot_home_revisions
        WHERE bot_id = ${input.botId} AND kind = ${input.kind}
        ORDER BY revision DESC
        LIMIT ${HOME_REVISION_LIST_LIMIT}
      `.pipe(NodeSqliteClient.readOnly);
      return { revisions: rows.map(toRevision) } satisfies BotHomeFileRevisionsResult;
    },
    (effect, input) => effect.pipe(Effect.mapError(mapBotError(input.botId))),
  );

  const contextSnapshot = Effect.fn("BotStore.contextSnapshot")(
    function* (botId: BotId) {
      const bot = yield* readBot(botId);
      return yield* locks.withLock(
        botId,
        Effect.gen(function* () {
          const soulFile = yield* readFileLocked(bot, "soul");
          const memoryFile = yield* readFileLocked(bot, "memory");
          const skills = yield* syncSkillsLocked(bot);
          const soul = truncateContextText(soulFile.content, BOT_CONTEXT_SOUL_MAX_CHARS);
          const memory = truncateContextText(memoryFile.content, BOT_CONTEXT_MEMORY_MAX_CHARS);
          const snapshotBasis = {
            botId: bot.id,
            name: bot.name,
            purpose: bot.purpose,
            soul: { content: soul.content, revision: soulFile.revision },
            memory: { content: memory.content, revision: memoryFile.revision },
            skills: {
              revision: skills.revision,
              manifestHash: skills.manifestHash,
              entries: skills.entries,
            },
          };
          const hash = yield* hashText(
            lengthPrefixed([
              snapshotBasis.botId,
              snapshotBasis.name,
              snapshotBasis.purpose,
              String(snapshotBasis.soul.revision),
              snapshotBasis.soul.content,
              String(snapshotBasis.memory.revision),
              snapshotBasis.memory.content,
              String(snapshotBasis.skills.revision),
              snapshotBasis.skills.manifestHash,
            ]),
          );
          return {
            ...snapshotBasis,
            hash,
            truncated: soul.truncated || memory.truncated,
          } satisfies BotContextSnapshot;
        }),
      );
    },
    (effect, botId) => effect.pipe(Effect.mapError(mapBotError(botId))),
  );

  const findThreadAssociation = Effect.fn("BotStore.findThreadAssociation")(
    function* (threadId: ThreadId) {
      const rows = yield* sql<BotThreadRow>`
        SELECT t.thread_id, t.bot_id, t.kind, t.context_hash, t.source_thread_id, t.group_id,
          t.room_id, t.updated_at,
          CASE
            WHEN t.kind = 'home' THEN 0
            WHEN t.group_id IS NULL THEN 1
            ELSE COALESCE(json_extract(g.settings_json, '$.quietByDefault'), 1)
          END AS quiet
        FROM bot_threads t
        LEFT JOIN bot_groups g ON g.group_id = t.group_id
        WHERE t.thread_id = ${threadId}
      `.pipe(NodeSqliteClient.readOnly);
      const row = rows[0];
      return row === undefined ? null : toAssociation(row);
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError())),
  );

  const findDeletedThreadBotId = Effect.fn("BotStore.findDeletedThreadBotId")(
    function* (threadId: ThreadId) {
      const rows = yield* sql<{ readonly bot_id: string }>`
        SELECT bot_id FROM bot_deleted_threads WHERE thread_id = ${threadId}
      `.pipe(NodeSqliteClient.readOnly);
      return rows[0] === undefined ? null : (rows[0].bot_id as BotId);
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError())),
  );

  const recordThreadAssociation = Effect.fn("BotStore.recordThreadAssociation")(
    function* (input: {
      readonly threadId: ThreadId;
      readonly botId: BotId;
      readonly kind: BotThreadKind;
      readonly contextHash?: string | null;
      readonly sourceThreadId?: ThreadId | null;
      readonly groupId?: BotGroupId | null;
      readonly roomId?: BotGroupRoomId | null;
    }) {
      const now = iso(yield* DateTime.now);
      yield* sql`
        INSERT INTO bot_threads (
          thread_id, bot_id, kind, context_hash, source_thread_id, group_id, room_id,
          updated_at
        )
        VALUES (
          ${input.threadId}, ${input.botId}, ${input.kind}, ${input.contextHash ?? null},
          ${input.sourceThreadId ?? null}, ${input.groupId ?? null}, ${input.roomId ?? null},
          ${now}
        )
        ON CONFLICT (thread_id) DO UPDATE SET
          bot_id = excluded.bot_id,
          kind = CASE
            WHEN bot_threads.bot_id = excluded.bot_id THEN bot_threads.kind
            ELSE excluded.kind
          END,
          context_hash = COALESCE(excluded.context_hash, bot_threads.context_hash),
          source_thread_id = COALESCE(excluded.source_thread_id, bot_threads.source_thread_id),
          group_id = CASE
            WHEN excluded.group_id IS NOT NULL THEN excluded.group_id
            ELSE bot_threads.group_id
          END,
          room_id = CASE
            WHEN excluded.group_id IS NOT NULL THEN excluded.room_id
            ELSE bot_threads.room_id
          END,
          updated_at = excluded.updated_at
        WHERE bot_threads.bot_id = excluded.bot_id
      `;
      const rows = yield* sql<{ readonly bot_id: string }>`
        SELECT bot_id FROM bot_threads WHERE thread_id = ${input.threadId}
      `.pipe(
        NodeSqliteClient.readOnly,
        Effect.mapError((cause) => storageError(cause, input.botId)),
      );
      if (rows[0]?.bot_id !== input.botId) {
        return yield* new BotError({ reason: "bot_thread_conflict", botId: input.botId });
      }
      yield* sql`DELETE FROM bot_deleted_threads WHERE thread_id = ${input.threadId}`;
      yield* notifyChanged;
    },
    (effect, input) => effect.pipe(Effect.mapError(mapBotError(input.botId))),
  );

  const removeThreadAssociation = Effect.fn("BotStore.removeThreadAssociation")(
    function* (threadId: ThreadId) {
      yield* sql`DELETE FROM bot_threads WHERE thread_id = ${threadId}`;
      yield* notifyChanged;
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError())),
  );

  const setHomeThread = Effect.fn("BotStore.setHomeThread")(
    function* (input: {
      readonly botId: BotId;
      readonly threadId: ThreadId | null;
      readonly contextHash?: string;
      readonly sourceThreadId?: ThreadId | null;
    }) {
      const now = iso(yield* DateTime.now);
      yield* sql.withTransaction(
        Effect.gen(function* () {
          if (input.threadId !== null && input.contextHash !== undefined) {
            const existing = yield* sql<{ readonly bot_id: string }>`
              SELECT bot_id FROM bot_threads WHERE thread_id = ${input.threadId}
            `.pipe(
              NodeSqliteClient.readOnly,
              Effect.mapError((cause) => storageError(cause, input.botId)),
            );
            if (existing[0] !== undefined && existing[0].bot_id !== input.botId) {
              return yield* new BotError({ reason: "bot_thread_conflict", botId: input.botId });
            }
          }
          yield* sql`
            UPDATE bots
            SET home_thread_id = ${input.threadId}, updated_at = ${now}
            WHERE bot_id = ${input.botId}
          `;
          if (input.threadId !== null && input.contextHash !== undefined) {
            yield* sql`
              INSERT INTO bot_threads (
                thread_id, bot_id, kind, context_hash, source_thread_id, updated_at
              )
              VALUES (
                ${input.threadId}, ${input.botId}, 'home', ${input.contextHash},
                ${input.sourceThreadId ?? null}, ${now}
              )
              ON CONFLICT (thread_id) DO UPDATE SET
                bot_id = excluded.bot_id,
                kind = CASE
                  WHEN bot_threads.bot_id = excluded.bot_id THEN bot_threads.kind
                  ELSE excluded.kind
                END,
                context_hash = excluded.context_hash,
                source_thread_id = COALESCE(excluded.source_thread_id, bot_threads.source_thread_id),
                updated_at = excluded.updated_at
              WHERE bot_threads.bot_id = excluded.bot_id
            `;
            const after = yield* sql<{ readonly bot_id: string }>`
              SELECT bot_id FROM bot_threads WHERE thread_id = ${input.threadId}
            `.pipe(
              NodeSqliteClient.readOnly,
              Effect.mapError((cause) => storageError(cause, input.botId)),
            );
            if (after[0]?.bot_id !== input.botId) {
              return yield* new BotError({ reason: "bot_thread_conflict", botId: input.botId });
            }
          }
        }),
      );
      yield* notifyChanged;
    },
    (effect, input) => effect.pipe(Effect.mapError(mapBotError(input.botId))),
  );

  const toItem = Effect.fnUntraced(function* (row: BotItemRow) {
    const suggestedReplies = yield* decodeSuggestedRepliesJson(row.suggested_replies_json);
    return {
      id: row.item_id as BotItemId,
      botId: row.bot_id as BotId,
      title: row.title,
      body: row.body,
      status: row.status as BotItemStatus,
      ...(row.waiting_reason === null ? {} : { waitingReason: row.waiting_reason }),
      suggestedReplies,
      assignee: row.assignee as BotItemAssignee,
      ...(row.source_thread_id === null
        ? {}
        : { sourceThreadId: row.source_thread_id as ThreadId }),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      ...(row.closed_at === null ? {} : { closedAt: row.closed_at }),
    } satisfies BotItem;
  });

  const selectItemRows = (itemId: BotItemId) =>
    sql<BotItemRow>`
      SELECT item_id, bot_id, title, body, status, waiting_reason, suggested_replies_json,
        assignee, source_thread_id, created_at, updated_at, closed_at
      FROM bot_items WHERE item_id = ${itemId}
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.mapError((cause) => storageError(cause)),
    );

  const selectHandoffRows = (botId?: BotId) =>
    sql<BotHandoffRow>`
      SELECT handoff_id, item_id, bot_id, from_assignee, to_assignee, note, created_at
      FROM bot_handoffs
      ${botId === undefined ? sql`` : sql`WHERE bot_id = ${botId}`}
      ORDER BY created_at ASC, handoff_id ASC
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.mapError((cause) => storageError(cause, botId)),
    );

  const listItems = Effect.fn("BotStore.listItems")(
    function* (input: BotItemListInput) {
      if (input.botId !== undefined) yield* readBot(input.botId);
      const rows = yield* sql<BotItemRow>`
        SELECT item_id, bot_id, title, body, status, waiting_reason, suggested_replies_json,
          assignee, source_thread_id, created_at, updated_at, closed_at
        FROM bot_items
        ${input.botId === undefined ? sql`` : sql`WHERE bot_id = ${input.botId}`}
        ORDER BY updated_at DESC, item_id ASC
      `.pipe(
        NodeSqliteClient.readOnly,
        Effect.mapError((cause) => storageError(cause, input.botId)),
      );
      const items = yield* Effect.forEach(rows, toItem, { concurrency: 1 });
      const handoffs = (yield* selectHandoffRows(input.botId)).map(toHandoff);
      return { items, handoffs } satisfies BotItemListResult;
    },
    (effect, input) => effect.pipe(Effect.mapError(mapBotError(input.botId))),
  );

  const findItem = Effect.fn("BotStore.findItem")(
    function* (itemId: BotItemId) {
      const rows = yield* selectItemRows(itemId);
      const row = rows[0];
      return row === undefined ? null : yield* toItem(row);
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError())),
  );

  const subscribeItems = (input: BotItemListInput) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const subscription = yield* PubSub.subscribe(changesPubSub);
        return Stream.concat(
          Stream.fromEffect(listItems(input)),
          Stream.fromSubscription(subscription).pipe(Stream.mapEffect(() => listItems(input))),
        );
      }),
    );

  const upsertItem = Effect.fn("BotStore.upsertItem")(
    function* (input: BotItemUpsertServiceInput & { readonly id: BotItemId }) {
      const botId = input.botId;
      if (botItemValidationMessage(input) !== null) {
        return yield* new BotError({ reason: "invalid_item", botId });
      }
      return yield* locks.withLock(
        botId,
        Effect.gen(function* () {
          yield* readBot(botId);
          const existingRows = yield* selectItemRows(input.id);
          const existing = existingRows[0] === undefined ? null : yield* toItem(existingRows[0]);
          if (existing !== null && existing.botId !== botId) {
            return yield* new BotError({ reason: "item_conflict", botId });
          }
          const now = iso(yield* DateTime.now);
          const terminal = input.status === "done" || input.status === "closed";
          const closedAt = terminal ? (existing?.closedAt ?? now) : null;
          const body = input.body ?? existing?.body ?? "";
          const sourceThreadId = input.sourceThreadId ?? existing?.sourceThreadId;
          const waiting = input.status === "waiting" || input.status === "needs_you";
          const item: BotItem = {
            id: input.id,
            botId,
            title: input.title,
            body,
            status: input.status,
            ...(input.waitingReason === undefined ? {} : { waitingReason: input.waitingReason }),
            suggestedReplies:
              input.suggestedReplies ?? (waiting ? (existing?.suggestedReplies ?? []) : []),
            assignee: existing?.assignee ?? "bot",
            ...(sourceThreadId === undefined ? {} : { sourceThreadId }),
            createdAt: existing?.createdAt ?? now,
            updatedAt: now,
            ...(closedAt === null ? {} : { closedAt }),
          };
          const suggestedRepliesJson = yield* encodeSuggestedRepliesJson(item.suggestedReplies);
          const upserted = yield* sql<{ readonly item_id: string }>`
            INSERT INTO bot_items (
              item_id, bot_id, title, body, status, waiting_reason, suggested_replies_json,
              assignee, source_thread_id, created_at, updated_at, closed_at
            )
            VALUES (
              ${item.id}, ${item.botId}, ${item.title}, ${item.body}, ${item.status},
              ${item.waitingReason ?? null}, ${suggestedRepliesJson}, ${item.assignee},
              ${item.sourceThreadId ?? null}, ${item.createdAt}, ${item.updatedAt},
              ${item.closedAt ?? null}
            )
            ON CONFLICT (item_id) DO UPDATE SET
              title = excluded.title,
              body = excluded.body,
              status = excluded.status,
              waiting_reason = excluded.waiting_reason,
              suggested_replies_json = excluded.suggested_replies_json,
              assignee = excluded.assignee,
              source_thread_id = excluded.source_thread_id,
              runtime_request_id = CASE
                WHEN excluded.status IN ('waiting', 'needs_you')
                  AND excluded.source_thread_id IS NOT NULL
                  AND bot_items.source_thread_id = excluded.source_thread_id
                  THEN bot_items.runtime_request_id
                ELSE NULL
              END,
              runtime_request_thread_id = CASE
                WHEN excluded.status IN ('waiting', 'needs_you')
                  AND excluded.source_thread_id IS NOT NULL
                  AND bot_items.source_thread_id = excluded.source_thread_id
                  THEN bot_items.runtime_request_thread_id
                ELSE NULL
              END,
              updated_at = excluded.updated_at,
              closed_at = excluded.closed_at
            WHERE bot_items.bot_id = excluded.bot_id
            RETURNING item_id
          `;
          if (upserted[0] === undefined) {
            return yield* new BotError({ reason: "item_conflict", botId });
          }
          yield* notifyChanged;
          return { item } satisfies BotItemUpsertResult;
        }),
      );
    },
    (effect, input) => effect.pipe(Effect.mapError(mapBotError(input.botId))),
  );

  const deleteItem = Effect.fn("BotStore.deleteItem")(
    function* (input: BotItemDeleteInput) {
      const rows = yield* selectItemRows(input.itemId);
      const row = rows[0];
      if (row === undefined) return yield* new BotError({ reason: "item_not_found" });
      const botId = row.bot_id as BotId;
      return yield* locks.withLock(
        botId,
        Effect.gen(function* () {
          const currentRows = yield* selectItemRows(input.itemId);
          if (currentRows[0] === undefined) {
            return yield* new BotError({ reason: "item_not_found", botId });
          }
          yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* sql`DELETE FROM bot_handoffs WHERE item_id = ${input.itemId}`;
              yield* sql`DELETE FROM bot_items WHERE item_id = ${input.itemId}`;
            }),
          );
          yield* notifyChanged;
          return { itemId: input.itemId } satisfies BotItemDeleteResult;
        }),
      );
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError())),
  );

  const handoffItem = Effect.fn("BotStore.handoffItem")(
    function* (input: BotItemHandoffInput) {
      const initialRows = yield* selectItemRows(input.itemId);
      const initial = initialRows[0];
      if (initial === undefined) return yield* new BotError({ reason: "item_not_found" });
      const botId = initial.bot_id as BotId;
      return yield* locks.withLock(
        botId,
        Effect.gen(function* () {
          yield* readBot(botId);
          const rows = yield* selectItemRows(input.itemId);
          const row = rows[0];
          if (row === undefined) return yield* new BotError({ reason: "item_not_found", botId });
          const current = yield* toItem(row);
          if (current.botId !== botId) {
            return yield* new BotError({ reason: "item_conflict", botId });
          }
          const stableKey =
            input.clientRequestId === undefined
              ? null
              : yield* hashText(`bot-handoff:${input.itemId}:${input.clientRequestId}`);
          const handoffId = BotHandoffId.make(
            stableKey === null
              ? `bot-handoff-${yield* random.uuidV4()}`
              : `bot-handoff-${stableKey.slice(0, 32)}`,
          );
          const trimmedNote = input.note?.trim();
          const note =
            trimmedNote === undefined || trimmedNote.length === 0 ? undefined : trimmedNote;
          const existingRows = yield* sql<BotHandoffRow>`
            SELECT handoff_id, item_id, bot_id, from_assignee, to_assignee, note, created_at
            FROM bot_handoffs WHERE handoff_id = ${handoffId}
          `.pipe(
            NodeSqliteClient.readOnly,
            Effect.mapError((cause) => storageError(cause, botId)),
          );
          if (existingRows[0] !== undefined) {
            const existingHandoff = toHandoff(existingRows[0]);
            if (
              existingHandoff.itemId !== input.itemId ||
              existingHandoff.to !== input.to ||
              existingHandoff.note !== note
            ) {
              return yield* new BotError({ reason: "invalid_handoff", botId });
            }
            return {
              item: current,
              handoff: existingHandoff,
            } satisfies BotItemHandoffResult;
          }
          const terminal = current.status === "done" || current.status === "closed";
          if (terminal || current.assignee === input.to) {
            return yield* new BotError({ reason: "invalid_handoff", botId });
          }
          const now = iso(yield* DateTime.now);
          let status = current.status;
          let waitingReason = current.waitingReason;
          let suggestedReplies = current.suggestedReplies;
          if (input.to === "user") {
            status = "needs_you";
            waitingReason = current.waitingReason ?? note ?? "Waiting for the user.";
          }
          if (
            input.to === "bot" &&
            (current.status === "needs_you" || current.status === "waiting")
          ) {
            status = "in_progress";
            waitingReason = undefined;
            suggestedReplies = [];
          }
          const item: BotItem = {
            id: current.id,
            botId,
            title: current.title,
            body: current.body,
            status,
            ...(waitingReason === undefined ? {} : { waitingReason }),
            suggestedReplies,
            assignee: input.to,
            ...(current.sourceThreadId === undefined
              ? {}
              : { sourceThreadId: current.sourceThreadId }),
            createdAt: current.createdAt,
            updatedAt: now,
            ...(current.closedAt === undefined ? {} : { closedAt: current.closedAt }),
          };
          const handoff: BotHandoff = {
            id: handoffId,
            itemId: current.id,
            botId,
            from: current.assignee,
            to: input.to,
            ...(note === undefined ? {} : { note }),
            createdAt: now,
          };
          const suggestedRepliesJson = yield* encodeSuggestedRepliesJson(item.suggestedReplies);
          yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* sql`
                UPDATE bot_items SET
                  status = ${item.status},
                  waiting_reason = ${item.waitingReason ?? null},
                  suggested_replies_json = ${suggestedRepliesJson},
                  assignee = ${item.assignee},
                  runtime_request_id = NULL,
                  runtime_request_thread_id = NULL,
                  updated_at = ${now},
                  closed_at = ${item.closedAt ?? null}
                WHERE item_id = ${item.id}
              `;
              yield* sql`
                INSERT INTO bot_handoffs (
                  handoff_id, item_id, bot_id, from_assignee, to_assignee, note, created_at
                )
                VALUES (
                  ${handoff.id}, ${handoff.itemId}, ${handoff.botId}, ${handoff.from},
                  ${handoff.to}, ${handoff.note ?? null}, ${handoff.createdAt}
                )
              `;
            }),
          );
          yield* notifyChanged;
          return { item, handoff } satisfies BotItemHandoffResult;
        }),
      );
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError())),
  );

  const findHandoff = Effect.fn("BotStore.findHandoff")(
    function* (input: { readonly itemId: BotItemId; readonly clientRequestId: string }) {
      const stableKey = yield* hashText(`bot-handoff:${input.itemId}:${input.clientRequestId}`);
      const handoffId = BotHandoffId.make(`bot-handoff-${stableKey.slice(0, 32)}`);
      const rows = yield* sql<BotHandoffRow>`
        SELECT handoff_id, item_id, bot_id, from_assignee, to_assignee, note, created_at
        FROM bot_handoffs WHERE handoff_id = ${handoffId}
      `.pipe(
        NodeSqliteClient.readOnly,
        Effect.mapError((cause) => storageError(cause)),
      );
      const row = rows[0];
      return row === undefined ? null : toHandoff(row);
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError())),
  );

  const selectItemReplyRow = (input: {
    readonly itemId: BotItemId;
    readonly clientRequestId: string;
  }) =>
    sql<{ readonly result_json: string }>`
      SELECT result_json FROM bot_item_replies
      WHERE item_id = ${input.itemId} AND client_request_id = ${input.clientRequestId}
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.mapError((cause) => storageError(cause)),
    );

  const findItemReply = Effect.fn("BotStore.findItemReply")(
    function* (input: { readonly itemId: BotItemId; readonly clientRequestId: string }) {
      const rows = yield* selectItemReplyRow(input);
      const row = rows[0];
      return row === undefined ? null : yield* decodeItemReplyResultJson(row.result_json);
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError())),
  );

  const findItemRequest = Effect.fn("BotStore.findItemRequest")(
    function* (itemId: BotItemId) {
      const rows = yield* sql<{
        readonly runtime_request_id: string | null;
        readonly runtime_request_thread_id: string | null;
      }>`
        SELECT runtime_request_id, runtime_request_thread_id
        FROM bot_items WHERE item_id = ${itemId}
      `.pipe(
        NodeSqliteClient.readOnly,
        Effect.mapError((cause) => storageError(cause)),
      );
      const row = rows[0];
      if (
        row === undefined ||
        row.runtime_request_id === null ||
        row.runtime_request_thread_id === null
      ) {
        return null;
      }
      return {
        threadId: row.runtime_request_thread_id as ThreadId,
        requestId: row.runtime_request_id as RuntimeRequestId,
      };
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError())),
  );

  const listItemRequestAssociations = Effect.fn("BotStore.listItemRequestAssociations")(
    function* () {
      const rows = yield* sql<BotItemRow>`
        SELECT item_id, bot_id, title, body, status, waiting_reason, suggested_replies_json,
          assignee, source_thread_id, created_at, updated_at, closed_at,
          runtime_request_id, runtime_request_thread_id
        FROM bot_items
        WHERE runtime_request_id IS NOT NULL
          AND runtime_request_thread_id IS NOT NULL
          AND status IN ('waiting', 'needs_you')
        ORDER BY updated_at ASC, item_id ASC
      `.pipe(
        NodeSqliteClient.readOnly,
        Effect.mapError((cause) => storageError(cause)),
      );
      const entries: Array<{
        readonly item: BotItem;
        readonly threadId: ThreadId;
        readonly requestId: RuntimeRequestId;
      }> = [];
      for (const row of rows) {
        const item = yield* toItem(row);
        entries.push({
          item,
          threadId: row.runtime_request_thread_id as ThreadId,
          requestId: row.runtime_request_id as RuntimeRequestId,
        });
      }
      return entries;
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError())),
  );

  const listRuntimeRequestClaims = Effect.fn("BotStore.listRuntimeRequestClaims")(
    function* () {
      const rows = yield* sql<{
        readonly thread_id: string;
        readonly request_id: string;
        readonly owner_kind: "bot" | "group";
        readonly owner_id: string;
      }>`
        SELECT thread_id, request_id, owner_kind, owner_id
        FROM bot_runtime_request_claims
        ORDER BY owner_kind ASC, owner_id ASC
      `.pipe(
        NodeSqliteClient.readOnly,
        Effect.mapError((cause) => storageError(cause)),
      );
      return rows.map((row) => ({
        threadId: row.thread_id as ThreadId,
        requestId: row.request_id as RuntimeRequestId,
        ownerKind: row.owner_kind,
        ownerId: row.owner_id,
      }));
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError())),
  );

  const setItemRequestAssociation = Effect.fn("BotStore.setItemRequestAssociation")(
    function* (input: {
      readonly itemId: BotItemId;
      readonly association: {
        readonly threadId: ThreadId;
        readonly requestId: RuntimeRequestId;
      } | null;
    }) {
      const now = iso(yield* DateTime.now);
      if (input.association === null) {
        yield* sql`
          UPDATE bot_items SET
            runtime_request_id = NULL,
            runtime_request_thread_id = NULL,
            updated_at = ${now}
          WHERE item_id = ${input.itemId}
        `.pipe(Effect.mapError((cause) => storageError(cause)));
      } else {
        yield* sql`
          UPDATE bot_items SET
            runtime_request_id = ${input.association.requestId},
            runtime_request_thread_id = ${input.association.threadId},
            updated_at = ${now}
          WHERE item_id = ${input.itemId}
            AND status IN ('waiting', 'needs_you')
            AND source_thread_id = ${input.association.threadId}
        `.pipe(Effect.mapError((cause) => storageError(cause)));
      }
      yield* notifyChanged;
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError())),
  );

  const reconcileItemRuntimeRequest = Effect.fn("BotStore.reconcileItemRuntimeRequest")(
    function* (input: {
      readonly itemId: BotItemId;
      readonly requestId: RuntimeRequestId;
      readonly status: "in_progress" | "open";
    }) {
      const now = iso(yield* DateTime.now);
      const rows = yield* sql<{ readonly item_id: string }>`
        UPDATE bot_items SET
          status = ${input.status},
          waiting_reason = NULL,
          suggested_replies_json = '[]',
          runtime_request_id = NULL,
          runtime_request_thread_id = NULL,
          updated_at = ${now}
        WHERE item_id = ${input.itemId}
          AND runtime_request_id = ${input.requestId}
          AND status IN ('waiting', 'needs_you')
        RETURNING item_id
      `.pipe(Effect.mapError((cause) => storageError(cause)));
      if (rows.length === 0) return null;
      yield* notifyChanged;
      const updatedRows = yield* selectItemRows(input.itemId);
      const updated = updatedRows[0];
      return updated === undefined ? null : yield* toItem(updated);
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError())),
  );

  const completeItemReply = Effect.fn("BotStore.completeItemReply")(
    function* (input: {
      readonly itemId: BotItemId;
      readonly clientRequestId?: string;
      readonly text: string;
      readonly payload: {
        readonly send?: BotSendResult;
        readonly resolvedRuntimeRequestId?: RuntimeRequestId;
      };
    }) {
      const initialRows = yield* selectItemRows(input.itemId);
      const initial = initialRows[0];
      if (initial === undefined) return yield* new BotError({ reason: "item_not_found" });
      const botId = initial.bot_id as BotId;
      return yield* locks.withLock(
        botId,
        Effect.gen(function* () {
          yield* readBot(botId);
          if (input.clientRequestId !== undefined) {
            const existingRows = yield* selectItemReplyRow({
              itemId: input.itemId,
              clientRequestId: input.clientRequestId,
            });
            if (existingRows[0] !== undefined) {
              return yield* decodeItemReplyResultJson(existingRows[0].result_json);
            }
          }
          const rows = yield* selectItemRows(input.itemId);
          const row = rows[0];
          if (row === undefined) {
            return yield* new BotError({ reason: "item_not_found", botId });
          }
          const current = yield* toItem(row);
          if (current.botId !== botId) {
            return yield* new BotError({ reason: "item_conflict", botId });
          }
          if (current.status !== "waiting" && current.status !== "needs_you") {
            return yield* new BotError({ reason: "invalid_item", botId });
          }
          const now = iso(yield* DateTime.now);
          const replyId =
            input.clientRequestId === undefined
              ? `bot-item-reply-${yield* random.uuidV4()}`
              : `bot-item-reply-${(yield* hashText(
                  `bot-item-reply:${input.itemId}:${input.clientRequestId}`,
                )).slice(0, 32)}`;
          const handoffId =
            current.assignee === "user"
              ? BotHandoffId.make(
                  `bot-handoff-${(yield* hashText(
                    `bot-item-reply-handoff:${input.itemId}:${input.clientRequestId ?? replyId}`,
                  )).slice(0, 32)}`,
                )
              : null;
          const item: BotItem = {
            id: current.id,
            botId,
            title: current.title,
            body: current.body,
            status: "in_progress",
            suggestedReplies: [],
            assignee: current.assignee === "user" ? "bot" : current.assignee,
            ...(current.sourceThreadId === undefined
              ? {}
              : { sourceThreadId: current.sourceThreadId }),
            createdAt: current.createdAt,
            updatedAt: now,
            ...(current.closedAt === undefined ? {} : { closedAt: current.closedAt }),
          };
          const handoff: BotHandoff | undefined =
            handoffId === null
              ? undefined
              : {
                  id: handoffId,
                  itemId: current.id,
                  botId,
                  from: "user",
                  to: "bot",
                  note: input.text.slice(0, BOT_HANDOFF_NOTE_MAX_CHARS),
                  createdAt: now,
                };
          const result: BotItemReplyResult = {
            item,
            ...(handoff === undefined ? {} : { handoff }),
            ...(input.payload.send === undefined ? {} : { send: input.payload.send }),
            ...(input.payload.resolvedRuntimeRequestId === undefined
              ? {}
              : { resolvedRuntimeRequestId: input.payload.resolvedRuntimeRequestId }),
          };
          const resultJson = yield* encodeItemReplyResultJson(result);
          yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* sql`
                UPDATE bot_items SET
                  status = 'in_progress',
                  waiting_reason = NULL,
                  suggested_replies_json = '[]',
                  assignee = ${item.assignee},
                  runtime_request_id = NULL,
                  runtime_request_thread_id = NULL,
                  updated_at = ${now}
                WHERE item_id = ${item.id}
              `;
              if (handoff !== undefined) {
                yield* sql`
                  INSERT INTO bot_handoffs (
                    handoff_id, item_id, bot_id, from_assignee, to_assignee, note, created_at
                  )
                  VALUES (
                    ${handoff.id}, ${handoff.itemId}, ${handoff.botId}, ${handoff.from},
                    ${handoff.to}, ${handoff.note ?? null}, ${handoff.createdAt}
                  )
                `;
              }
              yield* sql`
                INSERT INTO bot_item_replies (
                  reply_id, item_id, bot_id, client_request_id, text, result_json, created_at
                )
                VALUES (
                  ${replyId}, ${input.itemId}, ${botId}, ${input.clientRequestId ?? null},
                  ${input.text}, ${resultJson}, ${now}
                )
              `;
            }),
          );
          yield* notifyChanged;
          return result;
        }),
      );
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError())),
  );

  const runIdFor = Effect.fnUntraced(function* (commandId: CommandId) {
    return BotRunId.make(`bot-run-${(yield* hashText(`bot-run:${commandId}`)).slice(0, 32)}`);
  });

  const selectRunRow = (runId: BotRunId) =>
    sql<BotRunRow>`
      SELECT run_id, bot_id, item_id, source_kind, source_task_id, source_message_id,
        source_thread_id, group_id, room_id, group_message_id, command_id, thread_id,
        model_selection_json, context_hash, automation_kind, status, started_at, finished_at,
        error
      FROM bot_runs WHERE run_id = ${runId}
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.mapError((cause) => storageError(cause)),
    );

  const recordRun = Effect.fn("BotStore.recordRun")(
    function* (input: BotRunRecordInput) {
      const runId = yield* runIdFor(input.commandId);
      const modelSelectionJson = yield* encodeModelSelectionJson(input.modelSelection);
      const now = iso(yield* DateTime.now);
      yield* locks.withLock(
        input.botId,
        sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`
              INSERT INTO bot_runs (
                run_id, bot_id, item_id, source_kind, source_task_id, source_message_id,
                source_thread_id, group_id, room_id, group_message_id, command_id, thread_id,
                model_selection_json, context_hash, automation_kind, status, started_at,
                finished_at, error, updated_at
              )
              VALUES (
                ${runId}, ${input.botId}, ${input.itemId ?? null}, ${input.sourceKind},
                ${input.sourceTaskId ?? null}, ${input.sourceMessageId ?? null},
                ${input.sourceThreadId ?? null}, ${input.groupId ?? null},
                ${input.roomId ?? null}, ${input.groupMessageId ?? null}, ${input.commandId},
                ${input.threadId ?? null}, ${modelSelectionJson}, ${input.contextHash ?? null},
                ${input.automationKind ?? null}, ${input.status},
                ${input.startedAt}, ${input.finishedAt ?? null}, ${input.error ?? null}, ${now}
              )
              ON CONFLICT (run_id) DO UPDATE SET
                status = excluded.status,
                thread_id = COALESCE(excluded.thread_id, bot_runs.thread_id),
                context_hash = COALESCE(excluded.context_hash, bot_runs.context_hash),
                automation_kind = COALESCE(excluded.automation_kind, bot_runs.automation_kind),
                group_id = COALESCE(excluded.group_id, bot_runs.group_id),
                room_id = COALESCE(excluded.room_id, bot_runs.room_id),
                group_message_id = COALESCE(
                  excluded.group_message_id,
                  bot_runs.group_message_id
                ),
                finished_at = COALESCE(excluded.finished_at, bot_runs.finished_at),
                error = excluded.error,
                updated_at = excluded.updated_at
            `;
            yield* sql`
              DELETE FROM bot_runs
              WHERE bot_id = ${input.botId}
                AND run_id NOT IN (
                  SELECT run_id FROM bot_runs
                  WHERE bot_id = ${input.botId}
                  ORDER BY started_at DESC, run_id ASC
                  LIMIT ${BOT_RUN_RETENTION_LIMIT}
                )
            `;
          }),
        ),
      );
      yield* notifyRunsChanged;
      const rows = yield* selectRunRow(runId);
      const row = rows[0];
      if (row === undefined) {
        return yield* storageError(new Error("Bot run was not stored."), input.botId);
      }
      return yield* decodeRunRow(row);
    },
    (effect, input) => effect.pipe(Effect.mapError(mapBotError(input.botId))),
  );

  const finishRun = Effect.fn("BotStore.finishRun")(
    function* (input: BotRunFinishInput) {
      const runId = yield* runIdFor(input.commandId);
      const updated = yield* locks.withLock(
        input.botId,
        sql<{ readonly run_id: string }>`
          UPDATE bot_runs
          SET status = ${input.status},
              finished_at = ${input.finishedAt},
              error = ${input.error ?? null},
              updated_at = ${input.finishedAt}
          WHERE run_id = ${runId} AND bot_id = ${input.botId}
          RETURNING run_id
        `,
      );
      if (updated.length > 0) yield* notifyRunsChanged;
    },
    (effect, input) => effect.pipe(Effect.mapError(mapBotError(input.botId))),
  );

  const listRuns = Effect.fn("BotStore.listRuns")(
    function* (input: BotRunListInput) {
      if (input.botId !== undefined) yield* readBot(input.botId);
      const rows = yield* sql<BotRunRow>`
        SELECT run_id, bot_id, item_id, source_kind, source_task_id, source_message_id,
          source_thread_id, group_id, room_id, group_message_id, command_id, thread_id,
          model_selection_json, context_hash, automation_kind, status, started_at, finished_at,
          error
        FROM bot_runs
        WHERE 1 = 1
        ${input.botId === undefined ? sql`` : sql`AND bot_id = ${input.botId}`}
        ${input.groupId === undefined ? sql`` : sql`AND group_id = ${input.groupId}`}
        ${input.roomId === undefined ? sql`` : sql`AND room_id = ${input.roomId}`}
        ${
          input.groupMessageId === undefined
            ? sql``
            : sql`AND group_message_id = ${input.groupMessageId}`
        }
        ORDER BY started_at DESC, run_id ASC
        LIMIT ${input.limit ?? BOT_RUN_LIST_DEFAULT_LIMIT}
      `.pipe(
        NodeSqliteClient.readOnly,
        Effect.mapError((cause) => storageError(cause, input.botId)),
      );
      const runs = yield* Effect.forEach(rows, decodeRunRow, { concurrency: 1 });
      return { runs } satisfies BotRunListResult;
    },
    (effect, input) => effect.pipe(Effect.mapError(mapBotError(input.botId))),
  );

  const subscribeRuns = (input: BotRunListInput) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const subscription = yield* PubSub.subscribe(runsPubSub);
        return Stream.concat(
          Stream.fromEffect(listRuns(input)),
          Stream.fromSubscription(subscription).pipe(Stream.mapEffect(() => listRuns(input))),
        );
      }),
    );

  const listActiveRuns = Effect.fn("BotStore.listActiveRuns")(
    function* () {
      const rows = yield* sql<BotRunRow>`
        SELECT run_id, bot_id, item_id, source_kind, source_task_id, source_message_id,
          source_thread_id, group_id, room_id, group_message_id, command_id, thread_id,
          model_selection_json, context_hash, automation_kind, status, started_at, finished_at,
          error
        FROM bot_runs
        WHERE status IN ('queued', 'running', 'waiting', 'needs_you')
        ORDER BY started_at ASC, run_id ASC
      `.pipe(
        NodeSqliteClient.readOnly,
        Effect.mapError((cause) => storageError(cause)),
      );
      return yield* Effect.forEach(rows, decodeRunRow, { concurrency: 1 });
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError())),
  );

  const isThreadQuiet = Effect.fn("BotStore.isThreadQuiet")(
    function* (threadId: ThreadId) {
      const association = yield* findThreadAssociation(threadId);
      if (association === null || association.kind === "home") return false;
      if (association.groupId === undefined) return true;
      const rows = yield* sql<{ readonly quiet: number | null }>`
        SELECT json_extract(settings_json, '$.quietByDefault') AS quiet
        FROM bot_groups WHERE group_id = ${association.groupId}
      `.pipe(
        NodeSqliteClient.readOnly,
        Effect.mapError((cause) => storageError(cause)),
      );
      const quiet = rows[0]?.quiet;
      return quiet === null || quiet === undefined ? true : quiet === 1;
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError())),
  );

  const listQuietThreadIds = Effect.fn("BotStore.listQuietThreadIds")(
    function* () {
      const rows = yield* sql<{ readonly thread_id: string }>`
        SELECT DISTINCT t.thread_id
        FROM bot_threads t
        LEFT JOIN bot_groups g ON g.group_id = t.group_id
        WHERE t.kind <> 'home'
          AND (
            t.group_id IS NULL
            OR COALESCE(json_extract(g.settings_json, '$.quietByDefault'), 1) = 1
          )
      `.pipe(
        NodeSqliteClient.readOnly,
        Effect.mapError((cause) => storageError(cause)),
      );
      return rows.map((row) => row.thread_id as ThreadId);
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError())),
  );

  const skillsDirLocked = Effect.fn("BotStore.skillsDirLocked")(function* (
    bot: Bot,
    create: boolean,
  ) {
    const dir = create ? yield* ensureBotDir(bot.id) : yield* checkBotDir(bot.id);
    if (dir === null) return null;
    const realDir = yield* fs.realPath(dir).pipe(Effect.mapError(mapBotError(bot.id)));
    const skillsDir = path.join(dir, "skills");
    let info = yield* lstatOptional(skillsDir);
    if (info === null) {
      if (!create) return null;
      yield* fs
        .makeDirectory(skillsDir, { recursive: true })
        .pipe(Effect.mapError(mapBotError(bot.id)));
      info = yield* lstatOptional(skillsDir);
    }
    if (info === null || info.type !== "Directory") {
      return yield* new BotError({ reason: "path_unsafe", botId: bot.id });
    }
    const realSkills = yield* fs.realPath(skillsDir).pipe(Effect.mapError(mapBotError(bot.id)));
    if (realSkills !== path.join(realDir, "skills")) {
      return yield* new BotError({ reason: "path_unsafe", botId: bot.id });
    }
    return { dir, skillsDir, realSkills };
  });

  const scanSkillsLocked = Effect.fn("BotStore.scanSkillsLocked")(function* (bot: Bot) {
    const root = yield* skillsDirLocked(bot, false);
    if (root === null) return [] as Array<BotSkillSummary>;
    const names = yield* fs
      .readDirectory(root.skillsDir)
      .pipe(Effect.mapError(mapBotError(bot.id)));
    const entries: Array<BotSkillSummary> = [];
    for (const name of names.toSorted()) {
      if (entries.length >= BOT_SKILL_MAX_SKILLS) break;
      if (!isValidBotSkillName(name)) continue;
      const skillDir = path.join(root.skillsDir, name);
      const dirInfo = yield* lstatOptional(skillDir);
      if (dirInfo === null || dirInfo.type !== "Directory") continue;
      const filePath = path.join(skillDir, "SKILL.md");
      const fileInfo = yield* lstatOptional(filePath);
      if (fileInfo === null || fileInfo.type !== "File") continue;
      if (Number(fileInfo.size) > BOT_SKILL_FILE_MAX_BYTES) continue;
      const content = yield* fs.readFileString(filePath).pipe(Effect.mapError(mapBotError(bot.id)));
      if (content.length > BOT_SKILL_FILE_MAX_CHARS) continue;
      const parsed = parseBotSkillFile(name, content);
      if (parsed.malformed) continue;
      entries.push({
        name,
        ...(parsed.description === undefined ? {} : { description: parsed.description }),
        path: botSkillRelativePath(name),
        bytes: new TextEncoder().encode(content).length,
        contentHash: yield* hashText(content),
      });
    }
    return entries;
  });

  const syncSkillsLocked = Effect.fn("BotStore.syncSkillsLocked")(function* (bot: Bot) {
    const entries = yield* scanSkillsLocked(bot);
    const manifestJson = yield* encodeSkillsJson(entries).pipe(
      Effect.mapError((cause) => storageError(cause, bot.id)),
    );
    const manifestHash = yield* hashText(manifestJson);
    const rows = yield* sql<BotSkillRevisionRow>`
      SELECT bot_id, revision, manifest_json, content_hash, created_at
      FROM bot_skill_revisions
      WHERE bot_id = ${bot.id}
      ORDER BY revision DESC LIMIT 1
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.mapError((cause) => storageError(cause, bot.id)),
    );
    const latest = rows[0];
    if (latest !== undefined && latest.content_hash === manifestHash) {
      return { revision: latest.revision, manifestHash, entries };
    }
    const revision = (latest?.revision ?? 0) + 1;
    const now = iso(yield* DateTime.now);
    yield* sql
      .withTransaction(
        Effect.gen(function* () {
          yield* sql`
            INSERT INTO bot_skill_revisions (
              bot_id, revision, manifest_json, content_hash, created_at
            )
            VALUES (${bot.id}, ${revision}, ${manifestJson}, ${manifestHash}, ${now})
          `;
          yield* sql`
            DELETE FROM bot_skill_revisions
            WHERE bot_id = ${bot.id}
              AND revision NOT IN (
                SELECT revision FROM bot_skill_revisions
                WHERE bot_id = ${bot.id}
                ORDER BY revision DESC
                LIMIT ${BOT_SKILL_REVISION_LIMIT}
              )
          `;
        }),
      )
      .pipe(Effect.mapError((cause) => storageError(cause, bot.id)));
    return { revision, manifestHash, entries };
  });

  const listSkills = Effect.fn("BotStore.listSkills")(
    function* (botId: BotId) {
      const bot = yield* readBot(botId);
      const synced = yield* locks.withLock(botId, syncSkillsLocked(bot));
      return {
        botId,
        revision: synced.revision,
        manifestHash: synced.manifestHash,
        skills: synced.entries,
      } satisfies BotSkillListResult;
    },
    (effect, botId) => effect.pipe(Effect.mapError(mapBotError(botId))),
  );

  const readSkill = Effect.fn("BotStore.readSkill")(
    function* (input: { readonly botId: BotId; readonly name: string }) {
      if (!isValidBotSkillName(input.name)) {
        return yield* new BotError({ reason: "invalid_skill", botId: input.botId });
      }
      return yield* locks.withLock(
        input.botId,
        Effect.gen(function* () {
          const bot = yield* readBot(input.botId);
          const root = yield* skillsDirLocked(bot, false);
          if (root === null)
            return yield* new BotError({ reason: "skill_not_found", botId: bot.id });
          const skillDir = path.join(root.skillsDir, input.name);
          const dirInfo = yield* lstatOptional(skillDir);
          if (dirInfo === null)
            return yield* new BotError({ reason: "skill_not_found", botId: bot.id });
          if (dirInfo.type !== "Directory") {
            return yield* new BotError({ reason: "path_unsafe", botId: bot.id });
          }
          const realSkillDir = yield* fs
            .realPath(skillDir)
            .pipe(Effect.mapError(mapBotError(bot.id)));
          if (realSkillDir !== path.join(root.realSkills, input.name)) {
            return yield* new BotError({ reason: "path_unsafe", botId: bot.id });
          }
          const filePath = path.join(skillDir, "SKILL.md");
          const fileInfo = yield* lstatOptional(filePath);
          if (fileInfo === null)
            return yield* new BotError({ reason: "skill_not_found", botId: bot.id });
          if (fileInfo.type !== "File") {
            return yield* new BotError({ reason: "path_unsafe", botId: bot.id });
          }
          if (Number(fileInfo.size) > BOT_SKILL_FILE_MAX_BYTES) {
            return yield* new BotError({ reason: "file_too_large", botId: bot.id });
          }
          const content = yield* fs
            .readFileString(filePath)
            .pipe(Effect.mapError(mapBotError(bot.id)));
          if (
            content.length > BOT_SKILL_FILE_MAX_CHARS ||
            new TextEncoder().encode(content).length > BOT_SKILL_FILE_MAX_BYTES
          ) {
            return yield* new BotError({ reason: "file_too_large", botId: bot.id });
          }
          const synced = yield* syncSkillsLocked(bot);
          return {
            botId: bot.id,
            name: input.name,
            content,
            contentHash: yield* hashText(content),
            revision: synced.revision,
          } satisfies BotSkillReadResult;
        }),
      );
    },
    (effect, input) => effect.pipe(Effect.mapError(mapBotError(input.botId))),
  );

  const writeSkill = Effect.fn("BotStore.writeSkill")(
    function* (input: { readonly botId: BotId; readonly name: string; readonly content: string }) {
      if (!isValidBotSkillName(input.name)) {
        return yield* new BotError({ reason: "invalid_skill", botId: input.botId });
      }
      if (
        input.content.length > BOT_SKILL_FILE_MAX_CHARS ||
        new TextEncoder().encode(input.content).length > BOT_SKILL_FILE_MAX_BYTES ||
        input.content.includes("\u0000") ||
        parseBotSkillFile(input.name, input.content).malformed
      ) {
        return yield* new BotError({ reason: "invalid_skill", botId: input.botId });
      }
      return yield* locks.withLock(
        input.botId,
        Effect.gen(function* () {
          const bot = yield* readBot(input.botId);
          const existing = yield* scanSkillsLocked(bot);
          if (
            !existing.some((entry) => entry.name === input.name) &&
            existing.length >= BOT_SKILL_MAX_SKILLS
          ) {
            return yield* new BotError({ reason: "invalid_skill", botId: bot.id });
          }
          const root = yield* skillsDirLocked(bot, true);
          if (root === null) return yield* new BotError({ reason: "path_unsafe", botId: bot.id });
          const skillDir = path.join(root.skillsDir, input.name);
          let dirInfo = yield* lstatOptional(skillDir);
          if (dirInfo === null) {
            yield* fs
              .makeDirectory(skillDir, { recursive: true })
              .pipe(Effect.mapError(mapBotError(bot.id)));
            dirInfo = yield* lstatOptional(skillDir);
          }
          if (dirInfo === null || dirInfo.type !== "Directory") {
            return yield* new BotError({ reason: "path_unsafe", botId: bot.id });
          }
          const realSkillDir = yield* fs
            .realPath(skillDir)
            .pipe(Effect.mapError(mapBotError(bot.id)));
          if (realSkillDir !== path.join(root.realSkills, input.name)) {
            return yield* new BotError({ reason: "path_unsafe", botId: bot.id });
          }
          const filePath = path.join(skillDir, "SKILL.md");
          const fileInfo = yield* lstatOptional(filePath);
          if (fileInfo !== null && fileInfo.type !== "File") {
            return yield* new BotError({ reason: "path_unsafe", botId: bot.id });
          }
          yield* writeAtomically(filePath, input.content);
          const synced = yield* syncSkillsLocked(bot);
          const skill = synced.entries.find((entry) => entry.name === input.name);
          if (skill === undefined) {
            return yield* new BotError({ reason: "invalid_skill", botId: bot.id });
          }
          const now = iso(yield* DateTime.now);
          yield* sql`
            UPDATE bots SET updated_at = ${now} WHERE bot_id = ${bot.id}
          `.pipe(Effect.mapError((cause) => storageError(cause, bot.id)));
          yield* notifyChanged;
          return {
            botId: bot.id,
            skill,
            revision: synced.revision,
            manifestHash: synced.manifestHash,
          } satisfies BotSkillWriteResult;
        }),
      );
    },
    (effect, input) => effect.pipe(Effect.mapError(mapBotError(input.botId))),
  );

  const deleteSkill = Effect.fn("BotStore.deleteSkill")(
    function* (input: { readonly botId: BotId; readonly name: string }) {
      if (!isValidBotSkillName(input.name)) {
        return yield* new BotError({ reason: "invalid_skill", botId: input.botId });
      }
      return yield* locks.withLock(
        input.botId,
        Effect.gen(function* () {
          const bot = yield* readBot(input.botId);
          const root = yield* skillsDirLocked(bot, false);
          if (root === null)
            return yield* new BotError({ reason: "skill_not_found", botId: bot.id });
          const skillDir = path.join(root.skillsDir, input.name);
          const dirInfo = yield* lstatOptional(skillDir);
          if (dirInfo === null)
            return yield* new BotError({ reason: "skill_not_found", botId: bot.id });
          if (dirInfo.type !== "Directory") {
            return yield* new BotError({ reason: "path_unsafe", botId: bot.id });
          }
          const realSkillDir = yield* fs
            .realPath(skillDir)
            .pipe(Effect.mapError(mapBotError(bot.id)));
          if (realSkillDir !== path.join(root.realSkills, input.name)) {
            return yield* new BotError({ reason: "path_unsafe", botId: bot.id });
          }
          yield* fs
            .remove(skillDir, { recursive: true, force: true })
            .pipe(Effect.mapError(mapBotError(bot.id)));
          const synced = yield* syncSkillsLocked(bot);
          const now = iso(yield* DateTime.now);
          yield* sql`
            UPDATE bots SET updated_at = ${now} WHERE bot_id = ${bot.id}
          `.pipe(Effect.mapError((cause) => storageError(cause, bot.id)));
          yield* notifyChanged;
          return {
            botId: bot.id,
            name: input.name,
            revision: synced.revision,
            manifestHash: synced.manifestHash,
          } satisfies BotSkillDeleteResult;
        }),
      );
    },
    (effect, input) => effect.pipe(Effect.mapError(mapBotError(input.botId))),
  );

  const writeMemoryRevision = Effect.fn("BotStore.writeMemoryRevision")(
    function* (input: {
      readonly botId: BotId;
      readonly content: string;
      readonly source: BotHomeFileSource;
      readonly threadId?: ThreadId;
      readonly expectedRevision?: number;
    }) {
      const botId = input.botId;
      return yield* locks.withLock(
        botId,
        Effect.gen(function* () {
          const bot = yield* readBot(botId);
          if (Array.from(input.content).length > BOT_MEMORY_MAX_CHARS) {
            return yield* new BotError({ reason: "file_too_large", botId });
          }
          if (input.content.includes("\u0000")) {
            return yield* new BotError({ reason: "invalid_content", botId });
          }
          const current = yield* readFileLocked(bot, "memory");
          if (input.expectedRevision !== undefined && input.expectedRevision !== current.revision) {
            return yield* new BotError({ reason: "revision_conflict", botId });
          }
          const dir = yield* ensureBotDir(botId);
          const filePath = path.join(dir, "memory.md");
          const existed = yield* assertWritableFile(filePath, botId);
          const previous = existed ? yield* fs.readFileString(filePath) : null;
          const now = iso(yield* DateTime.now);
          const revision = current.revision + 1;
          const contentHash = yield* hashText(input.content);
          const wrote = yield* Ref.make(false);
          yield* sql
            .withTransaction(
              Effect.gen(function* () {
                yield* sql`
                  INSERT INTO bot_home_revisions (
                    bot_id, kind, revision, content, content_hash, created_at, source, thread_id
                  )
                  VALUES (
                    ${botId}, 'memory', ${revision}, ${input.content}, ${contentHash},
                    ${now}, ${input.source}, ${input.threadId ?? null}
                  )
                `;
                yield* sql`UPDATE bots SET updated_at = ${now} WHERE bot_id = ${botId}`;
                yield* writeAtomically(filePath, input.content);
                yield* Ref.set(wrote, true);
              }),
            )
            .pipe(
              Effect.catch((cause) =>
                Ref.get(wrote).pipe(
                  Effect.flatMap((didWrite) =>
                    didWrite
                      ? (previous === null
                          ? fs.remove(filePath, { force: true })
                          : writeAtomically(filePath, previous)
                        ).pipe(Effect.ignore, Effect.andThen(Effect.fail(cause)))
                      : Effect.fail(cause),
                  ),
                ),
              ),
            );
          yield* notifyChanged;
          return {
            botId,
            kind: "memory",
            content: input.content,
            revision,
            contentHash,
            updatedAt: now,
          } satisfies BotHomeFile;
        }),
      );
    },
    (effect, input) => effect.pipe(Effect.mapError(mapBotError(input.botId))),
  );

  const selectAutomationRow = (botId: BotId, kind: BotAutomationKind) =>
    sql<BotAutomationRow>`
      SELECT bot_id, kind, config_json, last_run_at, last_attempt_at, last_status, last_reason,
        last_run_id, last_suggestion_count, last_applied_revision, last_applied_at, updated_at
      FROM bot_automations WHERE bot_id = ${botId} AND kind = ${kind}
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.mapError((cause) => storageError(cause, botId)),
    );

  const getAutomationState = Effect.fn("BotStore.getAutomationState")(
    function* (input: { readonly botId: BotId; readonly kind: BotAutomationKind }) {
      yield* readBot(input.botId);
      const rows = yield* selectAutomationRow(input.botId, input.kind);
      const row = rows[0];
      return row === undefined ? null : toAutomationState(row);
    },
    (effect, input) => effect.pipe(Effect.mapError(mapBotError(input.botId))),
  );

  const saveAutomationConfig = Effect.fn("BotStore.saveAutomationConfig")(
    function* (input: {
      readonly botId: BotId;
      readonly kind: BotAutomationKind;
      readonly configJson: string;
    }) {
      yield* readBot(input.botId);
      const now = iso(yield* DateTime.now);
      yield* sql`
        INSERT INTO bot_automations (bot_id, kind, config_json, updated_at)
        VALUES (${input.botId}, ${input.kind}, ${input.configJson}, ${now})
        ON CONFLICT (bot_id, kind) DO UPDATE SET
          config_json = excluded.config_json,
          updated_at = excluded.updated_at
      `.pipe(Effect.mapError((cause) => storageError(cause, input.botId)));
      yield* sql`
        UPDATE bots SET updated_at = ${now} WHERE bot_id = ${input.botId}
      `.pipe(Effect.mapError((cause) => storageError(cause, input.botId)));
      yield* notifyChanged;
      const rows = yield* selectAutomationRow(input.botId, input.kind);
      const row = rows[0];
      if (row === undefined)
        return yield* storageError(new Error("Automation was not stored."), input.botId);
      return toAutomationState(row);
    },
    (effect, input) => effect.pipe(Effect.mapError(mapBotError(input.botId))),
  );

  const recordAutomationRun = Effect.fn("BotStore.recordAutomationRun")(
    function* (input: {
      readonly botId: BotId;
      readonly kind: BotAutomationKind;
      readonly status: string;
      readonly reason?: string;
      readonly runId?: BotRunId;
      readonly suggestionCount?: number;
      readonly appliedRevision?: number;
      readonly appliedAt?: string;
      readonly markAttempt?: boolean;
      readonly at: string;
    }) {
      const markAttempt = input.markAttempt === false ? 0 : 1;
      yield* sql`
        UPDATE bot_automations SET
          last_run_at = CASE WHEN ${input.status} = 'skipped' THEN last_run_at ELSE ${input.at} END,
          last_attempt_at = CASE WHEN ${markAttempt} = 1 THEN ${input.at} ELSE last_attempt_at END,
          last_status = ${input.status},
          last_reason = ${input.reason ?? null},
          last_run_id = COALESCE(${input.runId ?? null}, last_run_id),
          last_suggestion_count = COALESCE(${input.suggestionCount ?? null}, last_suggestion_count),
          last_applied_revision = COALESCE(${input.appliedRevision ?? null}, last_applied_revision),
          last_applied_at = COALESCE(${input.appliedAt ?? null}, last_applied_at),
          updated_at = ${input.at}
        WHERE bot_id = ${input.botId} AND kind = ${input.kind}
      `.pipe(
        Effect.asVoid,
        Effect.mapError((cause) => storageError(cause, input.botId)),
      );
      yield* sql`
        UPDATE bots SET updated_at = ${input.at} WHERE bot_id = ${input.botId}
      `.pipe(Effect.mapError((cause) => storageError(cause, input.botId)));
      yield* notifyChanged;
    },
    (effect, input) => effect.pipe(Effect.mapError(mapBotError(input.botId))),
  );

  const SUGGESTION_COLUMNS = sql`suggestion_id, bot_id, title, summary, evidence_json,
    suggested_action, suggested_action_kind, status, source, run_id, created_at, updated_at,
    dismissed_at, converted_at, converted_item_id, converted_thread_id`;

  const selectSuggestionRow = (suggestionId: BotSuggestionId) =>
    sql<BotSuggestionRow>`
      SELECT ${SUGGESTION_COLUMNS} FROM bot_suggestions WHERE suggestion_id = ${suggestionId}
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.mapError((cause) => storageError(cause)),
    );

  const findSuggestion = Effect.fn("BotStore.findSuggestion")(
    function* (suggestionId: BotSuggestionId) {
      const rows = yield* selectSuggestionRow(suggestionId);
      const row = rows[0];
      return row === undefined ? null : yield* toSuggestion(row);
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError())),
  );

  const listSuggestions = Effect.fn("BotStore.listSuggestions")(
    function* (input: BotSuggestionListInput) {
      if (input.botId !== undefined) yield* readBot(input.botId);
      const rows = yield* sql<BotSuggestionRow>`
        SELECT ${SUGGESTION_COLUMNS} FROM bot_suggestions
        WHERE 1 = 1
        ${input.botId === undefined ? sql`` : sql`AND bot_id = ${input.botId}`}
        ${input.status === undefined ? sql`` : sql`AND status = ${input.status}`}
        ORDER BY updated_at DESC, suggestion_id ASC
        LIMIT ${input.limit ?? BOT_SUGGESTION_LIST_DEFAULT_LIMIT}
      `.pipe(
        NodeSqliteClient.readOnly,
        Effect.mapError((cause) => storageError(cause, input.botId)),
      );
      const suggestions = yield* Effect.forEach(rows, toSuggestion, { concurrency: 1 });
      return { suggestions } satisfies BotSuggestionListResult;
    },
    (effect, input) => effect.pipe(Effect.mapError(mapBotError(input.botId))),
  );

  const subscribeSuggestions = (input: BotSuggestionListInput) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const subscription = yield* PubSub.subscribe(suggestionsPubSub);
        return Stream.concat(
          Stream.fromEffect(listSuggestions(input)),
          Stream.fromSubscription(subscription).pipe(
            Stream.mapEffect(() => listSuggestions(input)),
          ),
        );
      }),
    );

  const createSuggestion = Effect.fn("BotStore.createSuggestion")(
    function* (input: {
      readonly id: BotSuggestionId;
      readonly botId: BotId;
      readonly title: string;
      readonly summary: string;
      readonly evidence: ReadonlyArray<BotSuggestionEvidence>;
      readonly suggestedAction: string;
      readonly suggestedActionKind?: BotSuggestionActionKind;
      readonly source?: BotSuggestionSource;
      readonly runId?: BotRunId;
      readonly createdAt?: string;
    }) {
      yield* readBot(input.botId);
      return yield* locks.withLock(
        input.botId,
        Effect.gen(function* () {
          const now = input.createdAt ?? iso(yield* DateTime.now);
          const evidenceJson = yield* encodeEvidenceJson(input.evidence).pipe(
            Effect.mapError((cause) => storageError(cause, input.botId)),
          );
          const existingRows = yield* sql<BotSuggestionRow>`
            SELECT ${SUGGESTION_COLUMNS} FROM bot_suggestions
            WHERE bot_id = ${input.botId} AND status = 'new' AND title = ${input.title}
            ORDER BY updated_at DESC LIMIT 1
          `.pipe(
            NodeSqliteClient.readOnly,
            Effect.mapError((cause) => storageError(cause, input.botId)),
          );
          const existing = existingRows[0];
          if (existing !== undefined) {
            yield* sql`
              UPDATE bot_suggestions SET
                summary = ${input.summary},
                evidence_json = ${evidenceJson},
                suggested_action = ${input.suggestedAction},
                suggested_action_kind = ${input.suggestedActionKind ?? null},
                source = ${input.source ?? existing.source},
                run_id = ${input.runId ?? existing.run_id},
                updated_at = ${now}
              WHERE suggestion_id = ${existing.suggestion_id}
            `.pipe(Effect.mapError((cause) => storageError(cause, input.botId)));
            const updatedRows = yield* selectSuggestionRow(
              existing.suggestion_id as BotSuggestionId,
            );
            const row = updatedRows[0];
            if (row === undefined) {
              return yield* storageError(new Error("Suggestion was not updated."), input.botId);
            }
            yield* notifySuggestionsChanged;
            return yield* toSuggestion(row);
          }
          yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* sql`
                INSERT INTO bot_suggestions (
                  suggestion_id, bot_id, title, summary, evidence_json, suggested_action,
                  suggested_action_kind, status, source, run_id, created_at, updated_at
                )
                VALUES (
                  ${input.id}, ${input.botId}, ${input.title}, ${input.summary}, ${evidenceJson},
                  ${input.suggestedAction}, ${input.suggestedActionKind ?? null}, 'new',
                  ${input.source ?? null}, ${input.runId ?? null}, ${now}, ${now}
                )
              `;
              yield* sql`
                DELETE FROM bot_suggestions
                WHERE bot_id = ${input.botId}
                  AND suggestion_id NOT IN (
                    SELECT suggestion_id FROM bot_suggestions
                    WHERE bot_id = ${input.botId}
                    ORDER BY updated_at DESC, suggestion_id ASC
                    LIMIT ${BOT_SUGGESTION_RETENTION_LIMIT}
                  )
              `;
            }),
          );
          const rows = yield* selectSuggestionRow(input.id);
          const row = rows[0];
          if (row === undefined) {
            return yield* storageError(new Error("Suggestion was not stored."), input.botId);
          }
          yield* notifySuggestionsChanged;
          return yield* toSuggestion(row);
        }),
      );
    },
    (effect, input) => effect.pipe(Effect.mapError(mapBotError(input.botId))),
  );

  const updateSuggestion = Effect.fn("BotStore.updateSuggestion")(
    function* (input: {
      readonly suggestionId: BotSuggestionId;
      readonly title?: string;
      readonly summary?: string;
      readonly evidence?: ReadonlyArray<BotSuggestionEvidence>;
      readonly suggestedAction?: string;
      readonly suggestedActionKind?: BotSuggestionActionKind;
    }) {
      const initial = (yield* selectSuggestionRow(input.suggestionId))[0];
      if (initial === undefined) return yield* new BotError({ reason: "suggestion_not_found" });
      const botId = initial.bot_id as BotId;
      return yield* locks.withLock(
        botId,
        Effect.gen(function* () {
          const rows = yield* selectSuggestionRow(input.suggestionId);
          const row = rows[0];
          if (row === undefined) {
            return yield* new BotError({ reason: "suggestion_not_found", botId });
          }
          if (row.status !== "new") {
            return yield* new BotError({ reason: "invalid_suggestion", botId });
          }
          const now = iso(yield* DateTime.now);
          const evidenceJson =
            input.evidence === undefined
              ? row.evidence_json
              : yield* encodeEvidenceJson(input.evidence).pipe(
                  Effect.mapError((cause) => storageError(cause, botId)),
                );
          yield* sql`
            UPDATE bot_suggestions SET
              title = ${input.title ?? row.title},
              summary = ${input.summary ?? row.summary},
              evidence_json = ${evidenceJson},
              suggested_action = ${input.suggestedAction ?? row.suggested_action},
              suggested_action_kind = ${input.suggestedActionKind ?? row.suggested_action_kind},
              updated_at = ${now}
            WHERE suggestion_id = ${input.suggestionId}
          `.pipe(Effect.mapError((cause) => storageError(cause, botId)));
          const updatedRows = yield* selectSuggestionRow(input.suggestionId);
          const updated = updatedRows[0];
          if (updated === undefined) {
            return yield* storageError(new Error("Suggestion was not updated."), botId);
          }
          yield* notifySuggestionsChanged;
          return yield* toSuggestion(updated);
        }),
      );
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError())),
  );

  const dismissSuggestion = Effect.fn("BotStore.dismissSuggestion")(
    function* (input: { readonly suggestionId: BotSuggestionId }) {
      const initial = (yield* selectSuggestionRow(input.suggestionId))[0];
      if (initial === undefined) return yield* new BotError({ reason: "suggestion_not_found" });
      const botId = initial.bot_id as BotId;
      return yield* locks.withLock(
        botId,
        Effect.gen(function* () {
          const rows = yield* selectSuggestionRow(input.suggestionId);
          const row = rows[0];
          if (row === undefined) {
            return yield* new BotError({ reason: "suggestion_not_found", botId });
          }
          if (row.status === "converted") {
            return yield* new BotError({ reason: "invalid_suggestion", botId });
          }
          if (row.status === "dismissed") return yield* toSuggestion(row);
          const now = iso(yield* DateTime.now);
          yield* sql`
            UPDATE bot_suggestions
            SET status = 'dismissed', dismissed_at = ${now}, updated_at = ${now}
            WHERE suggestion_id = ${input.suggestionId}
          `.pipe(Effect.mapError((cause) => storageError(cause, botId)));
          const updatedRows = yield* selectSuggestionRow(input.suggestionId);
          const updated = updatedRows[0];
          if (updated === undefined) {
            return yield* storageError(new Error("Suggestion was not updated."), botId);
          }
          yield* notifySuggestionsChanged;
          return yield* toSuggestion(updated);
        }),
      );
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError())),
  );

  const markSuggestionConverted = Effect.fn("BotStore.markSuggestionConverted")(
    function* (input: {
      readonly suggestionId: BotSuggestionId;
      readonly itemId?: BotItemId;
      readonly threadId?: ThreadId;
    }) {
      const initial = (yield* selectSuggestionRow(input.suggestionId))[0];
      if (initial === undefined) return yield* new BotError({ reason: "suggestion_not_found" });
      const botId = initial.bot_id as BotId;
      return yield* locks.withLock(
        botId,
        Effect.gen(function* () {
          const rows = yield* selectSuggestionRow(input.suggestionId);
          const row = rows[0];
          if (row === undefined) {
            return yield* new BotError({ reason: "suggestion_not_found", botId });
          }
          if (row.status === "dismissed") {
            return yield* new BotError({ reason: "invalid_suggestion", botId });
          }
          if (row.status === "converted") {
            return yield* toSuggestion(row);
          }
          const now = iso(yield* DateTime.now);
          yield* sql`
            UPDATE bot_suggestions SET
              status = 'converted',
              converted_at = ${now},
              converted_item_id = ${input.itemId ?? null},
              converted_thread_id = ${input.threadId ?? null},
              updated_at = ${now}
            WHERE suggestion_id = ${input.suggestionId}
          `.pipe(Effect.mapError((cause) => storageError(cause, botId)));
          const updatedRows = yield* selectSuggestionRow(input.suggestionId);
          const updated = updatedRows[0];
          if (updated === undefined) {
            return yield* storageError(new Error("Suggestion was not updated."), botId);
          }
          yield* notifySuggestionsChanged;
          return yield* toSuggestion(updated);
        }),
      );
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError())),
  );

  const getToolPolicy = Effect.fn("BotStore.getToolPolicy")(
    function* (botId: BotId) {
      yield* readBot(botId);
      const rows = yield* sql<BotToolPolicyRow>`
        SELECT bot_id, policy_json, updated_at FROM bot_tool_policies WHERE bot_id = ${botId}
      `.pipe(
        NodeSqliteClient.readOnly,
        Effect.mapError((cause) => storageError(cause, botId)),
      );
      const row = rows[0];
      if (row === undefined) return null;
      return yield* decodeToolPolicyJson(row.policy_json).pipe(
        Effect.mapError((cause) => storageError(cause, botId)),
      );
    },
    (effect, botId) => effect.pipe(Effect.mapError(mapBotError(botId))),
  );

  const setToolPolicy = Effect.fn("BotStore.setToolPolicy")(
    function* (input: { readonly botId: BotId; readonly policy: BotToolPolicy }) {
      yield* readBot(input.botId);
      const policyJson = yield* encodeToolPolicyJson(input.policy).pipe(
        Effect.mapError((cause) => storageError(cause, input.botId)),
      );
      const now = iso(yield* DateTime.now);
      yield* sql`
        INSERT INTO bot_tool_policies (bot_id, policy_json, updated_at)
        VALUES (${input.botId}, ${policyJson}, ${now})
        ON CONFLICT (bot_id) DO UPDATE SET
          policy_json = excluded.policy_json,
          updated_at = excluded.updated_at
      `.pipe(Effect.mapError((cause) => storageError(cause, input.botId)));
      yield* sql`
        UPDATE bots SET updated_at = ${now} WHERE bot_id = ${input.botId}
      `.pipe(Effect.mapError((cause) => storageError(cause, input.botId)));
      yield* notifyChanged;
      return input.policy;
    },
    (effect, input) => effect.pipe(Effect.mapError(mapBotError(input.botId))),
  );

  const recordImport = Effect.fn("BotStore.recordImport")(
    function* (input: {
      readonly botId: BotId;
      readonly sourcePath: string;
      readonly layout: BotImportLayout;
      readonly planHash: string;
    }) {
      yield* readBot(input.botId);
      const existing = yield* sql<{ readonly import_id: string }>`
        SELECT import_id FROM bot_imports
        WHERE bot_id = ${input.botId} AND plan_hash = ${input.planHash}
        ORDER BY imported_at ASC LIMIT 1
      `.pipe(
        NodeSqliteClient.readOnly,
        Effect.mapError((cause) => storageError(cause, input.botId)),
      );
      if (existing[0] !== undefined) return { importId: existing[0].import_id };
      const importId = `bot-import-${yield* random.uuidV4()}`;
      const now = iso(yield* DateTime.now);
      yield* sql`
        INSERT INTO bot_imports (
          import_id, bot_id, source_path, layout, plan_hash, untrusted, imported_at
        )
        VALUES (
          ${importId}, ${input.botId}, ${input.sourcePath}, ${input.layout}, ${input.planHash}, 1,
          ${now}
        )
        ON CONFLICT (bot_id, plan_hash) DO NOTHING
      `.pipe(Effect.mapError((cause) => storageError(cause, input.botId)));
      const stored = yield* sql<{ readonly import_id: string }>`
        SELECT import_id FROM bot_imports
        WHERE bot_id = ${input.botId} AND plan_hash = ${input.planHash}
        ORDER BY imported_at ASC LIMIT 1
      `.pipe(
        NodeSqliteClient.readOnly,
        Effect.mapError((cause) => storageError(cause, input.botId)),
      );
      return { importId: stored[0]?.import_id ?? importId };
    },
    (effect, input) => effect.pipe(Effect.mapError(mapBotError(input.botId))),
  );

  return BotStore.of({
    list,
    get,
    find,
    subscribe,
    notifyChanged,
    upsert,
    updateDefaults,
    delete: deleteBot,
    readHomeFile,
    writeHomeFile,
    appendMemory,
    listRevisions,
    contextSnapshot,
    findThreadAssociation,
    findDeletedThreadBotId,
    recordThreadAssociation,
    removeThreadAssociation,
    setHomeThread,
    listItems,
    findItem,
    subscribeItems,
    upsertItem,
    deleteItem,
    handoffItem,
    findHandoff,
    findItemReply,
    findItemRequest,
    listItemRequestAssociations,
    listRuntimeRequestClaims,
    setItemRequestAssociation,
    reconcileItemRuntimeRequest,
    completeItemReply,
    recordRun,
    finishRun,
    listRuns,
    subscribeRuns,
    listActiveRuns,
    isThreadQuiet,
    listQuietThreadIds,
    getAutomationState,
    saveAutomationConfig,
    recordAutomationRun,
    listSuggestions,
    findSuggestion,
    subscribeSuggestions,
    createSuggestion,
    updateSuggestion,
    dismissSuggestion,
    markSuggestionConverted,
    writeMemoryRevision,
    listSkills,
    readSkill,
    writeSkill,
    deleteSkill,
    getToolPolicy,
    setToolPolicy,
    recordImport,
  });
});

export const layer = Layer.effect(BotStore, make);
