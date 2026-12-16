import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_groups (
      group_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      home_project_id TEXT NOT NULL,
      settings_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_group_members (
      group_id TEXT NOT NULL REFERENCES bot_groups(group_id) ON DELETE CASCADE,
      bot_id TEXT NOT NULL REFERENCES bots(bot_id) ON DELETE CASCADE,
      member_name TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      PRIMARY KEY (group_id, bot_id)
    ) WITHOUT ROWID
  `;

  yield* sql`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_bot_group_members_name
    ON bot_group_members(group_id, lower(trim(member_name)))
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_bot_group_members_bot
    ON bot_group_members(bot_id, group_id)
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_group_rooms (
      room_id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL REFERENCES bot_groups(group_id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      settings_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_bot_group_rooms_group
    ON bot_group_rooms(group_id, created_at)
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_group_messages (
      message_id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL REFERENCES bot_groups(group_id) ON DELETE CASCADE,
      room_id TEXT NOT NULL REFERENCES bot_group_rooms(room_id) ON DELETE CASCADE,
      sender_kind TEXT NOT NULL,
      sender_bot_id TEXT,
      text TEXT NOT NULL,
      mention_bot_ids_json TEXT NOT NULL DEFAULT '[]',
      target_bot_ids_json TEXT NOT NULL DEFAULT '[]',
      client_request_id TEXT,
      reply_to_message_id TEXT,
      root_message_id TEXT,
      chain_depth INTEGER NOT NULL DEFAULT 0,
      source_thread_id TEXT,
      source_run_id TEXT,
      created_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_bot_group_messages_room_created
    ON bot_group_messages(room_id, created_at, message_id)
  `;

  yield* sql`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_bot_group_messages_room_request
    ON bot_group_messages(room_id, client_request_id)
    WHERE client_request_id IS NOT NULL
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_bot_group_messages_root
    ON bot_group_messages(root_message_id)
    WHERE root_message_id IS NOT NULL
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_group_items (
      item_id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL REFERENCES bot_groups(group_id) ON DELETE CASCADE,
      room_id TEXT REFERENCES bot_group_rooms(room_id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL,
      waiting_reason TEXT,
      suggested_replies_json TEXT NOT NULL DEFAULT '[]',
      assignee_kind TEXT NOT NULL,
      assignee_bot_id TEXT,
      source_thread_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      closed_at TEXT
    )
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_bot_group_items_group
    ON bot_group_items(group_id, updated_at)
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_bot_group_items_room
    ON bot_group_items(room_id, updated_at)
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_group_item_handoffs (
      handoff_id TEXT PRIMARY KEY,
      item_id TEXT NOT NULL REFERENCES bot_group_items(item_id) ON DELETE CASCADE,
      group_id TEXT NOT NULL REFERENCES bot_groups(group_id) ON DELETE CASCADE,
      from_kind TEXT NOT NULL,
      from_bot_id TEXT,
      to_kind TEXT NOT NULL,
      to_bot_id TEXT,
      note TEXT,
      created_at TEXT NOT NULL
    ) WITHOUT ROWID
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_bot_group_item_handoffs_item
    ON bot_group_item_handoffs(item_id, created_at)
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_bot_group_item_handoffs_group
    ON bot_group_item_handoffs(group_id, created_at)
  `;

  yield* sql`ALTER TABLE bot_runs ADD COLUMN group_id TEXT`;
  yield* sql`ALTER TABLE bot_runs ADD COLUMN room_id TEXT`;
  yield* sql`ALTER TABLE bot_runs ADD COLUMN group_message_id TEXT`;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_bot_runs_group_started
    ON bot_runs(group_id, started_at DESC)
    WHERE group_id IS NOT NULL
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_bot_runs_room_started
    ON bot_runs(room_id, started_at DESC)
    WHERE room_id IS NOT NULL
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_bot_runs_group_message
    ON bot_runs(group_message_id)
    WHERE group_message_id IS NOT NULL
  `;

  yield* sql`ALTER TABLE bot_threads ADD COLUMN group_id TEXT`;
  yield* sql`ALTER TABLE bot_threads ADD COLUMN room_id TEXT`;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_bot_threads_group_room
    ON bot_threads(group_id, room_id)
    WHERE group_id IS NOT NULL
  `;

  yield* sql`ALTER TABLE scheduled_tasks ADD COLUMN group_id TEXT`;
  yield* sql`ALTER TABLE scheduled_tasks ADD COLUMN room_id TEXT`;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_scheduled_tasks_group_bot
    ON scheduled_tasks(group_id, bot_id)
    WHERE group_id IS NOT NULL
  `;

  // Threads whose bot was deleted stay classified as bot threads, never human callers.
  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_deleted_threads (
      thread_id TEXT PRIMARY KEY,
      bot_id TEXT NOT NULL,
      deleted_at TEXT NOT NULL
    ) WITHOUT ROWID
  `;
});
