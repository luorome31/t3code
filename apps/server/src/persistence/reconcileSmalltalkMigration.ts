import * as Effect from "effect/Effect";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";

import Smalltalk from "./Migrations/Smalltalk.ts";
import Bots from "./Migrations/Bots.ts";
import BotItemsAndMentions from "./Migrations/BotItemsAndMentions.ts";
import BotRunsAndAutomationDefaults from "./Migrations/BotRunsAndAutomationDefaults.ts";
import BotIntelligence from "./Migrations/BotIntelligence.ts";
import ScheduledTaskPrecheck from "./Migrations/ScheduledTaskPrecheck.ts";
import BotGroups from "./Migrations/BotGroups.ts";
import BotItemRuntimeRequests from "./Migrations/BotItemRuntimeRequests.ts";
import BotRuntimeRequestClaims from "./Migrations/BotRuntimeRequestClaims.ts";
import BotItemEndToEnd from "./Migrations/BotItemEndToEnd.ts";
import ScheduledTaskMissedRunGrace from "./Migrations/ScheduledTaskMissedRunGrace.ts";
import BotHardening from "./Migrations/BotHardening.ts";
import BotContextDeliveryState from "./Migrations/BotContextDeliveryState.ts";

const legacySmalltalkIds = [81, 92] as const;
const forkLedger = "t3_fork_migrations";

// Legacy fork migrations that older fork builds recorded at the tail of `effect_sql_migrations`
// before moving fork-owned schema changes onto the dedicated `t3_fork_migrations` ledger.
// `103_CleanMessageSearchIndex` maps to upstream `130_CleanMessageSearchIndex`, so it has no forkId.
const legacyForkTailEntries = [
  { legacyId: 103, name: "CleanMessageSearchIndex", forkId: null },
  { legacyId: 104, name: "Bots", forkId: 2 },
  { legacyId: 105, name: "BotItemsAndMentions", forkId: 3 },
  { legacyId: 106, name: "BotRunsAndAutomationDefaults", forkId: 4 },
  { legacyId: 107, name: "BotIntelligence", forkId: 5 },
  { legacyId: 108, name: "ScheduledTaskPrecheck", forkId: 6 },
  { legacyId: 109, name: "BotGroups", forkId: 7 },
  { legacyId: 110, name: "BotItemRuntimeRequests", forkId: 8 },
  { legacyId: 111, name: "BotRuntimeRequestClaims", forkId: 9 },
  { legacyId: 112, name: "BotItemEndToEnd", forkId: 10 },
  { legacyId: 113, name: "ScheduledTaskMissedRunGrace", forkId: 11 },
  { legacyId: 114, name: "BotHardening", forkId: 12 },
  { legacyId: 115, name: "BotContextDeliveryState", forkId: 13 },
] as const;

const legacyForkByKey = new Map<string, (typeof legacyForkTailEntries)[number]>(
  legacyForkTailEntries.map((entry) => [`${entry.legacyId}:${entry.name}`, entry]),
);

const forkMigrationEntries = [
  [1, "Smalltalk", Smalltalk],
  [2, "Bots", Bots],
  [3, "BotItemsAndMentions", BotItemsAndMentions],
  [4, "BotRunsAndAutomationDefaults", BotRunsAndAutomationDefaults],
  [5, "BotIntelligence", BotIntelligence],
  [6, "ScheduledTaskPrecheck", ScheduledTaskPrecheck],
  [7, "BotGroups", BotGroups],
  [8, "BotItemRuntimeRequests", BotItemRuntimeRequests],
  [9, "BotRuntimeRequestClaims", BotRuntimeRequestClaims],
  [10, "BotItemEndToEnd", BotItemEndToEnd],
  [11, "ScheduledTaskMissedRunGrace", ScheduledTaskMissedRunGrace],
  [12, "BotHardening", BotHardening],
  [13, "BotContextDeliveryState", BotContextDeliveryState],
] as const;

const LATEST_FORK_MIGRATION_ID = forkMigrationEntries[forkMigrationEntries.length - 1]![0];

export function reconciledSmalltalkHistory(
  history: ReadonlyArray<{ readonly id: number; readonly name: string }>,
) {
  let end = history.length;
  // Strip any contiguous legacy fork-tail migrations recorded at the end of effect_sql_migrations.
  while (end > 0) {
    const tip = history[end - 1]!;
    if (tip.name === "Smalltalk" && legacySmalltalkIds.some((id) => id === tip.id)) {
      end -= 1;
      continue;
    }
    if (legacyForkByKey.has(`${tip.id}:${tip.name}`)) {
      end -= 1;
      continue;
    }
    break;
  }
  return end === history.length ? history : history.slice(0, end);
}

