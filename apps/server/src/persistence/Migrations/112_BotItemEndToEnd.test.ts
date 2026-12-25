import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";
import { runForkMigrations } from "../reconcileSmalltalkMigration.ts";

it.effect("adds item request/handoff columns and allows worker thread runtime request claims", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 102 }).pipe(Effect.andThen(runForkMigrations({ toForkMigrationInclusive: 9 })));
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
      INSERT INTO bot_items (
        item_id, bot_id, title, body, status, waiting_reason, suggested_replies_json,
        assignee, source_thread_id, created_at, updated_at, closed_at,
        runtime_request_id, runtime_request_thread_id
      )
      VALUES (
        'item-existing', 'bot-1', 'Existing', '', 'needs_you', 'Approve', '[]', 'bot', 'thread-1',
        ${now}, ${now}, NULL, 'request-1', 'thread-1'
      )
    `;

    assert.deepEqual(
      (yield* runMigrations({ toMigrationInclusive: 102 }).pipe(Effect.andThen(runForkMigrations({ toForkMigrationInclusive: 10 })))).map(([id]) => id),
      [10],
    );
    assert.deepEqual(yield* runMigrations({ toMigrationInclusive: 102 }).pipe(Effect.andThen(runForkMigrations({ toForkMigrationInclusive: 10 }))), []);

    const [existing] = yield* sql<{ readonly request_state: string | null }>`
      SELECT request_state FROM bot_items WHERE item_id = 'item-existing'
    `;
    assert.equal(existing?.request_state, "pending");

    yield* sql`
      INSERT INTO bot_items (
        item_id, bot_id, title, body, status, waiting_reason, suggested_replies_json,
        assignee, source_thread_id, worker_thread_id, runtime_request_id,
        runtime_request_thread_id, request_kind, request_state, created_at, updated_at
      )
      VALUES (
        'item-worker', 'bot-1', 'Worker item', '', 'needs_you', 'Approve worker', '[]', 'bot',
        'thread-caller', 'thread-worker', 'request-worker', 'thread-worker',
        'approval', 'pending', ${now}, ${now}
      )
    `;
    const claims = yield* sql<{
      readonly thread_id: string;
      readonly request_id: string;
      readonly owner_id: string;
    }>`
      SELECT thread_id, request_id, owner_id
      FROM bot_runtime_request_claims
      ORDER BY owner_id
    `;
    assert.deepEqual(claims, [
      { thread_id: "thread-1", request_id: "request-1", owner_id: "item-existing" },
      { thread_id: "thread-worker", request_id: "request-worker", owner_id: "item-worker" },
    ]);

    yield* sql`
      INSERT INTO bot_handoffs (
        handoff_id, item_id, bot_id, from_assignee, to_assignee, from_bot_id, target_bot_id,
        status, command_id, note, created_at
      )
      VALUES (
        'handoff-1', 'item-worker', 'bot-1', 'bot', 'bot', 'bot-1', 'bot-2',
        'queued', 'cmd-1', 'Pass to QA', ${now}
      )
    `;
    const queued = yield* sql<{ readonly handoff_id: string; readonly status: string }>`
      SELECT handoff_id, status FROM bot_handoffs WHERE status = 'queued'
    `;
    assert.deepEqual(queued, [{ handoff_id: "handoff-1", status: "queued" }]);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
