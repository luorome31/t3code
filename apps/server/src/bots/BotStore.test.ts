import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  BOT_MEMORY_MAX_CHARS,
  BotError,
  BotId,
  BotItemId,
  ProjectId,
  ProviderInstanceId,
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
