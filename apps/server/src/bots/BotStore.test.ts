import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  BOT_MEMORY_MAX_CHARS,
  BotError,
  BotGroupId,
  BotId,
  BotItemId,
  CommandId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  RuntimeRequestId,
  ScheduledTaskId,
  ThreadId,
  isBotError,
  type BotUpsertInput,
} from "@t3tools/contracts";
import { symlinksSupported } from "@t3tools/shared/testing/symlinks";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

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

    const bot = (yield* store.find(botId))!;
    yield* store.upsert({
      id: bot.id,
      name: bot.name,
      purpose: bot.purpose,
      homeProjectId: bot.homeProjectId,
      managedProjectIds: [ProjectId.make("project-extra")],
      modelSelection: bot.modelSelection,
      runtimeMode: bot.runtimeMode,
      interactionMode: bot.interactionMode,
      workspaceStrategy: bot.workspaceStrategy,
    });
    const afterProjects = yield* store.contextSnapshot(botId);
    assert.notEqual(afterProjects.hash, next.hash);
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
    assert.isFalse(yield* store.isThreadQuiet(threadId));

    const workerThread = ThreadId.make("thread:quiet-worker");
    yield* store.recordThreadAssociation({
      threadId: workerThread,
      botId,
      kind: "worker",
      contextHash: "hash-4",
    });
    assert.isTrue(yield* store.isThreadQuiet(workerThread));

    const quietGroupId = BotGroupId.make("group-store-quiet");
    const loudGroupId = BotGroupId.make("group-store-loud");
    const sql = yield* SqlClient.SqlClient;
    for (const [groupId, quietByDefault] of [
      [quietGroupId, true],
      [loudGroupId, false],
    ] as const) {
      yield* sql`
        INSERT INTO bot_groups (
          group_id, name, home_project_id, settings_json, created_at, updated_at
        )
        VALUES (
          ${groupId}, ${groupId}, ${"project-1"},
          ${JSON.stringify({ mentionOnly: false, quietByDefault })}, ${"2026-11-01T00:00:00.000Z"},
          ${"2026-11-01T00:00:00.000Z"}
        )
      `;
    }
    const quietGroupThread = ThreadId.make("thread:quiet-group-worker");
    yield* store.recordThreadAssociation({
      threadId: quietGroupThread,
      botId,
      kind: "worker",
      contextHash: "hash-5",
      groupId: quietGroupId,
    });
    const loudGroupThread = ThreadId.make("thread:loud-group-worker");
    yield* store.recordThreadAssociation({
      threadId: loudGroupThread,
      botId,
      kind: "worker",
      contextHash: "hash-6",
      groupId: loudGroupId,
    });
    assert.isTrue(yield* store.isThreadQuiet(quietGroupThread));
    assert.isFalse(yield* store.isThreadQuiet(loudGroupThread));
    const associations = (yield* store.list()).threads;
    assert.isFalse(associations.find((entry) => entry.threadId === threadId)?.quiet);
    assert.isTrue(associations.find((entry) => entry.threadId === quietGroupThread)?.quiet);
    assert.isFalse(associations.find((entry) => entry.threadId === loudGroupThread)?.quiet);
    assert.deepEqual(
      (yield* store.listQuietThreadIds()).toSorted(),
      [quietGroupThread, workerThread].toSorted(),
    );
    assert.isFalse(yield* store.isThreadQuiet(ThreadId.make("thread:unassociated")));

    yield* store.removeThreadAssociation(threadId);
    assert.isNull(yield* store.findThreadAssociation(threadId));
  }).pipe(Effect.provide(layerStore)),
);

