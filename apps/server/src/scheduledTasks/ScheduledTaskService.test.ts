import * as NodeUtil from "node:util";

import { assert, it } from "@effect/vitest";
import {
  BotGroupId,
  BotGroupRoomId,
  BotId,
  CommandId,
  EventId,
  MessageId,
  ProjectId,
  RunId,
  ScheduledTaskId,
  SecretRef,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import { type Bot, type BotContextSnapshot } from "@t3tools/contracts/bot";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  ScheduledTaskError,
  type ScheduledTaskUpsertInput,
} from "@t3tools/contracts/scheduledTask";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as Tracer from "effect/Tracer";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import {
  type CapturedTurn,
  makeCapturingCodexAdapter,
} from "../../testkit/CapturingCodexAdapter.ts";
import { makeRun, makeThread } from "../../testkit/PersistenceFixtures.ts";
import {
  makeScheduledTaskServiceLayer,
  makeStubLaunchResult,
} from "../../testkit/ScheduledTaskHarness.ts";
import * as BotGroupStore from "../bots/BotGroupStore.ts";
import * as BotStore from "../bots/BotStore.ts";
import * as EffectWorker from "../orchestration-v2/EffectWorker.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ScheduledTaskService from "./ScheduledTaskService.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as SecretRequests from "../secrets/SecretRequests.ts";
import * as ServerSettings from "../serverSettings.ts";

const isScheduledTaskError = Schema.is(ScheduledTaskError);

const threadShell = (
  projectId: ProjectId,
  state: { archivedAt?: string | null; deletedAt?: string | null } = {},
) => ({ projectId, archivedAt: null, deletedAt: null, ...state }) as never;

const awaitRunningTurn = (
  threadManagement: ThreadManagementService.ThreadManagementService["Service"],
  threadId: ThreadId,
) =>
  threadManagement
    .streamStoredEventsFrom({
      threadId,
      afterSequence: 0,
      eventType: "provider-turn.updated",
    })
    .pipe(
      Stream.filter(
        ({ event }) => event.type === "provider-turn.updated" && event.payload.status === "running",
      ),
      Stream.runHead,
      Effect.asVoid,
    );

const seedThread = (
  threadId: ThreadId,
  projectId: ProjectId,
  overrides: Parameters<typeof makeThread>[2] = {},
) =>
  Effect.gen(function* () {
    const eventSink = yield* EventSink.EventSinkV2;
    const now = yield* DateTime.now;
    yield* eventSink.write({
      events: [
        {
          id: EventId.make(`seed:thread:${threadId}:${DateTime.toEpochMillis(now)}`),
          type: "thread.created",
          threadId,
          occurredAt: now,
          payload: makeThread(threadId, now, { projectId, ...overrides }),
        },
      ],
    });
  });

const insertRow = (
  sql: SqlClient.SqlClient,
  row: {
    id: string | null;
    next: string | null;
    enabled: number;
    status: string;
    scheduleJson?: string;
    prompt?: string;
    groupId?: string;
    roomId?: string;
  },
  now: string,
) =>
  sql`INSERT INTO scheduled_tasks ${sql.insert({
    task_id: row.id,
    title: "task",
    prompt: row.prompt ?? "Run task",
    enabled: row.enabled,
    schedule_json: row.scheduleJson ?? '{"type":"interval","everyMs":60000}',
    project_id: "project:test",
    group_id: row.groupId ?? null,
    room_id: row.roomId ?? null,
    thread_id: null,
    workspace_strategy_json: '{"type":"root"}',
    model_selection_json: '{"instanceId":"codex","model":"gpt-5"}',
    runtime_mode: "full-access",
    interaction_mode: "default",
    created_by: "user",
    creation_source: "web",
    created_at: now,
    updated_at: now,
    next_run_at: row.next,
    last_run_at: null,
    last_run_status: row.status,
    last_run_error: null,
    run_count: 0,
  })}`;

const makeServiceLayer = (options: Parameters<typeof makeScheduledTaskServiceLayer>[0] = {}) =>
  makeScheduledTaskServiceLayer(options).pipe(
    Layer.provide(Layer.mock(BotStore.BotStore)({ subscribe: () => Stream.empty })),
  );

it.effect("loads only due tasks and skips corrupt due rows without decoding settled tasks", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const now = "2026-09-09T12:00:00.000Z";
    const secret = "PROMPT-SECRET-DO-NOT-LOG";
    const credential = "CREDENTIAL-SECRET-DO-NOT-LOG";
    for (const row of [
      { id: "due-now", next: now, enabled: 1, status: "never" },
      { id: "", next: now, enabled: 1, status: "never" },
      { id: "   ", next: now, enabled: 1, status: "never" },
      { id: null, next: now, enabled: 1, status: "never" },
      {
        id: "due-earlier",
        next: "2026-09-09T11:00:00.000Z",
        enabled: 1,
        status: "failed",
      },
      {
        id: "future-expanded-year",
        next: "+010000-01-01T00:00:00.000Z",
        enabled: 1,
        status: "never",
        scheduleJson: '{"type":"interval","everyMs":251613345600000}',
      },
      { id: "due-bad-date", next: "", enabled: 1, status: "never" },
      {
        id: "due-corrupt",
        next: now,
        enabled: 1,
        status: "never",
        scheduleJson: "broken",
      },
      {
        id: "due-cred",
        next: now,
        enabled: 1,
        status: "never",
        scheduleJson: `{"type":"interval","everyMs":"${credential}"}`,
      },
      { id: "disabled", next: now, enabled: 0, status: "never", scheduleJson: "broken" },
      {
        id: "future",
        next: "2026-09-09T12:00:00.001Z",
        enabled: 1,
        status: "never",
        scheduleJson: "broken",
      },
      {
        id: "unscheduled",
        next: null,
        enabled: 1,
        status: "never",
        scheduleJson: "broken",
      },
      { id: "running", next: now, enabled: 1, status: "running", scheduleJson: "broken" },
    ]) {
      yield* insertRow(sql, { ...row, prompt: secret }, now);
    }
    const warnings: unknown[] = [];
    const tasks = yield* ScheduledTaskService.listDueTasks(DateTime.makeUnsafe(now)).pipe(
      Effect.provide(
        Logger.layer([
          Logger.make(({ message }) => {
            warnings.push(message);
          }),
        ]),
      ),
    );
    assert.deepEqual(
      tasks.map((task) => task.id),
      ["due-earlier", "due-now"],
    );
    assert.equal(warnings.length, 6);
    const annotations = warnings.map(
      (warning) => (warning as ReadonlyArray<unknown>)[1] as Record<string, unknown>,
    );
    assert.deepEqual(
      annotations.map((annotation) => annotation.taskId),
      ["due-bad-date", null, "", "   ", "due-corrupt", "due-cred"],
    );
    const causes = annotations.map((annotation) => annotation.cause);
    assert.deepEqual(
      causes.map((cause) => (isScheduledTaskError(cause) ? cause.taskId : undefined)),
      [undefined, undefined, undefined, undefined, "due-corrupt", "due-cred"],
    );
    for (const cause of causes) {
      if (cause !== undefined) assert.isTrue(isScheduledTaskError(cause));
    }
    const rendered = NodeUtil.inspect(annotations, { depth: null });
    assert.isFalse(rendered.includes(secret));
    assert.isFalse(rendered.includes(credential));
    const running = yield* sql<{
      last_run_status: string;
    }>`SELECT last_run_status FROM scheduled_tasks WHERE task_id = 'running'`;
    assert.equal(running[0]?.last_run_status, "running");
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect(
  "releases interrupted runs on startup and still executes due tasks, skipping corrupt rows",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const now = "2026-09-09T12:00:00.000Z";
      const hugeInterval = '{"type":"interval","everyMs":9000000000000000}';
      for (const row of [
        { id: "stuck-valid", next: now, status: "running" },
        { id: "stuck-corrupt", next: now, status: "running", scheduleJson: "broken" },
        { id: "stuck-huge", next: now, status: "running", scheduleJson: hugeInterval },
        { id: null, next: now, status: "running" },
        { id: "due-bad-date", next: "", status: "never" },
        { id: "due-healthy", next: now, status: "never" },
        { id: "due-huge", next: now, status: "never", scheduleJson: hugeInterval },
        { id: "due-second", next: now, status: "never" },
        { id: "due-third", next: now, status: "never" },
      ]) {
        yield* insertRow(sql, { ...row, enabled: 1 }, now);
      }

      yield* TestClock.setTime(Date.parse(now) + 1_000);
      const dispatched = yield* Ref.make(0);
      const lastDispatched = yield* Deferred.make<void>();
      const releaseLast = yield* Deferred.make<void>();
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(
            makeServiceLayer({
              sql,
              decorateLaunch: (real) => ({
                ...real,
                launch: () =>
                  Ref.updateAndGet(dispatched, (n) => n + 1).pipe(
                    Effect.andThen((n) =>
                      n === 4
                        ? Deferred.succeed(lastDispatched, undefined).pipe(
                            Effect.andThen(Deferred.await(releaseLast)),
                          )
                        : Effect.void,
                    ),
                    Effect.andThen(Effect.die(new Error("test launch failure"))),
                  ),
              }),
            }),
          );
          // The poll delays before its first pass; advance the frozen clock once.
          yield* TestClock.adjust("6 seconds");
          yield* Deferred.await(lastDispatched);
          const inflight = yield* sql<{
            last_run_status: string;
          }>`SELECT last_run_status FROM scheduled_tasks WHERE task_id = 'due-third'`;
          assert.equal(inflight[0]?.last_run_status, "running");
          yield* Deferred.succeed(releaseLast, undefined);
        }),
      );

      const rows = yield* sql<{
        task_id: string | null;
        last_run_status: string;
        last_run_error: string | null;
        next_run_at: string | null;
        run_count: number;
      }>`SELECT task_id, last_run_status, last_run_error, next_run_at, run_count
       FROM scheduled_tasks ORDER BY task_id`;
      const byId = new Map(rows.map((row) => [row.task_id, row]));
      assert.equal(rows.length, 9);
      assert.equal(byId.get("stuck-valid")?.last_run_status, "failed");
      assert.isNotNull(byId.get("stuck-valid")?.next_run_at);
      assert.equal(byId.get("stuck-corrupt")?.last_run_status, "failed");
      assert.equal(byId.get(null)?.last_run_status, "failed");
      const stuckHuge = byId.get("stuck-huge");
      assert.equal(stuckHuge?.last_run_status, "failed");
      assert.isNull(stuckHuge?.next_run_at);
      for (const id of ["stuck-valid", "stuck-corrupt", "stuck-huge", null]) {
        const row = byId.get(id);
        assert.equal(row?.last_run_error, "Run was interrupted by a server restart.");
        assert.equal(row?.run_count, 1);
      }
      for (const id of ["due-healthy", "due-huge", "due-second"]) {
        const row = byId.get(id);
        assert.equal(row?.last_run_status, "failed");
        assert.isTrue(row?.last_run_error?.includes("test launch failure") === true);
        assert.equal(row?.run_count, 1);
      }
      assert.isNull(byId.get("due-huge")?.next_run_at);
      assert.equal(byId.get("due-bad-date")?.last_run_status, "never");
      assert.equal(byId.get("due-bad-date")?.run_count, 0);
    }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

const restartAfterInterruptedRun = (
  accepted: boolean,
  schedule: "once" | "interval" = "once",
  savedNext?: string,
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const runAt = "2026-09-09T12:00:00.000Z";
    const startedAt = "2026-09-09T12:00:01.000Z";
    yield* insertRow(
      sql,
      {
        id: "once-interrupted",
        next: savedNext ?? runAt,
        enabled: 1,
        status: "running",
        scheduleJson:
          schedule === "once"
            ? `{"type":"once","runAt":"${runAt}"}`
            : '{"type":"interval","everyMs":3600000}',
      },
      runAt,
    );
    yield* sql`UPDATE scheduled_tasks SET last_run_at = ${startedAt} WHERE task_id = 'once-interrupted'`;
    if (accepted) {
      yield* sql`
        INSERT INTO orchestration_command_receipts
          (command_id, aggregate_kind, aggregate_id, command_type, accepted_at, result_sequence, status, error)
        VALUES (${`scheduled-task:once-interrupted:${Date.parse(startedAt)}:scheduled`}, 'thread',
          'thread:once', 'thread.launch', ${startedAt}, 1, 'accepted', NULL)
      `;
    }

    yield* TestClock.setTime(Date.parse(startedAt) + 60_000);
    const launches = yield* Ref.make<ReadonlyArray<string>>([]);
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* Layer.build(
          makeServiceLayer({
            sql,
            decorateLaunch: (real) => ({
              ...real,
              launch: (input) =>
                Ref.update(launches, (all) => [...all, input.initialMessage?.text ?? ""]).pipe(
                  Effect.as(makeStubLaunchResult(ThreadId.make("thread:once"), input)),
                ),
            }),
          }),
        );
        yield* TestClock.adjust("6 seconds");
      }),
    );

    const [row] = yield* sql<{
      last_run_status: string;
      next_run_at: string | null;
    }>`SELECT last_run_status, next_run_at FROM scheduled_tasks WHERE task_id = 'once-interrupted'`;
    return { launches: yield* Ref.get(launches), row };
  }).pipe(Effect.provide(SqlitePersistence.layerMemory));

it.effect("a one-time run a restart interrupted before dispatch still sends its prompt", () =>
  Effect.gen(function* () {
    const { launches, row } = yield* restartAfterInterruptedRun(false);
    assert.deepEqual(launches, ["Run task"]);
    assert.notEqual(row?.last_run_status, "failed");
  }),
);

it.effect("a one-time run a restart interrupted after dispatch is not sent again", () =>
  Effect.gen(function* () {
    const { launches, row } = yield* restartAfterInterruptedRun(true);
    assert.deepEqual(launches, []);
    assert.equal(row?.next_run_at, null);
  }),
);

it.effect("an interval run a restart interrupted before dispatch still sends its prompt", () =>
  Effect.gen(function* () {
    const { launches, row } = yield* restartAfterInterruptedRun(false, "interval");
    assert.deepEqual(launches, ["Run task"]);
    assert.notEqual(row?.last_run_status, "failed");
  }),
);

it.effect("a restart does not resend an interval run with an accepted receipt", () =>
  Effect.gen(function* () {
    const { launches, row } = yield* restartAfterInterruptedRun(true, "interval");
    assert.deepEqual(launches, []);
    // The next run stays on the hourly cadence of the slot that was due.
    assert.equal(row?.next_run_at, "2026-09-09T13:00:00.000Z");

    // Editing the interval while dispatch is in flight saves a new, future slot.
    const saved = "2026-09-09T13:00:30.000Z";
    const edited = yield* restartAfterInterruptedRun(true, "interval", saved);
    assert.deepEqual(edited.launches, []);
    assert.equal(edited.row?.next_run_at, saved);
  }),
);

