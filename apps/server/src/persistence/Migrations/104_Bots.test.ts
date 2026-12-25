import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";
import { runForkMigrations } from "../reconcileSmalltalkMigration.ts";

it.effect("adds bot tables and keeps existing scheduled tasks with no bot", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 102 }).pipe(Effect.andThen(runForkMigrations({ toForkMigrationInclusive: 1 })));
    const now = "2026-11-01T00:00:00.000Z";
    yield* sql`
      INSERT INTO scheduled_tasks (
        task_id, title, prompt, enabled, schedule_json, project_id, thread_id,
        workspace_strategy_json, model_selection_json, runtime_mode, interaction_mode,
        created_by, creation_source, created_at, updated_at, next_run_at, last_run_at,
        last_run_status, last_run_error, run_count
      )
      VALUES (
        'task-existing', 'Existing', 'Keep running', 1, '{"type":"interval","everyMs":60000}',
        'project-1', NULL, '{"type":"root"}', '{"instanceId":"codex","model":"gpt-5"}',
        'full-access', 'default', 'user', 'web', ${now}, ${now}, NULL, NULL, 'never', NULL, 0
      )
    `;

    assert.deepEqual(
      (yield* runMigrations({ toMigrationInclusive: 102 }).pipe(Effect.andThen(runForkMigrations({ toForkMigrationInclusive: 2 })))).map(([id]) => id),
      [2],
    );
    assert.deepEqual(yield* runMigrations({ toMigrationInclusive: 102 }).pipe(Effect.andThen(runForkMigrations({ toForkMigrationInclusive: 2 }))), []);

    const tables = yield* sql<{ readonly name: string }>`
      SELECT name FROM sqlite_master
      WHERE type = 'table' AND name IN ('bots', 'bot_home_revisions', 'bot_threads')
      ORDER BY name
    `;
    assert.deepEqual(
      tables.map((table) => table.name),
      ["bot_home_revisions", "bot_threads", "bots"],
    );
    const indexes = yield* sql<{ readonly name: string }>`
      SELECT name FROM sqlite_master
      WHERE type = 'index' AND name IN ('idx_bot_threads_bot', 'idx_scheduled_tasks_bot')
      ORDER BY name
    `;
    assert.deepEqual(
      indexes.map((index) => index.name),
      ["idx_bot_threads_bot", "idx_scheduled_tasks_bot"],
    );

    const [task] = yield* sql<{ readonly task_id: string; readonly bot_id: string | null }>`
      SELECT task_id, bot_id FROM scheduled_tasks WHERE task_id = 'task-existing'
    `;
    assert.deepEqual(task, { task_id: "task-existing", bot_id: null });

    yield* sql`UPDATE scheduled_tasks SET bot_id = 'bot-1' WHERE task_id = 'task-existing'`;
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
      INSERT INTO bot_home_revisions (
        bot_id, kind, revision, content, content_hash, created_at, source, thread_id
      )
      VALUES ('bot-1', 'soul', 1, 'Helpful', 'hash', ${now}, 'user', NULL)
    `;
    yield* sql`
      INSERT INTO bot_threads (thread_id, bot_id, kind, context_hash, updated_at)
      VALUES ('thread-1', 'bot-1', 'home', 'context', ${now})
    `;
    assert.deepEqual(
      yield* sql`SELECT bot_id FROM scheduled_tasks WHERE task_id = 'task-existing'`,
      [{ bot_id: "bot-1" }],
    );
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
