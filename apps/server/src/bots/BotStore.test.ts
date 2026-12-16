import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  BOT_MEMORY_MAX_CHARS,
  BotError,
  BotId,
  ProjectId,
  ProviderInstanceId,
  isBotError,
  type BotUpsertInput,
} from "@t3tools/contracts";
import { symlinksSupported } from "@t3tools/shared/testing/symlinks";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as BotStore from "./BotStore.ts";

const platform = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);
const layerStore = BotStore.layer.pipe(
  Layer.provideMerge(SqlitePersistence.layerMemory),
  Layer.provideMerge(
    ServerConfig.layerTest(process.cwd(), { prefix: "t3-bots-store-" }).pipe(
      Layer.provideMerge(platform),
    ),
  ),
);

const botId = BotId.make("bot-store-test");
const botInput: BotUpsertInput = {
  name: "Reviewer",
  purpose: "Review changes",
  homeProjectId: ProjectId.make("project-1"),
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
  runtimeMode: "auto",
  interactionMode: "default",
  workspaceStrategy: { type: "root" },
};

const expectBotError = (effect: Effect.Effect<unknown, BotError>, reason: BotError["reason"]) =>
  Effect.exit(effect).pipe(
    Effect.map((exit) => {
      assert.isTrue(Exit.isFailure(exit));
      if (Exit.isFailure(exit)) {
        const error = Cause.squash(exit.cause);
        assert.isTrue(isBotError(error));
        if (isBotError(error)) assert.equal(error.reason, reason);
      }
    }),
  );

const createBot = (store: BotStore.BotStore["Service"]) => store.upsert({ ...botInput, id: botId });

it.effect("creates, updates, reads, and deletes a bot with versioned home files", () =>
  Effect.gen(function* () {
    const store = yield* BotStore.BotStore;

    const created = yield* createBot(store);
    assert.equal(created.bot.id, botId);
    assert.isNull(created.bot.homeThreadId);
    assert.deepEqual((yield* store.get(botId)).soul.content, "");
    assert.equal((yield* store.get(botId)).soul.revision, 0);

    const soul = yield* store.writeHomeFile({
      botId,
      kind: "soul",
      content: "Be concise.",
      expectedRevision: 0,
    });
    assert.equal(soul.revision, 1);
    yield* expectBotError(
      store.writeHomeFile({ botId, kind: "soul", content: "Stale", expectedRevision: 0 }),
      "revision_conflict",
    );
    const updated = yield* store.writeHomeFile({
      botId,
      kind: "soul",
      content: "Be direct.",
      expectedRevision: 1,
    });
    assert.equal(updated.revision, 2);
    assert.notEqual(updated.contentHash, soul.contentHash);

    const memory = yield* store.appendMemory({
      botId,
      text: "Prefers small diffs.",
      threadId: "thread-1" as never,
    });
    assert.equal(memory.kind, "memory");
    assert.equal(memory.revision, 1);
    const revisions = yield* store.listRevisions({ botId, kind: "memory" });
    assert.equal(revisions.revisions.length, 1);
    assert.equal(revisions.revisions[0]?.source, "agent");
    assert.equal(revisions.revisions[0]?.threadId, "thread-1");
    assert.equal((yield* store.listRevisions({ botId, kind: "soul" })).revisions.length, 2);

    const renamed = yield* store.upsert({
      ...botInput,
      id: botId,
      name: "Reviewer 2",
      requireExisting: true,
    });
    assert.equal(renamed.bot.name, "Reviewer 2");
    assert.equal(renamed.bot.createdAt, created.bot.createdAt);
    assert.equal((yield* store.list()).bots.length, 1);

    yield* store.delete({ botId });
    assert.isNull(yield* store.find(botId));
    yield* expectBotError(store.get(botId), "not_found");
    const config = yield* ServerConfig.ServerConfig;
    const path = yield* Path.Path;
    const fs = yield* FileSystem.FileSystem;
    assert.isFalse(yield* fs.exists(path.join(config.stateDir, "bots", botId)));
  }).pipe(Effect.provide(layerStore)),
);

it.effect("serializes concurrent memory appends into ordered revisions", () =>
  Effect.gen(function* () {
    const store = yield* BotStore.BotStore;
    yield* createBot(store);
    const threadId = "thread-1" as never;
    yield* Effect.all(
      Array.from({ length: 5 }, (_, index) =>
        store.appendMemory({ botId, text: `note-${index}`, threadId }),
      ),
      { concurrency: "unbounded" },
    );
    const memory = yield* store.readHomeFile({ botId, kind: "memory" });
    const lines = memory.content.split("\n");
    assert.lengthOf(lines, 5);
    assert.deepEqual(lines.toSorted(), ["note-0", "note-1", "note-2", "note-3", "note-4"]);
    const revisions = (yield* store.listRevisions({ botId, kind: "memory" })).revisions;
    assert.deepEqual(
      revisions.map((revision) => revision.revision),
      [5, 4, 3, 2, 1],
    );
    assert.isTrue(revisions.every((revision) => revision.threadId === threadId));
  }).pipe(Effect.provide(layerStore)),
);