export const reconcileSmalltalkMigration = Effect.fn("reconcileSmalltalkMigration")(function* (
  throughId?: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const tables = yield* sql`
    SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'effect_sql_migrations'
  `;
  if (tables.length === 0) return;

  const limit = throughId ?? Number.MAX_SAFE_INTEGER;

  // Older fork builds placed Smalltalk at the end of the upstream ledger.
  yield* sql`
    DELETE FROM effect_sql_migrations
    WHERE name = 'Smalltalk'
      AND migration_id IN ${sql.in(legacySmalltalkIds)}
      AND migration_id <= ${limit}
      AND migration_id = (SELECT MAX(migration_id) FROM effect_sql_migrations)
  `;

  // Older fork builds placed 103_CleanMessageSearchIndex and 104_Bots..115_BotContextDeliveryState
  // at the tail of effect_sql_migrations. Copy any already-applied bot migrations into the
  // dedicated t3_fork_migrations ledger before removing the legacy tail rows so existing fork DBs
  // neither re-run non-idempotent ALTER TABLE statements nor collide with upstream 103..182.
  const recorded = yield* sql<{
    readonly migration_id: number;
    readonly name: string;
    readonly created_at: string;
  }>`
    SELECT migration_id, name, created_at
    FROM effect_sql_migrations
    ORDER BY migration_id ASC
  `;

  const tailToReconcile: Array<{
    readonly legacyId: number;
    readonly name: string;
    readonly forkId: number | null;
    readonly createdAt: string;
  }> = [];

  for (let i = recorded.length - 1; i >= 0; i -= 1) {
    const row = recorded[i]!;
    const spec = legacyForkByKey.get(`${row.migration_id}:${row.name}`);
    if (!spec || row.migration_id > limit) break;
    tailToReconcile.push({
      legacyId: spec.legacyId,
      name: spec.name,
      forkId: spec.forkId,
      createdAt: row.created_at,
    });
  }

  if (tailToReconcile.length === 0) return;

  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`
        CREATE TABLE IF NOT EXISTS ${sql(forkLedger)} (
          migration_id integer primary key not null,
          created_at datetime not null default current_timestamp,
          name varchar(255) not null
        )
      `;
      for (const entry of tailToReconcile.toReversed()) {
        if (entry.forkId !== null) {
          yield* sql`
            INSERT OR IGNORE INTO ${sql(forkLedger)} (migration_id, created_at, name)
            VALUES (${entry.forkId}, ${entry.createdAt}, ${entry.name})
          `;
        }
        yield* sql`
          DELETE FROM effect_sql_migrations
          WHERE migration_id = ${entry.legacyId} AND name = ${entry.name}
        `;
      }
    }),
  );
});

export const hasPendingSmalltalkMigration = Effect.fn("hasPendingSmalltalkMigration")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const tables = yield* sql`
    SELECT name FROM sqlite_master WHERE type = 'table' AND name = ${forkLedger}
  `;
  if (tables.length === 0) return true;
  const rows = yield* sql<{ readonly latestId: number | null; readonly total: number }>`
    SELECT MAX(migration_id) AS latestId, COUNT(*) AS total FROM ${sql(forkLedger)}
  `;
  const row = rows[0];
  return (row?.latestId ?? 0) < LATEST_FORK_MIGRATION_ID || (row?.total ?? 0) < forkMigrationEntries.length;
});

const runForkMigrator = Migrator.make({});

export const runForkMigrations = Effect.fn("runForkMigrations")(function* (options?: {
  readonly toForkMigrationInclusive?: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  const maxId = options?.toForkMigrationInclusive ?? LATEST_FORK_MIGRATION_ID;
  const tables = yield* sql`
    SELECT name FROM sqlite_master WHERE type = 'table' AND name = ${forkLedger}
  `;
  const recordedIds = new Set<number>();
  if (tables.length > 0) {
    const existing = yield* sql<{ readonly migration_id: number }>`
      SELECT migration_id FROM ${sql(forkLedger)}
    `;
    for (const row of existing) {
      recordedIds.add(row.migration_id);
    }
  }

  // If Smalltalk (id 1) is missing while later fork ids (2..13) were already copied from legacy
  // effect_sql_migrations, run Smalltalk directly and record it first so Effect's Migrator
  // (which only executes ids > MAX(migration_id)) does not skip it.
  const executed: Array<readonly [id: number, name: string]> = [];
  if (maxId >= 1 && !recordedIds.has(1) && recordedIds.size > 0) {
    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* Smalltalk;
        yield* sql`
          INSERT OR IGNORE INTO ${sql(forkLedger)} (migration_id, name)
          VALUES (1, 'Smalltalk')
        `;
      }),
    );
    executed.push([1, "Smalltalk"]);
  }

  const record: Record<string, (typeof forkMigrationEntries)[number][2]> = {};
  for (const [id, name, effect] of forkMigrationEntries) {
    if (id <= maxId) {
      record[`${id}_${name}`] = effect;
    }
  }
  if (Object.keys(record).length === 0) return executed;
  const migrated = yield* runForkMigrator({
    table: forkLedger,
    loader: Migrator.fromRecord(record),
  });
  executed.push(...migrated);
  return executed;
});

export const runSmalltalkMigration = runForkMigrations();
