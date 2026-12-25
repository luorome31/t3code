import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";
import { runForkMigrations } from "../reconcileSmalltalkMigration.ts";

it.effect("adds missed_run_grace_minutes storage and keeps existing scheduled tasks", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 102 }).pipe(Effect.andThen(runForkMigrations({ toForkMigrationInclusive: 10 })));
    const now = "2026-11-01T00:00:00.000Z";
    yield* sql`
      INSERT INTO scheduled_tasks (
        task_id, title, prompt, enabled, schedule_json, project_id, thread_id,
        workspace_strategy_json, model_selection_json, runtime_mode, interaction_mode,
        created_by, creation_source, created_at, updated_at, next_run_at, last_run_at,
        last_run_status, last_run_error, run_count
      )
      VALUES (
        'task-existing', 'Existing', 'Keep running', 1, '{"type":"cron","expression":"0 9 * * *"}',
        'project-1', NULL, '{"type":"root"}', '{"instanceId":"codex","model":"gpt-5"}',
        'full-access', 'default', 'user', 'web', ${now}, ${now}, NULL, NULL, 'never', NULL, 0
      )
    `;

    assert.deepEqual(
      (yield* runMigrations({ toMigrationInclusive: 102 }).pipe(Effect.andThen(runForkMigrations({ toForkMigrationInclusive: 11 })))).map(([id]) => id),
      [11],
    );
    assert.deepEqual(yield* runMigrations({ toMigrationInclusive: 102 }).pipe(Effect.andThen(runForkMigrations({ toForkMigrationInclusive: 11 }))), []);

    const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(scheduled_tasks)`;
    assert.include(
      columns.map((column) => column.name),
      "missed_run_grace_minutes",
    );

    const [task] = yield* sql<{
      readonly task_id: string;
      readonly missed_run_grace_minutes: number | null;
    }>`
      SELECT task_id, missed_run_grace_minutes FROM scheduled_tasks
      WHERE task_id = 'task-existing'
    `;
    assert.deepEqual(task, {
      task_id: "task-existing",
      missed_run_grace_minutes: null,
    });

    yield* sql`
      UPDATE scheduled_tasks
      SET missed_run_grace_minutes = 45
      WHERE task_id = 'task-existing'
    `;
    const [updated] = yield* sql<{ readonly missed_run_grace_minutes: number | null }>`
      SELECT missed_run_grace_minutes FROM scheduled_tasks WHERE task_id = 'task-existing'
    `;
    assert.equal(updated?.missed_run_grace_minutes, 45);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
