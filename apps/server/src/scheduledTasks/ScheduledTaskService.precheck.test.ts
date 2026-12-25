import type { Bot, BotId } from "@t3tools/contracts";
import {
  BotId as BotIdSchema,
  ProjectId as ProjectIdSchema,
  ScheduledTaskUpsertInput,
} from "@t3tools/contracts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { ChildProcessSpawner } from "effect/process";

import * as BotStore from "../bots/BotStore.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as SecretRequests from "../secrets/SecretRequests.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ScheduledTaskService from "./ScheduledTaskService.ts";

const decodeUpsertInput = Schema.decodeUnknownEffect(ScheduledTaskUpsertInput);
const projectId = ProjectIdSchema.make("project-precheck");
const botId = BotIdSchema.make("bot-precheck");

const baseInput = {
  title: "Precheck task",
  prompt: "Summarize the test results.",
  enabled: true,
  projectId,
  workspaceStrategy: { type: "root" },
  modelSelection: { instanceId: "codex", model: "gpt-5.4" },
  runtimeMode: "full-access",
  interactionMode: "default",
} as const;

function output(overrides: Partial<ProcessRunner.ProcessRunOutput> = {}) {
  return {
    stdout: "",
    stderr: "",
    code: ChildProcessSpawner.ExitCode(0),
    timedOut: false,
    stdoutTruncated: false,
    stderrTruncated: false,
    stdoutInvalidUtf8: false,
    stderrInvalidUtf8: false,
    ...overrides,
  } satisfies ProcessRunner.ProcessRunOutput;
}

interface CapturedLaunch {
  readonly text: string;
}

function makeFixture(input?: {
  readonly bot?: Bot | null;
  readonly run?: (
    call: ProcessRunner.ProcessRunInput,
  ) => Effect.Effect<ProcessRunner.ProcessRunOutput, ProcessRunner.ProcessRunError>;
}) {
  const launches: Array<CapturedLaunch> = [];
  const botRuns: Array<BotStore.BotRunRecordInput> = [];
  const runnerCalls: Array<ProcessRunner.ProcessRunInput> = [];
  const schedulerSources: Array<string> = [];
  let captureDueWork: Effect.Effect<void> | null = null;
  const managedPolicy = ManagedPolicy.layerTest();
  const runner = ProcessRunner.ProcessRunner.of({
    run: (call) => {
      runnerCalls.push(call);
      return (input?.run ?? (() => Effect.succeed(output())))(call);
    },
  });
  const projects = Layer.mock(ProjectService.ProjectService)({
    getById: (id) =>
      id === projectId
        ? Effect.succeedSome({
            id: projectId,
            workspaceRoot: "/work/project",
            defaultModelSelection: null,
            deletedAt: null,
          } as never)
        : Effect.succeedNone,
  });
  const botStore = Layer.mock(BotStore.BotStore)(
    input?.bot == null
      ? { subscribe: () => Stream.empty }
      : {
          subscribe: () => Stream.empty,
          find: (id: BotId) => Effect.succeed(id === input.bot?.id ? input.bot : null),
          recordRun: (record: BotStore.BotRunRecordInput) =>
            Effect.sync(() => {
              botRuns.push(record);
              return { id: "bot-run-1" } as never;
            }),
        },
  );
  const scheduler = {
    register: <E, R>(name: string, work: Effect.Effect<void, E, R>) =>
      Effect.gen(function* () {
        schedulerSources.push(name);
        if (name === "scheduled-tasks") {
          const context = yield* Effect.context<R>();
          captureDueWork = work.pipe(Effect.provideContext(context), Effect.ignore, Effect.asVoid);
        }
      }),
  };
  const layer = ScheduledTaskService.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        NodeCrypto.layer,
        Layer.succeed(Scheduler.Scheduler, Scheduler.Scheduler.of(scheduler as never)),
        Layer.succeed(ProcessRunner.ProcessRunner, runner),
        projects,
        botStore,
        managedPolicy,
        Layer.mock(ThreadLaunchService.ThreadLaunchService)({
          launch: (launched) =>
            Effect.sync(() => {
              launches.push({ text: launched.initialMessage?.text ?? "" });
              return {
                threadId: "thread-precheck",
                resumed: false,
                projection: { runs: [{ id: "run-1", ordinal: 1, status: "queued" }] },
              } as never;
            }),
        }),
        Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
          namedProjectsRoot: "/projects",
          isScratchProject: () => Effect.succeed(false),
        }),
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getThreadShell: () => Effect.succeed(null),
        }),
        Layer.mock(SecretRequests.SecretRequests)({}),
      ),
    ),
  );
  return {
    launches,
    botRuns,
    runnerCalls,
    schedulerSources,
    dueWork: () => captureDueWork,
    buildService: () =>
      Layer.build(layer).pipe(
        Effect.flatMap((ctx) => Effect.provide(ScheduledTaskService.ScheduledTaskService, ctx)),
      ),
    layer,
  };
}

