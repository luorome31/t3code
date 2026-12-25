import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_runs (
      run_id TEXT PRIMARY KEY,
      bot_id TEXT NOT NULL REFERENCES bots(bot_id) ON DELETE CASCADE,
      item_id TEXT,
      source_kind TEXT NOT NULL,
      source_task_id TEXT,
      source_message_id TEXT,
      source_thread_id TEXT,
      command_id TEXT NOT NULL,
      thread_id TEXT,
      model_selection_json TEXT NOT NULL,
      context_hash TEXT,
      status TEXT NOT NULL,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      error TEXT,
      updated_at TEXT NOT NULL
    ) WITHOUT ROWID
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_bot_runs_bot_started
    ON bot_runs(bot_id, started_at DESC)
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_bot_runs_source_task
    ON bot_runs(source_task_id)
    WHERE source_task_id IS NOT NULL
  `;

  yield* sql`
    ALTER TABLE scheduled_tasks
    ADD COLUMN inherits_bot_defaults INTEGER NOT NULL DEFAULT 0
  `;
});
