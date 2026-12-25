import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";
import { runForkMigrations } from "../reconcileSmalltalkMigration.ts";

it.effect("dedupes runtime request ownership and enforces one claim across item tables", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 102 }).pipe(Effect.andThen(runForkMigrations({ toForkMigrationInclusive: 8 })));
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
      INSERT INTO bot_groups (
        group_id, name, home_project_id, settings_json, created_at, updated_at
      )
      VALUES ('group-1', 'Group', 'project-1', '{}', ${now}, ${now})
    `;
    yield* sql`
      INSERT INTO bot_items (
        item_id, bot_id, title, body, status, waiting_reason, suggested_replies_json,
        assignee, source_thread_id, created_at, updated_at, closed_at,
        runtime_request_id, runtime_request_thread_id
      )
      VALUES (
        'item-old', 'bot-1', 'Old', '', 'needs_you', 'Approve', '[]', 'user', 'thread-1',
        ${now}, '2026-11-01T00:00:00.000Z', NULL, 'request-1', 'thread-1'
      ), (
        'item-b', 'bot-1', 'Duplicate', '', 'needs_you', 'Approve', '[]', 'user', 'thread-1',
        ${now}, '2026-11-01T00:01:00.000Z', NULL, 'request-1', 'thread-1'
      ), (
        'item-wrong-thread', 'bot-1', 'Wrong thread', '', 'needs_you', 'Approve', '[]', 'user',
        'thread-2', ${now}, '2026-11-01T00:02:00.000Z', NULL, 'request-2', 'thread-1'
      )
    `;
    yield* sql`
      INSERT INTO bot_group_items (
        item_id, group_id, room_id, title, body, status, waiting_reason,
        suggested_replies_json, assignee_kind, assignee_bot_id, source_thread_id,
        created_at, updated_at, closed_at, runtime_request_id, runtime_request_thread_id
      )
      VALUES (
        'group-item-1', 'group-1', NULL, 'Group duplicate', '', 'needs_you', 'Approve', '[]',
        'user', NULL, 'thread-1', ${now}, ${now}, NULL, 'request-1', 'thread-1'
      )
    `;

    assert.deepEqual(
      (yield* runMigrations({ toMigrationInclusive: 102 }).pipe(Effect.andThen(runForkMigrations({ toForkMigrationInclusive: 9 })))).map(([id]) => id),
      [9],
    );
    assert.deepEqual(yield* runMigrations({ toMigrationInclusive: 102 }).pipe(Effect.andThen(runForkMigrations({ toForkMigrationInclusive: 9 }))), []);

    const botItems = yield* sql<{
      readonly item_id: string;
      readonly runtime_request_id: string | null;
    }>`
      SELECT item_id, runtime_request_id FROM bot_items ORDER BY item_id
    `;
    assert.deepEqual(
      botItems.map((row) => [row.item_id, row.runtime_request_id]),
      [
        ["item-b", null],
        ["item-old", "request-1"],
        ["item-wrong-thread", null],
      ],
    );
    const [groupItem] = yield* sql<{ readonly runtime_request_id: string | null }>`
      SELECT runtime_request_id FROM bot_group_items WHERE item_id = 'group-item-1'
    `;
    assert.isNull(groupItem?.runtime_request_id);
    const claims = yield* sql<{
      readonly thread_id: string;
      readonly request_id: string;
      readonly owner_kind: string;
      readonly owner_id: string;
    }>`
      SELECT thread_id, request_id, owner_kind, owner_id FROM bot_runtime_request_claims
    `;
    assert.deepEqual(claims, [
      {
        thread_id: "thread-1",
        request_id: "request-1",
        owner_kind: "bot",
        owner_id: "item-old",
      },
    ]);

    const conflicting = yield* sql`
      UPDATE bot_group_items
      SET runtime_request_id = 'request-1', runtime_request_thread_id = 'thread-1'
      WHERE item_id = 'group-item-1'
    `.pipe(Effect.exit);
    assert.equal(conflicting._tag, "Failure");
    const [afterConflict] = yield* sql<{ readonly runtime_request_id: string | null }>`
      SELECT runtime_request_id FROM bot_group_items WHERE item_id = 'group-item-1'
    `;
    assert.isNull(afterConflict?.runtime_request_id);

    yield* sql`
      UPDATE bot_items
      SET runtime_request_id = NULL, runtime_request_thread_id = NULL
      WHERE item_id = 'item-old'
    `;
    const afterRelease = yield* sql<{ readonly owner_id: string }>`
      SELECT owner_id FROM bot_runtime_request_claims
    `;
    assert.lengthOf(afterRelease, 0);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