it.effect("bounds context snapshots and changes their hash with the home files", () =>
  Effect.gen(function* () {
    const store = yield* BotStore.BotStore;
    yield* createBot(store);
    const soul = "s".repeat(13_000);
    yield* store.writeHomeFile({ botId, kind: "soul", content: soul });
    const first = yield* store.contextSnapshot(botId);
    assert.isTrue(first.truncated);
    assert.include(first.soul.content, "[… truncated]");
    assert.isBelow(first.soul.content.length, soul.length);
    assert.equal(first.soul.revision, 1);

    const same = yield* store.contextSnapshot(botId);
    assert.equal(same.hash, first.hash);
    yield* store.appendMemory({ botId, text: "Remember this." });
    const next = yield* store.contextSnapshot(botId);
    assert.notEqual(next.hash, first.hash);
    assert.include(next.memory.content, "Remember this.");
    assert.equal(next.memory.revision, 1);
  }).pipe(Effect.provide(layerStore)),
);

it.effect("records thread associations and updates their context hash", () =>
  Effect.gen(function* () {
    const store = yield* BotStore.BotStore;
    yield* createBot(store);
    const threadId = "thread:worker" as never;
    yield* store.recordThreadAssociation({
      threadId,
      botId,
      kind: "home",
      contextHash: "hash-1",
    });
    const association = yield* store.findThreadAssociation(threadId);
    assert.equal(association?.botId, botId);
    assert.equal(association?.kind, "home");
    assert.equal(association?.contextHash, "hash-1");

    yield* store.recordThreadAssociation({
      threadId,
      botId,
      kind: "home",
      contextHash: "hash-2",
    });
    assert.equal((yield* store.findThreadAssociation(threadId))?.contextHash, "hash-2");
    yield* store.setHomeThread({ botId, threadId, contextHash: "hash-3" });
    assert.equal((yield* store.find(botId))?.homeThreadId, threadId);
    assert.equal((yield* store.findThreadAssociation(threadId))?.contextHash, "hash-3");

    yield* store.removeThreadAssociation(threadId);
    assert.isNull(yield* store.findThreadAssociation(threadId));
  }).pipe(Effect.provide(layerStore)),
);

it.effect("refuses to move a thread association to another bot", () =>
  Effect.gen(function* () {
    const store = yield* BotStore.BotStore;
    const otherBotId = BotId.make("bot-store-other");
    yield* createBot(store);
    yield* store.upsert({ ...botInput, id: otherBotId, name: "Other" });
    const threadId = "thread:owned" as never;
    yield* store.recordThreadAssociation({
      threadId,
      botId,
      kind: "home",
      contextHash: "hash-1",
    });
    yield* expectBotError(
      store.recordThreadAssociation({
        threadId,
        botId: otherBotId,
        kind: "home",
        contextHash: "hash-2",
      }),
      "bot_thread_conflict",
    );
    assert.equal((yield* store.findThreadAssociation(threadId))?.botId, botId);
    yield* expectBotError(
      store.setHomeThread({ botId: otherBotId, threadId, contextHash: "hash-2" }),
      "bot_thread_conflict",
    );
    assert.isNull((yield* store.find(otherBotId))?.homeThreadId);
    assert.equal((yield* store.findThreadAssociation(threadId))?.botId, botId);
  }).pipe(Effect.provide(layerStore)),
);

