import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";
import { runForkMigrations } from "../reconcileSmalltalkMigration.ts";

it.effect(
  "adds bot group tables, indexes, cascades, and optional run/task/thread scope columns",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 102 }).pipe(Effect.andThen(runForkMigrations({ toForkMigrationInclusive: 6 })));
      const now = "2026-11-01T00:00:00.000Z";
      yield* sql`
      INSERT INTO bots (
        bot_id, name, purpose, home_project_id, model_selection_json, runtime_mode,
        interaction_mode, workspace_strategy_json, settings_json, home_thread_id,
        created_at, updated_at
      )
      VALUES (
        'bot-1', 'Bot One', 'Help', 'project-1', '{"instanceId":"codex","model":"gpt-5"}',
        'full-access', 'default', '{"type":"root"}', '{}', NULL, ${now}, ${now}
      )
    `;
      yield* sql`
      INSERT INTO bots (
        bot_id, name, purpose, home_project_id, model_selection_json, runtime_mode,
        interaction_mode, workspace_strategy_json, settings_json, home_thread_id,
        created_at, updated_at
      )
      VALUES (
        'bot-2', 'Bot Two', 'Help', 'project-1', '{"instanceId":"codex","model":"gpt-5"}',
        'full-access', 'default', '{"type":"root"}', '{}', NULL, ${now}, ${now}
      )
    `;

      assert.deepEqual(
        (yield* runMigrations({ toMigrationInclusive: 102 }).pipe(Effect.andThen(runForkMigrations({ toForkMigrationInclusive: 7 })))).map(([id]) => id),
        [7],
      );
      assert.deepEqual(yield* runMigrations({ toMigrationInclusive: 102 }).pipe(Effect.andThen(runForkMigrations({ toForkMigrationInclusive: 7 }))), []);

      const tables = yield* sql<{ readonly name: string }>`
      SELECT name FROM sqlite_master
      WHERE type = 'table' AND name IN (
        'bot_groups', 'bot_group_members', 'bot_group_rooms', 'bot_group_messages',
        'bot_group_items', 'bot_group_item_handoffs', 'bot_deleted_threads'
      )
      ORDER BY name
    `;
      assert.deepEqual(
        tables.map((table) => table.name),
        [
          "bot_deleted_threads",
          "bot_group_item_handoffs",
          "bot_group_items",
          "bot_group_members",
          "bot_group_messages",
          "bot_group_rooms",
          "bot_groups",
        ],
      );

      const indexes = yield* sql<{ readonly name: string }>`
      SELECT name FROM sqlite_master
      WHERE type = 'index' AND name IN (
        'idx_bot_group_members_name', 'idx_bot_group_members_bot',
        'idx_bot_group_rooms_group', 'idx_bot_group_messages_room_created',
        'idx_bot_group_messages_room_request', 'idx_bot_group_messages_root',
        'idx_bot_group_items_group', 'idx_bot_group_items_room',
        'idx_bot_group_item_handoffs_item', 'idx_bot_group_item_handoffs_group',
        'idx_bot_runs_group_started', 'idx_bot_runs_room_started',
        'idx_bot_runs_group_message', 'idx_bot_threads_group_room',
        'idx_scheduled_tasks_group_bot'
      )
      ORDER BY name
    `;
      assert.deepEqual(
        indexes.map((index) => index.name),
        [
          "idx_bot_group_item_handoffs_group",
          "idx_bot_group_item_handoffs_item",
          "idx_bot_group_items_group",
          "idx_bot_group_items_room",
          "idx_bot_group_members_bot",
          "idx_bot_group_members_name",
          "idx_bot_group_messages_room_created",
          "idx_bot_group_messages_room_request",
          "idx_bot_group_messages_root",
          "idx_bot_group_rooms_group",
          "idx_bot_runs_group_message",
          "idx_bot_runs_group_started",
          "idx_bot_runs_room_started",
          "idx_bot_threads_group_room",
          "idx_scheduled_tasks_group_bot",
        ],
      );

      for (const table of ["bot_runs"]) {
        const columns = yield* sql<{
          readonly name: string;
        }>`PRAGMA table_info(${sql.literal(table)})`;
        assert.deepEqual(
          columns
            .map((column) => column.name)
            .filter(
              (name) => name === "group_id" || name === "room_id" || name === "group_message_id",
            ),
          ["group_id", "room_id", "group_message_id"],
        );
      }
      const threadColumns = yield* sql<{ readonly name: string }>`PRAGMA table_info(bot_threads)`;
      assert.includeMembers(
        threadColumns.map((column) => column.name),
        ["group_id", "room_id"],
      );
      const taskColumns = yield* sql<{ readonly name: string }>`PRAGMA table_info(scheduled_tasks)`;
      assert.includeMembers(
        taskColumns.map((column) => column.name),
        ["group_id", "room_id"],
      );

      yield* sql`
      INSERT INTO bot_groups (
        group_id, name, home_project_id, settings_json, created_at, updated_at
      )
      VALUES ('group-1', 'Review crew', 'project-1', '{}', ${now}, ${now})
    `;
      yield* sql`
      INSERT INTO bot_group_members (group_id, bot_id, member_name, sort_order, created_at)
      VALUES ('group-1', 'bot-1', 'Bot One', 0, ${now}), ('group-1', 'bot-2', 'Bot Two', 1, ${now})
    `;
      yield* sql`
      INSERT INTO bots (
        bot_id, name, purpose, home_project_id, model_selection_json, runtime_mode,
        interaction_mode, workspace_strategy_json, settings_json, home_thread_id,
        created_at, updated_at
      )
      VALUES (
        'bot-3', 'Bot Three', 'Help', 'project-1', '{"instanceId":"codex","model":"gpt-5"}',
        'full-access', 'default', '{"type":"root"}', '{}', NULL, ${now}, ${now}
      )
    `;
      // Member names are unique in a group, trimmed and case-insensitive.
      const duplicateName = yield* Effect.exit(sql`
      INSERT INTO bot_group_members (group_id, bot_id, member_name, sort_order, created_at)
      VALUES ('group-1', 'bot-3', '  bot one  ', 2, ${now})
    `);
      assert.isTrue(Exit.isFailure(duplicateName));

      yield* sql`
      INSERT INTO bot_group_rooms (
        room_id, group_id, name, settings_json, created_at, updated_at
      )
      VALUES ('room-1', 'group-1', 'Standup', '{}', ${now}, ${now})
    `;
      yield* sql`
      INSERT INTO bot_group_messages (
        message_id, group_id, room_id, sender_kind, text, root_message_id, chain_depth, created_at
      )
      VALUES ('message-1', 'group-1', 'room-1', 'user', 'Hello', 'message-1', 0, ${now})
    `;
      const duplicateRequest = yield* Effect.exit(sql`
      INSERT INTO bot_group_messages (
        message_id, group_id, room_id, sender_kind, text, client_request_id, created_at
      )
      VALUES ('message-2', 'group-1', 'room-1', 'user', 'Hello', 'retry-1', ${now}),
        ('message-3', 'group-1', 'room-1', 'user', 'Hello', 'retry-1', ${now})
    `);
      assert.isTrue(Exit.isFailure(duplicateRequest));

      yield* sql`
      INSERT INTO bot_group_items (
        item_id, group_id, room_id, title, body, status, assignee_kind, created_at, updated_at
      )
      VALUES (
        'item-1', 'group-1', 'room-1', 'Review', '', 'open', 'user', ${now}, ${now}
      )
    `;
      yield* sql`
      INSERT INTO bot_group_item_handoffs (
        handoff_id, item_id, group_id, from_kind, to_kind, created_at
      )
      VALUES ('handoff-1', 'item-1', 'group-1', 'user', 'bot', ${now})
    `;
      yield* sql`
      INSERT INTO bot_runs (
        run_id, bot_id, source_kind, command_id, model_selection_json, status, started_at,
        updated_at, group_id, room_id, group_message_id
      )
      VALUES (
        'run-1', 'bot-1', 'mention', 'command-1', '{"instanceId":"codex","model":"gpt-5"}',
        'running', ${now}, ${now}, 'group-1', 'room-1', 'message-1'
      )
    `;
      yield* sql`
      INSERT INTO bot_threads (thread_id, bot_id, kind, updated_at, group_id, room_id)
      VALUES ('thread-1', 'bot-1', 'worker', ${now}, 'group-1', 'room-1')
    `;
      yield* sql`
      INSERT INTO scheduled_tasks (
        task_id, title, prompt, enabled, schedule_json, project_id, thread_id,
        workspace_strategy_json, model_selection_json, runtime_mode, interaction_mode,
        created_by, creation_source, created_at, updated_at, next_run_at, last_run_at,
        last_run_status, last_run_error, run_count, group_id, room_id
      )
      VALUES (
        'task-1', 'Daily', 'Check', 1, '{"type":"interval","everyMs":60000}', 'project-1',
        NULL, '{"type":"root"}', '{"instanceId":"codex","model":"gpt-5"}', 'full-access',
        'default', 'user', 'web', ${now}, ${now}, NULL, NULL, 'never', NULL, 0,
        'group-1', 'room-1'
      )
    `;

      yield* sql`UPDATE bot_group_items SET room_id = NULL WHERE item_id = 'item-1'`;
      yield* sql`DELETE FROM bot_group_rooms WHERE room_id = 'room-1'`;
      assert.lengthOf(yield* sql`SELECT message_id FROM bot_group_messages`, 0);
      assert.deepEqual(
        (yield* sql<{ readonly room_id: string | null }>`
        SELECT room_id FROM bot_group_items WHERE item_id = 'item-1'
      `).map((row) => row.room_id),
        [null],
      );

      yield* sql`DELETE FROM bot_groups WHERE group_id = 'group-1'`;
      assert.lengthOf(yield* sql`SELECT bot_id FROM bot_group_members`, 0);
      assert.lengthOf(yield* sql`SELECT item_id FROM bot_group_items`, 0);
      assert.lengthOf(yield* sql`SELECT handoff_id FROM bot_group_item_handoffs`, 0);
      assert.lengthOf(yield* sql`SELECT room_id FROM bot_group_rooms`, 0);

      // Removing a bot cascades its remaining memberships.
      yield* sql`
      INSERT INTO bot_groups (
        group_id, name, home_project_id, settings_json, created_at, updated_at
      )
      VALUES ('group-2', 'Second', 'project-1', '{}', ${now}, ${now})
    `;
      yield* sql`
      INSERT INTO bot_group_members (group_id, bot_id, member_name, sort_order, created_at)
      VALUES ('group-2', 'bot-2', 'Bot Two', 0, ${now})
    `;
      yield* sql`DELETE FROM bots WHERE bot_id = 'bot-2'`;
      assert.lengthOf(yield* sql`SELECT bot_id FROM bot_group_members`, 0);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
