import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`ALTER TABLE bot_threads ADD COLUMN context_surface TEXT`;
  yield* sql`ALTER TABLE bot_threads ADD COLUMN context_state_json TEXT`;
});
