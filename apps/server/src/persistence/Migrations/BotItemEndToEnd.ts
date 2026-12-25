import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`ALTER TABLE bot_items ADD COLUMN worker_thread_id TEXT`;
  yield* sql`ALTER TABLE bot_items ADD COLUMN request_kind TEXT`;
  yield* sql`ALTER TABLE bot_items ADD COLUMN request_state TEXT`;
  yield* sql`ALTER TABLE bot_items ADD COLUMN request_prompt TEXT`;
  yield* sql`ALTER TABLE bot_items ADD COLUMN approval_options_json TEXT`;
  yield* sql`ALTER TABLE bot_items ADD COLUMN approval_supports_feedback INTEGER`;
  yield* sql`ALTER TABLE bot_items ADD COLUMN user_input_questions_json TEXT`;

  yield* sql`ALTER TABLE bot_group_items ADD COLUMN request_kind TEXT`;
  yield* sql`ALTER TABLE bot_group_items ADD COLUMN request_state TEXT`;
  yield* sql`ALTER TABLE bot_group_items ADD COLUMN request_prompt TEXT`;
  yield* sql`ALTER TABLE bot_group_items ADD COLUMN approval_options_json TEXT`;
  yield* sql`ALTER TABLE bot_group_items ADD COLUMN approval_supports_feedback INTEGER`;
  yield* sql`ALTER TABLE bot_group_items ADD COLUMN user_input_questions_json TEXT`;

  yield* sql`ALTER TABLE bot_handoffs ADD COLUMN from_bot_id TEXT`;
  yield* sql`ALTER TABLE bot_handoffs ADD COLUMN target_bot_id TEXT`;
  yield* sql`ALTER TABLE bot_handoffs ADD COLUMN status TEXT`;
  yield* sql`ALTER TABLE bot_handoffs ADD COLUMN command_id TEXT`;
  yield* sql`ALTER TABLE bot_handoffs ADD COLUMN target_thread_id TEXT`;
  yield* sql`ALTER TABLE bot_handoffs ADD COLUMN delivered_at TEXT`;

  yield* sql`
    UPDATE bot_items
    SET request_state = 'pending'
    WHERE runtime_request_id IS NOT NULL
      AND runtime_request_thread_id IS NOT NULL
      AND status IN ('waiting', 'needs_you')
      AND request_state IS NULL
  `;
  yield* sql`
    UPDATE bot_group_items
    SET request_state = 'pending'
    WHERE runtime_request_id IS NOT NULL
      AND runtime_request_thread_id IS NOT NULL
      AND status IN ('waiting', 'needs_you')
      AND request_state IS NULL
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_bot_handoffs_queued
    ON bot_handoffs(status, created_at)
    WHERE status = 'queued'
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_bot_items_worker_thread
    ON bot_items(worker_thread_id)
    WHERE worker_thread_id IS NOT NULL
  `;

  yield* sql`DROP TRIGGER IF EXISTS trg_bot_items_claim_insert`;
  yield* sql`DROP TRIGGER IF EXISTS trg_bot_items_claim_update`;

  yield* sql`
    CREATE TRIGGER IF NOT EXISTS trg_bot_items_claim_insert
    AFTER INSERT ON bot_items
    WHEN NEW.runtime_request_id IS NOT NULL
      AND NEW.runtime_request_thread_id IS NOT NULL
      AND NEW.status IN ('waiting', 'needs_you')
      AND (
        NEW.worker_thread_id = NEW.runtime_request_thread_id
        OR NEW.source_thread_id = NEW.runtime_request_thread_id
      )
    BEGIN
      INSERT INTO bot_runtime_request_claims (thread_id, request_id, owner_kind, owner_id)
      VALUES (NEW.runtime_request_thread_id, NEW.runtime_request_id, 'bot', NEW.item_id);
    END
  `;
  yield* sql`
    CREATE TRIGGER IF NOT EXISTS trg_bot_items_claim_update
    AFTER UPDATE OF runtime_request_id, runtime_request_thread_id, status, source_thread_id, worker_thread_id
    ON bot_items
    BEGIN
      DELETE FROM bot_runtime_request_claims
      WHERE owner_kind = 'bot' AND owner_id = OLD.item_id;
      INSERT INTO bot_runtime_request_claims (thread_id, request_id, owner_kind, owner_id)
      SELECT NEW.runtime_request_thread_id, NEW.runtime_request_id, 'bot', NEW.item_id
      WHERE NEW.runtime_request_id IS NOT NULL
        AND NEW.runtime_request_thread_id IS NOT NULL
        AND NEW.status IN ('waiting', 'needs_you')
        AND (
          NEW.worker_thread_id = NEW.runtime_request_thread_id
          OR NEW.source_thread_id = NEW.runtime_request_thread_id
        );
    END
  `;
});