it.effect("a server stop before a one-time run is dispatched still sends it after restart", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const runAt = "2026-09-09T12:00:00.000Z";
    yield* insertRow(
      sql,
      {
        id: "once-stopped",
        next: runAt,
        enabled: 1,
        status: "never",
        scheduleJson: `{"type":"once","runAt":"${runAt}"}`,
      },
      runAt,
    );
    yield* TestClock.setTime(Date.parse(runAt));
    const dispatching = yield* Deferred.make<void>();
    // Closing the layer is what SIGTERM does to the server.
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* Layer.build(
          makeServiceLayer({
            sql,
            decorateLaunch: (real) => ({
              ...real,
              launch: () =>
                Deferred.succeed(dispatching, undefined).pipe(Effect.andThen(Effect.never)),
            }),
          }),
        );
        yield* TestClock.adjust("6 seconds");
        yield* Deferred.await(dispatching);
      }),
    );

    const launches = yield* Ref.make<ReadonlyArray<string>>([]);
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* Layer.build(
          makeServiceLayer({
            sql,
            decorateLaunch: (real) => ({
              ...real,
              launch: (input) =>
                Ref.update(launches, (all) => [...all, input.initialMessage?.text ?? ""]).pipe(
                  Effect.as(makeStubLaunchResult(ThreadId.make("thread:once-stopped"), input)),
                ),
            }),
          }),
        );
        yield* TestClock.adjust("6 seconds");
      }),
    );
    assert.deepEqual(yield* Ref.get(launches), ["Run task"]);
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("a server stop after a continue task's first launch was accepted keeps its thread", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const runAt = "2026-09-09T12:00:00.000Z";
    yield* insertRow(
      sql,
      { id: "continue-stopped", next: runAt, enabled: 1, status: "never" },
      runAt,
    );
    yield* sql`UPDATE scheduled_tasks SET thread_mode = 'continue' WHERE task_id = 'continue-stopped'`;
    yield* TestClock.setTime(Date.parse(runAt));
    const first = ThreadId.make("thread:continue-first");
    const second = ThreadId.make("thread:continue-second");
    const accepted = yield* Deferred.make<void>();
    const launches = yield* Ref.make(0);
    const sends = yield* Ref.make<ReadonlyArray<ThreadId>>([]);
    const layer = makeServiceLayer({
      sql,
      decorateLaunch: (real) => ({
        ...real,
        // The stop lands after thread.create committed and before the launch returned.
        launch: (input) =>
          Ref.updateAndGet(launches, (n) => n + 1).pipe(
            Effect.andThen((n) =>
              n > 1
                ? Effect.succeed(makeStubLaunchResult(second, input))
                : sql`
                    INSERT INTO orchestration_command_receipts
                      (command_id, aggregate_kind, aggregate_id, command_type, accepted_at,
                        result_sequence, status, error)
                    VALUES (${input.commandId}, 'thread', ${first}, 'thread.create', ${runAt},
                      1, 'accepted', NULL)
                  `.pipe(
                    Effect.orDie,
                    Effect.andThen(Deferred.succeed(accepted, undefined)),
                    Effect.andThen(Effect.never),
                  ),
            ),
          ),
      }),
      decorateThreadManagement: (real) => ({
        ...real,
        sendToThread: (input) =>
          Ref.update(sends, (all) => [...all, input.threadId]).pipe(
            Effect.andThen(real.sendToThread(input)),
          ),
      }),
    });
    yield* Effect.scoped(
      Effect.gen(function* () {
        const context = yield* Layer.build(layer);
        for (const threadId of [first, second]) {
          yield* seedThread(threadId, ProjectId.make("project:test")).pipe(Effect.provide(context));
        }
        yield* TestClock.adjust("6 seconds");
        yield* Deferred.await(accepted);
      }),
    );

    // After the restart, the next slot continues in the accepted thread.
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* Layer.build(layer);
        yield* TestClock.adjust("1 minute");
      }),
    );
    const [row] = yield* sql<{
      thread_id: string | null;
    }>`SELECT thread_id FROM scheduled_tasks WHERE task_id = 'continue-stopped'`;
    assert.equal(row?.thread_id, first);
    assert.equal(yield* Ref.get(launches), 1);
    assert.deepEqual(yield* Ref.get(sends), [first]);
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

const restartAfterInterruptedFixedTimeRun = (options: {
  readonly accepted: boolean;
  readonly slotAlreadyCompleted?: boolean;
  readonly rescheduledForTomorrow?: boolean;
  readonly storedNextAfterSlot?: boolean;
  readonly restartBeforeSlot?: boolean;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const at = (hour: number, minute: number, day: number, second = 0) =>
      DateTime.makeZonedUnsafe(
        { year: 2026, month: 9, day, hour, minute, second, millisecond: 0 },
        { timeZone: DateTime.zoneMakeLocal(), adjustForTimeZone: true },
      );
    const slot = at(9, 0, 9);
    const nextSlot = at(9, 0, 10);
    const startedAt =
      options.rescheduledForTomorrow || options.storedNextAfterSlot
        ? at(8, 59, 9, 59)
        : options.slotAlreadyCompleted
          ? at(9, 2, 9)
          : at(9, 0, 9, 1);
    const slotIso = DateTime.formatIso(DateTime.toUtc(slot));
    const nextSlotIso = DateTime.formatIso(DateTime.toUtc(nextSlot));
    const startedAtIso = DateTime.formatIso(DateTime.toUtc(startedAt));
    const initialRunCount = options.slotAlreadyCompleted ? 1 : 0;
    yield* insertRow(
      sql,
      {
        id: "fixed-interrupted",
        next: options.storedNextAfterSlot
          ? DateTime.formatIso(DateTime.toUtc(at(10, 0, 9)))
          : options.slotAlreadyCompleted || options.rescheduledForTomorrow
            ? nextSlotIso
            : slotIso,
        enabled: 1,
        status: "running",
        scheduleJson: '{"type":"fixed_time","timeOfDay":"09:00"}',
      },
      options.rescheduledForTomorrow
        ? DateTime.formatIso(DateTime.toUtc(at(9, 0, 9, 30)))
        : slotIso,
    );
    yield* sql`
      UPDATE scheduled_tasks
      SET last_run_at = ${startedAtIso}, run_count = ${initialRunCount}
      WHERE task_id = 'fixed-interrupted'
    `;
    if (options.accepted) {
      yield* sql`
        INSERT INTO orchestration_command_receipts
          (command_id, aggregate_kind, aggregate_id, command_type, accepted_at, result_sequence, status, error)
        VALUES (${`scheduled-task:fixed-interrupted:${DateTime.toEpochMillis(startedAt)}:scheduled`}, 'thread',
          'thread:fixed', 'thread.launch', ${startedAtIso}, 1, 'accepted', NULL)
      `;
    }

    yield* TestClock.setTime(
      options.restartBeforeSlot
        ? DateTime.toEpochMillis(slot) - 2_000
        : DateTime.toEpochMillis(startedAt) + 60_000,
    );
    const launches = yield* Ref.make<ReadonlyArray<string>>([]);
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* Layer.build(
          makeServiceLayer({
            sql,
            decorateLaunch: (real) => ({
              ...real,
              launch: (input) =>
                Ref.update(launches, (all) => [...all, input.initialMessage?.text ?? ""]).pipe(
                  Effect.as(makeStubLaunchResult(ThreadId.make("thread:fixed"), input)),
                ),
            }),
          }),
        );
        yield* TestClock.adjust("6 seconds");
      }),
    );

    const [row] = yield* sql<{
      last_run_status: string;
      next_run_at: string | null;
      run_count: number;
    }>`SELECT last_run_status, next_run_at, run_count FROM scheduled_tasks WHERE task_id = 'fixed-interrupted'`;
    return { launches: yield* Ref.get(launches), row, nextSlotIso };
  }).pipe(Effect.provide(SqlitePersistence.layerMemory));

it.effect(
  "a fixed-time run a restart interrupted before dispatch still sends its prompt within the grace period",
  () =>
    Effect.gen(function* () {
      const { launches, row, nextSlotIso } = yield* restartAfterInterruptedFixedTimeRun({
        accepted: false,
      });
      assert.deepEqual(launches, ["Run task"]);
      assert.equal(row?.last_run_status, "succeeded");
      assert.equal(row?.next_run_at, nextSlotIso);
      assert.equal(row?.run_count, 1);
    }),
);

it.effect("a restart after the clock stepped back before the slot still sends an unsent run", () =>
  Effect.gen(function* () {
    const { launches, row, nextSlotIso } = yield* restartAfterInterruptedFixedTimeRun({
      accepted: false,
      restartBeforeSlot: true,
    });
    assert.deepEqual(launches, ["Run task"]);
    assert.equal(row?.next_run_at, nextSlotIso);
    assert.equal(row?.run_count, 1);
  }),
);

it.effect("a fixed-time run a restart interrupted after dispatch is not sent again", () =>
  Effect.gen(function* () {
    const { launches, row, nextSlotIso } = yield* restartAfterInterruptedFixedTimeRun({
      accepted: true,
    });
    assert.deepEqual(launches, []);
    assert.equal(row?.last_run_status, "failed");
    assert.equal(row?.next_run_at, nextSlotIso);
    assert.equal(row?.run_count, 1);
  }),
);

it.effect(
  "a fixed-time manual run interrupted before dispatch does not re-fire an already-completed slot",
  () =>
    Effect.gen(function* () {
      const { launches, row, nextSlotIso } = yield* restartAfterInterruptedFixedTimeRun({
        accepted: false,
        slotAlreadyCompleted: true,
      });
      assert.deepEqual(launches, []);
      assert.equal(row?.last_run_status, "failed");
      assert.equal(row?.next_run_at, nextSlotIso);
      assert.equal(row?.run_count, 2);
    }),
);

it.effect("a restart keeps tomorrow's slot when a task was rescheduled during a run", () =>
  Effect.gen(function* () {
    const { launches, row, nextSlotIso } = yield* restartAfterInterruptedFixedTimeRun({
      accepted: false,
      rescheduledForTomorrow: true,
    });
    assert.deepEqual(launches, []);
    assert.equal(row?.next_run_at, nextSlotIso);
    assert.equal(row?.run_count, 1);
  }),
);

it.effect("a restart still sends today's slot when the stored time is from another zone", () =>
  Effect.gen(function* () {
    const { launches, row, nextSlotIso } = yield* restartAfterInterruptedFixedTimeRun({
      accepted: false,
      storedNextAfterSlot: true,
    });
    assert.deepEqual(launches, ["Run task"]);
    assert.equal(row?.next_run_at, nextSlotIso);
  }),
);

