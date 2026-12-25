import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";
import { runForkMigrations } from "../reconcileSmalltalkMigration.ts";

it.effect("adds bot items, handoffs, follow-up policy and mention association columns", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 102 }).pipe(Effect.andThen(runForkMigrations({ toForkMigrationInclusive: 2 })));
    const now = "2026-11-01T00:00:00.000Z";
    yield* sql`
      INSERT INTO bots (
        bot_id, name, purpose, home_project_id, model_selection_json, runtime_mode,
        interaction_mode, workspace_strategy_json, settings_json, home_thread_id,
        created_at, updated_at
      )
      VALUES (
        'bot-1', 'Bot', 'Help', 'project-1', '{"instanceId":"codex","model":"gpt-5"}',
        'full-access', 'default', '{"type":"root"}', '{}', NULL, ${now}, ${now}
      )
    `;
    yield* sql`
      INSERT INTO bot_threads (thread_id, bot_id, kind, context_hash, updated_at)
      VALUES ('thread-source', 'bot-1', 'home', 'context', ${now})
    `;

    assert.deepEqual(
      (yield* runMigrations({ toMigrationInclusive: 102 }).pipe(Effect.andThen(runForkMigrations({ toForkMigrationInclusive: 3 })))).map(([id]) => id),
      [3],
    );
    assert.deepEqual(yield* runMigrations({ toMigrationInclusive: 102 }).pipe(Effect.andThen(runForkMigrations({ toForkMigrationInclusive: 3 }))), []);

    const tables = yield* sql<{ readonly name: string }>`
      SELECT name FROM sqlite_master
      WHERE type = 'table' AND name IN ('bot_items', 'bot_handoffs')
      ORDER BY name
    `;
    assert.deepEqual(
      tables.map((table) => table.name),
      ["bot_handoffs", "bot_items"],
    );
    const indexes = yield* sql<{ readonly name: string }>`
      SELECT name FROM sqlite_master
      WHERE type = 'index' AND name IN (
        'idx_bot_items_bot', 'idx_bot_items_status', 'idx_bot_handoffs_item',
        'idx_bot_handoffs_bot', 'idx_bot_threads_source_thread'
      )
      ORDER BY name
    `;
    assert.deepEqual(
      indexes.map((index) => index.name),
      [
        "idx_bot_handoffs_bot",
        "idx_bot_handoffs_item",
        "idx_bot_items_bot",
        "idx_bot_items_status",
        "idx_bot_threads_source_thread",
      ],
    );

    const [bot] = yield* sql<{ readonly follow_up_policy: string | null }>`
      SELECT follow_up_policy FROM bots WHERE bot_id = 'bot-1'
    `;
    assert.equal(bot?.follow_up_policy, null);
    const [thread] = yield* sql<{ readonly source_thread_id: string | null }>`
      SELECT source_thread_id FROM bot_threads WHERE thread_id = 'thread-source'
    `;
    assert.equal(thread?.source_thread_id, null);

    yield* sql`UPDATE bots SET follow_up_policy = 'queue' WHERE bot_id = 'bot-1'`;
    yield* sql`
      INSERT INTO bot_items (
        item_id, bot_id, title, body, status, waiting_reason, suggested_replies_json,
        assignee, source_thread_id, created_at, updated_at, closed_at
      )
      VALUES (
        'item-1', 'bot-1', 'Review PR', 'Look closely', 'needs_you', 'Which branch?',
        '["main"]', 'user', 'thread-source', ${now}, ${now}, NULL
      )
    `;
    yield* sql`
      INSERT INTO bot_handoffs (
        handoff_id, item_id, bot_id, from_assignee, to_assignee, note, created_at
      )
      VALUES ('handoff-1', 'item-1', 'bot-1', 'bot', 'user', 'Over to you', ${now})
    `;
    const [item] = yield* sql<{ readonly status: string; readonly assignee: string }>`
      SELECT status, assignee FROM bot_items WHERE item_id = 'item-1'
    `;
    assert.deepEqual(item, { status: "needs_you", assignee: "user" });

    yield* sql`DELETE FROM bots WHERE bot_id = 'bot-1'`;
    assert.lengthOf(yield* sql`SELECT item_id FROM bot_items WHERE bot_id = 'bot-1'`, 0);
    assert.lengthOf(yield* sql`SELECT handoff_id FROM bot_handoffs WHERE bot_id = 'bot-1'`, 0);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
