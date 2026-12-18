import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`ALTER TABLE bot_handoffs ADD COLUMN mode_ceiling_json TEXT`;
  yield* sql`ALTER TABLE bot_handoffs ADD COLUMN created_by TEXT`;
  yield* sql`ALTER TABLE bot_handoffs ADD COLUMN creation_source TEXT`;

  yield* sql`ALTER TABLE bot_runs ADD COLUMN orchestration_run_id TEXT`;
});