it.effect("thread cleanup notifies subscribers and a finishing run cannot recreate the task", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const projectId = ProjectId.make("project:test");
    const threadId = ThreadId.make("thread:deleted-during-run");
    const started = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    const subscribed = yield* Deferred.make<void>();
    const running = yield* Deferred.make<void>();
    const removed = yield* Deferred.make<void>();
    const layer = makeServiceLayer({
      sql,
      decorateThreadManagement: (real) => ({
        ...real,
        sendToThread: () =>
          Deferred.succeed(started, undefined).pipe(
            Effect.andThen(Deferred.await(release)),
            Effect.andThen(Effect.die("test dispatch failure")),
          ),
      }),
    });
    yield* Effect.gen(function* () {
      yield* seedThread(threadId, projectId);
      const service = yield* ScheduledTaskService.ScheduledTaskService;
      const { task } = yield* service.upsert({
        id: ScheduledTaskId.make("task:deleted-during-run"),
        title: "Check orchestration",
        prompt: "Check progress",
        enabled: true,
        schedule: { type: "interval", everyMs: 60_000 },
        projectId,
        threadId,
        workspaceStrategy: { type: "root" },
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
        runtimeMode: "full-access",
        interactionMode: "default",
      });
      yield* service.subscribeList().pipe(
        Stream.runForEach(({ tasks }) => {
          const current = tasks.find((candidate) => candidate.id === task.id);
          if (current === undefined) return Deferred.succeed(removed, undefined);
          return current.lastRunStatus === "running"
            ? Deferred.succeed(running, undefined)
            : Deferred.succeed(subscribed, undefined);
        }),
        Effect.forkChild,
      );
      yield* Deferred.await(subscribed);
      const run = yield* service.runNow({ id: task.id }).pipe(Effect.forkChild);
      yield* Deferred.await(started);
      yield* Deferred.await(running);
      const refused = yield* service.runNow({ id: task.id }).pipe(Effect.flip);
      assert.equal(refused.message, "Schedule task is already running.");
      yield* service.deleteForThread(threadId);
      yield* Deferred.await(removed);
      yield* Deferred.succeed(release, undefined);
      yield* Fiber.join(run);
      assert.lengthOf((yield* service.list()).tasks, 0);
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect.each([
  { status: "failed", error: "Weekly usage limit reached", mode: "queue", heldWarning: false },
  { status: "failed", error: "Weekly usage limit reached", mode: "auto", heldWarning: false },
  // A declined steer: the active run completes without it and the message moves on to run:3.
  {
    status: "completed",
    error: "The run was stopped.",
    mode: "auto",
    heldWarning: false,
    movedTo: { runId: "run:3", status: "interrupted" },
  },
  // The turn completes before the steer lands; its fallback moves the message to run:3 only
  // once the steer settles.
  {
    status: "completed",
    error: "The run was stopped.",
    mode: "auto",
    heldWarning: false,
    movedTo: { runId: "run:3", status: "interrupted" },
    lateFallback: true,
  },
  { status: "interrupted", error: "The run was stopped.", mode: "queue", heldWarning: false },
  { status: "completed", error: null, mode: "queue", heldWarning: false },
  { status: "completed", error: null, mode: "queue", heldWarning: true },
  // Promoted to steer the active run: its own run is cancelled, its message joins run:1.
  {
    status: "cancelled",
    error: null,
    mode: "queue",
    heldWarning: true,
    movedTo: { runId: "run:1", status: "completed" },
  },
] as const)("a $mode run that ends $status (held: $heldWarning) records it", (outcome) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const projectId = ProjectId.make("project:test");
    const threadId = ThreadId.make("thread:quota");
    const modelSelection = {
      instanceId: ProviderInstanceId.make("codex"),
      model: "gpt-5.4",
    } as const;
    const capturedTurns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
    const lateFallbackAction = yield* Ref.make<Effect.Effect<void>>(Effect.void);
    const watchingRun = yield* Deferred.make<void>();

    const layer = makeServiceLayer({
      sql,
      adapters: [
        makeCapturingCodexAdapter(capturedTurns, {
          response: "ok",
          modelSelection,
          holdTurn: Effect.never,
        }),
      ],
      decorateThreadManagement: (real) => ({
        ...real,
        waitForThread: (input) =>
          Deferred.succeed(watchingRun, undefined).pipe(Effect.andThen(real.waitForThread(input))),
        awaitActiveSteerDelivery: (id, delivery) =>
          real
            .awaitActiveSteerDelivery(id, delivery)
            .pipe(Effect.andThen(Effect.flatten(Ref.get(lateFallbackAction)))),
      }),
    });

    yield* Effect.gen(function* () {
      const eventSink = yield* EventSink.EventSinkV2;
      const effectWorker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const threadManagement = yield* ThreadManagementService.ThreadManagementService;
      const service = yield* ScheduledTaskService.ScheduledTaskService;
      const startAt = yield* DateTime.now;
      const earlierRunId = RunId.make("run:1");

      yield* seedThread(threadId, projectId);
      if (outcome.mode === "auto") {
        yield* threadManagement.sendToThread({
          commandId: CommandId.make("command:quota:active-turn"),
          projectId,
          threadId,
          messageId: MessageId.make("message:active"),
          text: "Active turn",
          attachments: [],
          modelSelection,
          createdBy: "user",
          creationSource: "web",
          mode: "auto",
        });
        yield* effectWorker.drain();
        yield* awaitRunningTurn(threadManagement, threadId);
      } else {
        yield* eventSink.write({
          events: [
            {
              id: EventId.make("seed:quota:run-1"),
              type: "run.created",
              threadId,
              occurredAt: startAt,
              payload: makeRun(threadId, earlierRunId, startAt, {
                ordinal: 1,
                status: "completed",
                userMessageId: MessageId.make("message:earlier"),
              }),
            },
          ],
        });
      }

      const { task } = yield* service.upsert({
        id: ScheduledTaskId.make("task:quota"),
        title: "Quota bookkeeping",
        sendMode: outcome.mode,
        prompt: "Update the notes",
        enabled: true,
        schedule: { type: "interval", everyMs: 60_000 },
        projectId,
        threadId,
        workspaceStrategy: { type: "root" },
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
      });
      yield* service.runNow({ id: task.id });
      if (outcome.mode === "auto") {
        yield* effectWorker.drain();
      }
      yield* Deferred.await(watchingRun);

      const records = yield* threadManagement.getThreadRecords(threadId, ["runs", "messages"]);
      const taskMessage = records.messages.find((message) => message.scheduledTaskId === task.id)!;
      const trackedRun = records.runs.find((run) => run.id === taskMessage.runId)!;

      assert.isTrue((yield* service.list()).tasks[0]?.lastRunInProgress);

      if (outcome.heldWarning) {
        yield* sql`UPDATE scheduled_tasks SET last_run_status = 'failed',
          last_run_error = 'A previous occurrence is held in the thread queue. Resume or remove it to run this task again.'
          WHERE task_id = ${task.id}`;
      }

      const finishAt = yield* DateTime.now;
      const moveToRun3 = Effect.gen(function* () {
        const movedRunId = RunId.make("run:3");
        const movedAt = yield* DateTime.now;
        yield* eventSink.write({
          events: [
            {
              id: EventId.make("seed:quota:moved-run"),
              type: "run.created",
              threadId,
              occurredAt: movedAt,
              payload: makeRun(threadId, movedRunId, movedAt, {
                ordinal: trackedRun.ordinal + 1,
                status: "interrupted",
                userMessageId: taskMessage.id,
              }),
            },
            {
              id: EventId.make("seed:quota:moved-message"),
              type: "message.updated",
              threadId,
              occurredAt: movedAt,
              payload: { ...taskMessage, runId: movedRunId, updatedAt: movedAt },
            },
          ],
        });
      }).pipe(Effect.orDie);

      if ("lateFallback" in outcome) {
        yield* Ref.set(lateFallbackAction, moveToRun3);
      }

      if (outcome.status === "failed") {
        yield* eventSink.write({
          events: [
            {
              id: EventId.make("seed:quota:error-item"),
              type: "turn-item.updated",
              threadId,
              occurredAt: finishAt,
              payload: {
                id: TurnItemId.make("turn-item:quota:error"),
                threadId,
                runId: trackedRun.id,
                nodeId: trackedRun.rootNodeId!,
                providerThreadId: trackedRun.providerThreadId,
                providerTurnId: null,
                nativeItemRef: null,
                parentItemId: null,
                ordinal: 99,
                status: "failed",
                title: null,
                startedAt: finishAt,
                completedAt: finishAt,
                updatedAt: finishAt,
                type: "error",
                failure: {
                  class: "usage_limit",
                  message: "Weekly usage limit reached",
                  code: null,
                  retryable: true,
                },
              },
            },
            {
              id: EventId.make("seed:quota:failed-run"),
              type: "run.updated",
              threadId,
              occurredAt: finishAt,
              payload: { ...trackedRun, status: "failed", completedAt: finishAt },
            },
          ],
        });
      } else if ("movedTo" in outcome && outcome.movedTo.runId === "run:3") {
        if (!("lateFallback" in outcome)) {
          yield* moveToRun3;
        }
        yield* eventSink.write({
          events: [
            {
              id: EventId.make("seed:quota:completed-run"),
              type: "run.updated",
              threadId,
              occurredAt: finishAt,
              payload: { ...trackedRun, status: "completed", completedAt: finishAt },
            },
          ],
        });
      } else if ("movedTo" in outcome && outcome.movedTo.runId === "run:1") {
        yield* eventSink.write({
          events: [
            {
              id: EventId.make("seed:quota:promoted-message"),
              type: "message.updated",
              threadId,
              occurredAt: finishAt,
              payload: { ...taskMessage, runId: earlierRunId, updatedAt: finishAt },
            },
            {
              id: EventId.make("seed:quota:cancelled-run"),
              type: "run.updated",
              threadId,
              occurredAt: finishAt,
              payload: { ...trackedRun, status: "cancelled", completedAt: finishAt },
            },
          ],
        });
      } else {
        yield* eventSink.write({
          events: [
            {
              id: EventId.make("seed:quota:terminal-run"),
              type: "run.updated",
              threadId,
              occurredAt: finishAt,
              payload: { ...trackedRun, status: outcome.status, completedAt: finishAt },
            },
          ],
        });
      }

      const finalTask = Option.getOrUndefined(
        yield* service.subscribeList().pipe(
          Stream.map(({ tasks }) => tasks.find((candidate) => candidate.id === task.id)),
          Stream.filter(
            (current) =>
              current?.lastRunError === outcome.error && current.lastRunInProgress !== true,
          ),
          Stream.runHead,
        ),
      );
      assert.equal(finalTask?.lastRunError, outcome.error);
      assert.equal(finalTask?.runCount, 1);
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("a one-time task is removed once its turn completes", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse("2026-11-01T07:00:00.000Z"));
    const sql = yield* SqlClient.SqlClient;
    const projectId = ProjectId.make("project:test");
    const threadId = ThreadId.make("thread:once");
    const layer = makeServiceLayer({ sql });
    yield* Effect.gen(function* () {
      const eventSink = yield* EventSink.EventSinkV2;
      const threadManagement = yield* ThreadManagementService.ThreadManagementService;
      const service = yield* ScheduledTaskService.ScheduledTaskService;
      yield* seedThread(threadId, projectId);
      const { task } = yield* service.upsert({
        id: ScheduledTaskId.make("task:once"),
        title: "Release notes",
        prompt: "Draft the release notes",
        enabled: true,
        schedule: { type: "once", runAt: "2026-11-01T07:01:00.000Z" },
        projectId,
        threadId,
        workspaceStrategy: { type: "root" },
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
        runtimeMode: "full-access",
        interactionMode: "default",
      });
      const dispatched = service.subscribeList().pipe(
        Stream.map(({ tasks }) => tasks.find((candidate) => candidate.id === task.id)),
        Stream.filter((current) => current?.lastRunStatus === "succeeded"),
        Stream.runHead,
      );
      const removed = service.subscribeList().pipe(
        Stream.filter(({ tasks }) => tasks.every((candidate) => candidate.id !== task.id)),
        Stream.runHead,
      );
      const recorded = yield* Effect.forkChild(dispatched);
      const gone = yield* Effect.forkChild(removed);
      yield* TestClock.adjust("2 minutes");
      // The dispatch alone keeps it: the turn can still fail.
      assert.isNull(Option.getOrThrow(yield* Fiber.join(recorded))?.nextRunAt);
      const { runs } = yield* threadManagement.getThreadRecords(threadId, ["runs"]);
      const run = runs[0]!;
      const completedAt = yield* DateTime.now;
      yield* eventSink.write({
        events: [
          {
            id: EventId.make("seed:once:completed"),
            type: "run.updated",
            threadId,
            occurredAt: completedAt,
            payload: { ...run, status: "completed", completedAt },
          },
        ],
      });
      yield* Fiber.join(gone);
      assert.lengthOf((yield* service.list()).tasks, 0);
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("a declined steer reads as queued until its own run starts, however long it waits", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const projectId = ProjectId.make("project:test");
    const threadId = ThreadId.make("thread:coordinator");
    const modelSelection = {
      instanceId: ProviderInstanceId.make("codex"),
      model: "gpt-5.4",
    } as const;
    const capturedTurns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
    const queuedWaits = yield* Ref.make(0);
    const watchingActiveRun = yield* Deferred.make<void>();
    const waitingAgain = yield* Deferred.make<void>();
    const layer = makeServiceLayer({
      sql,
      adapters: [
        makeCapturingCodexAdapter(capturedTurns, {
          response: "ok",
          modelSelection,
          holdTurn: Effect.never,
        }),
      ],
      decorateThreadManagement: (real) => ({
        ...real,
        waitForThread: (input) =>
          input.untilStarted === true
            ? Ref.getAndUpdate(queuedWaits, (count) => count + 1).pipe(
                Effect.flatMap((count) => {
                  if (count === 0) {
                    // The first queued wait times out after a day; the watch waits again.
                    return real
                      .getProjectThreadRecords(
                        { projectId: input.projectId, threadId: input.threadId },
                        ["runs"],
                        { runIds: input.runId === undefined ? [] : [input.runId] },
                      )
                      .pipe(
                        Effect.map(({ runs }) => ({
                          threadId: input.threadId,
                          run: runs[0] ?? null,
                          timedOut: true,
                        })),
                      );
                  }
                  return Deferred.succeed(waitingAgain, undefined).pipe(
                    Effect.andThen(real.waitForThread(input)),
                  );
                }),
              )
            : Deferred.succeed(watchingActiveRun, undefined).pipe(
                Effect.andThen(real.waitForThread(input)),
              ),
      }),
    });
    yield* Effect.gen(function* () {
      const eventSink = yield* EventSink.EventSinkV2;
      const effectWorker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const threadManagement = yield* ThreadManagementService.ThreadManagementService;
      const service = yield* ScheduledTaskService.ScheduledTaskService;

      yield* seedThread(threadId, projectId);
      yield* threadManagement.sendToThread({
        commandId: CommandId.make("command:watchdog:active-turn"),
        projectId,
        threadId,
        messageId: MessageId.make("message:active"),
        text: "Coordinating subagents",
        attachments: [],
        modelSelection,
        createdBy: "user",
        creationSource: "web",
        mode: "auto",
      });
      yield* effectWorker.drain();
      yield* awaitRunningTurn(threadManagement, threadId);

      const { task } = yield* service.upsert({
        id: ScheduledTaskId.make("task:watchdog"),
        title: "Watchdog",
        sendMode: "auto",
        prompt: "Check on the subagents",
        enabled: true,
        schedule: { type: "interval", everyMs: 1_200_000 },
        projectId,
        threadId,
        workspaceStrategy: { type: "root" },
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
      });
      const awaitQueued = (expected: boolean) =>
        service.subscribeList().pipe(
          Stream.map(({ tasks }) => tasks.find((candidate) => candidate.id === task.id)),
          Stream.filter((current) => (current?.lastRunQueued === true) === expected),
          Stream.runHead,
        );
      yield* service.runNow({ id: task.id });
      assert.notEqual((yield* service.list()).tasks[0]?.lastRunQueued, true);
      yield* Deferred.await(watchingActiveRun);

      const records = yield* threadManagement.getThreadRecords(threadId, ["messages"]);
      const taskMessage = records.messages.find((message) => message.scheduledTaskId === task.id)!;
      const requeuedRunId = RunId.make("run:3");
      const declinedAt = yield* DateTime.now;
      const requeuedRun = makeRun(threadId, requeuedRunId, declinedAt, {
        ordinal: 3,
        status: "queued",
        queuePosition: 1,
        userMessageId: taskMessage.id,
      });

      yield* eventSink.write({
        events: [
          {
            id: EventId.make("seed:watchdog:declined-message"),
            type: "message.updated",
            threadId,
            occurredAt: declinedAt,
            payload: { ...taskMessage, runId: requeuedRunId, updatedAt: declinedAt },
          },
          {
            id: EventId.make("seed:watchdog:declined-run"),
            type: "run.created",
            threadId,
            occurredAt: declinedAt,
            payload: requeuedRun,
          },
        ],
      });
      yield* awaitQueued(true);

      yield* Deferred.await(waitingAgain);
      const startedAt = yield* DateTime.now;
      yield* eventSink.write({
        events: [
          {
            id: EventId.make("seed:watchdog:requeued-started"),
            type: "run.updated",
            threadId,
            occurredAt: startedAt,
            payload: { ...requeuedRun, status: "running", startedAt },
          },
        ],
      });
      yield* awaitQueued(false);
      assert.equal((yield* service.list()).tasks[0]?.lastRunStatus, "succeeded");
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("a bound run follows its thread when promotion moves it mid-send", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const scratch = ProjectId.make("project:scratch");
    const promoted = ProjectId.make("project:promoted");
    const threadId = ThreadId.make("thread:promoted-during-run");
    const saving = yield* Deferred.make<void>();
    const resumeSave = yield* Deferred.make<void>();
    const sends = yield* Ref.make<Array<{ projectId: ProjectId; commandId: string; mode: string }>>(
      [],
    );
    // Saving reads it first. Then the rebind lands, and the promotion commits between the shell
    // read and the retry.
    const shellProjects = yield* Ref.make([promoted, scratch, promoted]);
    const layer = makeServiceLayer({
      sql,
      decorateThreadManagement: (real) => ({
        ...real,
        sendToThread: (input) =>
          Ref.updateAndGet(sends, (all) => [
            ...all,
            { projectId: input.projectId, commandId: input.commandId, mode: input.mode },
          ]).pipe(
            Effect.flatMap((all) =>
              all.length < 3
                ? Effect.fail(
                    new ThreadManagementService.ThreadManagementThreadNotFoundError({
                      projectId: input.projectId,
                      threadId: input.threadId,
                    }),
                  )
                : real.sendToThread(input),
            ),
          ),
        getThreadShell: (id) =>
          real
            .getThreadShell(id)
            .pipe(
              Effect.flatMap((shell) =>
                shell === null
                  ? Effect.succeed(null)
                  : Ref.modify(shellProjects, ([next, ...rest]) => [
                      { ...shell, projectId: next ?? promoted },
                      rest,
                    ]),
              ),
            ),
      }),
      decorateManagedFolders: (real) => ({
        ...real,
        isScratchProject: () =>
          Deferred.succeed(saving, undefined).pipe(
            Effect.andThen(Deferred.await(resumeSave)),
            Effect.as(true),
          ),
      }),
    });
    yield* Effect.gen(function* () {
      yield* seedThread(threadId, promoted);
      const service = yield* ScheduledTaskService.ScheduledTaskService;
      const input: ScheduledTaskUpsertInput = {
        id: ScheduledTaskId.make("task:promoted-during-run"),
        title: "Check in",
        prompt: "Check progress",
        enabled: true,
        schedule: { type: "interval", everyMs: 60_000 },
        projectId: promoted,
        threadId,
        workspaceStrategy: { type: "root" },
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
        runtimeMode: "full-access",
        interactionMode: "default",
      };
      yield* service.upsert({ ...input, sendMode: "auto" });
      // A save from a client or tool that predates the mode keeps it.
      const { task } = yield* service.upsert(input);

      const result = yield* service.runNow({ id: task.id });

      assert.equal(result.threadId, threadId);
      const attempts = yield* Ref.get(sends);
      assert.deepEqual(
        attempts.map((attempt) => attempt.projectId),
        [promoted, scratch, promoted],
      );
      assert.equal(new Set(attempts.map((attempt) => attempt.commandId)).size, 1);
      assert.deepEqual(new Set(attempts.map((attempt) => attempt.mode)), new Set(["auto"]));
      const staleSave = yield* service
        .upsert({
          ...input,
          workspaceStrategy: { type: "worktree", branch: "task", baseRef: "main" },
        })
        .pipe(Effect.forkChild);
      yield* Deferred.await(saving);
      yield* service.upsert({ ...input, sendMode: "queue" });
      yield* Deferred.succeed(resumeSave, undefined);
      assert.equal((yield* Fiber.join(staleSave)).task.sendMode, "queue");
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("a fresh-session task launches one thread, then starts each later run fresh in it", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const projectId = ProjectId.make("project:test");
    const launches = yield* Ref.make(0);
    const sends = yield* Ref.make<Array<{ threadId: ThreadId; freshContext?: boolean }>>([]);
    const launched = ThreadId.make("thread:fresh-session-task");
    const seedLaunched = yield* Ref.make<Effect.Effect<void>>(Effect.void);
    const layer = makeServiceLayer({
      sql,
      scheduler: { register: () => Effect.void },
      decorateLaunch: (real) => ({
        ...real,
        launch: (input) =>
          Ref.update(launches, (n) => n + 1).pipe(
            Effect.andThen(Effect.flatten(Ref.get(seedLaunched))),
            Effect.as(makeStubLaunchResult(launched, input)),
          ),
      }),
      decorateThreadManagement: (real) => ({
        ...real,
        sendToThread: (input) =>
          Ref.update(sends, (all) => [
            ...all,
            {
              threadId: input.threadId,
              ...(input.freshContext === undefined ? {} : { freshContext: input.freshContext }),
            },
          ]).pipe(Effect.andThen(real.sendToThread(input))),
      }),
    });
    yield* Effect.gen(function* () {
      const eventSink = yield* EventSink.EventSinkV2;
      yield* Ref.set(
        seedLaunched,
        Effect.gen(function* () {
          const now = yield* DateTime.now;
          yield* eventSink.write({
            events: [
              {
                id: EventId.make("seed:fresh-session:launched"),
                type: "thread.created",
                threadId: launched,
                occurredAt: now,
                payload: makeThread(launched, now, { projectId }),
              },
            ],
          });
        }).pipe(Effect.orDie),
      );
      const service = yield* ScheduledTaskService.ScheduledTaskService;
      const input = {
        id: ScheduledTaskId.make("task:fresh-session"),
        title: "Triage",
        prompt: "Triage new issues",
        enabled: true,
        schedule: { type: "interval", everyMs: 60_000 },
        projectId,
        workspaceStrategy: { type: "root" },
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
        runtimeMode: "full-access",
        interactionMode: "default",
      } as const;
      yield* service.upsert({ ...input, threadMode: "fresh_session" });

      assert.equal((yield* service.runNow({ id: input.id })).threadId, launched);
      // A form opened before the first run saves no thread; the binding stays.
      const { task } = yield* service.upsert({
        ...input,
        threadId: null,
        threadMode: "fresh_session",
      });
      assert.equal(task.threadId, launched);
      assert.equal(task.threadMode, "fresh_session");
      // A client that predates thread modes sends neither; both stay.
      const legacy = yield* service.upsert({ ...input, threadId: null });
      assert.equal(legacy.task.threadId, launched);
      assert.equal(legacy.task.threadMode, "fresh_session");
      yield* service.runNow({ id: input.id });

      assert.equal(yield* Ref.get(launches), 1);
      assert.deepEqual(yield* Ref.get(sends), [{ threadId: launched, freshContext: true }]);
      // Its thread stays in the old project, so moving the task leaves it for a new one.
      const moved = yield* service.upsert({
        ...input,
        projectId: ProjectId.make("project:moved"),
        threadId: launched,
      });
      assert.equal(moved.task.threadId, null);
      assert.equal(moved.task.threadMode, "fresh_session");
      const unbound = yield* service.upsert({ ...input, threadMode: "new_thread" });
      assert.equal(unbound.task.threadId, null);
      // Clearing the thread keeps the mode, so the next run starts a thread for later runs.
      yield* service.upsert({ ...input, threadId: launched, threadMode: "continue" });
      const cleared = yield* service.upsert({
        ...input,
        threadId: null,
        unbindThread: true,
        threadMode: "continue",
      });
      assert.equal(cleared.task.threadId, null);
      assert.equal(cleared.task.threadMode, "continue");
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("a launch that fails because the project is gone records that reason", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const layer = makeServiceLayer({
      sql,
      scheduler: { register: () => Effect.void },
    });
    yield* Effect.gen(function* () {
      const service = yield* ScheduledTaskService.ScheduledTaskService;
      const id = ScheduledTaskId.make("task:orphaned");
      yield* service.upsert({
        id,
        title: "Nightly triage",
        prompt: "Triage new issues",
        enabled: true,
        schedule: { type: "interval", everyMs: 60_000 },
        projectId: ProjectId.make("project:removed"),
        workspaceStrategy: { type: "root" },
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
        runtimeMode: "full-access",
        interactionMode: "default",
        threadMode: "new_thread",
      } as const);
      const { task } = yield* service.runNow({ id });

      assert.equal(task.lastRunStatus, "failed");
      assert.equal(task.lastRunError, "Project not found.");
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect.each([
  { state: "departed", retarget: false, enabled: false },
  { state: "departing", retarget: false, enabled: true },
  { state: "departed", retarget: true, enabled: true },
] as const)(
  "a run refused because its thread is $state (retargeted mid-run: $retarget) leaves the task enabled: $enabled",
  (move) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const projectId = ProjectId.make("project:test");
      const movedThreadId = ThreadId.make("thread:moved");
      const hereThreadId = ThreadId.make("thread:here");
      const sending = yield* Deferred.make<void>();
      const retargeted = yield* Deferred.make<void>();
      const layer = makeServiceLayer({
        sql,
        scheduler: { register: () => Effect.void },
        decorateThreadManagement: (real) => ({
          ...real,
          sendToThread: (input) =>
            (move.retarget
              ? Deferred.succeed(sending, undefined).pipe(
                  Effect.andThen(Deferred.await(retargeted)),
                )
              : Effect.void
            ).pipe(
              Effect.andThen(
                Effect.fail(
                  new Orchestrator.OrchestratorThreadMovedError({
                    commandId: input.commandId,
                    threadId: input.threadId,
                    label: "Work laptop",
                    state: move.state,
                  }),
                ),
              ),
            ),
        }),
      });
      yield* Effect.gen(function* () {
        yield* seedThread(movedThreadId, projectId);
        yield* seedThread(hereThreadId, projectId);
        const service = yield* ScheduledTaskService.ScheduledTaskService;
        const input = {
          id: ScheduledTaskId.make("task:moved"),
          title: "Claim credits",
          prompt: "Claim the emailed credits",
          enabled: true,
          schedule: { type: "interval", everyMs: 60_000 },
          projectId,
          threadId: movedThreadId,
          workspaceStrategy: { type: "root" },
          modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
          runtimeMode: "full-access",
          interactionMode: "default",
        } as const;
        const { task } = yield* service.upsert(input);
        const run = yield* service.runNow({ id: task.id }).pipe(Effect.forkChild);
        if (move.retarget) {
          yield* Deferred.await(sending);
          yield* service.upsert({ ...input, threadId: hereThreadId });
          yield* Deferred.succeed(retargeted, undefined);
        }
        yield* Fiber.join(run);

        const [stored] = (yield* service.list()).tasks;
        assert.equal(stored?.lastRunStatus, "failed");
        assert.match(stored?.lastRunError ?? "", /Work laptop/);
        assert.equal(stored?.threadId, move.retarget ? "thread:here" : "thread:moved");
        assert.equal(stored?.enabled, move.enabled);
        assert.equal(stored?.nextRunAt === null, !move.enabled);
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("refuses saving an enabled task above the policy ceiling", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const projectId = ProjectId.make("project:test");
    const boundThreadId = ThreadId.make("thread:bound");
    const layer = makeServiceLayer({
      sql,
      policy: {
        schemaVersion: 1,
        organization: "Example Corp",
        limits: { maxRuntimeMode: "auto-accept-edits" },
      },
    });
    yield* Effect.gen(function* () {
      yield* seedThread(boundThreadId, projectId);
      const service = yield* ScheduledTaskService.ScheduledTaskService;
      const save = (enabled: boolean) =>
        service.upsert({
          id: ScheduledTaskId.make("task:above-ceiling"),
          title: "Nightly",
          prompt: "Check progress",
          enabled,
          schedule: { type: "interval", everyMs: 60_000 },
          projectId,
          workspaceStrategy: { type: "root" },
          modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
          runtimeMode: "full-access",
          interactionMode: "default",
        });
      const refused = yield* save(true).pipe(Effect.flip);
      assert.equal(refused.message, "Example Corp limits threads to Auto-accept edits.");
      assert.lengthOf((yield* service.list()).tasks, 0);
      // A disabled task does not run, so it can still be saved.
      yield* save(false);
      assert.lengthOf((yield* service.list()).tasks, 1);
      // Nor can it be switched back on while its mode is above the ceiling.
      const reenabled = yield* service
        .setEnabled({ id: ScheduledTaskId.make("task:above-ceiling"), enabled: true })
        .pipe(Effect.flip);
      assert.equal(reenabled.message, "Example Corp limits threads to Auto-accept edits.");
      // A task bound to a thread runs in that thread's mode, so its own is not checked.
      const bound = {
        id: ScheduledTaskId.make("task:bound"),
        title: "Follow up",
        prompt: "Check progress",
        enabled: true,
        schedule: { type: "interval", everyMs: 60_000 },
        projectId,
        workspaceStrategy: { type: "root" },
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
        runtimeMode: "full-access",
        interactionMode: "default",
      } as const;
      yield* service.upsert({ ...bound, threadId: boundThreadId });
      // Nor when an edit omits the thread it stays bound to.
      yield* service.upsert(bound);
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("checks a task's destination thread only when the destination changes", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const project = ProjectId.make("project:test");
    const otherProject = ProjectId.make("project:other");
    const destination = ThreadId.make("thread:destination");
    const archivedAt = DateTime.makeUnsafe("2026-11-05T00:00:00.000Z");
    const consumed = yield* Ref.make(0);
    const layer = makeServiceLayer({
      sql,
      decorateSecretRequests: (real) => ({
        ...real,
        consume: (ref) =>
          Ref.update(consumed, (count) => count + 1).pipe(Effect.andThen(real.consume(ref))),
      }),
    });
    yield* Effect.gen(function* () {
      const eventSink = yield* EventSink.EventSinkV2;
      yield* seedThread(destination, project);
      yield* seedThread(ThreadId.make("thread:archived"), project, { archivedAt });
      yield* seedThread(ThreadId.make("thread:deleted"), project, { deletedAt: archivedAt });
      yield* seedThread(ThreadId.make("thread:other-project"), otherProject);
      const service = yield* ScheduledTaskService.ScheduledTaskService;
      const id = ScheduledTaskId.make("task:destination");
      const save = (
        threadId: ThreadId,
        schedule: ScheduledTaskUpsertInput["schedule"] = { type: "interval", everyMs: 60_000 },
      ) =>
        service.upsert({
          id,
          title: "Follow up",
          prompt: "Check progress",
          enabled: true,
          schedule,
          projectId: project,
          threadId,
          workspaceStrategy: { type: "root" },
          modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
          runtimeMode: "full-access",
          interactionMode: "default",
        });

      for (const [threadId, message] of [
        ["thread:missing", "That thread no longer exists."],
        ["thread:deleted", "That thread no longer exists."],
        ["thread:archived", "That thread is archived. Unarchive it or pick another destination."],
        ["thread:other-project", "That thread belongs to a different project."],
      ] as const) {
        const refused = yield* save(ThreadId.make(threadId)).pipe(Effect.flip);
        assert.equal(refused.message, message);
      }
      assert.lengthOf((yield* service.list()).tasks, 0);

      // A rejected save must not burn a one-shot secret.
      yield* save(ThreadId.make("thread:missing"), {
        type: "webhook",
        signature: {
          header: "x-signature",
          encoding: "hex",
          prefix: "",
          secretRef: SecretRef.make("secret-ref:00000000000000000000000000000001"),
        },
      }).pipe(Effect.flip);
      assert.equal(yield* Ref.get(consumed), 0);

      yield* save(destination);
      // A task whose thread was archived later stays editable.
      yield* eventSink.write({
        events: [
          {
            id: EventId.make("seed:destination:archived"),
            type: "thread.archived",
            threadId: destination,
            occurredAt: archivedAt,
            payload: makeThread(destination, archivedAt, { projectId: project, archivedAt }),
          },
        ],
      });
      assert.equal((yield* save(destination)).task.threadId, destination);
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("a task paused while the scheduler checks for a queued run does not start", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const projectId = ProjectId.make("project:test");
    const dueWork = yield* Ref.make<Effect.Effect<void> | null>(null);
    const lookupStarted = yield* Deferred.make<void>();
    const releaseLookup = yield* Deferred.make<void>();
    const runTaskFinished = yield* Deferred.make<void>();
    const sends = yield* Ref.make(0);
    const threadId = ThreadId.make("thread:paused-during-lookup");
    const tracer = Tracer.make({
      span: (options) => {
        const span = new Tracer.NativeSpan(options);
        const end = span.end.bind(span);
        span.end = (...args) => {
          end(...args);
          if (span.name === "ScheduledTaskService.runTask") {
            Deferred.doneUnsafe(runTaskFinished, Effect.void);
          }
        };
        return span;
      },
    });
    const layer = makeServiceLayer({
      sql,
      scheduler: {
        register: <E, R>(name: string, work: Effect.Effect<void, E, R>) =>
          name === "scheduled-tasks"
            ? Effect.context<R>().pipe(
                Effect.flatMap((context) =>
                  Ref.set(dueWork, work.pipe(Effect.orDie, Effect.provideContext(context))),
                ),
              )
            : Effect.void,
      },
      decorateThreadManagement: (real) => ({
        ...real,
        getThreadRecords: (id, fields, filter) =>
          Deferred.succeed(lookupStarted, undefined).pipe(
            Effect.andThen(Deferred.await(releaseLookup)),
            Effect.andThen(real.getThreadRecords(id, fields, filter)),
          ),
        sendToThread: (input) =>
          Ref.update(sends, (n) => n + 1).pipe(Effect.andThen(real.sendToThread(input))),
      }),
    });
    yield* Effect.gen(function* () {
      yield* seedThread(threadId, projectId);
      const service = yield* ScheduledTaskService.ScheduledTaskService;
      const { task } = yield* service.upsert({
        id: ScheduledTaskId.make("task:paused-during-lookup"),
        title: "Check progress",
        prompt: "Check progress",
        enabled: true,
        schedule: { type: "interval", everyMs: 60_000 },
        projectId,
        threadId,
        workspaceStrategy: { type: "root" },
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
        runtimeMode: "full-access",
        interactionMode: "default",
      });
      yield* TestClock.adjust("61 seconds");
      const work = yield* Ref.get(dueWork);
      assert.isNotNull(work);
      yield* work!;
      yield* Deferred.await(lookupStarted);

      const paused = yield* service.setEnabled({ id: task.id, enabled: false });
      assert.isFalse(paused.task.enabled);
      assert.equal(paused.task.lastRunStatus, "never");

      yield* Deferred.succeed(releaseLookup, undefined);
      yield* Deferred.await(runTaskFinished);
      assert.equal(yield* Ref.get(sends), 0);
      const after = (yield* service.list()).tasks.find((candidate) => candidate.id === task.id);
      assert.isFalse(after?.enabled);
      assert.equal(after?.lastRunStatus, "never");
    }).pipe(Effect.provide(layer), Effect.withTracer(tracer));
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect(
  "a worktree task in a plain folder that holds tracked repositories keeps its worktree",
  () =>
    Effect.gen(function* () {
      const launched = yield* Ref.make<Array<{ readonly type: string }>>([]);
      const sql = yield* SqlClient.SqlClient;
      const layer = makeServiceLayer({
        sql,
        scheduler: { register: () => Effect.void },
        decorateLaunch: (real) => ({
          ...real,
          isNonGitProject: () => Effect.succeed(true),
          resolveClientWorkspaceStrategy: (input) =>
            Effect.succeed(
              input.workspaceStrategy.type === "worktree"
                ? {
                    ...input.workspaceStrategy,
                    baseRef: input.workspaceStrategy.baseRef ?? "HEAD",
                  }
                : input.workspaceStrategy,
            ),
          launch: (input) =>
            Ref.update(launched, (all) => [...all, input.workspaceStrategy]).pipe(
              Effect.as(makeStubLaunchResult(ThreadId.make("thread:plain-folder"), input)),
            ),
        }),
        decorateManagedFolders: (real) => ({
          ...real,
          isScratchProject: () => Effect.succeed(false),
        }),
      });
      yield* Effect.gen(function* () {
        const service = yield* ScheduledTaskService.ScheduledTaskService;
        const { task } = yield* service.upsert({
          id: ScheduledTaskId.make("task:plain-folder"),
          title: "Nightly check",
          prompt: "Check the repositories.",
          enabled: true,
          schedule: { type: "interval", everyMs: 60_000 },
          projectId: ProjectId.make("project:plain-folder"),
          workspaceStrategy: { type: "worktree", baseRef: "main", startFromOrigin: true },
          modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
          runtimeMode: "full-access",
          interactionMode: "default",
        });
        assert.equal(task.workspaceStrategy.type, "worktree");
        yield* service.runNow({ id: task.id });
        assert.deepEqual(
          (yield* Ref.get(launched)).map((strategy) => strategy.type),
          ["worktree"],
        );
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("filters scheduled task lists by group and room before decoding rows", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const now = "2026-11-01T00:00:00.000Z";
    yield* insertRow(
      sql,
      {
        id: "task-list-room-a",
        next: null,
        enabled: 0,
        status: "never",
        groupId: "group:list-a",
        roomId: "room:list-a",
      },
      now,
    );
    yield* insertRow(
      sql,
      {
        id: "task-list-corrupt-sibling",
        next: null,
        enabled: 0,
        status: "never",
        scheduleJson: "broken",
        groupId: "group:list-a",
        roomId: "room:list-b",
      },
      now,
    );
    yield* insertRow(
      sql,
      {
        id: "task-list-corrupt-other",
        next: null,
        enabled: 0,
        status: "never",
        scheduleJson: "broken",
        groupId: "group:list-b",
        roomId: "room:list-c",
      },
      now,
    );
    const layer = ScheduledTaskService.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          ManagedPolicy.layerTest(),
          Layer.mock(ThreadLaunchService.ThreadLaunchService)({}),
          Layer.mock(ThreadManagementService.ThreadManagementService)({}),
          Layer.mock(BotStore.BotStore)({ subscribe: () => Stream.empty }),
          Layer.mock(SecretRequests.SecretRequests)({}),
          Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
            namedProjectsRoot: "/projects",
            isScratchProject: () => Effect.succeed(false),
          }),
          NodeCrypto.layer,
          Scheduler.layer,
        ),
      ),
    );
    yield* Effect.gen(function* () {
      const service = yield* ScheduledTaskService.ScheduledTaskService;
      const listed = yield* service.list({
        groupId: BotGroupId.make("group:list-a"),
        roomId: BotGroupRoomId.make("room:list-a"),
        capabilities: ["cron", "rrule", "precheck"],
      });
      assert.deepEqual(
        listed.tasks.map((task) => task.id),
        ["task-list-room-a"],
      );
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("refreshes scheduled tasks when bot defaults change", () =>
  Effect.gen(function* () {
    const botChanged = yield* Deferred.make<void>();
    const emptyBots = { bots: [], threads: [] } as never;
    const layer = ScheduledTaskService.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          ManagedPolicy.layerTest(),
          Layer.mock(ThreadLaunchService.ThreadLaunchService)({}),
          Layer.mock(ThreadManagementService.ThreadManagementService)({}),
          Layer.mock(BotStore.BotStore)({
            subscribe: () =>
              Stream.concat(
                Stream.make(emptyBots),
                Stream.fromEffect(Deferred.await(botChanged)).pipe(Stream.map(() => emptyBots)),
              ),
          }),
          Layer.mock(SecretRequests.SecretRequests)({}),
          Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
            namedProjectsRoot: "/projects",
            isScratchProject: () => Effect.succeed(false),
          }),
          NodeCrypto.layer,
          Scheduler.layer,
        ),
      ),
    );
    yield* Effect.gen(function* () {
      const service = yield* ScheduledTaskService.ScheduledTaskService;
      const fiber = yield* service
        .subscribeList()
        .pipe(Stream.take(2), Stream.runCollect, Effect.forkChild);
      yield* Deferred.succeed(botChanged, undefined);
      const snapshots = yield* Fiber.join(fiber);
      assert.lengthOf(snapshots, 2);
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

const testBot = (overrides: Partial<Bot> = {}): Bot => ({
  id: BotId.make("bot-scheduled"),
  name: "Operator",
  purpose: "Watch the repo",
  homeProjectId: ProjectId.make("project:bot-home"),
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.5" },
  runtimeMode: "auto-accept-edits",
  interactionMode: "plan",
  workspaceStrategy: { type: "root" },
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
  ...overrides,
});

const testSnapshot = (
  bot: Bot,
  overrides: Partial<BotContextSnapshot> = {},
): BotContextSnapshot => ({
  botId: bot.id,
  name: bot.name,
  purpose: bot.purpose,
  soul: { content: "Stay careful.", revision: 1 },
  memory: { content: "Prod is fragile.", revision: 1 },
  hash: "hash:1",
  truncated: false,
  ...overrides,
});

const insertBotRow = (sql: SqlClient.SqlClient, bot: Bot) =>
  sql`
    INSERT INTO bots (
      bot_id, name, purpose, home_project_id, model_selection_json,
      runtime_mode, interaction_mode, workspace_strategy_json, settings_json,
      created_at, updated_at
    ) VALUES (
      ${bot.id}, ${bot.name}, ${bot.purpose}, ${bot.homeProjectId},
      ${JSON.stringify(bot.modelSelection)}, ${bot.runtimeMode}, ${bot.interactionMode},
      ${JSON.stringify(bot.workspaceStrategy)}, '{}', ${bot.createdAt}, ${bot.updatedAt}
    )
  `;

const insertGroupFixture = (
  sql: SqlClient.SqlClient,
  input: {
    readonly groupId: BotGroupId;
    readonly rooms: ReadonlyArray<{ readonly id: BotGroupRoomId; readonly name: string }>;
    readonly members: ReadonlyArray<Bot>;
  },
) =>
  Effect.gen(function* () {
    const now = "2026-11-01T00:00:00.000Z";
    for (const bot of input.members) {
      yield* insertBotRow(sql, bot);
    }
    yield* sql`
      INSERT INTO bot_groups (group_id, name, home_project_id, settings_json, created_at, updated_at)
      VALUES (
        ${input.groupId}, 'Test group', ${input.members[0]?.homeProjectId ?? "project:bot-home"},
        '{}', ${now}, ${now}
      )
    `;
    for (const room of input.rooms) {
      yield* sql`
        INSERT INTO bot_group_rooms (
          room_id, group_id, name, settings_json, created_at, updated_at
        ) VALUES (${room.id}, ${input.groupId}, ${room.name}, '{}', ${now}, ${now})
      `;
    }
    for (const [index, bot] of input.members.entries()) {
      yield* sql`
        INSERT INTO bot_group_members (
          group_id, bot_id, member_name, sort_order, created_at
        ) VALUES (${input.groupId}, ${bot.id}, ${bot.name}, ${index}, ${now})
      `;
    }
  });

it.effect(
  "bot tasks default to the bot's home project and settings and fail closed on non-Git worktrees",
  () =>
    Effect.gen(function* () {
      const project = ProjectId.make("project:bot-home");
      const otherProject = ProjectId.make("project:other");
      const state = { bot: testBot(), nonGit: true };
      const secondBot = testBot({
        id: BotId.make("bot-scheduled-two"),
        name: "Second",
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.6" },
        runtimeMode: "full-access",
        interactionMode: "default",
      });
      const layer = ScheduledTaskService.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            ManagedPolicy.layerTest(),
            Layer.mock(ThreadLaunchService.ThreadLaunchService)({
              launch: () => Effect.die("unused"),
              isNonGitProject: () => Effect.succeed(state.nonGit),
              resolveClientWorkspaceStrategy: () => Effect.succeed({ type: "root" }),
            }),
            Layer.mock(ThreadManagementService.ThreadManagementService)({
              getThreadShell: () => Effect.succeed(null),
            }),
            Layer.mock(BotStore.BotStore)({
              find: (botId) =>
                Effect.succeed(
                  botId === state.bot.id ? state.bot : botId === secondBot.id ? secondBot : null,
                ),
              contextSnapshot: () => Effect.succeed(testSnapshot(state.bot)),
              findThreadAssociation: () => Effect.succeed(null),
              recordThreadAssociation: () => Effect.void,
            }),
            Layer.mock(SecretRequests.SecretRequests)({}),
            Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
              namedProjectsRoot: "/projects",
              isScratchProject: () => Effect.succeed(false),
            }),
            NodeCrypto.layer,
            Layer.succeed(Scheduler.Scheduler, { register: () => Effect.void }),
          ),
        ),
      );
      yield* Effect.gen(function* () {
        const service = yield* ScheduledTaskService.ScheduledTaskService;
        const base = {
          title: "Bot task",
          prompt: "Check status",
          enabled: true,
          schedule: { type: "interval", everyMs: 60_000 },
          botId: state.bot.id,
        } as const;

        const root = yield* service.upsert({ ...base, id: ScheduledTaskId.make("task:bot-root") });
        assert.equal(root.task.projectId, project);
        assert.equal(root.task.botId, state.bot.id);
        assert.deepEqual(root.task.modelSelection, state.bot.modelSelection);
        assert.equal(root.task.runtimeMode, "auto-accept-edits");
        assert.equal(root.task.interactionMode, "plan");
        assert.deepEqual(root.task.workspaceStrategy, { type: "root" });
        assert.isTrue(root.task.inheritsBotDefaults);

        const explicitModel = yield* service.upsert({
          ...base,
          id: ScheduledTaskId.make("task:bot-explicit-model"),
          modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
        });
        assert.isFalse(explicitModel.task.inheritsBotDefaults);
        assert.equal(explicitModel.task.modelSelection.model, "gpt-5.4");

        const savedExplicit = yield* service.upsert({
          ...base,
          id: ScheduledTaskId.make("task:bot-explicit-model"),
          projectId: project,
        });
        assert.isFalse(savedExplicit.task.inheritsBotDefaults);
        assert.equal(savedExplicit.task.modelSelection.model, "gpt-5.4");

        const savedInheriting = yield* service.upsert({
          ...base,
          id: ScheduledTaskId.make("task:bot-root"),
          projectId: project,
        });
        assert.isTrue(savedInheriting.task.inheritsBotDefaults);

        const resentSource = yield* service.upsert({
          ...base,
          id: ScheduledTaskId.make("task:bot-resent"),
        });
        assert.isTrue(resentSource.task.inheritsBotDefaults);
        const resentExplicit = yield* service.upsert({
          ...base,
          id: resentSource.task.id,
          modelSelection: state.bot.modelSelection,
          runtimeMode: state.bot.runtimeMode,
          interactionMode: state.bot.interactionMode,
        });
        assert.isFalse(resentExplicit.task.inheritsBotDefaults);
        assert.deepEqual(resentExplicit.task.modelSelection, state.bot.modelSelection);

        const savedExplicitAgain = yield* service.upsert({
          ...base,
          id: resentExplicit.task.id,
        });
        assert.isFalse(savedExplicitAgain.task.inheritsBotDefaults);

        const reassignedExplicit = yield* service.upsert({
          ...base,
          id: ScheduledTaskId.make("task:bot-explicit-model"),
          botId: secondBot.id,
        });
        assert.isTrue(reassignedExplicit.task.inheritsBotDefaults);
        assert.deepEqual(reassignedExplicit.task.modelSelection, secondBot.modelSelection);
        assert.equal(reassignedExplicit.task.runtimeMode, secondBot.runtimeMode);
        assert.equal(reassignedExplicit.task.interactionMode, secondBot.interactionMode);

        const inheritingTask = yield* service.upsert({
          ...base,
          id: ScheduledTaskId.make("task:bot-reassign"),
        });
        const reassigned = yield* service.upsert({
          ...base,
          id: inheritingTask.task.id,
          botId: secondBot.id,
        });
        assert.equal(reassigned.task.botId, secondBot.id);
        assert.isTrue(reassigned.task.inheritsBotDefaults);
        assert.deepEqual(reassigned.task.modelSelection, secondBot.modelSelection);
        assert.equal(reassigned.task.runtimeMode, secondBot.runtimeMode);
        assert.equal(reassigned.task.interactionMode, secondBot.interactionMode);

        const overridden = yield* service.upsert({
          ...base,
          id: inheritingTask.task.id,
          botId: secondBot.id,
          modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
        });
        assert.isFalse(overridden.task.inheritsBotDefaults);
        assert.equal(overridden.task.modelSelection.model, "gpt-5.4");
        assert.equal(overridden.task.runtimeMode, secondBot.runtimeMode);
        assert.equal(overridden.task.interactionMode, secondBot.interactionMode);

        const paused = yield* service.setEnabled({ id: root.task.id, enabled: false });
        assert.isFalse(paused.task.enabled);
        const editedWhilePaused = yield* service.upsert({
          ...base,
          id: root.task.id,
          title: "Edited while paused",
          enabled: false,
          projectId: project,
        });
        assert.equal(editedWhilePaused.task.title, "Edited while paused");
        assert.isTrue(editedWhilePaused.task.inheritsBotDefaults);
        const resumed = yield* service.setEnabled({ id: root.task.id, enabled: true });
        assert.isTrue(resumed.task.enabled);

        const nonBot = yield* service.upsert({
          ...base,
          id: ScheduledTaskId.make("task:non-bot"),
          botId: null,
          projectId: otherProject,
          workspaceStrategy: { type: "root" },
          modelSelection: state.bot.modelSelection,
          runtimeMode: "auto",
          interactionMode: "default",
        });
        assert.isFalse(nonBot.task.inheritsBotDefaults);

        const mismatch = yield* service
          .upsert({
            ...base,
            id: ScheduledTaskId.make("task:bot-mismatch"),
            projectId: otherProject,
          })
          .pipe(Effect.flip);
        assert.equal(mismatch.message, "Bot tasks must run in the bot's home project.");

        const missing = yield* service
          .upsert({
            ...base,
            id: ScheduledTaskId.make("task:bot-missing"),
            botId: BotId.make("bot-missing"),
          })
          .pipe(Effect.flip);
        assert.equal(missing.message, "Bot bot-missing was not found.");

        state.bot = testBot({
          workspaceStrategy: { type: "worktree", baseRef: "main", startFromOrigin: true },
        });
        const worktreeRootBotTask = yield* service
          .upsert({
            ...base,
            id: ScheduledTaskId.make("task:bot-worktree"),
          })
          .pipe(Effect.flip);
        assert.equal(
          worktreeRootBotTask.message,
          "The bot's project is not a Git repository, so a worktree cannot be used.",
        );

        state.bot = testBot();
        const explicitWorktree = yield* service
          .upsert({
            ...base,
            id: ScheduledTaskId.make("task:bot-explicit-worktree"),
            workspaceStrategy: { type: "worktree", baseRef: "main", startFromOrigin: true },
          })
          .pipe(Effect.flip);
        assert.equal(
          explicitWorktree.message,
          "The bot's project is not a Git repository, so a worktree cannot be used.",
        );
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect(
  "bot tasks inject full context once, only send changed context, and stop while bots are disabled",
  () =>
    Effect.gen(function* () {
      const bot = testBot();
      const project = bot.homeProjectId;
      const launched = ThreadId.make("thread:bot-launched");
      const launches: Array<Record<string, unknown>> = [];
      const sends: Array<{ threadId: ThreadId; text: string }> = [];
      const associations = new Map<string, { botId: BotId; kind: string; contextHash: string }>();
      const recordedRuns: Array<BotStore.BotRunRecordInput> = [];
      const state = { snapshot: testSnapshot(bot) };
      const layer = ScheduledTaskService.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            ManagedPolicy.layerTest(),
            Layer.mock(ThreadLaunchService.ThreadLaunchService)({
              launch: (input) => {
                launches.push(input as never);
                return Effect.succeed({ threadId: launched, resumed: false } as never);
              },
              isNonGitProject: () => Effect.succeed(false),
            }),
            Layer.mock(ThreadManagementService.ThreadManagementService)({
              getThreadShell: (threadId) =>
                Effect.succeed(threadId === launched ? threadShell(project) : null) as never,
              sendToThread: (input) =>
                Effect.sync(() => {
                  sends.push({ threadId: input.threadId, text: input.text });
                  return {} as never;
                }),
              getProjectThreadRecords: () => Effect.succeed({ runs: [] } as never),
            }),
            Layer.mock(BotStore.BotStore)({
              find: (botId) => Effect.succeed(botId === bot.id ? bot : null),
              contextSnapshot: () => Effect.succeed(state.snapshot),
              findThreadAssociation: (threadId) => {
                const stored = associations.get(threadId);
                return Effect.succeed(
                  stored === undefined
                    ? null
                    : ({ ...stored, threadId, updatedAt: "2026-11-01T00:00:00.000Z" } as never),
                );
              },
              recordThreadAssociation: (input) =>
                Effect.sync(() => {
                  associations.set(input.threadId, {
                    botId: input.botId,
                    kind: input.kind,
                    contextHash: input.contextHash ?? "",
                  });
                }),
              removeThreadAssociation: (threadId) =>
                Effect.sync(() => {
                  associations.delete(threadId);
                }),
              recordRun: (input) =>
                Effect.sync(() => {
                  recordedRuns.push(input);
                  return {} as never;
                }),
              finishRun: () => Effect.void,
            }),
            Layer.mock(SecretRequests.SecretRequests)({}),
            Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
              namedProjectsRoot: "/projects",
              isScratchProject: () => Effect.succeed(false),
            }),
            NodeCrypto.layer,
            Layer.succeed(Scheduler.Scheduler, { register: () => Effect.void }),
          ),
        ),
      );
      yield* Effect.gen(function* () {
        const service = yield* ScheduledTaskService.ScheduledTaskService;
        const launchTask = yield* service.upsert({
          id: ScheduledTaskId.make("task:bot-launch"),
          title: "Launch",
          prompt: "first prompt",
          enabled: true,
          schedule: { type: "interval", everyMs: 60_000 },
          botId: bot.id,
        });
        yield* service.runNow({ id: launchTask.task.id });
        assert.lengthOf(launches, 1);
        const launchInput = launches[0] as { initialMessage: { text: string } };
        assert.equal(launchInput.initialMessage.text, "first prompt");
        assert.deepEqual(associations.get(launched), {
          botId: bot.id,
          kind: "scheduled",
          contextHash: state.snapshot.hash,
        });
        assert.lengthOf(recordedRuns, 1);
        assert.equal(recordedRuns[0]?.sourceKind, "automation");
        assert.equal(recordedRuns[0]?.sourceTaskId, launchTask.task.id);
        assert.equal(recordedRuns[0]?.threadId, launched);
        assert.equal(recordedRuns[0]?.status, "running");
        assert.equal(recordedRuns[0]?.contextHash, state.snapshot.hash);
        assert.deepEqual(recordedRuns[0]?.modelSelection, bot.modelSelection);

        const bound = yield* service.upsert({
          id: ScheduledTaskId.make("task:bot-bound"),
          title: "Bound",
          prompt: "second prompt",
          enabled: true,
          schedule: { type: "interval", everyMs: 60_000 },
          botId: bot.id,
          threadId: launched,
        });
        assert.equal(bound.task.threadId, launched);
        yield* service.runNow({ id: bound.task.id });
        assert.deepEqual(sends.at(-1), { threadId: launched, text: "second prompt" });

        state.snapshot = testSnapshot(bot, {
          soul: { content: "Stay extra careful.", revision: 2 },
          hash: "hash:2",
        });
        yield* service.runNow({ id: bound.task.id });
        const changed = sends.at(-1);
        assert.equal(changed?.threadId, launched);
        assert.equal(changed?.text, "second prompt");
        assert.equal(associations.get(launched)?.contextHash, "hash:2");

        const settings = yield* ServerSettings.ServerSettingsService;
        yield* settings.updateSettings({ botsEnabled: false });
        const refused = yield* service.runNow({ id: bound.task.id }).pipe(Effect.flip);
        assert.isTrue(isScheduledTaskError(refused));
        assert.include(refused.message, "Bots are disabled");
        assert.lengthOf(sends, 2);
        yield* settings.updateSettings({ botsEnabled: true });
        yield* service.runNow({ id: bound.task.id });
        assert.lengthOf(sends, 3);
      }).pipe(Effect.provide(Layer.merge(layer, ServerSettings.layerTest())));
    }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect(
  "truncates bot context for long scheduled prompts and rejects prompts that cannot fit",
  () =>
    Effect.gen(function* () {
      const bot = testBot();
      const project = bot.homeProjectId;
      const launched = ThreadId.make("thread:bot-long");
      const launches: Array<{ initialMessage: { text: string } }> = [];
      const sends: string[] = [];
      const associations = new Map<string, { botId: BotId; kind: string; contextHash: string }>();
      const recordedRuns: Array<BotStore.BotRunRecordInput> = [];
      const snapshot = testSnapshot(bot, {
        soul: { content: "s".repeat(30_000), revision: 1 },
        memory: { content: "m".repeat(30_000), revision: 1 },
        hash: "hash:large",
      });
      const layer = ScheduledTaskService.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            ManagedPolicy.layerTest(),
            Layer.mock(ThreadLaunchService.ThreadLaunchService)({
              launch: (input) => {
                launches.push(input as never);
                return Effect.succeed({ threadId: launched, resumed: false } as never);
              },
              isNonGitProject: () => Effect.succeed(false),
            }),
            Layer.mock(ThreadManagementService.ThreadManagementService)({
              getThreadShell: (threadId) =>
                Effect.succeed(threadId === launched ? threadShell(project) : null) as never,
              sendToThread: (input) =>
                Effect.sync(() => {
                  sends.push(input.text);
                  return {} as never;
                }),
              getProjectThreadRecords: () => Effect.succeed({ runs: [] } as never),
            }),
            Layer.mock(BotStore.BotStore)({
              find: (botId) => Effect.succeed(botId === bot.id ? bot : null),
              contextSnapshot: () => Effect.succeed(snapshot),
              findThreadAssociation: (threadId) => {
                const stored = associations.get(threadId);
                return Effect.succeed(
                  stored === undefined
                    ? null
                    : ({ ...stored, threadId, updatedAt: "2026-11-01T00:00:00.000Z" } as never),
                );
              },
              recordThreadAssociation: (input) =>
                Effect.sync(() => {
                  associations.set(input.threadId, {
                    botId: input.botId,
                    kind: input.kind,
                    contextHash: input.contextHash ?? "",
                  });
                }),
              removeThreadAssociation: (threadId) =>
                Effect.sync(() => {
                  associations.delete(threadId);
                }),
              recordRun: (input) =>
                Effect.sync(() => {
                  recordedRuns.push(input);
                  return {} as never;
                }),
              finishRun: () => Effect.void,
            }),
            Layer.mock(SecretRequests.SecretRequests)({}),
            Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
              namedProjectsRoot: "/projects",
              isScratchProject: () => Effect.succeed(false),
            }),
            NodeCrypto.layer,
            Layer.succeed(Scheduler.Scheduler, { register: () => Effect.void }),
          ),
        ),
      );
      yield* Effect.gen(function* () {
        const service = yield* ScheduledTaskService.ScheduledTaskService;
        const longPrompt = "p".repeat(119_000);
        const launchTask = yield* service.upsert({
          id: ScheduledTaskId.make("task:bot-long"),
          title: "Long",
          prompt: longPrompt,
          enabled: true,
          schedule: { type: "interval", everyMs: 60_000 },
          botId: bot.id,
        });
        const longRun = yield* service.runNow({ id: launchTask.task.id });
        assert.equal(longRun.threadId, launched);
        assert.lengthOf(launches, 1);
        assert.equal(launches[0]!.initialMessage.text, longPrompt);

        const tooLongPrompt = "q".repeat(120_001);
        const oversized = yield* service.upsert({
          id: ScheduledTaskId.make("task:bot-too-long"),
          title: "Too long",
          prompt: tooLongPrompt,
          enabled: true,
          schedule: { type: "interval", everyMs: 60_000 },
          botId: bot.id,
        });
        const oversizedRun = yield* service.runNow({ id: oversized.task.id });
        assert.isNull(oversizedRun.threadId);
        assert.lengthOf(launches, 1);
        const afterLaunchFailure = (yield* service.list()).tasks.find(
          (task) => task.id === oversized.task.id,
        );
        assert.equal(afterLaunchFailure?.lastRunStatus, "failed");
        assert.equal(
          afterLaunchFailure?.lastRunError,
          "The bot context and message exceed the provider input limit.",
        );
        const failedRun = recordedRuns.find((run) => run.sourceTaskId === oversized.task.id);
        assert.equal(failedRun?.status, "failed");
        assert.equal(
          failedRun?.error,
          "The bot context and message exceed the provider input limit.",
        );
        assert.isNotNull(failedRun?.finishedAt);

        const atLimitPrompt = "r".repeat(120_000);
        const atLimit = yield* service.upsert({
          id: ScheduledTaskId.make("task:bot-bound-at-limit"),
          title: "Bound at limit",
          prompt: atLimitPrompt,
          enabled: true,
          schedule: { type: "interval", everyMs: 60_000 },
          botId: bot.id,
          threadId: launched,
        });
        const atLimitRun = yield* service.runNow({ id: atLimit.task.id });
        assert.equal(atLimitRun.threadId, launched);
        assert.deepEqual(sends, [atLimitPrompt]);

        const bound = yield* service.upsert({
          id: ScheduledTaskId.make("task:bot-bound-long"),
          title: "Bound long",
          prompt: "q".repeat(120_001),
          enabled: true,
          schedule: { type: "interval", everyMs: 60_000 },
          botId: bot.id,
          threadId: launched,
        });
        const boundRun = yield* service.runNow({ id: bound.task.id });
        assert.isNull(boundRun.threadId);
        assert.lengthOf(sends, 1);
        const afterBoundFailure = (yield* service.list()).tasks.find(
          (task) => task.id === bound.task.id,
        );
        assert.equal(afterBoundFailure?.lastRunStatus, "failed");
        assert.equal(
          afterBoundFailure?.lastRunError,
          "The bot context and message exceed the provider input limit.",
        );
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect.each([
  { status: "completed", expectedStatus: "succeeded", expectedError: undefined },
  { status: "failed", expectedStatus: "failed", expectedError: "Weekly usage limit reached" },
  { status: "interrupted", expectedStatus: "cancelled", expectedError: undefined },
] as const)("finishes an automation bot run when the scheduled turn ends $status", (outcome) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse("2026-11-01T07:00:00.000Z"));
    const bot = testBot();
    const project = bot.homeProjectId;
    const boundThreadId = ThreadId.make("thread:bot-outcome");
    const ended = yield* Deferred.make<void>();
    const runFinished = yield* Deferred.make<void>();
    const sent = yield* Ref.make("");
    const recordedRuns: Array<BotStore.BotRunRecordInput> = [];
    const finishedRuns: Array<BotStore.BotRunFinishInput> = [];
    const run = { id: "run:1", status: outcome.status, rootNodeId: "node:root" };
    const layer = ScheduledTaskService.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          ManagedPolicy.layerTest(),
          Layer.mock(ThreadLaunchService.ThreadLaunchService)({}),
          Layer.mock(ThreadManagementService.ThreadManagementService)({
            sendToThread: (input) => Ref.set(sent, input.messageId).pipe(Effect.as({} as never)),
            getThreadShell: () => Effect.succeed(threadShell(project)),
            getThreadEventSequence: () => Effect.succeed(0),
            streamStoredEventsFrom: () => Stream.empty,
            getProjectThreadRecords: () =>
              Effect.map(
                Ref.get(sent),
                (userMessageId) =>
                  ({
                    runs: [{ ...run, userMessageId }],
                    messages: [{ id: userMessageId, runId: "run:1" }],
                    turnItems: [
                      {
                        type: "error",
                        status: "failed",
                        runId: "run:1",
                        nodeId: "node:root",
                        failure: { message: "Weekly usage limit reached" },
                      },
                    ],
                  }) as never,
              ),
            waitForThread: (input) =>
              Deferred.await(ended).pipe(
                Effect.as({
                  threadId: input.threadId,
                  run: { ...run, id: input.runId, userMessageId: "" },
                  timedOut: false,
                } as never),
              ),
          }),
          Layer.mock(BotStore.BotStore)({
            find: (botId) => Effect.succeed(botId === bot.id ? bot : null),
            contextSnapshot: () => Effect.succeed(testSnapshot(bot)),
            findThreadAssociation: () => Effect.succeed(null),
            recordThreadAssociation: () => Effect.void,
            recordRun: (input) =>
              Effect.sync(() => {
                recordedRuns.push(input);
                return {} as never;
              }),
            finishRun: (input) =>
              Effect.sync(() => {
                finishedRuns.push(input);
              }).pipe(Effect.andThen(Deferred.succeed(runFinished, undefined)), Effect.asVoid),
          }),
          Layer.mock(SecretRequests.SecretRequests)({}),
          Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
            namedProjectsRoot: "/projects",
            isScratchProject: () => Effect.succeed(false),
          }),
          NodeCrypto.layer,
          Scheduler.layer,
        ),
      ),
    );
    yield* Effect.gen(function* () {
      const service = yield* ScheduledTaskService.ScheduledTaskService;
      const { task } = yield* service.upsert({
        id: ScheduledTaskId.make(`task:bot-outcome-${outcome.status}`),
        title: "Bot outcome",
        prompt: "Check status",
        enabled: true,
        schedule: { type: "interval", everyMs: 600_000 },
        botId: bot.id,
        threadId: boundThreadId,
      });
      yield* service.runNow({ id: task.id });
      assert.lengthOf(recordedRuns, 1);
      assert.equal(recordedRuns[0]?.sourceKind, "automation");
      assert.equal(recordedRuns[0]?.sourceTaskId, task.id);
      assert.equal(recordedRuns[0]?.threadId, boundThreadId);
      assert.equal(recordedRuns[0]?.status, "running");
      assert.isUndefined(recordedRuns[0]?.finishedAt);

      yield* Deferred.succeed(ended, undefined);
      yield* Deferred.await(runFinished);
      assert.lengthOf(finishedRuns, 1);
      assert.equal(finishedRuns[0]?.status, outcome.expectedStatus);
      assert.equal(finishedRuns[0]?.error, outcome.expectedError);
      assert.isNotNull(finishedRuns[0]?.finishedAt);
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("finishes a bot run when its scheduled task is deleted before dispatch completes", () =>
  Effect.gen(function* () {
    const bot = testBot();
    const project = bot.homeProjectId;
    const boundThreadId = ThreadId.make("thread:bot-deleted-task");
    const started = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    const finished = yield* Deferred.make<BotStore.BotRunFinishInput>();
    const sent = yield* Ref.make("");
    const recordedRuns: Array<BotStore.BotRunRecordInput> = [];
    const layer = ScheduledTaskService.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          ManagedPolicy.layerTest(),
          Layer.mock(ThreadLaunchService.ThreadLaunchService)({}),
          Layer.mock(ThreadManagementService.ThreadManagementService)({
            sendToThread: (input) =>
              Ref.set(sent, input.messageId).pipe(
                Effect.andThen(Deferred.succeed(started, undefined)),
                Effect.andThen(Deferred.await(release)),
                Effect.as({} as never),
              ),
            getThreadShell: () => Effect.succeed(threadShell(project)),
            getThreadEventSequence: () => Effect.succeed(0),
            streamStoredEventsFrom: () => Stream.empty,
            getProjectThreadRecords: () =>
              Effect.map(
                Ref.get(sent),
                (userMessageId) =>
                  ({
                    runs: [{ id: "run:1", status: "completed", userMessageId }],
                    messages: [],
                    turnItems: [],
                  }) as never,
              ),
            waitForThread: (input) =>
              Effect.succeed({
                threadId: input.threadId,
                run: { id: input.runId, status: "completed", userMessageId: "" },
                timedOut: false,
              } as never),
          }),
          Layer.mock(BotStore.BotStore)({
            find: (botId) => Effect.succeed(botId === bot.id ? bot : null),
            contextSnapshot: () => Effect.succeed(testSnapshot(bot)),
            findThreadAssociation: () => Effect.succeed(null),
            recordThreadAssociation: () => Effect.void,
            recordRun: (input) =>
              Effect.sync(() => {
                recordedRuns.push(input);
                return {} as never;
              }),
            finishRun: (input) => Deferred.succeed(finished, input).pipe(Effect.asVoid),
          }),
          Layer.mock(SecretRequests.SecretRequests)({}),
          Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
            namedProjectsRoot: "/projects",
            isScratchProject: () => Effect.succeed(false),
          }),
          NodeCrypto.layer,
          Scheduler.layer,
        ),
      ),
    );
    yield* Effect.gen(function* () {
      const service = yield* ScheduledTaskService.ScheduledTaskService;
      const { task } = yield* service.upsert({
        id: ScheduledTaskId.make("task:bot-deleted-task"),
        title: "Deleted task",
        prompt: "Check status",
        enabled: true,
        schedule: { type: "interval", everyMs: 600_000 },
        botId: bot.id,
        threadId: boundThreadId,
      });
      const running = yield* service.runNow({ id: task.id }).pipe(Effect.forkChild);
      yield* Deferred.await(started);
      yield* service.delete({ id: task.id });
      yield* Deferred.succeed(release, undefined);
      yield* Fiber.join(running);
      const outcome = yield* Deferred.await(finished);
      assert.lengthOf(recordedRuns, 1);
      assert.equal(recordedRuns[0]?.status, "running");
      assert.equal(outcome.status, "succeeded");
      assert.isNotNull(outcome.finishedAt);
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect.each([
  {
    issue: "thread is missing",
    shellExists: false,
    timedOut: false,
    expectedError: "The bot thread no longer exists.",
  },
  {
    issue: "outcome wait times out",
    shellExists: true,
    timedOut: true,
    expectedError: "Timed out waiting for the bot run to finish.",
  },
] as const)("fails a bot run when its $issue", (scenario) =>
  Effect.gen(function* () {
    const bot = testBot();
    const project = bot.homeProjectId;
    const boundThreadId = ThreadId.make(`thread:bot-untracked-${scenario.shellExists}`);
    const finished = yield* Deferred.make<BotStore.BotRunFinishInput>();
    const sent = yield* Ref.make("");
    const threadAvailable = yield* Ref.make(true);
    const recordedRuns: Array<BotStore.BotRunRecordInput> = [];
    const layer = ScheduledTaskService.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          ManagedPolicy.layerTest(),
          Layer.mock(ThreadLaunchService.ThreadLaunchService)({}),
          Layer.mock(ThreadManagementService.ThreadManagementService)({
            sendToThread: (input) =>
              Ref.set(sent, input.messageId).pipe(
                Effect.andThen(
                  scenario.shellExists ? Effect.void : Ref.set(threadAvailable, false),
                ),
                Effect.as({} as never),
              ),
            getThreadShell: () =>
              Effect.map(Ref.get(threadAvailable), (available) =>
                available ? threadShell(project) : null,
              ),
            getThreadEventSequence: () => Effect.succeed(0),
            streamStoredEventsFrom: () => Stream.empty,
            getProjectThreadRecords: () =>
              Effect.map(
                Ref.get(sent),
                (userMessageId) =>
                  ({
                    runs: [{ id: "run:1", status: "running", userMessageId }],
                    messages: [],
                    turnItems: [],
                  }) as never,
              ),
            waitForThread: (input) =>
              Effect.succeed({
                threadId: input.threadId,
                run: { id: input.runId, status: "running", userMessageId: "" },
                timedOut: scenario.timedOut,
              } as never),
          }),
          Layer.mock(BotStore.BotStore)({
            find: (botId) => Effect.succeed(botId === bot.id ? bot : null),
            contextSnapshot: () => Effect.succeed(testSnapshot(bot)),
            findThreadAssociation: () => Effect.succeed(null),
            recordThreadAssociation: () => Effect.void,
            recordRun: (input) =>
              Effect.sync(() => {
                recordedRuns.push(input);
                return {} as never;
              }),
            finishRun: (input) => Deferred.succeed(finished, input).pipe(Effect.asVoid),
          }),
          Layer.mock(SecretRequests.SecretRequests)({}),
          Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
            namedProjectsRoot: "/projects",
            isScratchProject: () => Effect.succeed(false),
          }),
          NodeCrypto.layer,
          Scheduler.layer,
        ),
      ),
    );
    yield* Effect.gen(function* () {
      const service = yield* ScheduledTaskService.ScheduledTaskService;
      const { task } = yield* service.upsert({
        id: ScheduledTaskId.make(`task:bot-untracked-${scenario.shellExists}`),
        title: "Untracked outcome",
        prompt: "Check status",
        enabled: true,
        schedule: { type: "interval", everyMs: 600_000 },
        botId: bot.id,
        threadId: boundThreadId,
      });
      yield* service.runNow({ id: task.id });
      const outcome = yield* Deferred.await(finished);
      assert.lengthOf(recordedRuns, 1);
      assert.equal(recordedRuns[0]?.status, "running");
      assert.equal(outcome.status, "failed");
      assert.equal(outcome.error, scenario.expectedError);
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect(
  "group automations validate membership, seed linked room messages, and honor pause and resume",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const alpha = testBot({ id: BotId.make("bot-alpha"), name: "Alpha" });
      const beta = testBot({ id: BotId.make("bot-beta"), name: "Beta" });
      const gamma = testBot({ id: BotId.make("bot-gamma"), name: "Gamma" });
      const groupId = BotGroupId.make("group-auto");
      const roomId = BotGroupRoomId.make("room-auto");
      const otherGroupId = BotGroupId.make("group-other");
      const otherRoomId = BotGroupRoomId.make("room-other");
      yield* insertGroupFixture(sql, {
        groupId,
        rooms: [{ id: roomId, name: "Ops" }],
        members: [alpha, beta],
      });
      yield* insertBotRow(sql, gamma);
      yield* sql`
        INSERT INTO bot_groups (group_id, name, home_project_id, settings_json, created_at, updated_at)
        VALUES (${otherGroupId}, 'Other', ${alpha.homeProjectId}, '{}', '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z')
      `;
      yield* sql`
        INSERT INTO bot_group_rooms (room_id, group_id, name, settings_json, created_at, updated_at)
        VALUES (${otherRoomId}, ${otherGroupId}, 'Elsewhere', '{}', '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z')
      `;
      const launched: Array<{ readonly threadId: ThreadId; readonly input: unknown }> = [];
      const recordAssociations: Array<Record<string, unknown>> = [];
      const recordedRuns: Array<BotStore.BotRunRecordInput> = [];
      let launchCount = 0;
      const botsById = new Map<BotId, Bot>([
        [alpha.id, alpha],
        [beta.id, beta],
        [gamma.id, gamma],
      ]);
      const layer = ScheduledTaskService.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            ManagedPolicy.layerTest(),
            Layer.mock(ThreadLaunchService.ThreadLaunchService)({
              launch: (input) =>
                Effect.sync(() => {
                  launchCount += 1;
                  const threadId = ThreadId.make(`thread:group-${launchCount}`);
                  launched.push({ threadId, input });
                  return { threadId, resumed: false } as never;
                }),
              isNonGitProject: () => Effect.succeed(false),
            }),
            Layer.mock(ThreadManagementService.ThreadManagementService)({
              getThreadShell: () => Effect.succeed(null),
            }),
            Layer.mock(BotStore.BotStore)({
              find: (botId) => Effect.succeed(botsById.get(botId) ?? null),
              contextSnapshot: (botId) =>
                Effect.succeed(testSnapshot(botsById.get(botId) ?? alpha)),
              findThreadAssociation: () => Effect.succeed(null),
              recordThreadAssociation: (input) =>
                Effect.sync(() => {
                  recordAssociations.push(input as unknown as Record<string, unknown>);
                }).pipe(Effect.asVoid),
              removeThreadAssociation: (threadId) =>
                Effect.sync(() => {
                  const index = recordAssociations.findIndex(
                    (entry) => entry.threadId === threadId,
                  );
                  if (index >= 0) recordAssociations.splice(index, 1);
                }),
              recordRun: (input) =>
                Effect.sync(() => {
                  recordedRuns.push(input);
                  return { id: "run:group-auto" } as never;
                }),
              finishRun: () => Effect.void,
              subscribe: () => Stream.empty,
            }),
            Layer.mock(SecretRequests.SecretRequests)({}),
            Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
              namedProjectsRoot: "/projects",
              isScratchProject: () => Effect.succeed(false),
            }),
            NodeCrypto.layer,
            Layer.succeed(Scheduler.Scheduler, { register: () => Effect.void }),
            BotGroupStore.layer.pipe(Layer.provide(NodeCrypto.layer)),
          ),
        ),
      );
      yield* Effect.gen(function* () {
        const service = yield* ScheduledTaskService.ScheduledTaskService;
        yield* TestClock.setTime(Date.parse("2026-11-01T07:00:00.000Z"));
        const base = {
          title: "Nightly check",
          prompt: "Check status",
          enabled: true,
          schedule: { type: "interval" as const, everyMs: 60_000 },
        };

        const missingBot = yield* service
          .upsert({
            ...base,
            id: ScheduledTaskId.make("task:group-missing-bot"),
            botId: null,
            projectId: alpha.homeProjectId,
            groupId,
            roomId,
          })
          .pipe(Effect.flip);
        assert.equal(missingBot.message, "A group automation needs a member bot.");
        const missingGroup = yield* service
          .upsert({
            ...base,
            id: ScheduledTaskId.make("task:group-missing"),
            botId: alpha.id,
            groupId: BotGroupId.make("group-missing"),
          })
          .pipe(Effect.flip);
        assert.equal(missingGroup.message, "The bot group was not found.");
        const nonMember = yield* service
          .upsert({
            ...base,
            id: ScheduledTaskId.make("task:group-nonmember"),
            botId: gamma.id,
            groupId,
          })
          .pipe(Effect.flip);
        assert.equal(nonMember.message, "The bot is not a member of this group.");
        const missingRoom = yield* service
          .upsert({
            ...base,
            id: ScheduledTaskId.make("task:group-missing-room"),
            botId: alpha.id,
            groupId,
            roomId: BotGroupRoomId.make("room-missing"),
          })
          .pipe(Effect.flip);
        assert.equal(missingRoom.message, "The bot group room was not found.");
        const foreignRoom = yield* service
          .upsert({
            ...base,
            id: ScheduledTaskId.make("task:group-foreign-room"),
            botId: alpha.id,
            groupId,
            roomId: otherRoomId,
          })
          .pipe(Effect.flip);
        assert.equal(foreignRoom.message, "The room does not belong to this group.");
        const roomWithoutGroup = yield* service
          .upsert({
            ...base,
            id: ScheduledTaskId.make("task:group-room-only"),
            botId: alpha.id,
            groupId: null,
            roomId,
          })
          .pipe(Effect.flip);
        assert.equal(roomWithoutGroup.message, "A group room needs a bot group.");

        const taskId = ScheduledTaskId.make("task:group-auto");
        const saved = yield* service.upsert({
          ...base,
          id: taskId,
          botId: alpha.id,
          groupId,
          roomId,
        });
        assert.equal(saved.task.groupId, groupId);
        assert.equal(saved.task.roomId, roomId);
        assert.equal(saved.task.botId, alpha.id);

        yield* service.runNow({ id: taskId });
        const messageRows = yield* sql<{
          readonly message_id: string;
          readonly sender_kind: string;
          readonly sender_bot_id: string | null;
          readonly text: string;
          readonly mention_bot_ids_json: string;
          readonly target_bot_ids_json: string;
          readonly root_message_id: string | null;
          readonly reply_to_message_id: string | null;
          readonly chain_depth: number;
        }>`
          SELECT message_id, sender_kind, sender_bot_id, text, mention_bot_ids_json,
            target_bot_ids_json, root_message_id, reply_to_message_id, chain_depth
          FROM bot_group_messages WHERE room_id = ${roomId}
          ORDER BY created_at ASC, message_id ASC
        `;
        assert.lengthOf(messageRows, 1);
        const automationMessage = messageRows[0]!;
        assert.equal(automationMessage.sender_kind, "bot");
        assert.equal(automationMessage.sender_bot_id, alpha.id);
        assert.equal(automationMessage.text, "Nightly check");
        assert.equal(automationMessage.mention_bot_ids_json, "[]");
        assert.equal(automationMessage.target_bot_ids_json, "[]");
        assert.equal(automationMessage.root_message_id, automationMessage.message_id);
        assert.isNull(automationMessage.reply_to_message_id);
        assert.equal(automationMessage.chain_depth, 0);
        assert.lengthOf(launched, 1);
        assert.lengthOf(recordedRuns, 1);
        assert.equal(recordedRuns[0]?.groupMessageId, automationMessage.message_id);
        assert.equal(recordedRuns[0]?.groupId, groupId);
        assert.equal(recordedRuns[0]?.roomId, roomId);
        assert.equal(recordedRuns[0]?.sourceKind, "automation");
        assert.equal(recordedRuns[0]?.sourceTaskId, taskId);
        assert.equal(recordedRuns[0]?.threadId, launched[0]?.threadId);
        assert.equal(recordedRuns[0]?.status, "running");
        assert.deepEqual(recordAssociations[0], {
          threadId: launched[0]?.threadId,
          botId: alpha.id,
          kind: "scheduled",
          contextSurface: "automation",
          contextHash: "hash:1",
          groupId,
          roomId,
        });
        const listed = yield* service.list({
          capabilities: ["cron", "rrule", "precheck"],
          groupId,
        });
        const listedTask = listed.tasks.find((task) => task.id === taskId);
        assert.equal(listedTask?.lastRunStatus, "succeeded");
        assert.equal(listedTask?.runCount, 1);
        assert.isNotNull(listedTask?.lastRunAt);

        yield* TestClock.adjust("60 seconds");
        yield* service.runNow({ id: taskId });
        const secondMessages = yield* sql<{ readonly message_id: string }>`
          SELECT message_id FROM bot_group_messages WHERE room_id = ${roomId}
          ORDER BY created_at ASC, message_id ASC
        `;
        assert.lengthOf(secondMessages, 2);
        assert.lengthOf(recordedRuns, 2);
        assert.notEqual(recordedRuns[0]?.groupMessageId, recordedRuns[1]?.groupMessageId);
        for (const row of secondMessages) {
          assert.isTrue(recordedRuns.some((run) => run.groupMessageId === row.message_id));
        }
        const afterSecondRun = yield* service.list({
          capabilities: ["cron", "rrule", "precheck"],
          groupId,
        });
        const updatedTask = afterSecondRun.tasks.find((task) => task.id === taskId);
        assert.equal(updatedTask?.runCount, 2);
        assert.equal(updatedTask?.lastRunStatus, "succeeded");

        const paused = yield* service.setEnabled({ id: taskId, enabled: false });
        assert.isFalse(paused.task.enabled);
        assert.isNull(paused.task.nextRunAt);
        const resumed = yield* service.setEnabled({ id: taskId, enabled: true });
        assert.isTrue(resumed.task.enabled);
        assert.isNotNull(resumed.task.nextRunAt);
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect(
  "cancels a group automation run and disables its task when the member leaves after dispatch",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const alpha = testBot({ id: BotId.make("bot-alpha"), name: "Alpha" });
      const groupId = BotGroupId.make("group-race");
      const roomId = BotGroupRoomId.make("room-race");
      yield* insertGroupFixture(sql, {
        groupId,
        rooms: [{ id: roomId, name: "Race" }],
        members: [alpha],
      });
      const recordedRuns: Array<BotStore.BotRunRecordInput> = [];
      const finishedRuns: Array<BotStore.BotRunFinishInput> = [];
      const interrupts: Array<{
        readonly threadId: string;
        readonly runId: string | undefined;
        readonly reason: string | undefined;
      }> = [];
      const state = { removeOnRecord: false };
      const layer = ScheduledTaskService.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            ManagedPolicy.layerTest(),
            Layer.mock(ThreadLaunchService.ThreadLaunchService)({
              launch: () =>
                Effect.succeed({ threadId: ThreadId.make("thread:race"), resumed: false } as never),
              isNonGitProject: () => Effect.succeed(false),
            }),
            Layer.mock(ThreadManagementService.ThreadManagementService)({
              getThreadShell: () => Effect.succeed(null),
              getProjectThreadRecords: () =>
                Effect.succeed({
                  runs: [
                    {
                      id: "run:race",
                      userMessageId: recordedRuns[0]?.sourceMessageId,
                      ordinal: 1,
                      status: "running",
                    },
                  ],
                } as never),
              interruptThread: (input) =>
                Effect.sync(() => {
                  interrupts.push({
                    threadId: input.threadId,
                    runId: input.runId,
                    reason: input.reason,
                  });
                  return {} as never;
                }),
            }),
            Layer.mock(BotStore.BotStore)({
              find: (botId) => Effect.succeed(botId === alpha.id ? alpha : null),
              contextSnapshot: () => Effect.succeed(testSnapshot(alpha)),
              findThreadAssociation: () => Effect.succeed(null),
              recordThreadAssociation: () => Effect.void,
              removeThreadAssociation: () => Effect.void,
              recordRun: (input) =>
                Effect.gen(function* () {
                  recordedRuns.push(input);
                  if (state.removeOnRecord) {
                    yield* sql`
                    DELETE FROM bot_group_members
                    WHERE group_id = ${groupId} AND bot_id = ${input.botId}
                  `.pipe(Effect.orDie);
                  }
                  return { id: "run:race" } as never;
                }),
              finishRun: (input) =>
                Effect.sync(() => {
                  finishedRuns.push(input);
                }).pipe(Effect.asVoid),
              subscribe: () => Stream.empty,
            }),
            Layer.mock(SecretRequests.SecretRequests)({}),
            Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
              namedProjectsRoot: "/projects",
              isScratchProject: () => Effect.succeed(false),
            }),
            NodeCrypto.layer,
            Layer.succeed(Scheduler.Scheduler, { register: () => Effect.void }),
            BotGroupStore.layer.pipe(Layer.provide(NodeCrypto.layer)),
          ),
        ),
      );
      yield* Effect.gen(function* () {
        const service = yield* ScheduledTaskService.ScheduledTaskService;
        yield* TestClock.setTime(Date.parse("2026-11-01T07:00:00.000Z"));
        const taskId = ScheduledTaskId.make("task:group-race");
        yield* service.upsert({
          id: taskId,
          title: "Race check",
          prompt: "Check status",
          enabled: true,
          schedule: { type: "interval", everyMs: 60_000 },
          botId: alpha.id,
          groupId,
          roomId,
        });
        const ready = yield* Deferred.make<void>();
        const disabled = yield* Deferred.make<void>();
        yield* service.subscribeList({ capabilities: ["cron", "rrule", "precheck"] }).pipe(
          Stream.runForEach(({ tasks }) => {
            const current = tasks.find((task) => task.id === taskId);
            if (current === undefined) return Effect.void;
            if (current.enabled) return Deferred.succeed(ready, undefined).pipe(Effect.asVoid);
            return Deferred.succeed(disabled, undefined).pipe(Effect.asVoid);
          }),
          Effect.forkChild,
        );
        yield* Deferred.await(ready);
        state.removeOnRecord = true;
        yield* service.runNow({ id: taskId });
        yield* Deferred.await(disabled);
        assert.lengthOf(recordedRuns, 1);
        assert.isTrue(
          finishedRuns.some(
            (run) =>
              run.status === "cancelled" &&
              run.commandId === recordedRuns[0]?.commandId &&
              run.error === "Bot was removed from the group.",
          ),
        );
        assert.isTrue(
          interrupts.some(
            (entry) =>
              entry.threadId === "thread:race" &&
              entry.runId === "run:race" &&
              entry.reason === "Bot was removed from the group.",
          ),
        );
        const tasks = yield* service.list({ capabilities: ["cron", "rrule", "precheck"] });
        const task = tasks.tasks.find((candidate) => candidate.id === taskId);
        assert.isFalse(task?.enabled);
        assert.isNull(task?.nextRunAt);
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect(
  "scopes post-dispatch group removal to the automation's queued run and leaves unrelated work",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const alpha = testBot({ id: BotId.make("bot-alpha"), name: "Alpha" });
      const groupId = BotGroupId.make("group-race-scoped");
      const roomId = BotGroupRoomId.make("room-race-scoped");
      yield* insertGroupFixture(sql, {
        groupId,
        rooms: [{ id: roomId, name: "Race" }],
        members: [alpha],
      });
      const state = { removeOnRecord: false };
      const recordedRuns: Array<BotStore.BotRunRecordInput> = [];
      const queuedCancels: Array<{ readonly runId: string; readonly threadId: string }> = [];
      const interrupts: Array<{ readonly runId: string | undefined }> = [];
      const layer = ScheduledTaskService.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            ManagedPolicy.layerTest(),
            Layer.mock(ThreadLaunchService.ThreadLaunchService)({
              launch: () =>
                Effect.succeed({
                  threadId: ThreadId.make("thread:race-scoped"),
                  resumed: false,
                } as never),
              isNonGitProject: () => Effect.succeed(false),
            }),
            Layer.mock(ThreadManagementService.ThreadManagementService)({
              getThreadShell: () => Effect.succeed(null),
              getProjectThreadRecords: () =>
                Effect.succeed({
                  runs: [
                    {
                      id: "run:owned-queued",
                      userMessageId: recordedRuns[0]?.sourceMessageId,
                      ordinal: 1,
                      status: "queued",
                    },
                    {
                      id: "run:unrelated-active",
                      userMessageId: "message:unrelated",
                      ordinal: 3,
                      status: "running",
                    },
                  ],
                } as never),
              dispatch: (command) =>
                Effect.sync(() => {
                  if (command.type === "queued-run.cancel") {
                    queuedCancels.push({
                      runId: command.runId,
                      threadId: command.threadId,
                    });
                  }
                  return {} as never;
                }),
              interruptThread: (input) =>
                Effect.sync(() => {
                  interrupts.push({ runId: input.runId });
                  return {} as never;
                }),
            }),
            Layer.mock(BotStore.BotStore)({
              find: (botId) => Effect.succeed(botId === alpha.id ? alpha : null),
              contextSnapshot: () => Effect.succeed(testSnapshot(alpha)),
              findThreadAssociation: () => Effect.succeed(null),
              recordThreadAssociation: () => Effect.void,
              removeThreadAssociation: () => Effect.void,
              recordRun: (input) =>
                Effect.gen(function* () {
                  recordedRuns.push(input);
                  if (state.removeOnRecord) {
                    yield* sql`
                      DELETE FROM bot_group_members
                      WHERE group_id = ${groupId} AND bot_id = ${input.botId}
                    `.pipe(Effect.orDie);
                  }
                  return { id: "run:owned-queued" } as never;
                }),
              finishRun: () => Effect.void,
              subscribe: () => Stream.empty,
            }),
            Layer.mock(SecretRequests.SecretRequests)({}),
            Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
              namedProjectsRoot: "/projects",
              isScratchProject: () => Effect.succeed(false),
            }),
            NodeCrypto.layer,
            Layer.succeed(Scheduler.Scheduler, { register: () => Effect.void }),
            BotGroupStore.layer.pipe(Layer.provide(NodeCrypto.layer)),
          ),
        ),
      );
      yield* Effect.gen(function* () {
        const service = yield* ScheduledTaskService.ScheduledTaskService;
        yield* TestClock.setTime(Date.parse("2026-11-01T07:00:00.000Z"));
        const taskId = ScheduledTaskId.make("task:group-race-scoped");
        yield* service.upsert({
          id: taskId,
          title: "Scoped race check",
          prompt: "Check status",
          enabled: true,
          schedule: { type: "interval", everyMs: 60_000 },
          botId: alpha.id,
          groupId,
          roomId,
        });
        const ready = yield* Deferred.make<void>();
        const disabled = yield* Deferred.make<void>();
        yield* service.subscribeList({ capabilities: ["cron", "rrule", "precheck"] }).pipe(
          Stream.runForEach(({ tasks }) => {
            const current = tasks.find((task) => task.id === taskId);
            if (current === undefined) return Effect.void;
            if (current.enabled) return Deferred.succeed(ready, undefined).pipe(Effect.asVoid);
            return Deferred.succeed(disabled, undefined).pipe(Effect.asVoid);
          }),
          Effect.forkChild,
        );
        yield* Deferred.await(ready);
        state.removeOnRecord = true;
        yield* service.runNow({ id: taskId });
        yield* Deferred.await(disabled);
        assert.lengthOf(recordedRuns, 1);
        assert.deepEqual(queuedCancels, [
          { runId: "run:owned-queued", threadId: "thread:race-scoped" },
        ]);
        assert.lengthOf(interrupts, 0);
        const task = (yield* service.list({
          capabilities: ["cron", "rrule", "precheck"],
        })).tasks.find((candidate) => candidate.id === taskId);
        assert.isFalse(task?.enabled);
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("room, group, and bot cleanup remove or unlink tasks and notify subscribers", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const alpha = testBot({ id: BotId.make("bot-alpha"), name: "Alpha" });
    const beta = testBot({ id: BotId.make("bot-beta"), name: "Beta" });
    const groupId = BotGroupId.make("group-cleanup");
    const roomOne = BotGroupRoomId.make("room-cleanup-one");
    const roomTwo = BotGroupRoomId.make("room-cleanup-two");
    yield* insertGroupFixture(sql, {
      groupId,
      rooms: [
        { id: roomOne, name: "One" },
        { id: roomTwo, name: "Two" },
      ],
      members: [alpha, beta],
    });
    const layer = ScheduledTaskService.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          ManagedPolicy.layerTest(),
          Layer.mock(ThreadLaunchService.ThreadLaunchService)({}),
          Layer.mock(ThreadManagementService.ThreadManagementService)({}),
          Layer.mock(BotStore.BotStore)({
            find: (botId) =>
              Effect.succeed(botId === alpha.id ? alpha : botId === beta.id ? beta : null),
            subscribe: () => Stream.empty,
          }),
          Layer.mock(SecretRequests.SecretRequests)({}),
          Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
            namedProjectsRoot: "/projects",
            isScratchProject: () => Effect.succeed(false),
          }),
          NodeCrypto.layer,
          Layer.succeed(Scheduler.Scheduler, { register: () => Effect.void }),
        ),
      ),
    );
    yield* Effect.gen(function* () {
      const service = yield* ScheduledTaskService.ScheduledTaskService;
      const base = {
        prompt: "Check status",
        enabled: true,
        schedule: { type: "interval" as const, everyMs: 60_000 },
      };
      const t1 = ScheduledTaskId.make("task:cleanup-room-one");
      const t2 = ScheduledTaskId.make("task:cleanup-room-two");
      const t3 = ScheduledTaskId.make("task:cleanup-group");
      const t4 = ScheduledTaskId.make("task:cleanup-bot");
      const t5 = ScheduledTaskId.make("task:cleanup-plain");
      yield* service.upsert({
        ...base,
        id: t1,
        title: "Room one",
        botId: alpha.id,
        groupId,
        roomId: roomOne,
      });
      yield* service.upsert({
        ...base,
        id: t2,
        title: "Room two",
        botId: beta.id,
        groupId,
        roomId: roomTwo,
      });
      yield* service.upsert({ ...base, id: t3, title: "Group", botId: alpha.id, groupId });
      yield* service.upsert({ ...base, id: t4, title: "Bot", botId: beta.id });
      yield* service.upsert({
        ...base,
        id: t5,
        title: "Plain",
        projectId: ProjectId.make("project:test"),
        workspaceStrategy: { type: "root" },
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
        runtimeMode: "full-access",
        interactionMode: "default",
      });

      const ready = yield* Deferred.make<void>();
      const roomDeleted = yield* Deferred.make<void>();
      const botCleared = yield* Deferred.make<void>();
      const groupDeleted = yield* Deferred.make<void>();
      yield* service.subscribeList({ capabilities: ["cron", "rrule", "precheck"] }).pipe(
        Stream.runForEach(({ tasks }) =>
          Effect.gen(function* () {
            const ids = new Set(tasks.map((task) => task.id));
            const botTask = tasks.find((task) => task.id === t4);
            if (tasks.length === 5) yield* Deferred.succeed(ready, undefined);
            if (!ids.has(t1) && ids.has(t2) && ids.has(t3)) {
              yield* Deferred.succeed(roomDeleted, undefined);
            }
            if (!ids.has(t2) && ids.has(t3) && botTask?.botId === null) {
              yield* Deferred.succeed(botCleared, undefined);
            }
            if (!ids.has(t3) && ids.has(t4) && ids.has(t5)) {
              yield* Deferred.succeed(groupDeleted, undefined);
            }
          }),
        ),
        Effect.forkChild,
      );
      yield* Deferred.await(ready);
      yield* service.deleteRoomTasks({ roomId: roomOne });
      yield* Deferred.await(roomDeleted);
      yield* service.clearBotTasks({ botId: beta.id });
      yield* Deferred.await(botCleared);
      yield* service.deleteGroupTasks({ groupId });
      yield* Deferred.await(groupDeleted);

      const remaining = yield* service.list({ capabilities: ["cron", "rrule", "precheck"] });
      assert.deepEqual(remaining.tasks.map((task) => task.id).sort(), [t4, t5].sort());
      assert.isNull(remaining.tasks.find((task) => task.id === t4)?.botId);
      assert.equal(remaining.tasks.find((task) => task.id === t5)?.botId, null);
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);