it.effect.skipIf(!symlinksSupported)("refuses symlinked home files and directories", () =>
  Effect.gen(function* () {
    const store = yield* BotStore.BotStore;
    const config = yield* ServerConfig.ServerConfig;
    const path = yield* Path.Path;
    const fs = yield* FileSystem.FileSystem;
    yield* createBot(store);

    const outside = path.join(config.baseDir, "outside");
    yield* fs.makeDirectory(outside, { recursive: true });
    const outsideSoul = path.join(outside, "soul.md");
    const outsideBot = path.join(outside, "bot");
    yield* fs.writeFileString(outsideSoul, "outside");
    yield* fs.makeDirectory(outsideBot, { recursive: true });
    yield* fs.writeFileString(path.join(outsideBot, "keep.txt"), "keep");

    const botDir = path.join(config.stateDir, "bots", botId);
    yield* fs.symlink(outsideSoul, path.join(botDir, "soul.md"));
    yield* expectBotError(
      store.writeHomeFile({ botId, kind: "soul", content: "through link" }),
      "path_unsafe",
    );
    assert.equal(yield* fs.readFileString(outsideSoul), "outside");

    const outsideCreated = path.join(outside, "created.md");
    yield* fs.symlink(outsideCreated, path.join(botDir, "memory.md"));
    yield* expectBotError(
      store.writeHomeFile({ botId, kind: "memory", content: "through dangling link" }),
      "path_unsafe",
    );
    yield* expectBotError(
      store.appendMemory({ botId, text: "through dangling link" }),
      "path_unsafe",
    );
    assert.isFalse(yield* fs.exists(outsideCreated));

    yield* fs.remove(botDir, { recursive: true, force: true });
    yield* fs.symlink(outsideBot, botDir);
    yield* fs.writeFileString(path.join(outsideBot, "soul.md"), "outside soul");
    yield* fs.writeFileString(path.join(outsideBot, "memory.md"), "outside memory");
    yield* expectBotError(store.readHomeFile({ botId, kind: "soul" }), "path_unsafe");
    yield* expectBotError(store.get(botId), "path_unsafe");
    yield* expectBotError(store.contextSnapshot(botId), "path_unsafe");
    yield* expectBotError(store.delete({ botId }), "path_unsafe");
    assert.equal(yield* fs.readFileString(path.join(outsideBot, "keep.txt")), "keep");
  }).pipe(Effect.provide(layerStore)),
);

it.effect("returns empty defaults when the bot directory is missing and does not create it", () =>
  Effect.gen(function* () {
    const store = yield* BotStore.BotStore;
    const config = yield* ServerConfig.ServerConfig;
    const path = yield* Path.Path;
    const fs = yield* FileSystem.FileSystem;
    yield* createBot(store);
    const botDir = path.join(config.stateDir, "bots", botId);
    yield* fs.remove(botDir, { recursive: true, force: true });
    const file = yield* store.readHomeFile({ botId, kind: "soul" });
    assert.equal(file.content, "");
    assert.equal(file.revision, 0);
    const snapshot = yield* store.contextSnapshot(botId);
    assert.equal(snapshot.soul.content, "");
    assert.equal(snapshot.memory.content, "");
    assert.equal((yield* store.get(botId)).memory.content, "");
    assert.isFalse(yield* fs.exists(botDir));
  }).pipe(Effect.provide(layerStore)),
);

it.effect.skipIf(!symlinksSupported)(
  "rejects reading home files when the bot directory is a symlink",
  () =>
    Effect.gen(function* () {
      const store = yield* BotStore.BotStore;
      const config = yield* ServerConfig.ServerConfig;
      const path = yield* Path.Path;
      const fs = yield* FileSystem.FileSystem;
      yield* createBot(store);
      const outside = path.join(config.baseDir, "outside-read");
      yield* fs.makeDirectory(outside, { recursive: true });
      yield* fs.writeFileString(path.join(outside, "soul.md"), "outside soul");
      yield* fs.writeFileString(path.join(outside, "memory.md"), "outside memory");
      const botDir = path.join(config.stateDir, "bots", botId);
      yield* fs.remove(botDir, { recursive: true, force: true });
      yield* fs.symlink(outside, botDir);
      yield* expectBotError(store.readHomeFile({ botId, kind: "soul" }), "path_unsafe");
      yield* expectBotError(store.readHomeFile({ botId, kind: "memory" }), "path_unsafe");
      yield* expectBotError(store.get(botId), "path_unsafe");
      yield* expectBotError(store.contextSnapshot(botId), "path_unsafe");
    }).pipe(Effect.provide(layerStore)),
);

it.effect("lets the owner rewrite memory after an agent append hits the cap", () =>
  Effect.gen(function* () {
    const store = yield* BotStore.BotStore;
    yield* createBot(store);
    const full = yield* store.writeHomeFile({
      botId,
      kind: "memory",
      content: "x".repeat(BOT_MEMORY_MAX_CHARS),
    });
    yield* expectBotError(store.appendMemory({ botId, text: "overflow" }), "file_too_large");
    const reset = yield* store.writeHomeFile({
      botId,
      kind: "memory",
      content: "Reset memory.",
      expectedRevision: full.revision,
    });
    assert.equal(reset.content, "Reset memory.");
    assert.equal(reset.revision, full.revision + 1);
    assert.notEqual(reset.contentHash, full.contentHash);
    yield* expectBotError(
      store.writeHomeFile({
        botId,
        kind: "memory",
        content: "Stale",
        expectedRevision: full.revision,
      }),
      "revision_conflict",
    );
  }).pipe(Effect.provide(layerStore)),
);

