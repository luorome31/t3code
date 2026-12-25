import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";
import { runForkMigrations } from "../reconcileSmalltalkMigration.ts";

it.effect("adds bot hardening columns to bot_handoffs and bot_runs while preserving rows", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 102 }).pipe(Effect.andThen(runForkMigrations({ toForkMigrationInclusive: 11 })));
    const now = "2026-12-01T00:00:00.000Z";

    yield* sql`
      INSERT INTO bots (
        bot_id, name, purpose, home_project_id, model_selection_json,
        runtime_mode, interaction_mode, workspace_strategy_json, home_thread_id,
        created_at, updated_at
      )
      VALUES (
        'bot-1', 'Bot 1', 'Test bot', 'project-1', '{"instanceId":"codex","model":"gpt-5"}',
        'full-access', 'default', '{"type":"root"}', 'thread-1', ${now}, ${now}
      )
    `;
    yield* sql`
      INSERT INTO bot_items (
        item_id, bot_id, title, body, status, waiting_reason, suggested_replies_json,
        assignee, source_thread_id, created_at, updated_at, closed_at
      )
      VALUES (
        'item-1', 'bot-1', 'Existing item', '', 'in_progress', NULL, '[]',
        'bot', NULL, ${now}, ${now}, NULL
      )
    `;
    yield* sql`
      INSERT INTO bot_handoffs (
        handoff_id, item_id, bot_id, from_bot_id, target_bot_id, from_assignee, to_assignee,
        status, command_id, target_thread_id, delivered_at, note, created_at
      )
      VALUES (
        'handoff-1', 'item-1', 'bot-1', 'bot-1', 'bot-2', 'bot', 'bot',
        'queued', 'cmd-1', NULL, NULL, 'existing', ${now}
      )
    `;
    yield* sql`
      INSERT INTO bot_runs (
        run_id, bot_id, item_id, source_kind, command_id, thread_id,
        model_selection_json, status, started_at, updated_at
      )
      VALUES (
        'run-1', 'bot-1', 'item-1', 'manual', 'cmd-run-1', 'thread-1',
        '{"instanceId":"codex","model":"gpt-5"}', 'running', ${now}, ${now}
      )
    `;

    assert.deepEqual(
      (yield* runMigrations({ toMigrationInclusive: 102 }).pipe(Effect.andThen(runForkMigrations({ toForkMigrationInclusive: 12 })))).map(([id]) => id),
      [12],
    );
    assert.deepEqual(yield* runMigrations({ toMigrationInclusive: 102 }).pipe(Effect.andThen(runForkMigrations({ toForkMigrationInclusive: 12 }))), []);

    const handoffCols = yield* sql<{ readonly name: string }>`PRAGMA table_info(bot_handoffs)`;
    const handoffColNames = handoffCols.map((col) => col.name);
    assert.include(handoffColNames, "mode_ceiling_json");
    assert.include(handoffColNames, "created_by");
    assert.include(handoffColNames, "creation_source");

    const runCols = yield* sql<{ readonly name: string }>`PRAGMA table_info(bot_runs)`;
    assert.include(
      runCols.map((col) => col.name),
      "orchestration_run_id",
    );

    const [handoff] = yield* sql<{
      readonly handoff_id: string;
      readonly mode_ceiling_json: string | null;
      readonly created_by: string | null;
      readonly creation_source: string | null;
    }>`
      SELECT handoff_id, mode_ceiling_json, created_by, creation_source
      FROM bot_handoffs WHERE handoff_id = 'handoff-1'
    `;
    assert.deepEqual(handoff, {
      handoff_id: "handoff-1",
      mode_ceiling_json: null,
      created_by: null,
      creation_source: null,
    });

    const [run] = yield* sql<{
      readonly run_id: string;
      readonly orchestration_run_id: string | null;
    }>`
      SELECT run_id, orchestration_run_id FROM bot_runs WHERE run_id = 'run-1'
    `;
    assert.deepEqual(run, {
      run_id: "run-1",
      orchestration_run_id: null,
    });
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
