import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`ALTER TABLE bot_items ADD COLUMN runtime_request_id TEXT`;
  yield* sql`ALTER TABLE bot_items ADD COLUMN runtime_request_thread_id TEXT`;
  yield* sql`ALTER TABLE bot_group_items ADD COLUMN runtime_request_id TEXT`;
  yield* sql`ALTER TABLE bot_group_items ADD COLUMN runtime_request_thread_id TEXT`;

  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_item_replies (
      reply_id TEXT PRIMARY KEY,
      item_id TEXT NOT NULL REFERENCES bot_items(item_id) ON DELETE CASCADE,
      bot_id TEXT NOT NULL,
      client_request_id TEXT,
      text TEXT NOT NULL,
      result_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_bot_item_replies_request
    ON bot_item_replies(item_id, client_request_id)
    WHERE client_request_id IS NOT NULL
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_group_item_replies (
      reply_id TEXT PRIMARY KEY,
      item_id TEXT NOT NULL REFERENCES bot_group_items(item_id) ON DELETE CASCADE,
      group_id TEXT NOT NULL,
      client_request_id TEXT,
      text TEXT NOT NULL,
      result_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_bot_group_item_replies_request
    ON bot_group_item_replies(item_id, client_request_id)
    WHERE client_request_id IS NOT NULL
  `;
});
