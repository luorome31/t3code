import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    UPDATE bot_items SET runtime_request_id = NULL, runtime_request_thread_id = NULL
    WHERE runtime_request_id IS NOT NULL AND (
      runtime_request_thread_id IS NULL
      OR status NOT IN ('waiting', 'needs_you')
      OR source_thread_id IS NULL
      OR source_thread_id <> runtime_request_thread_id
    )
  `;
  yield* sql`
    UPDATE bot_group_items SET runtime_request_id = NULL, runtime_request_thread_id = NULL
    WHERE runtime_request_id IS NOT NULL AND (
      runtime_request_thread_id IS NULL
      OR status NOT IN ('waiting', 'needs_you')
      OR source_thread_id IS NULL
      OR source_thread_id <> runtime_request_thread_id
    )
  `;
  yield* sql`
    UPDATE bot_items SET runtime_request_id = NULL, runtime_request_thread_id = NULL
    WHERE runtime_request_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM bot_items earlier
      WHERE earlier.runtime_request_thread_id = bot_items.runtime_request_thread_id
        AND earlier.runtime_request_id = bot_items.runtime_request_id
        AND (
          earlier.updated_at < bot_items.updated_at
          OR (earlier.updated_at = bot_items.updated_at AND earlier.item_id < bot_items.item_id)
        )
    )
  `;
  yield* sql`
    UPDATE bot_group_items SET runtime_request_id = NULL, runtime_request_thread_id = NULL
    WHERE runtime_request_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM bot_group_items earlier
      WHERE earlier.runtime_request_thread_id = bot_group_items.runtime_request_thread_id
        AND earlier.runtime_request_id = bot_group_items.runtime_request_id
        AND (
          earlier.updated_at < bot_group_items.updated_at
          OR (earlier.updated_at = bot_group_items.updated_at AND earlier.item_id < bot_group_items.item_id)
        )
    )
  `;
  yield* sql`
    UPDATE bot_group_items SET runtime_request_id = NULL, runtime_request_thread_id = NULL
    WHERE runtime_request_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM bot_items owned
      WHERE owned.runtime_request_thread_id = bot_group_items.runtime_request_thread_id
        AND owned.runtime_request_id = bot_group_items.runtime_request_id
    )
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_runtime_request_claims (
      thread_id TEXT NOT NULL,
      request_id TEXT NOT NULL,
      owner_kind TEXT NOT NULL CHECK (owner_kind IN ('bot', 'group')),
      owner_id TEXT NOT NULL,
      PRIMARY KEY (thread_id, request_id),
      UNIQUE (owner_kind, owner_id)
    ) WITHOUT ROWID
  `;

  yield* sql`
    INSERT INTO bot_runtime_request_claims (thread_id, request_id, owner_kind, owner_id)
    SELECT runtime_request_thread_id, runtime_request_id, 'bot', item_id
    FROM bot_items
    WHERE runtime_request_id IS NOT NULL AND runtime_request_thread_id IS NOT NULL
      AND status IN ('waiting', 'needs_you')
  `;
  yield* sql`
    INSERT INTO bot_runtime_request_claims (thread_id, request_id, owner_kind, owner_id)
    SELECT runtime_request_thread_id, runtime_request_id, 'group', item_id
    FROM bot_group_items
    WHERE runtime_request_id IS NOT NULL AND runtime_request_thread_id IS NOT NULL
      AND status IN ('waiting', 'needs_you')
  `;

  yield* sql`
    CREATE TRIGGER IF NOT EXISTS trg_bot_items_claim_insert
    AFTER INSERT ON bot_items
    WHEN NEW.runtime_request_id IS NOT NULL
      AND NEW.runtime_request_thread_id IS NOT NULL
      AND NEW.status IN ('waiting', 'needs_you')
      AND NEW.source_thread_id = NEW.runtime_request_thread_id
    BEGIN
      INSERT INTO bot_runtime_request_claims (thread_id, request_id, owner_kind, owner_id)
      VALUES (NEW.runtime_request_thread_id, NEW.runtime_request_id, 'bot', NEW.item_id);
    END
  `;
  yield* sql`
    CREATE TRIGGER IF NOT EXISTS trg_bot_items_claim_update
    AFTER UPDATE OF runtime_request_id, runtime_request_thread_id, status, source_thread_id
    ON bot_items
    BEGIN
      DELETE FROM bot_runtime_request_claims
      WHERE owner_kind = 'bot' AND owner_id = OLD.item_id;
      INSERT INTO bot_runtime_request_claims (thread_id, request_id, owner_kind, owner_id)
      SELECT NEW.runtime_request_thread_id, NEW.runtime_request_id, 'bot', NEW.item_id
      WHERE NEW.runtime_request_id IS NOT NULL
        AND NEW.runtime_request_thread_id IS NOT NULL
        AND NEW.status IN ('waiting', 'needs_you')
        AND NEW.source_thread_id = NEW.runtime_request_thread_id;
    END
  `;
  yield* sql`
    CREATE TRIGGER IF NOT EXISTS trg_bot_items_claim_delete
    AFTER DELETE ON bot_items
    BEGIN
      DELETE FROM bot_runtime_request_claims
      WHERE owner_kind = 'bot' AND owner_id = OLD.item_id;
    END
  `;
  yield* sql`
    CREATE TRIGGER IF NOT EXISTS trg_bot_group_items_claim_insert
    AFTER INSERT ON bot_group_items
    WHEN NEW.runtime_request_id IS NOT NULL
      AND NEW.runtime_request_thread_id IS NOT NULL
      AND NEW.status IN ('waiting', 'needs_you')
      AND NEW.source_thread_id = NEW.runtime_request_thread_id
    BEGIN
      INSERT INTO bot_runtime_request_claims (thread_id, request_id, owner_kind, owner_id)
      VALUES (NEW.runtime_request_thread_id, NEW.runtime_request_id, 'group', NEW.item_id);
    END
  `;
  yield* sql`
    CREATE TRIGGER IF NOT EXISTS trg_bot_group_items_claim_update
    AFTER UPDATE OF runtime_request_id, runtime_request_thread_id, status, source_thread_id
    ON bot_group_items
    BEGIN
      DELETE FROM bot_runtime_request_claims
      WHERE owner_kind = 'group' AND owner_id = OLD.item_id;
      INSERT INTO bot_runtime_request_claims (thread_id, request_id, owner_kind, owner_id)
      SELECT NEW.runtime_request_thread_id, NEW.runtime_request_id, 'group', NEW.item_id
      WHERE NEW.runtime_request_id IS NOT NULL
        AND NEW.runtime_request_thread_id IS NOT NULL
        AND NEW.status IN ('waiting', 'needs_you')
        AND NEW.source_thread_id = NEW.runtime_request_thread_id;
    END
  `;
  yield* sql`
    CREATE TRIGGER IF NOT EXISTS trg_bot_group_items_claim_delete
    AFTER DELETE ON bot_group_items
    BEGIN
      DELETE FROM bot_runtime_request_claims
      WHERE owner_kind = 'group' AND owner_id = OLD.item_id;
    END
  `;
});
