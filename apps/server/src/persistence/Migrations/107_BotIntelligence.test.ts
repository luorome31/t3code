import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";
import { runForkMigrations } from "../reconcileSmalltalkMigration.ts";

it.effect("adds bot automations, suggestions, skills, tool policies, imports, and run kind", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 102 }).pipe(Effect.andThen(runForkMigrations({ toForkMigrationInclusive: 4 })));
    const now = "2026-11-01T00:00:00.000Z";
    yield* sql`
      INSERT INTO bots (
        bot_id, name, purpose, home_project_id, model_selection_json, runtime_mode,
        interaction_mode, workspace_strategy_json, settings_json, home_thread_id,
        created_at, updated_at
      )
      VALUES (
        'bot-1', 'Bot', 'Help', 'project-1', '{"instanceId":"codex","model":"gpt-5"}',
        'full-access', 'default', '{"type":"root"}', '{}', NULL, ${now}, ${now}
      )
    `;

    assert.deepEqual(
      (yield* runMigrations({ toMigrationInclusive: 102 }).pipe(Effect.andThen(runForkMigrations({ toForkMigrationInclusive: 5 })))).map(([id]) => id),
      [5],
    );
    assert.deepEqual(yield* runMigrations({ toMigrationInclusive: 102 }).pipe(Effect.andThen(runForkMigrations({ toForkMigrationInclusive: 5 }))), []);

    const tables = yield* sql<{ readonly name: string }>`
      SELECT name FROM sqlite_master
      WHERE type = 'table' AND name IN (
        'bot_automations', 'bot_suggestions', 'bot_skill_revisions', 'bot_tool_policies',
        'bot_imports'
      )
      ORDER BY name
    `;
    assert.deepEqual(
      tables.map((table) => table.name),
      [
        "bot_automations",
        "bot_imports",
        "bot_skill_revisions",
        "bot_suggestions",
        "bot_tool_policies",
      ],
    );

    const indexes = yield* sql<{ readonly name: string }>`
      SELECT name FROM sqlite_master
      WHERE type = 'index' AND name IN (
        'idx_bot_suggestions_bot_status', 'idx_bot_suggestions_bot_updated', 'idx_bot_imports_bot'
      )
      ORDER BY name
    `;
    assert.deepEqual(
      indexes.map((index) => index.name),
      ["idx_bot_imports_bot", "idx_bot_suggestions_bot_status", "idx_bot_suggestions_bot_updated"],
    );

    const runColumns = yield* sql<{ readonly name: string }>`PRAGMA table_info(bot_runs)`;
    assert.include(
      runColumns.map((column) => column.name),
      "automation_kind",
    );

    yield* sql`
      INSERT INTO bot_suggestions (
        suggestion_id, bot_id, title, summary, evidence_json, suggested_action, status,
        created_at, updated_at
      )
      VALUES ('suggestion-1', 'bot-1', 'Check', 'Review', '[]', 'Open', 'new', ${now}, ${now})
    `;
    yield* sql`
      INSERT INTO bot_automations (bot_id, kind, config_json, updated_at)
      VALUES ('bot-1', 'look_around', '{}', ${now})
    `;
    yield* sql`
      INSERT INTO bot_skill_revisions (bot_id, revision, manifest_json, content_hash, created_at)
      VALUES ('bot-1', 1, '[]', 'hash', ${now})
    `;
    yield* sql`
      INSERT INTO bot_tool_policies (bot_id, policy_json, updated_at)
      VALUES ('bot-1', '{}', ${now})
    `;
    yield* sql`
      INSERT INTO bot_imports (import_id, bot_id, source_path, layout, plan_hash, imported_at)
      VALUES ('import-1', 'bot-1', '/tmp/bot', 'orca', 'hash', ${now})
    `;

    yield* sql`DELETE FROM bots WHERE bot_id = 'bot-1'`;
    assert.lengthOf(yield* sql`SELECT suggestion_id FROM bot_suggestions`, 0);
    assert.lengthOf(yield* sql`SELECT bot_id FROM bot_automations`, 0);
    assert.lengthOf(yield* sql`SELECT bot_id FROM bot_skill_revisions`, 0);
    assert.lengthOf(yield* sql`SELECT bot_id FROM bot_tool_policies`, 0);
    assert.lengthOf(yield* sql`SELECT import_id FROM bot_imports`, 0);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
