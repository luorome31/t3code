import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE IF NOT EXISTS bots (
      bot_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      purpose TEXT NOT NULL,
      home_project_id TEXT NOT NULL,
      model_selection_json TEXT NOT NULL,
      runtime_mode TEXT NOT NULL,
      interaction_mode TEXT NOT NULL,
      workspace_strategy_json TEXT NOT NULL,
      settings_json TEXT NOT NULL DEFAULT '{}',
      home_thread_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_home_revisions (
      bot_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      revision INTEGER NOT NULL,
      content TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      source TEXT NOT NULL,
      thread_id TEXT,
      PRIMARY KEY (bot_id, kind, revision)
    ) WITHOUT ROWID
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_threads (
      thread_id TEXT PRIMARY KEY,
      bot_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      context_hash TEXT,
      updated_at TEXT NOT NULL
    ) WITHOUT ROWID
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_bot_threads_bot
    ON bot_threads(bot_id, kind)
  `;

  yield* sql`ALTER TABLE scheduled_tasks ADD COLUMN bot_id TEXT`;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_scheduled_tasks_bot
    ON scheduled_tasks(bot_id)
    WHERE bot_id IS NOT NULL
  `;
});
