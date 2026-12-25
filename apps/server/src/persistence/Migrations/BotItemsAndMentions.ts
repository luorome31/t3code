import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`ALTER TABLE bots ADD COLUMN follow_up_policy TEXT`;
  yield* sql`ALTER TABLE bot_threads ADD COLUMN source_thread_id TEXT`;

  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_items (
      item_id TEXT PRIMARY KEY,
      bot_id TEXT NOT NULL REFERENCES bots(bot_id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL,
      waiting_reason TEXT,
      suggested_replies_json TEXT NOT NULL DEFAULT '[]',
      assignee TEXT NOT NULL,
      source_thread_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      closed_at TEXT
    )
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_handoffs (
      handoff_id TEXT PRIMARY KEY,
      item_id TEXT NOT NULL REFERENCES bot_items(item_id) ON DELETE CASCADE,
      bot_id TEXT NOT NULL REFERENCES bots(bot_id) ON DELETE CASCADE,
      from_assignee TEXT NOT NULL,
      to_assignee TEXT NOT NULL,
      note TEXT,
      created_at TEXT NOT NULL
    ) WITHOUT ROWID
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_bot_items_bot
    ON bot_items(bot_id, updated_at)
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_bot_items_status
    ON bot_items(bot_id, status)
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_bot_handoffs_item
    ON bot_handoffs(item_id, created_at)
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_bot_handoffs_bot
    ON bot_handoffs(bot_id, created_at)
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_bot_threads_source_thread
    ON bot_threads(source_thread_id)
    WHERE source_thread_id IS NOT NULL
  `;
});
