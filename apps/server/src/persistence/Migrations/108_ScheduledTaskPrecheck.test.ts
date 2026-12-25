import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";
import { runForkMigrations } from "../reconcileSmalltalkMigration.ts";

it.effect("adds precheck storage and keeps existing scheduled tasks", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 102 }).pipe(Effect.andThen(runForkMigrations({ toForkMigrationInclusive: 5 })));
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
      (yield* runMigrations({ toMigrationInclusive: 102 }).pipe(Effect.andThen(runForkMigrations({ toForkMigrationInclusive: 6 })))).map(([id]) => id),
      [6],
    );
    assert.deepEqual(yield* runMigrations({ toMigrationInclusive: 102 }).pipe(Effect.andThen(runForkMigrations({ toForkMigrationInclusive: 6 }))), []);

    const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(scheduled_tasks)`;
    const names = columns.map((column) => column.name);
    assert.include(names, "precheck_json");
    assert.include(names, "last_precheck_json");

    const [task] = yield* sql<{
      readonly task_id: string;
      readonly precheck_json: string | null;
      readonly last_precheck_json: string | null;
    }>`
      SELECT task_id, precheck_json, last_precheck_json FROM scheduled_tasks
      WHERE task_id = 'task-existing'
    `;
    assert.deepEqual(task, {
      task_id: "task-existing",
      precheck_json: null,
      last_precheck_json: null,
    });

    yield* sql`
      UPDATE scheduled_tasks
      SET precheck_json = '{"command":"npm test","timeoutMs":10000,"maxOutputBytes":16384}',
          last_precheck_json = '{"status":"succeeded","exitCode":0,"output":"ok","outputTruncated":false,"error":null,"ranAt":"2026-11-01T00:00:00.000Z"}'
      WHERE task_id = 'task-existing'
    `;
    const [updated] = yield* sql<{ readonly precheck_json: string | null }>`
      SELECT precheck_json FROM scheduled_tasks WHERE task_id = 'task-existing'
    `;
    assert.equal(
      updated?.precheck_json,
      '{"command":"npm test","timeoutMs":10000,"maxOutputBytes":16384}',
    );
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
