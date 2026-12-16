import {
  BOT_CONTEXT_MEMORY_MAX_CHARS,
  BOT_CONTEXT_SOUL_MAX_CHARS,
  BOT_MEMORY_MAX_CHARS,
  BOT_SOUL_MAX_CHARS,
  BotError,
  BotHandoffId,
  BotItemId,
  BotRunId,
  BotSettings,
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
  type BotHomeFileWriteInput,
  type BotId,
  type BotItem,
  type BotItemAssignee,
  type BotItemDeleteInput,
  type BotItemDeleteResult,
  type BotItemHandoffInput,
  type BotItemHandoffResult,
  type BotItemListInput,
  type BotItemListResult,
  type BotItemStatus,
  type BotItemUpsertResult,
  type BotItemUpsertServiceInput,
  type BotListResult,
  type BotMutationResult,
  type BotRun,
  type BotRunListInput,
  type BotRunListResult,
  type BotRunSourceKind,
  type BotRunStatus,
  type BotThreadAssociation,
  type BotThreadKind,
  type BotUpsertServiceInput,
  type CommandId,
  type MessageId,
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
  readonly updated_at: string;
}

interface BotItemRow {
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
  readonly command_id: string;
  readonly thread_id: string | null;
  readonly model_selection_json: string;
  readonly context_hash: string | null;
  readonly status: string;
  readonly started_at: string;
  readonly finished_at: string | null;
  readonly error: string | null;
}

export interface BotRunRecordInput {
  readonly botId: BotId;
  readonly itemId?: BotItemId;
  readonly sourceKind: BotRunSourceKind;
  readonly sourceTaskId?: ScheduledTaskId;
  readonly sourceMessageId?: MessageId;
  readonly sourceThreadId?: ThreadId;
  readonly commandId: CommandId;
  readonly threadId?: ThreadId;
  readonly modelSelection: ModelSelection;
  readonly contextHash?: string | null;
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
const decodeSuggestedRepliesJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Array(Schema.String)),
);
const encodeModelSelectionJson = Schema.encodeEffect(Schema.fromJsonString(ModelSelection));
const encodeWorkspaceStrategyJson = Schema.encodeEffect(
  Schema.fromJsonString(OrchestrationV2ThreadLaunchWorkspaceStrategy),
);
const encodeSettingsJson = Schema.encodeEffect(Schema.fromJsonString(BotSettings));
const encodeSuggestedRepliesJson = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Array(Schema.String)),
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
      commandId: row.command_id as CommandId,
      ...(row.thread_id === null ? {} : { threadId: row.thread_id as ThreadId }),
      modelSelection,
      contextHash: row.context_hash,
      status: row.status as BotRunStatus,
      startedAt: row.started_at,
      ...(row.finished_at === null ? {} : { finishedAt: row.finished_at }),
      ...(row.error === null ? {} : { error: row.error }),
    } satisfies BotRun;
  },
  (effect) => effect.pipe(Effect.mapError(mapBotError())),
);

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