it.effect(
  "persists contextSurface and contextState while preserving them across association updates",
  () =>
    Effect.gen(function* () {
      const store = yield* BotStore.BotStore;
      yield* createBot(store);
      const threadId = ThreadId.make("thread:delivery-state");
      yield* store.recordThreadAssociation({
        threadId,
        botId,
        kind: "home",
        contextSurface: "home",
        contextHash: "hash-init",
      });
      assert.equal((yield* store.findThreadAssociation(threadId))?.contextSurface, "home");
      assert.isNull(yield* store.getThreadContextState(threadId));

      const deliveryState: BotStore.BotThreadContextDeliveryState = {
        version: 1,
        contextHash: "hash-v1",
        providerThreadId: "native-thread-1",
        surface: "home",
        identityHash: "id-hash",
        soulRevision: 2,
        soulHash: "soul-hash",
        memoryRevision: 3,
        memoryHash: "mem-hash",
        memoryLoadedText: "- remember main",
        skillsRevision: 1,
        skillsManifestHash: "skills-hash",
        lastCompactionKey: "compact-1",
        deliveredViaSystemPrompt: true,
      };
      yield* store.recordThreadContextState({
        threadId,
        botId,
        contextHash: "hash-v1",
        contextState: deliveryState,
      });
      assert.deepEqual(yield* store.getThreadContextState(threadId), deliveryState);
      assert.equal((yield* store.findThreadAssociation(threadId))?.contextSurface, "home");
      assert.equal((yield* store.findThreadAssociation(threadId))?.contextHash, "hash-v1");

      // Re-recording association or setting home thread without contextSurface must preserve both fields.
      yield* store.recordThreadAssociation({
        threadId,
        botId,
        kind: "home",
        contextHash: "hash-v2",
      });
      yield* store.setHomeThread({ botId, threadId, contextHash: "hash-v3" });
      assert.equal((yield* store.findThreadAssociation(threadId))?.contextSurface, "home");
      assert.deepEqual(yield* store.getThreadContextState(threadId), deliveryState);

      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE bot_threads SET context_state_json = '{"version":2}' WHERE thread_id = ${threadId}`;
      assert.isNull(yield* store.getThreadContextState(threadId));
      yield* sql`UPDATE bot_threads SET context_state_json = '{not json' WHERE thread_id = ${threadId}`;
      assert.isNull(yield* store.getThreadContextState(threadId));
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

it.effect("creates, updates, lists, and deletes bot items with handoffs", () =>
  Effect.gen(function* () {
    const store = yield* BotStore.BotStore;
    const sql = yield* SqlClient.SqlClient;
    yield* createBot(store);
    const otherBotId = BotId.make("bot-store-other");
    yield* store.upsert({ ...botInput, id: otherBotId, name: "Other" });
    const itemId = BotItemId.make("item-1");

    const created = yield* store.upsertItem({
      botId,
      id: itemId,
      title: "Review the release",
      body: "Check notes",
      status: "needs_you",
      waitingReason: "Which branch?",
      suggestedReplies: ["main", "release"],
      sourceThreadId: "thread:source" as never,
    });
    assert.equal(created.item.id, itemId);
    assert.equal(created.item.assignee, "bot");
    assert.equal(created.item.suggestedReplies.length, 2);
    assert.equal(created.item.sourceThreadId, "thread:source");
    assert.isUndefined(created.item.closedAt);

    const waitingUpdate = yield* store.upsertItem({
      botId,
      id: itemId,
      title: "Review the release again",
      status: "needs_you",
      waitingReason: "Which branch?",
    });
    assert.deepEqual(waitingUpdate.item.suggestedReplies, ["main", "release"]);

    yield* expectBotError(
      store.upsertItem({
        botId,
        id: BotItemId.make("item-invalid"),
        title: "Invalid",
        status: "waiting",
      }),
      "invalid_item",
    );

    const updated = yield* store.upsertItem({
      botId,
      id: itemId,
      title: "Review the release",
      status: "open",
    });
    assert.equal(updated.item.status, "open");
    assert.equal(updated.item.createdAt, created.item.createdAt);
    assert.equal(updated.item.body, "Check notes");
    assert.isUndefined(updated.item.waitingReason);
    assert.deepEqual(updated.item.suggestedReplies, []);
    assert.equal(updated.item.sourceThreadId, "thread:source");
    assert.equal(updated.item.assignee, "bot");

    const replacedBody = yield* store.upsertItem({
      botId,
      id: itemId,
      title: "Review the release",
      body: "Updated notes",
      status: "open",
    });
    assert.equal(replacedBody.item.body, "Updated notes");
    assert.equal(replacedBody.item.sourceThreadId, "thread:source");

    const otherItem = yield* store.upsertItem({
      botId: otherBotId,
      id: BotItemId.make("item-other"),
      title: "Other item",
      status: "open",
    });
    yield* expectBotError(
      store.upsertItem({
        botId,
        id: otherItem.item.id,
        title: "Steal",
        status: "open",
      }),
      "item_conflict",
    );

    const handedToUser = yield* store.handoffItem({
      itemId,
      to: "user",
      note: "  Over to you  ",
      clientRequestId: "handoff-1",
    });
    assert.equal(handedToUser.item.assignee, "user");
    assert.equal(handedToUser.item.status, "needs_you");
    assert.equal(handedToUser.item.waitingReason, "Over to you");
    assert.equal(handedToUser.handoff.from, "bot");
    assert.equal(handedToUser.handoff.to, "user");
    assert.equal(handedToUser.handoff.note, "Over to you");

    const mismatch = yield* store
      .handoffItem({
        itemId,
        to: "user",
        note: "Different note",
        clientRequestId: "handoff-1",
      })
      .pipe(Effect.flip);
    assert.isTrue(isBotError(mismatch));
    if (isBotError(mismatch)) assert.equal(mismatch.reason, "invalid_handoff");
    const replay = yield* store.handoffItem({
      itemId,
      to: "user",
      note: "Over to you",
      clientRequestId: "handoff-1",
    });
    assert.equal(replay.handoff.id, handedToUser.handoff.id);
    assert.equal(replay.handoff.note, "Over to you");
    assert.equal(replay.item.updatedAt, handedToUser.item.updatedAt);
    yield* expectBotError(store.handoffItem({ itemId, to: "user" }), "invalid_handoff");

    const handedBack = yield* store.handoffItem({ itemId, to: "bot", note: "Keep going" });
    assert.equal(handedBack.item.assignee, "bot");
    assert.equal(handedBack.item.status, "in_progress");
    assert.isUndefined(handedBack.item.waitingReason);
    assert.deepEqual(handedBack.item.suggestedReplies, []);

    const listed = yield* store.listItems({ botId });
    assert.lengthOf(listed.items, 1);
    assert.equal(listed.items[0]?.id, itemId);
    assert.lengthOf(listed.handoffs, 2);
    assert.isAbove(listed.items[0]?.updatedAt.length ?? 0, 0);
    assert.lengthOf((yield* store.listItems({ botId: otherBotId })).items, 1);
    assert.lengthOf((yield* store.listItems({})).items, 2);
    yield* expectBotError(store.listItems({ botId: BotId.make("bot-missing") }), "not_found");

    const done = yield* store.upsertItem({
      botId,
      id: itemId,
      title: "Review the release",
      status: "done",
    });
    assert.isDefined(done.item.closedAt);
    yield* expectBotError(store.handoffItem({ itemId, to: "user" }), "invalid_handoff");
    yield* expectBotError(store.handoffItem({ itemId, to: "bot" }), "invalid_handoff");

    yield* store.deleteItem({ itemId });
    yield* expectBotError(store.deleteItem({ itemId }), "item_not_found");
    assert.lengthOf((yield* store.listItems({ botId })).items, 0);
    assert.lengthOf((yield* store.listItems({ botId })).handoffs, 0);
    yield* expectBotError(store.handoffItem({ itemId, to: "user" }), "item_not_found");
    const handoffRows = yield* sql<{ readonly handoff_id: string }>`
      SELECT handoff_id FROM bot_handoffs WHERE item_id = ${itemId}
    `;
    assert.lengthOf(handoffRows, 0);
  }).pipe(Effect.provide(layerStore)),
);

it.effect("prevents concurrent cross-bot item takeover", () =>
  Effect.gen(function* () {
    const store = yield* BotStore.BotStore;
    yield* createBot(store);
    const otherBotId = BotId.make("bot-store-race-other");
    yield* store.upsert({ ...botInput, id: otherBotId, name: "Other" });
    const itemId = BotItemId.make("item-race");
    const attempt = (owner: BotId, title: string) =>
      store.upsertItem({ botId: owner, id: itemId, title, status: "open" }).pipe(
        Effect.match({
          onSuccess: (result) => ({ ok: true as const, botId: result.item.botId }),
          onFailure: (error) => ({ ok: false as const, reason: error.reason }),
        }),
      );
    const outcomes = yield* Effect.all([attempt(botId, "Mine"), attempt(otherBotId, "Theirs")], {
      concurrency: "unbounded",
    });
    const winner = outcomes.find((outcome) => outcome.ok);
    const loser = outcomes.find((outcome) => !outcome.ok);
    assert.isDefined(winner);
    assert.isDefined(loser);
    if (loser !== undefined && !loser.ok) assert.equal(loser.reason, "item_conflict");
    const items = (yield* store.listItems({})).items;
    assert.lengthOf(items, 1);
    assert.equal(items[0]?.botId, winner?.ok ? winner.botId : undefined);
  }).pipe(Effect.provide(layerStore)),
);

it.effect("streams bot item snapshots after updates", () =>
  Effect.gen(function* () {
    const store = yield* BotStore.BotStore;
    yield* createBot(store);
    const initial = yield* Deferred.make<void>();
    const updated = yield* Deferred.make<void>();
    const subscriber = yield* store.subscribeItems({ botId }).pipe(
      Stream.runForEach((snapshot) => {
        if (snapshot.items.length === 0) return Deferred.succeed(initial, undefined);
        return snapshot.items[0]?.title === "Updated"
          ? Deferred.succeed(updated, undefined)
          : Effect.void;
      }),
      Effect.forkChild({ startImmediately: true }),
    );
    yield* Deferred.await(initial);
    yield* store.upsertItem({
      botId,
      id: BotItemId.make("item-stream"),
      title: "Updated",
      status: "open",
    });
    yield* Deferred.await(updated);
    yield* Fiber.interrupt(subscriber);
  }).pipe(Effect.provide(layerStore)),
);

it.effect("cascades bot item deletes, stores mention sources, and preserves follow-up policy", () =>
  Effect.gen(function* () {
    const store = yield* BotStore.BotStore;
    const sql = yield* SqlClient.SqlClient;
    yield* store.upsert({ ...botInput, id: botId, followUpPolicy: "steer" });
    assert.equal((yield* store.find(botId))?.followUpPolicy, "steer");
    yield* store.upsert({ ...botInput, id: botId, name: "Renamed" });
    assert.equal((yield* store.find(botId))?.followUpPolicy, "steer");

    const item = yield* store.upsertItem({
      botId,
      id: BotItemId.make("item-cascade"),
      title: "Waiting on user",
      status: "waiting",
      waitingReason: "Needs approval",
    });
    yield* store.handoffItem({ itemId: item.item.id, to: "user" });

    const workerThreadId = "thread:workers" as never;
    const sourceThreadId = "thread:source" as never;
    yield* store.recordThreadAssociation({
      threadId: workerThreadId,
      botId,
      kind: "worker",
      contextHash: "hash-worker",
      sourceThreadId,
    });
    const association = yield* store.findThreadAssociation(workerThreadId);
    assert.equal(association?.sourceThreadId, sourceThreadId);
    yield* store.recordThreadAssociation({
      threadId: workerThreadId,
      botId,
      kind: "worker",
      contextHash: "hash-worker-2",
      sourceThreadId: null,
    });
    assert.equal(
      (yield* store.findThreadAssociation(workerThreadId))?.sourceThreadId,
      sourceThreadId,
    );

    const homeThreadId = "thread:home-source" as never;
    yield* store.setHomeThread({
      botId,
      threadId: homeThreadId,
      contextHash: "hash-home",
      sourceThreadId,
    });
    assert.equal(
      (yield* store.findThreadAssociation(homeThreadId))?.sourceThreadId,
      sourceThreadId,
    );

    yield* store.delete({ botId });
    const itemRows = yield* sql<{ readonly item_id: string }>`
      SELECT item_id FROM bot_items WHERE bot_id = ${botId}
    `;
    const handoffRows = yield* sql<{ readonly handoff_id: string }>`
      SELECT handoff_id FROM bot_handoffs WHERE bot_id = ${botId}
    `;
    assert.lengthOf(itemRows, 0);
    assert.lengthOf(handoffRows, 0);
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

it.effect("records idempotent bot runs, finishes them, and lists with filters and limits", () =>
  Effect.gen(function* () {
    const store = yield* BotStore.BotStore;
    yield* createBot(store);
    const otherBotId = BotId.make("bot-store-other-runs");
    yield* store.upsert({ ...botInput, id: otherBotId, name: "Other" });

    const commandId = CommandId.make("run-command-1");
    const first = yield* store.recordRun({
      botId,
      sourceKind: "manual",
      sourceMessageId: MessageId.make("message-1"),
      commandId,
      threadId: "thread:home" as never,
      modelSelection: botInput.modelSelection,
      contextHash: "hash-1",
      status: "queued",
      startedAt: "2026-11-01T00:00:00.000Z",
    });
    assert.equal(first.status, "queued");
    assert.equal(first.startedAt, "2026-11-01T00:00:00.000Z");

    const replay = yield* store.recordRun({
      botId,
      sourceKind: "mention",
      sourceMessageId: MessageId.make("message-other"),
      commandId,
      threadId: "thread:home-2" as never,
      modelSelection: botInput.modelSelection,
      contextHash: "hash-2",
      status: "running",
      startedAt: "2026-11-01T00:05:00.000Z",
    });
    assert.equal(replay.id, first.id);
    assert.equal(replay.sourceKind, "manual");
    assert.equal(replay.sourceMessageId, MessageId.make("message-1"));
    assert.equal(replay.startedAt, "2026-11-01T00:00:00.000Z");
    assert.equal(replay.status, "running");
    assert.equal(replay.threadId, "thread:home-2");
    assert.equal(replay.contextHash, "hash-2");

    yield* store.finishRun({
      botId,
      commandId,
      status: "succeeded",
      finishedAt: "2026-11-01T00:06:00.000Z",
    });
    const finished = yield* store.listRuns({ botId });
    assert.lengthOf(finished.runs, 1);
    assert.equal(finished.runs[0]?.status, "succeeded");
    assert.equal(finished.runs[0]?.finishedAt, "2026-11-01T00:06:00.000Z");

    yield* store.recordRun({
      botId,
      sourceKind: "automation",
      sourceTaskId: ScheduledTaskId.make("task-1"),
      commandId: CommandId.make("run-command-2"),
      modelSelection: botInput.modelSelection,
      status: "failed",
      startedAt: "2026-11-01T00:10:00.000Z",
      finishedAt: "2026-11-01T00:11:00.000Z",
      error: "Provider failed.",
    });
    yield* store.recordRun({
      botId: otherBotId,
      sourceKind: "manual",
      commandId: CommandId.make("run-command-other"),
      modelSelection: botInput.modelSelection,
      status: "queued",
      startedAt: "2026-11-01T00:20:00.000Z",
    });

    const ordered = yield* store.listRuns({ botId });
    assert.deepEqual(
      ordered.runs.map((run) => run.commandId),
      ["run-command-2", commandId],
    );
    const limited = yield* store.listRuns({ botId, limit: 1 });
    assert.deepEqual(
      limited.runs.map((run) => run.commandId),
      ["run-command-2"],
    );
    const otherRuns = yield* store.listRuns({ botId: otherBotId });
    assert.deepEqual(
      otherRuns.runs.map((run) => run.commandId),
      ["run-command-other"],
    );
    yield* expectBotError(store.listRuns({ botId: BotId.make("bot-missing") }), "not_found");
  }).pipe(Effect.provide(layerStore)),
);

it.effect("prunes old bot runs to retention and cascades deletes with the bot", () =>
  Effect.gen(function* () {
    const store = yield* BotStore.BotStore;
    const sql = yield* SqlClient.SqlClient;
    yield* createBot(store);
    for (let index = 0; index < 205; index++) {
      const minutes = Math.floor(index / 60);
      const seconds = index % 60;
      yield* store.recordRun({
        botId,
        sourceKind: "manual",
        commandId: CommandId.make(`retention-command-${index}`),
        modelSelection: botInput.modelSelection,
        status: "queued",
        startedAt: `2026-11-01T00:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.000Z`,
      });
    }
    const retained = yield* store.listRuns({ botId, limit: 200 });
    assert.lengthOf(retained.runs, 200);
    assert.equal(retained.runs[0]?.startedAt, "2026-11-01T00:03:24.000Z");
    assert.equal(retained.runs.at(-1)?.startedAt, "2026-11-01T00:00:05.000Z");
    const defaultLimit = yield* store.listRuns({ botId });
    assert.lengthOf(defaultLimit.runs, 100);

    yield* store.delete({ botId });
    const rows = yield* sql<{ readonly run_id: string }>`
      SELECT run_id FROM bot_runs WHERE bot_id = ${botId}
    `;
    assert.lengthOf(rows, 0);
  }).pipe(Effect.provide(layerStore)),
);

it.effect("streams run updates without bot or item changes", () =>
  Effect.gen(function* () {
    const store = yield* BotStore.BotStore;
    yield* createBot(store);
    const initial = yield* Deferred.make<void>();
    const updated = yield* Deferred.make<void>();
    const subscriber = yield* store.subscribeRuns({ botId }).pipe(
      Stream.runForEach((snapshot) => {
        if (snapshot.runs.length === 0) return Deferred.succeed(initial, undefined);
        return snapshot.runs[0]?.commandId === "stream-command"
          ? Deferred.succeed(updated, undefined)
          : Effect.void;
      }),
      Effect.forkChild({ startImmediately: true }),
    );
    yield* Deferred.await(initial);
    yield* store.recordRun({
      botId,
      sourceKind: "manual",
      commandId: CommandId.make("stream-command"),
      modelSelection: botInput.modelSelection,
      status: "queued",
      startedAt: "2026-11-01T00:00:00.000Z",
    });
    yield* Deferred.await(updated);
    yield* Fiber.interrupt(subscriber);
  }).pipe(Effect.provide(layerStore)),
);

it.effect("updates inheriting automation defaults when a bot changes agent settings", () =>
  Effect.gen(function* () {
    const store = yield* BotStore.BotStore;
    const sql = yield* SqlClient.SqlClient;
    yield* createBot(store);
    const insertedTask = (taskId: string, inherits: number) => sql`
      INSERT INTO scheduled_tasks (
        task_id, title, prompt, enabled, schedule_json, project_id, bot_id,
        inherits_bot_defaults, thread_id, thread_mode, workspace_strategy_json,
        model_selection_json, runtime_mode, interaction_mode, created_by,
        creation_source, created_at, updated_at, next_run_at, last_run_at,
        last_run_status, last_run_error, run_count
      )
      VALUES (
        ${taskId}, 'Task', 'Prompt', 1, '{"type":"interval","everyMs":60000}', 'project-1',
        ${botId}, ${inherits}, NULL, 'new_thread', '{"type":"root"}',
        '{"instanceId":"codex","model":"gpt-5"}', 'auto', 'default', 'user', 'web',
        '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z', NULL, NULL, 'never', NULL, 0
      )
    `;
    yield* insertedTask("task-inherits", 1);
    yield* insertedTask("task-explicit", 0);

    yield* store.upsert({
      ...botInput,
      id: botId,
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6" },
      runtimeMode: "full-access",
      interactionMode: "plan",
    });
    const rows = yield* sql<{
      readonly task_id: string;
      readonly model_selection_json: string;
      readonly runtime_mode: string;
      readonly interaction_mode: string;
    }>`
      SELECT task_id, model_selection_json, runtime_mode, interaction_mode
      FROM scheduled_tasks
      WHERE bot_id = ${botId}
      ORDER BY task_id ASC
    `;
    const inheriting = rows.find((row) => row.task_id === "task-inherits");
    const explicit = rows.find((row) => row.task_id === "task-explicit");
    assert.deepEqual(JSON.parse(inheriting?.model_selection_json ?? "null"), {
      instanceId: "codex",
      model: "gpt-6",
    });
    assert.equal(inheriting?.runtime_mode, "full-access");
    assert.equal(inheriting?.interaction_mode, "plan");
    assert.deepEqual(JSON.parse(explicit?.model_selection_json ?? "null"), {
      instanceId: "codex",
      model: "gpt-5",
    });
    assert.equal(explicit?.runtime_mode, "auto");
    assert.equal(explicit?.interaction_mode, "default");

    yield* store.updateDefaults({
      botId,
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-7" },
      runtimeMode: "approval-required",
      interactionMode: "plan",
    });
    const updatedRows = yield* sql<{
      readonly task_id: string;
      readonly model_selection_json: string;
      readonly runtime_mode: string;
      readonly interaction_mode: string;
    }>`
      SELECT task_id, model_selection_json, runtime_mode, interaction_mode
      FROM scheduled_tasks
      WHERE bot_id = ${botId}
      ORDER BY task_id ASC
    `;
    const updatedInheriting = updatedRows.find((row) => row.task_id === "task-inherits");
    const updatedExplicit = updatedRows.find((row) => row.task_id === "task-explicit");
    assert.deepEqual(JSON.parse(updatedInheriting?.model_selection_json ?? "null"), {
      instanceId: "codex",
      model: "gpt-7",
    });
    assert.equal(updatedInheriting?.runtime_mode, "approval-required");
    assert.equal(updatedInheriting?.interaction_mode, "plan");
    assert.deepEqual(JSON.parse(updatedExplicit?.model_selection_json ?? "null"), {
      instanceId: "codex",
      model: "gpt-5",
    });
    const updatedBot = yield* store.find(botId);
    assert.equal(updatedBot?.name, botInput.name);
    assert.equal(updatedBot?.purpose, botInput.purpose);
    assert.deepEqual(updatedBot?.workspaceStrategy, botInput.workspaceStrategy);
    assert.equal(updatedBot?.modelSelection.model, "gpt-7");
  }).pipe(Effect.provide(layerStore)),
);

it.effect(
  "lists active runs for startup reconciliation and clears task inheritance when a bot is removed",
  () =>
    Effect.gen(function* () {
      const store = yield* BotStore.BotStore;
      const sql = yield* SqlClient.SqlClient;
      yield* createBot(store);
      yield* store.recordRun({
        botId,
        sourceKind: "manual",
        commandId: CommandId.make("interrupted-run"),
        modelSelection: botInput.modelSelection,
        status: "running",
        startedAt: "2026-11-01T00:00:00.000Z",
      });
      yield* store.recordRun({
        botId,
        sourceKind: "manual",
        commandId: CommandId.make("finished-run"),
        modelSelection: botInput.modelSelection,
        status: "failed",
        startedAt: "2026-11-01T00:00:00.000Z",
        finishedAt: "2026-11-01T00:01:00.000Z",
      });
      const active = yield* store.listActiveRuns();
      assert.deepEqual(
        active.map((run) => run.commandId),
        [CommandId.make("interrupted-run")],
      );

      yield* sql`
      INSERT INTO scheduled_tasks (
        task_id, title, prompt, enabled, schedule_json, project_id, bot_id,
        inherits_bot_defaults, thread_id, thread_mode, workspace_strategy_json,
        model_selection_json, runtime_mode, interaction_mode, created_by,
        creation_source, created_at, updated_at, next_run_at, last_run_at,
        last_run_status, last_run_error, run_count
      )
      VALUES (
        'task-bot-clear', 'Task', 'Prompt', 1, '{"type":"interval","everyMs":60000}', 'project-1',
        ${botId}, 1, NULL, 'new_thread', '{"type":"root"}',
        '{"instanceId":"codex","model":"gpt-5"}', 'auto', 'default', 'user', 'web',
        '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z', NULL, NULL, 'never', NULL, 0
      )
    `;
      yield* store.delete({ botId });
      const [task] = yield* sql<{
        readonly bot_id: string | null;
        readonly inherits_bot_defaults: number;
      }>`SELECT bot_id, inherits_bot_defaults FROM scheduled_tasks WHERE task_id = 'task-bot-clear'`;
      assert.isNull(task?.bot_id);
      assert.equal(task?.inherits_bot_defaults, 0);
    }).pipe(Effect.provide(layerStore)),
);

it.effect(
  "persists bot slug and avatar in settings without polluting public settings and resolves bots unambiguously",
  () =>
    Effect.gen(function* () {
      const store = yield* BotStore.BotStore;
      const firstId = BotId.make("bot-identity-1");
      const secondId = BotId.make("bot-identity-2");
      const thirdId = BotId.make("bot-identity-3");

      const first = (yield* store.upsert({
        ...botInput,
        id: firstId,
        name: "Code Reviewer",
        avatar: "🔍",
        settings: { theme: "slate" },
      })).bot;
      assert.equal(first.slug, "code-reviewer");
      assert.equal(first.avatar, "🔍");
      assert.deepEqual(first.settings, { theme: "slate" });

      const second = (yield* store.upsert({
        ...botInput,
        id: secondId,
        name: "Code Reviewer",
      })).bot;
      assert.equal(second.slug, "code-reviewer-2");
      assert.isUndefined(second.avatar);

      yield* expectBotError(
        store.upsert({
          ...botInput,
          id: thirdId,
          name: "Custom",
          slug: "code-reviewer",
        }),
        "slug_conflict",
      );

      const third = (yield* store.upsert({
        ...botInput,
        id: thirdId,
        name: "Env Doctor",
        slug: "env-doc",
        avatar: "/api/assets/env-doc.png",
      })).bot;
      assert.equal(third.slug, "env-doc");
      assert.equal(third.avatar, "/api/assets/env-doc.png");

      // Preserves slug and avatar when omitted; clears avatar on null and re-derives slug on null.
      const preserved = (yield* store.upsert({
        ...botInput,
        id: thirdId,
        name: "Env Doctor Renamed",
      })).bot;
      assert.equal(preserved.slug, "env-doc");
      assert.equal(preserved.avatar, "/api/assets/env-doc.png");

      const reset = (yield* store.upsert({
        ...botInput,
        id: thirdId,
        name: "Env Doctor Renamed",
        slug: null,
        avatar: null,
      })).bot;
      assert.equal(reset.slug, "env-doctor-renamed");
      assert.isUndefined(reset.avatar);

      // Unambiguous resolution: id > exact slug > unique name > case-insensitive slug.
      assert.equal((yield* store.resolveBot(firstId)).id, firstId);
      assert.equal((yield* store.resolveBot("code-reviewer")).id, firstId);
      assert.equal((yield* store.resolveBot("code-reviewer-2")).id, secondId);
      assert.equal((yield* store.resolveBot("Env Doctor Renamed")).id, thirdId);
      assert.equal((yield* store.resolveBot("ENV-DOCTOR-RENAMED")).id, thirdId);
      yield* expectBotError(store.resolveBot("Code Reviewer"), "ambiguous_bot");
      yield* expectBotError(store.resolveBot("does-not-exist"), "not_found");
    }).pipe(Effect.provide(layerStore)),
);

it.effect(
  "pauses unlinked personal automations by default on delete and migration unless keep_running is set",
  () =>
    Effect.gen(function* () {
      const store = yield* BotStore.BotStore;
      const sql = yield* SqlClient.SqlClient;
      const insertTask = (input: {
        readonly taskId: string;
        readonly botId: BotId;
        readonly projectId: ProjectId;
        readonly groupId?: string;
      }) =>
        Effect.gen(function* () {
          yield* sql`INSERT INTO scheduled_tasks ${sql.insert({
            task_id: input.taskId,
            title: input.taskId,
            prompt: "Run",
            enabled: 1,
            schedule_json: '{"type":"interval","everyMs":60000}',
            project_id: input.projectId,
            bot_id: input.botId,
            inherits_bot_defaults: 1,
            group_id: input.groupId ?? null,
            thread_id: null,
            workspace_strategy_json: '{"type":"root"}',
            model_selection_json: '{"instanceId":"codex","model":"gpt-5"}',
            runtime_mode: "auto",
            interaction_mode: "default",
            created_by: "user",
            creation_source: "web",
            last_run_at: null,
            last_run_status: "never",
            last_run_error: null,
            run_count: 0,
            next_run_at: "2026-01-02T00:00:00.000Z",
            created_at: "2026-01-01T00:00:00.000Z",
            updated_at: "2026-01-01T00:00:00.000Z",
          })}`;
          yield* sql`INSERT INTO scheduled_task_webhook_pending ${sql.insert({
            delivery_id: `del-${input.taskId}`,
            task_id: input.taskId,
            coalesce_key: "default",
            due_at: 1_700_000_000_000,
            state: "pending",
            task_json: "{}",
            request_json: "{}",
            delivery_ids_json: "[]",
          })}`;
        });

      const readTask = (taskId: string) =>
        sql<{
          readonly bot_id: string | null;
          readonly inherits_bot_defaults: number;
          readonly enabled: number;
          readonly next_run_at: string | null;
        }>`
        SELECT bot_id, inherits_bot_defaults, enabled, next_run_at
        FROM scheduled_tasks WHERE task_id = ${taskId}
      `;
      const pendingCount = (taskId: string) =>
        sql<{ readonly count: number }>`
        SELECT COUNT(*) AS count FROM scheduled_task_webhook_pending WHERE task_id = ${taskId}
      `.pipe(Effect.map((rows) => rows[0]?.count ?? 0));

      const projectId = botInput.homeProjectId;
      // 1. Delete with default ("pause"): personal task paused & unlinked, group task deleted.
      const deletePauseId = BotId.make("bot-del-pause");
      yield* store.upsert({ ...botInput, id: deletePauseId, name: "Del Pause" });
      yield* insertTask({ taskId: "task-del-personal-pause", botId: deletePauseId, projectId });
      yield* insertTask({
        taskId: "task-del-group-pause",
        botId: deletePauseId,
        projectId,
        groupId: "group-1",
      });
      yield* store.delete({ botId: deletePauseId });
      assert.deepEqual(yield* readTask("task-del-personal-pause"), [
        { bot_id: null, inherits_bot_defaults: 0, enabled: 0, next_run_at: null },
      ]);
      assert.equal(yield* pendingCount("task-del-personal-pause"), 0);
      assert.lengthOf(yield* readTask("task-del-group-pause"), 0);
      assert.equal(yield* pendingCount("task-del-group-pause"), 0);

      // 2. Delete with "keep_running": personal task unlinked & stays enabled, group task deleted.
      const deleteKeepId = BotId.make("bot-del-keep");
      yield* store.upsert({ ...botInput, id: deleteKeepId, name: "Del Keep" });
      yield* insertTask({ taskId: "task-del-personal-keep", botId: deleteKeepId, projectId });
      yield* insertTask({
        taskId: "task-del-group-keep",
        botId: deleteKeepId,
        projectId,
        groupId: "group-2",
      });
      yield* store.delete({ botId: deleteKeepId, unlinkedAutomations: "keep_running" });
      assert.deepEqual(yield* readTask("task-del-personal-keep"), [
        {
          bot_id: null,
          inherits_bot_defaults: 0,
          enabled: 1,
          next_run_at: "2026-01-02T00:00:00.000Z",
        },
      ]);
      assert.lengthOf(yield* readTask("task-del-group-keep"), 0);

      // 3. Project migration: deletes group tasks, removes old-project group membership, reassigns
      // active group items to user/needs_you; default pauses personal tasks, keep_running keeps them.
      const otherProjectId = ProjectId.make("project-other");
      const migratePauseId = BotId.make("bot-mig-pause");
      yield* store.upsert({ ...botInput, id: migratePauseId, name: "Mig Pause" });
      yield* sql`
      INSERT INTO bot_groups (group_id, name, home_project_id, settings_json, created_at, updated_at)
      VALUES ('group-3', 'Group 3', ${projectId}, '{}', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')
    `;
      yield* sql`
      INSERT INTO bot_group_members (group_id, bot_id, member_name, sort_order, created_at)
      VALUES ('group-3', ${migratePauseId}, 'Mig Pause', 0, '2026-01-01T00:00:00.000Z')
    `;
      yield* sql`
      INSERT INTO bot_group_items (
        item_id, group_id, title, body, status, suggested_replies_json, assignee_kind,
        assignee_bot_id, created_at, updated_at
      )
      VALUES
        ('group-item-mig-active', 'group-3', 'Active work', '', 'in_progress', '[]', 'bot',
         ${migratePauseId}, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
        ('group-item-mig-done', 'group-3', 'Done work', '', 'done', '[]', 'bot',
         ${migratePauseId}, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')
    `;
      yield* insertTask({ taskId: "task-mig-personal-pause", botId: migratePauseId, projectId });
      yield* insertTask({
        taskId: "task-mig-group-pause",
        botId: migratePauseId,
        projectId,
        groupId: "group-3",
      });
      yield* store.upsert({
        ...botInput,
        id: migratePauseId,
        name: "Mig Pause",
        homeProjectId: otherProjectId,
      });
      assert.deepEqual(yield* readTask("task-mig-personal-pause"), [
        { bot_id: null, inherits_bot_defaults: 0, enabled: 0, next_run_at: null },
      ]);
      assert.equal(yield* pendingCount("task-mig-personal-pause"), 0);
      assert.lengthOf(yield* readTask("task-mig-group-pause"), 0);
      assert.equal(yield* pendingCount("task-mig-group-pause"), 0);
      assert.lengthOf(
        yield* sql`SELECT bot_id FROM bot_group_members WHERE bot_id = ${migratePauseId}`,
        0,
      );
      const migratedGroupItems = yield* sql<{
        readonly item_id: string;
        readonly status: string;
        readonly assignee_kind: string;
        readonly assignee_bot_id: string | null;
      }>`
      SELECT item_id, status, assignee_kind, assignee_bot_id
      FROM bot_group_items
      WHERE item_id IN ('group-item-mig-active', 'group-item-mig-done')
      ORDER BY item_id ASC
    `;
      assert.deepEqual(migratedGroupItems, [
        {
          item_id: "group-item-mig-active",
          status: "needs_you",
          assignee_kind: "user",
          assignee_bot_id: null,
        },
        {
          item_id: "group-item-mig-done",
          status: "done",
          assignee_kind: "user",
          assignee_bot_id: null,
        },
      ]);

      const migrateKeepId = BotId.make("bot-mig-keep");
      yield* store.upsert({ ...botInput, id: migrateKeepId, name: "Mig Keep" });
      yield* insertTask({ taskId: "task-mig-personal-keep", botId: migrateKeepId, projectId });
      yield* insertTask({
        taskId: "task-mig-group-keep",
        botId: migrateKeepId,
        projectId,
        groupId: "group-4",
      });
      yield* store.upsert({
        ...botInput,
        id: migrateKeepId,
        name: "Mig Keep",
        homeProjectId: otherProjectId,
        unlinkedAutomations: "keep_running",
      });
      assert.deepEqual(yield* readTask("task-mig-personal-keep"), [
        {
          bot_id: null,
          inherits_bot_defaults: 0,
          enabled: 1,
          next_run_at: "2026-01-02T00:00:00.000Z",
        },
      ]);
      assert.lengthOf(yield* readTask("task-mig-group-keep"), 0);
    }).pipe(Effect.provide(layerStore)),
);

it.effect(
  "persists multi-project butler scope inside __t3BotIdentity, allows covered cross-bot handoffs, and projects item replies",
  () =>
    Effect.gen(function* () {
      const store = yield* BotStore.BotStore;
      const p2 = ProjectId.make("project-2");
      const p3 = ProjectId.make("project-3");
      const butlerId = BotId.make("bot-butler");
      const specialistId = BotId.make("bot-specialist-p2");

      const created = yield* store.upsert({
        ...botInput,
        id: butlerId,
        name: "Butler",
        managedProjectIds: [botInput.homeProjectId, p2, p2],
        allProjects: true,
        settings: { customFlag: true },
      });
      assert.deepEqual(created.bot.managedProjectIds, [p2]);
      assert.equal(created.bot.allProjects, true);
      assert.deepEqual(created.bot.settings, { customFlag: true });

      // Preserves scope on update when omitted
      const preserved = yield* store.upsert({
        ...botInput,
        id: butlerId,
        name: "Butler Renamed",
      });
      assert.deepEqual(preserved.bot.managedProjectIds, [p2]);
      assert.equal(preserved.bot.allProjects, true);

      // Clears scope on null/false
      const cleared = yield* store.upsert({
        ...botInput,
        id: butlerId,
        name: "Butler Scoped",
        managedProjectIds: null,
        allProjects: false,
      });
      assert.isUndefined(cleared.bot.managedProjectIds);
      assert.isUndefined(cleared.bot.allProjects);

      // Re-enable managedProjectIds: [p2] and verify cross-bot handoff to a P2 specialist works
      yield* store.upsert({
        ...botInput,
        id: butlerId,
        name: "Butler Multi",
        managedProjectIds: [p2],
      });
      yield* store.upsert({
        ...botInput,
        id: specialistId,
        name: "P2 Specialist",
        homeProjectId: p2,
      });
      const itemId = BotItemId.make("item-multi-1");
      yield* store.upsertItem({
        botId: butlerId,
        id: itemId,
        title: "Investigate P2",
        status: "needs_you",
        waitingReason: "Approve check?",
      });
      yield* store.completeItemReply({
        itemId,
        clientRequestId: "reply-req-1",
        text: "Go ahead",
        payload: { resolvedRuntimeRequestId: RuntimeRequestId.make("req-99") },
      });
      const handedOff = yield* store.handoffItem({
        itemId,
        to: "bot",
        targetBotId: specialistId,
        note: "Take over P2",
      });
      assert.equal(handedOff.item.botId, specialistId);

      // listItems for the new owning bot includes the earlier reply on the handed-off item
      const listed = yield* store.listItems({ botId: specialistId });
      assert.equal(listed.items.length, 1);
      assert.equal(listed.replies?.length, 1);
      assert.equal(listed.replies?.[0]?.text, "Go ahead");
      assert.equal(listed.replies?.[0]?.resolvedRuntimeRequestId, RuntimeRequestId.make("req-99"));

      // Uncovered project still fails with project_mismatch
      const p3BotId = BotId.make("bot-p3");
      yield* store.upsert({
        ...botInput,
        id: p3BotId,
        name: "P3 Only",
        homeProjectId: p3,
      });
      const mismatch = yield* store
        .handoffItem({ itemId, to: "bot", targetBotId: p3BotId })
        .pipe(Effect.flip);
      assert.equal(mismatch.reason, "project_mismatch");
    }).pipe(Effect.provide(layerStore)),
);

it.effect(
  "lists active runs for an item, breaks latestRunForItem ties toward active and newer rows, and finds runs by command",
  () =>
    Effect.gen(function* () {
      const store = yield* BotStore.BotStore;
      yield* createBot(store);
      const otherBotId = BotId.make("bot-store-runs-other");
      yield* store.upsert({ ...botInput, id: otherBotId, name: "Other" });

      const itemA = BotItemId.make("item-runs-a");
      const itemB = BotItemId.make("item-runs-b");
      yield* store.upsertItem({ botId, id: itemA, title: "Item A", status: "in_progress" });
      yield* store.upsertItem({ botId, id: itemB, title: "Item B", status: "in_progress" });

      const cmdFinishedOld = CommandId.make("cmd-finished-old");
      const cmdFinishedNew = CommandId.make("cmd-finished-new");
      const cmdActive = CommandId.make("cmd-active");
      const cmdItemB = CommandId.make("cmd-item-b");
      const cmdTie1 = CommandId.make("cmd-tie-1");
      const cmdTie2 = CommandId.make("cmd-tie-2");

      yield* store.recordRun({
        botId,
        itemId: itemA,
        sourceKind: "manual",
        commandId: cmdFinishedOld,
        modelSelection: botInput.modelSelection,
        status: "succeeded",
        startedAt: "2026-11-01T00:00:00.000Z",
        finishedAt: "2026-11-01T00:01:00.000Z",
      });
      yield* store.recordRun({
        botId,
        itemId: itemA,
        sourceKind: "manual",
        commandId: cmdFinishedNew,
        modelSelection: botInput.modelSelection,
        status: "failed",
        startedAt: "2026-11-01T00:00:00.000Z",
        finishedAt: "2026-11-01T00:02:00.000Z",
        error: "boom",
      });
      yield* store.recordRun({
        botId,
        itemId: itemA,
        sourceKind: "manual",
        commandId: cmdActive,
        modelSelection: botInput.modelSelection,
        status: "running",
        startedAt: "2026-11-01T00:00:00.000Z",
      });
      yield* store.recordRun({
        botId,
        itemId: itemB,
        sourceKind: "manual",
        commandId: cmdItemB,
        modelSelection: botInput.modelSelection,
        status: "queued",
        startedAt: "2026-11-01T00:00:00.000Z",
      });

      const activeA = yield* store.listActiveRunsForItem({ itemId: itemA, botId });
      assert.deepEqual(
        activeA.map((run) => run.commandId),
        [cmdActive],
      );
      assert.equal((yield* store.latestRunForItem({ itemId: itemA, botId }))?.commandId, cmdActive);

      // Once the active run finishes earlier than cmdFinishedNew, the newer finished_at wins.
      yield* store.finishRun({
        botId,
        commandId: cmdActive,
        status: "succeeded",
        finishedAt: "2026-11-01T00:01:30.000Z",
      });
      assert.deepEqual(yield* store.listActiveRunsForItem({ itemId: itemA, botId }), []);
      assert.equal(
        (yield* store.latestRunForItem({ itemId: itemA, botId }))?.commandId,
        cmdFinishedNew,
      );

      // When started_at and finished_at both tie, updated_at DESC then run_id DESC break ties deterministically.
      const tie1 = yield* store.recordRun({
        botId,
        itemId: itemB,
        sourceKind: "manual",
        commandId: cmdTie1,
        modelSelection: botInput.modelSelection,
        status: "succeeded",
        startedAt: "2026-11-01T00:05:00.000Z",
        finishedAt: "2026-11-01T00:06:00.000Z",
      });
      const tie2 = yield* store.recordRun({
        botId,
        itemId: itemB,
        sourceKind: "manual",
        commandId: cmdTie2,
        modelSelection: botInput.modelSelection,
        status: "cancelled",
        startedAt: "2026-11-01T00:05:00.000Z",
        finishedAt: "2026-11-01T00:06:00.000Z",
      });
      const expectedTieId = tie1.id > tie2.id ? tie1.id : tie2.id;
      assert.equal((yield* store.latestRunForItem({ itemId: itemB, botId }))?.id, expectedTieId);

      assert.equal(
        (yield* store.findRunByCommand({ botId, commandId: cmdFinishedNew }))?.itemId,
        itemA,
      );
      assert.isNull(
        yield* store.findRunByCommand({ botId: otherBotId, commandId: cmdFinishedNew }),
      );
      assert.isNull(
        yield* store.findRunByCommand({ botId, commandId: CommandId.make("cmd-missing") }),
      );

      // Fallback latestRunOwnerForThread (no bot_runs row) returns the item's owning botId.
      const legacyThreadId = ThreadId.make("thread:legacy-owner");
      const legacyItemId = BotItemId.make("item-legacy-owner");
      yield* store.upsertItem({
        botId: otherBotId,
        id: legacyItemId,
        title: "Legacy worker item",
        status: "in_progress",
        workerThreadId: legacyThreadId,
      });
      const fallbackOwner = yield* store.latestRunOwnerForThread(legacyThreadId);
      assert.equal(fallbackOwner?.itemId, legacyItemId);
      assert.equal(fallbackOwner?.botId, otherBotId);
    }).pipe(Effect.provide(layerStore)),
);