it.effect("clears bot ownership of scheduled tasks when the bot moves to another project", () =>
  Effect.gen(function* () {
    const store = yield* BotStore.BotStore;
    const sql = yield* SqlClient.SqlClient;
    yield* createBot(store);
    const now = "2026-11-01T00:00:00.000Z";
    yield* sql`INSERT INTO scheduled_tasks ${sql.insert({
      task_id: "task-bot-moved",
      title: "Task",
      prompt: "Run",
      enabled: 1,
      schedule_json: '{"type":"interval","everyMs":60000}',
      project_id: "project-1",
      bot_id: botId,
      thread_id: null,
      workspace_strategy_json: '{"type":"root"}',
      model_selection_json: '{"instanceId":"codex","model":"gpt-5"}',
      runtime_mode: "auto",
      interaction_mode: "default",
      created_by: "user",
      creation_source: "web",
      created_at: now,
      updated_at: now,
      next_run_at: null,
      last_run_at: null,
      last_run_status: "never",
      last_run_error: null,
      run_count: 0,
    })}`;
    yield* store.upsert({
      ...botInput,
      id: botId,
      homeProjectId: ProjectId.make("project-2"),
      requireExisting: true,
    });
    const rows = yield* sql<{ bot_id: string | null }>`
      SELECT bot_id FROM scheduled_tasks WHERE task_id = 'task-bot-moved'
    `;
    assert.equal(rows[0]?.bot_id, null);
  }).pipe(Effect.provide(layerStore)),
);

it.effect("clears bot ownership of scheduled tasks when the bot is deleted", () =>
  Effect.gen(function* () {
    const store = yield* BotStore.BotStore;
    const sql = yield* SqlClient.SqlClient;
    yield* createBot(store);
    const now = "2026-11-01T00:00:00.000Z";
    yield* sql`INSERT INTO scheduled_tasks ${sql.insert({
      task_id: "task-bot-owned",
      title: "Task",
      prompt: "Run",
      enabled: 1,
      schedule_json: '{"type":"interval","everyMs":60000}',
      project_id: "project-1",
      bot_id: botId,
      thread_id: null,
      workspace_strategy_json: '{"type":"root"}',
      model_selection_json: '{"instanceId":"codex","model":"gpt-5"}',
      runtime_mode: "auto",
      interaction_mode: "default",
      created_by: "user",
      creation_source: "web",
      created_at: now,
      updated_at: now,
      next_run_at: null,
      last_run_at: null,
      last_run_status: "never",
      last_run_error: null,
      run_count: 0,
    })}`;
    yield* store.delete({ botId });
    const rows = yield* sql<{ bot_id: string | null }>`
      SELECT bot_id FROM scheduled_tasks WHERE task_id = 'task-bot-owned'
    `;
    assert.equal(rows[0]?.bot_id, null);
  }).pipe(Effect.provide(layerStore)),
);

it.effect("removes a newly created bot directory when the database insert fails", () =>
  Effect.gen(function* () {
    const store = yield* BotStore.BotStore;
    const config = yield* ServerConfig.ServerConfig;
    const path = yield* Path.Path;
    const fs = yield* FileSystem.FileSystem;
    const sql = yield* SqlClient.SqlClient;
    const failingId = BotId.make("bot-sql-failure");
    yield* sql`
      CREATE TRIGGER fail_bot_insert BEFORE INSERT ON bots
      WHEN NEW.bot_id = 'bot-sql-failure'
      BEGIN SELECT RAISE(ABORT, 'insert failed'); END
    `;
    const failed = yield* store.upsert({ ...botInput, id: failingId }).pipe(Effect.flip);
    assert.isTrue(isBotError(failed));
    if (isBotError(failed)) assert.equal(failed.reason, "storage");
    assert.isFalse(yield* fs.exists(path.join(config.stateDir, "bots", failingId)));
  }).pipe(Effect.provide(layerStore)),
);

it.effect("rejects an unsafe bot id before touching the filesystem", () =>
  Effect.gen(function* () {
    const store = yield* BotStore.BotStore;
    const unsafeId = "../escape" as BotId;
    yield* expectBotError(store.upsert({ ...botInput, id: unsafeId }), "path_unsafe");
    assert.deepEqual((yield* store.list()).bots, []);
  }).pipe(Effect.provide(layerStore)),
);