it.effect("runs exit-0 precheck in the project root and frames stdout into the prompt", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse("2026-11-02T12:00:00.000Z"));
    const fixture = makeFixture({
      run: () => Effect.succeed(output({ stdout: "all checks passed\n" })),
    });
    const service = yield* fixture.buildService();
    const created = yield* service.upsert(
      yield* decodeUpsertInput({
        ...baseInput,
        schedule: { type: "interval", everyMs: 60_000 },
        precheck: { command: "npm test", timeoutMs: 2_000, maxOutputBytes: 512 },
      }),
    );
    assert.equal(created.task.precheck?.command, "npm test");
    assert.equal(created.task.precheck?.timeoutMs, 2_000);
    assert.equal(created.task.precheck?.maxOutputBytes, 512);

    const ran = yield* service.runNow({ id: created.task.id });
    assert.equal(fixture.runnerCalls.length, 1);
    const call = fixture.runnerCalls[0]!;
    assert.equal(call.cwd, "/work/project");
    assert.equal(call.maxOutputBytes, 512);
    assert.isDefined(call.timeout);
    assert.equal(Duration.toMillis(Duration.fromInputUnsafe(call.timeout!)), 2_000);
    assert.equal(fixture.launches.length, 1);
    const prompt = fixture.launches[0]!.text;
    assert.include(
      prompt,
      "---BEGIN PRECHECK STDOUT---\nall checks passed\n---END PRECHECK STDOUT---",
    );
    assert.include(prompt, "Summarize the test results.");
    assert.equal(ran.task.lastRunStatus, "succeeded");
    assert.equal(ran.task.lastPrecheck?.status, "succeeded");
    assert.equal(ran.task.lastPrecheck?.exitCode, 0);
    assert.equal(ran.task.lastPrecheck?.output, "all checks passed\n");
    assert.equal(ran.task.lastPrecheck?.outputTruncated, false);
  }).pipe(Effect.scoped, Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect(
  "skips a run without launching a provider when precheck exits nonzero and records it",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-11-02T12:00:00.000Z"));
      const bot = {
        id: botId,
        homeProjectId: projectId,
        modelSelection: baseInput.modelSelection,
        runtimeMode: baseInput.runtimeMode,
        interactionMode: baseInput.interactionMode,
        workspaceStrategy: baseInput.workspaceStrategy,
      } as Bot;
      const fixture = makeFixture({
        bot,
        run: () =>
          Effect.succeed(
            output({ code: ChildProcessSpawner.ExitCode(2), stdout: "failing check\n" }),
          ),
      });
      const service = yield* fixture.buildService();
      const created = yield* service.upsert(
        yield* decodeUpsertInput({
          ...baseInput,
          botId,
          schedule: { type: "interval", everyMs: 60_000 },
          precheck: { command: "npm test" },
        }),
      );
      const ran = yield* service.runNow({
        id: created.task.id,
        capabilities: ["precheck"],
      });
      assert.equal(fixture.launches.length, 0);
      assert.equal(ran.threadId, null);
      assert.equal(ran.task.lastRunStatus, "skipped");
      assert.equal(ran.task.lastRunError, "Precheck command exited with code 2.");
      assert.equal(ran.task.lastPrecheck?.status, "skipped");
      assert.equal(ran.task.lastPrecheck?.exitCode, 2);
      assert.equal(ran.task.lastPrecheck?.output, "failing check\n");
      assert.equal(ran.task.runCount, 1);
      assert.equal(ran.task.nextRunAt, "2026-11-02T12:01:00.000Z");
      assert.equal(fixture.botRuns.length, 1);
      assert.equal(fixture.botRuns[0]?.status, "skipped");
      assert.equal(fixture.botRuns[0]?.error, "Precheck command exited with code 2.");
      assert.equal(fixture.botRuns[0]?.sourceTaskId, created.task.id);
    }).pipe(Effect.scoped, Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("records failures for precheck timeout and spawn errors without launching", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse("2026-11-02T12:00:00.000Z"));
    let mode: "timeout" | "spawn" = "timeout";
    const fixture = makeFixture({
      run: () =>
        mode === "timeout"
          ? Effect.succeed(output({ timedOut: true, code: null }))
          : Effect.fail(
              new ProcessRunner.ProcessSpawnError({
                command: "/bin/sh",
                argumentCount: 2,
                cwd: "/work/project",
                resolvedCommand: "/bin/sh",
                resolvedArgumentCount: 2,
                shell: false,
                cause: new Error("ENOENT"),
              }),
            ),
    });
    const service = yield* fixture.buildService();
    const created = yield* service.upsert(
      yield* decodeUpsertInput({
        ...baseInput,
        schedule: { type: "interval", everyMs: 60_000 },
        precheck: { command: "npm test", timeoutMs: 250 },
      }),
    );
    const timedOut = yield* service.runNow({ id: created.task.id });
    assert.equal(fixture.launches.length, 0);
    assert.equal(timedOut.task.lastRunStatus, "failed");
    assert.equal(timedOut.task.lastPrecheck?.status, "failed");
    assert.equal(timedOut.task.lastPrecheck?.exitCode, null);
    assert.equal(timedOut.task.lastRunError, "Precheck command timed out after 250ms.");

    mode = "spawn";
    const spawnFailed = yield* service.runNow({ id: created.task.id });
    assert.equal(fixture.launches.length, 0);
    assert.equal(spawnFailed.task.lastRunStatus, "failed");
    assert.equal(spawnFailed.task.lastPrecheck?.status, "failed");
    assert.include(spawnFailed.task.lastRunError ?? "", "Precheck command failed to run");
  }).pipe(Effect.scoped, Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("passes truncation bounds and records truncated precheck output", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse("2026-11-02T12:00:00.000Z"));
    const truncated = `start\n${"...[precheck output truncated]..."}\n`;
    const fixture = makeFixture({
      run: () => Effect.succeed(output({ stdout: truncated, stdoutTruncated: true })),
    });
    const service = yield* fixture.buildService();
    const created = yield* service.upsert(
      yield* decodeUpsertInput({
        ...baseInput,
        schedule: { type: "interval", everyMs: 60_000 },
        precheck: { command: "npm test", timeoutMs: 1_000, maxOutputBytes: 512 },
      }),
    );
    const ran = yield* service.runNow({ id: created.task.id });
    assert.equal(fixture.runnerCalls[0]?.maxOutputBytes, 512);
    assert.equal(ran.task.lastPrecheck?.outputTruncated, true);
    assert.equal(ran.task.lastPrecheck?.output, truncated);
    assert.include(fixture.launches[0]!.text, "[precheck output truncated]");
  }).pipe(Effect.scoped, Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("clears precheck via upsert null and keeps old tasks decodable", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse("2026-11-02T12:00:00.000Z"));
    const fixture = makeFixture();
    const service = yield* fixture.buildService();
    const created = yield* service.upsert(
      yield* decodeUpsertInput({
        ...baseInput,
        schedule: { type: "interval", everyMs: 60_000 },
        precheck: { command: "npm test" },
      }),
    );
    assert.equal(created.task.precheck?.timeoutMs, 10_000);
    assert.equal(created.task.precheck?.maxOutputBytes, 16_384);
    const edited = yield* service.upsert(
      yield* decodeUpsertInput({
        ...baseInput,
        id: created.task.id,
        schedule: { type: "interval", everyMs: 60_000 },
        precheck: null,
      }),
    );
    assert.isUndefined(edited.task.precheck);
  }).pipe(Effect.scoped, Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect(
  "filters new schedules and skipped status for legacy list clients and replays old rows",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-11-02T12:00:00.000Z"));
      const fixture = makeFixture({
        run: (call) =>
          Effect.succeed(
            output({
              code: ChildProcessSpawner.ExitCode(call.args.includes("fail") ? 1 : 0),
              stdout: "precheck output\n",
            }),
          ),
      });
      const service = yield* fixture.buildService();
      const sql = yield* SqlClient.SqlClient;
      const legacy = yield* service.upsert(
        yield* decodeUpsertInput({
          ...baseInput,
          title: "Legacy",
          schedule: { type: "interval", everyMs: 60_000 },
          precheck: { command: "fail" },
        }),
      );
      yield* service.runNow({ id: legacy.task.id });
      const cron = yield* service.upsert(
        yield* decodeUpsertInput({
          ...baseInput,
          title: "Cron",
          schedule: { type: "cron", expression: "0 9 * * 1-5", timeZone: "UTC" },
        }),
      );
      const rrule = yield* service.upsert(
        yield* decodeUpsertInput({
          ...baseInput,
          title: "Rrule",
          schedule: { type: "rrule", expression: "FREQ=DAILY;BYHOUR=9", timeZone: "UTC" },
        }),
      );
      assert.equal(cron.task.schedule.type, "cron");
      assert.equal(cron.task.nextRunAt, "2026-11-03T09:00:00.000Z");
      assert.equal(rrule.task.schedule.type, "rrule");
      assert.equal(rrule.task.nextRunAt, "2026-11-03T09:00:00.000Z");

      // A row persisted before precheck existed still decodes and lists.
      const now = "2026-11-01T00:00:00.000Z";
      yield* sql`
      INSERT INTO scheduled_tasks (
        task_id, title, prompt, enabled, schedule_json, project_id, thread_id,
        workspace_strategy_json, model_selection_json, runtime_mode, interaction_mode,
        created_by, creation_source, created_at, updated_at, next_run_at, last_run_at,
        last_run_status, last_run_error, run_count
      )
      VALUES (
        'old-row', 'Old row', 'Prompt', 1,
        '{"type":"fixed_time","timeOfDay":"09:00","weekdays":[1,2,3,4,5]}',
        ${projectId}, NULL, '{"type":"root"}', '{"instanceId":"codex","model":"gpt-5"}',
        'full-access', 'default', 'user', 'web', ${now}, ${now}, NULL, NULL, 'never', NULL, 0
      )
    `;

      const internal = yield* service.list();
      assert.lengthOf(internal.tasks, 4);
      const oldRow = internal.tasks.find((task) => String(task.id) === "old-row");
      assert.equal(oldRow?.schedule.type, "fixed_time");
      assert.isUndefined(oldRow?.precheck);
      assert.isUndefined(oldRow?.lastPrecheck);

      const legacyList = yield* service.list({});
      assert.deepEqual(
        legacyList.tasks.map((task) => String(task.id)).sort(),
        [legacy.task.id, "old-row"].sort(),
      );
      for (const task of legacyList.tasks) {
        assert.notEqual(task.schedule.type, "cron");
        assert.notEqual(task.schedule.type, "rrule");
        assert.notEqual(task.lastRunStatus, "skipped");
      }
      const adapted = legacyList.tasks.find((task) => task.id === legacy.task.id);
      assert.equal(adapted?.lastRunStatus, "failed");
      assert.equal(adapted?.lastRunError, "Precheck command exited with code 1.");

      const cronOnly = yield* service.list({ capabilities: ["cron"] });
      assert.include(
        cronOnly.tasks.map((task) => String(task.id)),
        cron.task.id,
      );
      assert.notInclude(
        cronOnly.tasks.map((task) => String(task.id)),
        rrule.task.id,
      );
      assert.equal(
        cronOnly.tasks.find((task) => task.id === legacy.task.id)?.lastRunStatus,
        "failed",
      );

      const full = yield* service.list({ capabilities: ["cron", "rrule", "precheck"] });
      assert.lengthOf(full.tasks, 4);
      assert.equal(full.tasks.find((task) => task.id === legacy.task.id)?.lastRunStatus, "skipped");

      const streamed = yield* service.subscribeList({}).pipe(
        Stream.take(1),
        Stream.runCollect,
        Effect.map((chunk) => [...chunk]),
      );
      assert.lengthOf(streamed[0]!.tasks, 2);
      assert.isFalse(streamed[0]!.tasks.some((task) => task.schedule.type === "cron"));

      const legacyEnabled = yield* service.setEnabled({ id: legacy.task.id, enabled: false });
      assert.equal(legacyEnabled.task.lastRunStatus, "failed");
      const currentEnabled = yield* service.setEnabled({
        id: legacy.task.id,
        enabled: true,
        capabilities: ["precheck"],
      });
      assert.equal(currentEnabled.task.lastRunStatus, "skipped");
    }).pipe(Effect.scoped, Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("skips a missed cron slot and catches up a cron run inside the grace window", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse("2026-07-01T08:00:00.000Z"));
    const fixture = makeFixture();
    const service = yield* fixture.buildService();
    const missed = yield* service.upsert(
      yield* decodeUpsertInput({
        ...baseInput,
        title: "Missed cron",
        schedule: { type: "cron", expression: "0 9 * * *", timeZone: "UTC" },
      }),
    );
    assert.equal(missed.task.nextRunAt, "2026-07-01T09:00:00.000Z");

    yield* TestClock.setTime(Date.parse("2026-07-01T09:30:00.000Z"));
    yield* TestClock.adjust("6 seconds");
    yield* fixture.dueWork()!;
    const afterMissed = (yield* service.list()).tasks.find((task) => task.id === missed.task.id);
    assert.equal(fixture.launches.length, 0);
    assert.equal(afterMissed?.nextRunAt, "2026-07-02T09:00:00.000Z");
    assert.include(afterMissed?.lastRunError ?? "", "Missed a scheduled run");

    yield* TestClock.setTime(Date.parse("2026-07-02T09:55:00.000Z"));
    const caughtUp = yield* service.upsert(
      yield* decodeUpsertInput({
        ...baseInput,
        title: "Caught-up cron",
        schedule: { type: "cron", expression: "0 10 * * *", timeZone: "UTC" },
      }),
    );
    yield* TestClock.setTime(Date.parse("2026-07-02T10:05:00.000Z"));
    yield* TestClock.adjust("6 seconds");
    yield* fixture.dueWork()!;
    const afterCatchUp = (yield* service.list()).tasks.find((task) => task.id === caughtUp.task.id);
    assert.equal(fixture.launches.length, 1);
    assert.equal(afterCatchUp?.lastRunStatus, "succeeded");
    assert.equal(afterCatchUp?.nextRunAt, "2026-07-03T10:00:00.000Z");
  }).pipe(Effect.scoped, Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("enforces restricted precheck access against the effective stored task", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse("2026-11-02T12:00:00.000Z"));
    const fixture = makeFixture();
    const service = yield* fixture.buildService();
    const created = yield* service.upsert(
      yield* decodeUpsertInput({
        ...baseInput,
        schedule: { type: "interval", everyMs: 60_000 },
        precheck: { command: "npm test" },
      }),
    );
    const denied = yield* service
      .upsert(
        yield* decodeUpsertInput({
          ...baseInput,
          id: created.task.id,
          title: "Restricted edit",
          schedule: { type: "interval", everyMs: 60_000 },
        }),
        { precheckAccess: "restricted" },
      )
      .pipe(Effect.flip);
    assert.equal(denied.message, ScheduledTaskService.SCHEDULED_TASK_PRECHECK_ACCESS_MESSAGE);
    const unchanged = (yield* service.list()).tasks.find((task) => task.id === created.task.id);
    assert.equal(unchanged?.title, "Precheck task");
    assert.equal(unchanged?.precheck?.command, "npm test");

    const cleared = yield* service.upsert(
      yield* decodeUpsertInput({
        ...baseInput,
        id: created.task.id,
        title: "Restricted clear",
        schedule: { type: "interval", everyMs: 60_000 },
        precheck: null,
      }),
      { precheckAccess: "restricted" },
    );
    assert.isUndefined(cleared.task.precheck);

    const explicitDenied = yield* service
      .upsert(
        yield* decodeUpsertInput({
          ...baseInput,
          title: "Restricted create",
          schedule: { type: "interval", everyMs: 60_000 },
          precheck: { command: "npm test" },
        }),
        { precheckAccess: "restricted" },
      )
      .pipe(Effect.flip);
    assert.equal(
      explicitDenied.message,
      ScheduledTaskService.SCHEDULED_TASK_PRECHECK_ACCESS_MESSAGE,
    );
  }).pipe(Effect.scoped, Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect(
  "persists per-task missedRunGraceMinutes for cron/RRULE with time zones, preserves on legacy edit, and clears explicitly",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-03-08T05:00:00.000Z"));
      const fixture = makeFixture();
      const service = yield* fixture.buildService();

      // Spring-forward in America/New_York: 02:30 shifts forward to 03:30 EDT = 07:30Z.
      const created = yield* service.upsert(
        yield* decodeUpsertInput({
          ...baseInput,
          title: "DST cron with grace",
          schedule: { type: "cron", expression: "30 2 * * *", timeZone: "America/New_York" },
          missedRunGraceMinutes: 30,
          capabilities: ["cron", "rrule", "precheck"],
        }),
      );
      assert.equal(created.task.missedRunGraceMinutes, 30);
      assert.equal(created.task.nextRunAt, "2026-03-08T07:30:00.000Z");

      // Old client re-saves omitting missedRunGraceMinutes: stored value and nextRunAt are preserved.
      const legacySaved = yield* service.upsert(
        yield* decodeUpsertInput({
          ...baseInput,
          id: created.task.id,
          title: "DST cron renamed",
          schedule: { type: "cron", expression: "30 2 * * *", timeZone: "America/New_York" },
          capabilities: ["cron", "rrule", "precheck"],
        }),
      );
      assert.equal(legacySaved.task.missedRunGraceMinutes, 30);
      assert.equal(legacySaved.task.nextRunAt, "2026-03-08T07:30:00.000Z");

      // 25 minutes late is past the 10-minute default, but within the 30-minute per-task grace -> runs once.
      yield* TestClock.setTime(Date.parse("2026-03-08T07:55:00.000Z"));
      yield* TestClock.adjust("6 seconds");
      yield* fixture.dueWork()!;
      assert.equal(fixture.launches.length, 1);
      const afterCatchUp = (yield* service.list()).tasks.find(
        (task) => task.id === created.task.id,
      );
      assert.equal(afterCatchUp?.lastRunStatus, "succeeded");
      assert.equal(afterCatchUp?.nextRunAt, "2026-03-09T06:30:00.000Z");

      // Explicit null clears missedRunGraceMinutes back to default 10 minutes without shifting nextRunAt.
      const cleared = yield* service.upsert(
        yield* decodeUpsertInput({
          ...baseInput,
          id: created.task.id,
          title: "DST cron default grace",
          schedule: { type: "cron", expression: "30 2 * * *", timeZone: "America/New_York" },
          missedRunGraceMinutes: null,
          capabilities: ["cron", "rrule", "precheck"],
        }),
      );
      assert.isUndefined(cleared.task.missedRunGraceMinutes);
      assert.equal(cleared.task.nextRunAt, "2026-03-09T06:30:00.000Z");

      // Now 25 minutes late is past the restored 10-minute default -> skipped and rescheduled.
      yield* TestClock.setTime(Date.parse("2026-03-09T06:55:00.000Z"));
      yield* TestClock.adjust("6 seconds");
      yield* fixture.dueWork()!;
      assert.equal(fixture.launches.length, 1);
      const afterMissed = (yield* service.list()).tasks.find((task) => task.id === created.task.id);
      assert.equal(afterMissed?.nextRunAt, "2026-03-10T06:30:00.000Z");
      assert.include(afterMissed?.lastRunError ?? "", "Missed a scheduled run");

      // Shorter per-task grace on RRULE skips earlier than the 10-minute default.
      yield* TestClock.setTime(Date.parse("2026-07-01T08:00:00.000Z"));
      const tightRrule = yield* service.upsert(
        yield* decodeUpsertInput({
          ...baseInput,
          title: "Tight RRULE",
          schedule: { type: "rrule", expression: "FREQ=DAILY;BYHOUR=9", timeZone: "UTC" },
          missedRunGraceMinutes: 2,
          capabilities: ["cron", "rrule", "precheck"],
        }),
      );
      yield* TestClock.setTime(Date.parse("2026-07-01T09:05:00.000Z"));
      yield* TestClock.adjust("6 seconds");
      yield* fixture.dueWork()!;
      assert.equal(fixture.launches.length, 1);
      const afterTightMiss = (yield* service.list()).tasks.find(
        (task) => task.id === tightRrule.task.id,
      );
      assert.equal(afterTightMiss?.nextRunAt, "2026-07-02T09:00:00.000Z");

      // Rejects non-null missedRunGraceMinutes on non-calendar schedules.
      const invalidSchedule = yield* service
        .upsert(
          yield* decodeUpsertInput({
            ...baseInput,
            title: "Interval with grace",
            schedule: { type: "interval", everyMs: 60_000 },
            missedRunGraceMinutes: 15,
          }),
        )
        .pipe(Effect.flip);
      assert.include(invalidSchedule.message, "Missed-run grace");

      // Switching a calendar task to interval from an older client clears stored grace cleanly.
      const switched = yield* service.upsert(
        yield* decodeUpsertInput({
          ...baseInput,
          id: tightRrule.task.id,
          title: "Now interval",
          schedule: { type: "interval", everyMs: 60_000 },
        }),
      );
      assert.isUndefined(switched.task.missedRunGraceMinutes);
    }).pipe(Effect.scoped, Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect(
  "keeps precheck by default on manual runNow, skips it only when skipPrecheck is true, and keeps precheck on automatic runs",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-07-01T08:59:00.000Z"));
      const fixture = makeFixture({
        run: () =>
          Effect.succeed(output({ code: ChildProcessSpawner.ExitCode(3), stdout: "not ready" })),
      });
      const service = yield* fixture.buildService();
      const created = yield* service.upsert(
        yield* decodeUpsertInput({
          ...baseInput,
          title: "Guarded task",
          schedule: { type: "cron", expression: "0 9 * * *", timeZone: "UTC" },
          precheck: { command: "test -f ready" },
          capabilities: ["cron", "rrule", "precheck"],
        }),
      );

      // Default manual runNow runs precheck and skips on non-zero exit.
      const defaultRun = yield* service.runNow({
        id: created.task.id,
        capabilities: ["cron", "rrule", "precheck"],
      });
      assert.isNull(defaultRun.threadId);
      assert.equal(defaultRun.task.lastRunStatus, "skipped");
      assert.equal(defaultRun.task.lastPrecheck?.status, "skipped");
      assert.equal(fixture.runnerCalls.length, 1);
      assert.equal(fixture.launches.length, 0);

      // Explicit skipPrecheck: true bypasses precheck for this manual run only and preserves lastPrecheck.
      const skippedPrecheckRun = yield* service.runNow({
        id: created.task.id,
        skipPrecheck: true,
        capabilities: ["cron", "rrule", "precheck"],
      });
      assert.equal(skippedPrecheckRun.threadId, "thread-precheck");
      assert.equal(skippedPrecheckRun.task.lastRunStatus, "succeeded");
      assert.isNull(skippedPrecheckRun.task.lastRunError);
      assert.equal(skippedPrecheckRun.task.lastPrecheck?.status, "skipped");
      assert.equal(fixture.runnerCalls.length, 1);
      assert.equal(fixture.launches.length, 1);
      assert.equal(fixture.launches[0]?.text, "Summarize the test results.");

      // Subsequent default manual runNow still runs precheck.
      const nextDefaultRun = yield* service.runNow({
        id: created.task.id,
        capabilities: ["cron", "rrule", "precheck"],
      });
      assert.isNull(nextDefaultRun.threadId);
      assert.equal(nextDefaultRun.task.lastRunStatus, "skipped");
      assert.equal(fixture.runnerCalls.length, 2);
      assert.equal(fixture.launches.length, 1);

      // Automatic scheduled trigger still runs precheck.
      yield* TestClock.setTime(Date.parse("2026-07-01T09:00:00.000Z"));
      yield* TestClock.adjust("6 seconds");
      yield* fixture.dueWork()!;
      assert.equal(fixture.runnerCalls.length, 3);
      assert.equal(fixture.launches.length, 1);
      const afterScheduled = (yield* service.list({
        capabilities: ["cron", "rrule", "precheck"],
      })).tasks.find((task) => task.id === created.task.id);
      assert.equal(afterScheduled?.lastRunStatus, "skipped");
    }).pipe(Effect.scoped, Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("refuses restricted callers that retain or set a shell gateScript", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse("2026-07-01T08:00:00.000Z"));
    const fixture = makeFixture();
    const service = yield* fixture.buildService();
    const created = yield* service.upsert(
      yield* decodeUpsertInput({
        ...baseInput,
        title: "Gated task",
        schedule: { type: "interval", everyMs: 60_000 },
        gateScript: "test -f ready",
      }),
    );
    assert.equal(created.task.gateScript, "test -f ready");

    // Restricted caller attempting to reschedule while implicitly retaining gateScript is refused.
    const err = yield* service
      .upsert(
        yield* decodeUpsertInput({
          ...baseInput,
          id: created.task.id,
          title: "Gated task updated",
          schedule: { type: "interval", everyMs: 120_000 },
        }),
        { precheckAccess: "restricted" },
      )
      .pipe(Effect.flip);
    assert.include(err.message, "full-access");
  }).pipe(Effect.scoped, Effect.provide(SqlitePersistence.layerMemory)),
);