export class BotStore extends Context.Service<
  BotStore,
  {
    readonly list: () => Effect.Effect<BotListResult, BotError>;
    readonly get: (botId: BotId) => Effect.Effect<BotGetResult, BotError>;
    readonly find: (botId: BotId) => Effect.Effect<Bot | null, BotError>;
    readonly subscribe: () => Stream.Stream<BotListResult, BotError>;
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
    readonly recordThreadAssociation: (input: {
      readonly threadId: ThreadId;
      readonly botId: BotId;
      readonly kind: BotThreadKind;
      readonly contextHash?: string | null;
      readonly sourceThreadId?: ThreadId | null;
    }) => Effect.Effect<void, BotError>;
    readonly removeThreadAssociation: (threadId: ThreadId) => Effect.Effect<void, BotError>;
    readonly setHomeThread: (input: {
      readonly botId: BotId;
      readonly threadId: ThreadId | null;
      readonly contextHash?: string;
      readonly sourceThreadId?: ThreadId | null;
    }) => Effect.Effect<void, BotError>;
    readonly listItems: (input: BotItemListInput) => Effect.Effect<BotItemListResult, BotError>;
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
    readonly recordRun: (input: BotRunRecordInput) => Effect.Effect<BotRun, BotError>;
    readonly finishRun: (input: BotRunFinishInput) => Effect.Effect<void, BotError>;
    readonly listRuns: (input: BotRunListInput) => Effect.Effect<BotRunListResult, BotError>;
    readonly subscribeRuns: (input: BotRunListInput) => Stream.Stream<BotRunListResult, BotError>;
    readonly recoverInterruptedRuns: () => Effect.Effect<void, BotError>;
    readonly isThreadQuiet: (threadId: ThreadId) => Effect.Effect<boolean, BotError>;
    readonly listQuietThreadIds: () => Effect.Effect<ReadonlyArray<ThreadId>, BotError>;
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
  const botsRoot = path.join(config.stateDir, "bots");

  const hashText = (text: string) =>
    digest
      .digestHex(Digest.sha256, new TextEncoder().encode(text))
      .pipe(Effect.mapError((cause) => storageError(cause)));

  const notifyChanged = PubSub.publish(changesPubSub, undefined).pipe(Effect.asVoid);
  const notifyRunsChanged = PubSub.publish(runsPubSub, undefined).pipe(Effect.asVoid);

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
      SELECT thread_id, bot_id, kind, context_hash, source_thread_id, updated_at
      FROM bot_threads
      ${botId === undefined ? sql`` : sql`WHERE bot_id = ${botId}`}
      ORDER BY bot_id ASC, updated_at DESC, thread_id ASC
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
              if (existing !== null && existing.homeProjectId !== input.homeProjectId) {
                yield* sql`
                  DELETE FROM bot_threads
                  WHERE bot_id = ${botId} AND kind = 'home'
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
          yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* sql`
                UPDATE scheduled_tasks
                SET bot_id = NULL, inherits_bot_defaults = 0
                WHERE bot_id = ${botId}
              `;
              yield* sql`DELETE FROM bot_handoffs WHERE bot_id = ${botId}`;
              yield* sql`DELETE FROM bot_items WHERE bot_id = ${botId}`;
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
          const soul = truncateContextText(soulFile.content, BOT_CONTEXT_SOUL_MAX_CHARS);
          const memory = truncateContextText(memoryFile.content, BOT_CONTEXT_MEMORY_MAX_CHARS);
          const snapshotBasis = {
            botId: bot.id,
            name: bot.name,
            purpose: bot.purpose,
            soul: { content: soul.content, revision: soulFile.revision },
            memory: { content: memory.content, revision: memoryFile.revision },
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
        SELECT thread_id, bot_id, kind, context_hash, source_thread_id, updated_at
        FROM bot_threads WHERE thread_id = ${threadId}
      `.pipe(NodeSqliteClient.readOnly);
      const row = rows[0];
      return row === undefined ? null : toAssociation(row);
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
    }) {
      const now = iso(yield* DateTime.now);
      yield* sql`
        INSERT INTO bot_threads (
          thread_id, bot_id, kind, context_hash, source_thread_id, updated_at
        )
        VALUES (
          ${input.threadId}, ${input.botId}, ${input.kind}, ${input.contextHash ?? null},
          ${input.sourceThreadId ?? null}, ${now}
        )
        ON CONFLICT (thread_id) DO UPDATE SET
          bot_id = excluded.bot_id,
          kind = CASE
            WHEN bot_threads.bot_id = excluded.bot_id THEN bot_threads.kind
            ELSE excluded.kind
          END,
          context_hash = COALESCE(excluded.context_hash, bot_threads.context_hash),
          source_thread_id = COALESCE(excluded.source_thread_id, bot_threads.source_thread_id),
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

  const runIdFor = Effect.fnUntraced(function* (commandId: CommandId) {
    return BotRunId.make(`bot-run-${(yield* hashText(`bot-run:${commandId}`)).slice(0, 32)}`);
  });

  const selectRunRow = (runId: BotRunId) =>
    sql<BotRunRow>`
      SELECT run_id, bot_id, item_id, source_kind, source_task_id, source_message_id,
        source_thread_id, command_id, thread_id, model_selection_json, context_hash, status,
        started_at, finished_at, error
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
                source_thread_id, command_id, thread_id, model_selection_json, context_hash,
                status, started_at, finished_at, error, updated_at
              )
              VALUES (
                ${runId}, ${input.botId}, ${input.itemId ?? null}, ${input.sourceKind},
                ${input.sourceTaskId ?? null}, ${input.sourceMessageId ?? null},
                ${input.sourceThreadId ?? null}, ${input.commandId}, ${input.threadId ?? null},
                ${modelSelectionJson}, ${input.contextHash ?? null}, ${input.status},
                ${input.startedAt}, ${input.finishedAt ?? null}, ${input.error ?? null}, ${now}
              )
              ON CONFLICT (run_id) DO UPDATE SET
                status = excluded.status,
                thread_id = COALESCE(excluded.thread_id, bot_runs.thread_id),
                context_hash = COALESCE(excluded.context_hash, bot_runs.context_hash),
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
          source_thread_id, command_id, thread_id, model_selection_json, context_hash, status,
          started_at, finished_at, error
        FROM bot_runs
        ${input.botId === undefined ? sql`` : sql`WHERE bot_id = ${input.botId}`}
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

  const isThreadQuiet = Effect.fn("BotStore.isThreadQuiet")(
    function* (threadId: ThreadId) {
      const association = yield* findThreadAssociation(threadId);
      return association !== null && association.kind !== "home";
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError())),
  );

  const listQuietThreadIds = Effect.fn("BotStore.listQuietThreadIds")(
    function* () {
      const rows = yield* sql<{ readonly thread_id: string }>`
        SELECT DISTINCT thread_id FROM bot_threads WHERE kind <> 'home'
      `.pipe(
        NodeSqliteClient.readOnly,
        Effect.mapError((cause) => storageError(cause)),
      );
      return rows.map((row) => row.thread_id as ThreadId);
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError())),
  );

  const recoverInterruptedRuns = Effect.fn("BotStore.recoverInterruptedRuns")(
    function* () {
      const now = iso(yield* DateTime.now);
      const rows = yield* sql<{ readonly run_id: string }>`
        UPDATE bot_runs
        SET status = 'failed',
            finished_at = ${now},
            error = 'Run was interrupted by a server restart.',
            updated_at = ${now}
        WHERE status IN ('queued', 'running', 'waiting', 'needs_you')
        RETURNING run_id
      `.pipe(Effect.mapError((cause) => storageError(cause)));
      if (rows.length > 0) yield* notifyRunsChanged;
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError())),
  );

  yield* recoverInterruptedRuns().pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("Could not recover interrupted bot runs.", { cause }),
    ),
  );

  return BotStore.of({
    list,
    get,
    find,
    subscribe,
    upsert,
    updateDefaults,
    delete: deleteBot,
    readHomeFile,
    writeHomeFile,
    appendMemory,
    listRevisions,
    contextSnapshot,
    findThreadAssociation,
    recordThreadAssociation,
    removeThreadAssociation,
    setHomeThread,
    listItems,
    subscribeItems,
    upsertItem,
    deleteItem,
    handoffItem,
    recordRun,
    finishRun,
    listRuns,
    subscribeRuns,
    recoverInterruptedRuns,
    isThreadQuiet,
    listQuietThreadIds,
  });
});

export const layer = Layer.effect(BotStore, make);
