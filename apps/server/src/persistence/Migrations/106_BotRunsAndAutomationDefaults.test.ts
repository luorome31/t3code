import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";
import { runForkMigrations } from "../reconcileSmalltalkMigration.ts";

it.effect("adds bot runs, their indexes, and automation default inheritance", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 102 }).pipe(Effect.andThen(runForkMigrations({ toForkMigrationInclusive: 3 })));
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

    assert.deepEqual(
      (yield* runMigrations({ toMigrationInclusive: 102 }).pipe(Effect.andThen(runForkMigrations({ toForkMigrationInclusive: 4 })))).map(([id]) => id),
      [4],
    );
    assert.deepEqual(yield* runMigrations({ toMigrationInclusive: 102 }).pipe(Effect.andThen(runForkMigrations({ toForkMigrationInclusive: 4 }))), []);

    const indexes = yield* sql<{ readonly name: string }>`
      SELECT name FROM sqlite_master
      WHERE type = 'index' AND name IN ('idx_bot_runs_bot_started', 'idx_bot_runs_source_task')
      ORDER BY name
    `;
    assert.deepEqual(
      indexes.map((index) => index.name),
      ["idx_bot_runs_bot_started", "idx_bot_runs_source_task"],
    );

    const columns = yield* sql<{ readonly name: string; readonly dflt_value: string | null }>`
      PRAGMA table_info(scheduled_tasks)
    `;
    const inherits = columns.find((column) => column.name === "inherits_bot_defaults");
    assert.equal(inherits?.dflt_value, "0");

    yield* sql`
      INSERT INTO bot_runs (
        run_id, bot_id, item_id, source_kind, source_task_id, source_message_id,
        source_thread_id, command_id, thread_id, model_selection_json, context_hash, status,
        started_at, finished_at, error, updated_at
      )
      VALUES (
        'run-1', 'bot-1', NULL, 'automation', 'task-1', 'message-1', NULL, 'command-1',
        'thread-1', '{"instanceId":"codex","model":"gpt-5"}', 'hash', 'running', ${now}, NULL,
        NULL, ${now}
      )
    `;
    assert.lengthOf(yield* sql`SELECT run_id FROM bot_runs WHERE bot_id = 'bot-1'`, 1);

    yield* sql`DELETE FROM bots WHERE bot_id = 'bot-1'`;
    assert.lengthOf(yield* sql`SELECT run_id FROM bot_runs WHERE bot_id = 'bot-1'`, 0);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
