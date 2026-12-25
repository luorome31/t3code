import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_automations (
      bot_id TEXT NOT NULL REFERENCES bots(bot_id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      config_json TEXT NOT NULL,
      last_run_at TEXT,
      last_attempt_at TEXT,
      last_status TEXT,
      last_reason TEXT,
      last_run_id TEXT,
      last_suggestion_count INTEGER,
      last_applied_revision INTEGER,
      last_applied_at TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (bot_id, kind)
    ) WITHOUT ROWID
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_suggestions (
      suggestion_id TEXT PRIMARY KEY,
      bot_id TEXT NOT NULL REFERENCES bots(bot_id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      summary TEXT NOT NULL,
      evidence_json TEXT NOT NULL DEFAULT '[]',
      suggested_action TEXT NOT NULL,
      suggested_action_kind TEXT,
      status TEXT NOT NULL,
      source TEXT,
      run_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      dismissed_at TEXT,
      converted_at TEXT,
      converted_item_id TEXT,
      converted_thread_id TEXT
    ) WITHOUT ROWID
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_bot_suggestions_bot_status
    ON bot_suggestions(bot_id, status, updated_at DESC)
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_bot_suggestions_bot_updated
    ON bot_suggestions(bot_id, updated_at DESC)
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_skill_revisions (
      bot_id TEXT NOT NULL REFERENCES bots(bot_id) ON DELETE CASCADE,
      revision INTEGER NOT NULL,
      manifest_json TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (bot_id, revision)
    ) WITHOUT ROWID
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_tool_policies (
      bot_id TEXT PRIMARY KEY REFERENCES bots(bot_id) ON DELETE CASCADE,
      policy_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    ) WITHOUT ROWID
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_imports (
      import_id TEXT PRIMARY KEY,
      bot_id TEXT NOT NULL REFERENCES bots(bot_id) ON DELETE CASCADE,
      source_path TEXT NOT NULL,
      layout TEXT NOT NULL,
      plan_hash TEXT NOT NULL,
      untrusted INTEGER NOT NULL DEFAULT 1,
      imported_at TEXT NOT NULL
    ) WITHOUT ROWID
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_bot_imports_bot
    ON bot_imports(bot_id, imported_at DESC)
  `;

  yield* sql`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_bot_imports_bot_plan
    ON bot_imports(bot_id, plan_hash)
  `;

  yield* sql`ALTER TABLE bot_runs ADD COLUMN automation_kind TEXT`;
});
