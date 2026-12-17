import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  BotId,
  CommandId,
  ProjectId,
  ProviderInstanceId,
  type BotUpsertInput,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as BotService from "./BotService.ts";
import * as BotStore from "./BotStore.ts";

const platform = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);
const projectId = ProjectId.make("project-sweep");
const botId = BotId.make("bot-sweep-test");

const botInput: BotUpsertInput = {
  id: botId,
  name: "Sweeper",
  purpose: "Keep an eye on work",
  homeProjectId: projectId,
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
  runtimeMode: "full-access",
  interactionMode: "default",
  workspaceStrategy: { type: "root" },
};

const localAt = (input: {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute?: number;
}) =>
  DateTime.makeZonedUnsafe(
    {
      year: input.year,
      month: input.month,
      day: input.day,
      hour: input.hour,
      minute: input.minute ?? 0,
      second: 0,
      millisecond: 0,
    },
    { timeZone: DateTime.zoneMakeLocal(), adjustForTimeZone: true },
  );

const isoUtc = (value: DateTime.DateTime) => DateTime.formatIso(DateTime.toUtc(value));

function makeLayer(input?: {
  readonly settings?: Parameters<typeof ServerSettings.layerTest>[0];
  readonly gateList?: {
    readonly started: Deferred.Deferred<void>;
    readonly release: Deferred.Deferred<void>;
  };
}) {
  const schedulerSources: Array<string> = [];
  let registeredWork: Effect.Effect<void> | null = null;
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
  const managedFolders = Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
    namedProjectsRoot: "",
    isScratchProject: () => Effect.succeed(false),
  });
  const launch = Layer.mock(ThreadLaunchService.ThreadLaunchService)({
    isNonGitProject: () => Effect.succeed(false),
  });
  const management = Layer.mock(ThreadManagementService.ThreadManagementService)({
    streamDomainEvents: Stream.empty,
    listProjectThreads: () => Effect.succeed([] as never),
  });
  const scheduled = Layer.mock(ScheduledTaskService.ScheduledTaskService)({});
  const baseStore = BotStore.layer.pipe(
    Layer.provideMerge(SqlitePersistence.layerMemory),
    Layer.provideMerge(
      ServerConfig.layerTest(process.cwd(), { prefix: "t3-bots-sweep-" }).pipe(
        Layer.provideMerge(platform),
      ),
    ),
  );
  let firstList = true;
  const store = input?.gateList
    ? Layer.effect(
        BotStore.BotStore,
        Effect.gen(function* () {
          const real = yield* BotStore.BotStore;
          return BotStore.BotStore.of({
            ...real,
            list: () => {
              if (!firstList) return real.list();
              firstList = false;
              return Deferred.succeed(input.gateList!.started, undefined).pipe(
                Effect.andThen(Deferred.await(input.gateList!.release)),
                Effect.andThen(real.list()),
              );
            },
          });
        }),
      ).pipe(Layer.provideMerge(baseStore))
    : baseStore;
  const scheduler = {
    register: <E, R>(name: string, work: Effect.Effect<void, E, R>) =>
      Effect.gen(function* () {
        schedulerSources.push(name);
        if (name === "bot-automations") {
          const context = yield* Effect.context<R>();
          registeredWork = work.pipe(Effect.provideContext(context), Effect.ignore, Effect.asVoid);
        }
      }),
  };
  const layer = BotService.layer.pipe(
    Layer.provideMerge(store),
    Layer.provideMerge(ServerSettings.layerTest(input?.settings ?? {})),
    Layer.provide(
      Layer.mergeAll(
        projects,
        managedFolders,
        launch,
        management,
        scheduled,
        Layer.succeed(Scheduler.Scheduler, Scheduler.Scheduler.of(scheduler as never)),
        Layer.mock(TextGeneration.TextGeneration)({
          generateSmalltalk: (input) =>
            Effect.succeed({
              explanation: "Updated memory from upkeep",
              modelSelection: input.modelSelection,
            }),
        }),
      ),
    ),
  );
  return {
    layer,
    schedulerSources,
    registeredWork: () => registeredWork,
  };
}

it.effect("sweeps due look-around and upkeep once per slot and avoids duplicate suggestions", () =>
  Effect.gen(function* () {
    const fixture = makeLayer();
    return yield* Effect.gen(function* () {
      const now = localAt({ year: 2026, month: 11, day: 2, hour: 8, minute: 5 }); // Monday
      yield* TestClockSet(now);
      const service = yield* BotService.BotService;
      yield* service.upsert(botInput);
      const item = yield* service.upsertItem({
        botId,
        title: "Waiting on review",
        body: "Needs a decision",
        status: "waiting",
        waitingReason: "Blocked on approval",
      });

      const first = yield* service.runDueBotAutomations();
      assert.isTrue(first.botsEnabled);
      assert.isTrue(fixture.schedulerSources.includes("bot-automations"));
      const lookAround = first.outcomes.find((outcome) => outcome.kind === "look_around");
      assert.equal(lookAround?.status, "succeeded");
      assert.equal(lookAround?.trigger, "scheduled");
      assert.lengthOf(lookAround?.suggestionIds ?? [], 1);
      const upkeep = first.outcomes.find((outcome) => outcome.kind === "memory_upkeep");
      assert.equal(upkeep?.status, "skipped");
      assert.equal(upkeep?.reason, "no_new_conversations");
      const suggestions = yield* service.listSuggestions({ botId });
      assert.lengthOf(suggestions.suggestions, 1);
      const firstSuggestionId = suggestions.suggestions[0]!.id;
      assert.include(suggestions.suggestions[0]!.summary, "Blocked on approval");
      assert.equal(suggestions.suggestions[0]!.evidence[0]?.itemId, item.item.id);

      // The same slot does not run again before the next attempt time passes.
      const duplicateSlot = yield* service.runDueBotAutomations();
      assert.deepEqual(duplicateSlot.outcomes, []);
      assert.lengthOf((yield* service.listSuggestions({ botId })).suggestions, 1);

      // The 12:00 slot updates the existing new suggestion instead of duplicating it.
      yield* TestClockSet(localAt({ year: 2026, month: 11, day: 2, hour: 12, minute: 5 }));
      const nextSlot = yield* service.runDueBotAutomations();
      assert.deepEqual(
        nextSlot.outcomes.map((outcome) => [outcome.kind, outcome.status]),
        [["look_around", "succeeded"]],
      );
      const suggestionsAfter = yield* service.listSuggestions({ botId });
      assert.lengthOf(suggestionsAfter.suggestions, 1);
      assert.equal(suggestionsAfter.suggestions[0]!.id, firstSuggestionId);
    }).pipe(Effect.provide(fixture.layer));
  }),
);

it.effect("runs at most one catch-up for missed look-around slots", () =>
  Effect.gen(function* () {
    const fixture = makeLayer();
    return yield* Effect.gen(function* () {
      const now = localAt({ year: 2026, month: 11, day: 3, hour: 13, minute: 5 }); // Tuesday
      yield* TestClockSet(now);
      const service = yield* BotService.BotService;
      const store = yield* BotStore.BotStore;
      yield* service.upsert(botInput);
      yield* service.setLookAround({ botId });
      yield* service.setUpkeep({ botId, enabled: false });
      yield* store.recordAutomationRun({
        botId,
        kind: "look_around",
        status: "succeeded",
        at: isoUtc(localAt({ year: 2026, month: 11, day: 2, hour: 8 })),
      });

      const first = yield* service.runDueBotAutomations();
      const lookAroundOutcomes = first.outcomes.filter((outcome) => outcome.kind === "look_around");
      assert.lengthOf(lookAroundOutcomes, 1);
      assert.equal(lookAroundOutcomes[0]?.trigger, "catch_up");
      assert.equal(lookAroundOutcomes[0]?.status, "succeeded");
      assert.isDefined(lookAroundOutcomes[0]?.runId);

      const runsAfterFirst = yield* store.listRuns({ botId });
      assert.lengthOf(
        runsAfterFirst.runs.filter((run) => run.automationKind === "look_around"),
        1,
      );

      const second = yield* service.runDueBotAutomations();
      assert.deepEqual(second.outcomes, []);
      const runsAfterSecond = yield* store.listRuns({ botId });
      assert.lengthOf(
        runsAfterSecond.runs.filter((run) => run.automationKind === "look_around"),
        1,
      );
    }).pipe(Effect.provide(fixture.layer));
  }),
);

it.effect("honors per-bot disabled, busy, and tool policy skips", () =>
  Effect.gen(function* () {
    const now = localAt({ year: 2026, month: 11, day: 2, hour: 8, minute: 5 });

    yield* Effect.gen(function* () {
      yield* TestClockSet(now);
      const fixture = makeLayer();
      return yield* Effect.gen(function* () {
        const service = yield* BotService.BotService;
        yield* service.upsert(botInput);
        yield* service.setLookAround({ botId, enabled: false });
        yield* service.setUpkeep({ botId, enabled: false });
        const disabled = yield* service.runDueBotAutomations();
        assert.deepEqual(disabled.outcomes, []);
        const store = yield* BotStore.BotStore;
        assert.lengthOf((yield* store.listRuns({ botId })).runs, 0);
        assert.lengthOf((yield* service.listSuggestions({ botId })).suggestions, 0);
        assert.deepEqual((yield* service.runDueBotAutomations()).outcomes, []);
      }).pipe(Effect.provide(fixture.layer));
    });

    yield* Effect.gen(function* () {
      const fixture = makeLayer();
      return yield* Effect.gen(function* () {
        const service = yield* BotService.BotService;
        const store = yield* BotStore.BotStore;
        yield* TestClockSet(now);
        yield* service.upsert(botInput);
        yield* store.recordRun({
          botId,
          sourceKind: "manual",
          commandId: CommandId.make("busy-run"),
          modelSelection: botInput.modelSelection,
          status: "running",
          startedAt: isoUtc(now),
        });
        const busy = yield* service.runDueBotAutomations();
        assert.deepEqual(
          busy.outcomes.map((outcome) => [outcome.kind, outcome.status, outcome.reason]),
          [
            ["look_around", "skipped", "busy"],
            ["memory_upkeep", "skipped", "busy"],
          ],
        );
        assert.lengthOf((yield* service.listSuggestions({ botId })).suggestions, 0);
      }).pipe(Effect.provide(fixture.layer));
    });

    yield* Effect.gen(function* () {
      const fixture = makeLayer();
      return yield* Effect.gen(function* () {
        const service = yield* BotService.BotService;
        yield* TestClockSet(now);
        yield* service.upsert(botInput);
        yield* service.setToolPolicy({ botId, policy: { mode: "inherit", readOnly: true } });
        const blocked = yield* service.runDueBotAutomations();
        assert.deepEqual(
          blocked.outcomes.map((outcome) => [outcome.kind, outcome.status, outcome.reason]),
          [
            ["look_around", "skipped", "tool_policy"],
            ["memory_upkeep", "skipped", "tool_policy"],
          ],
        );
        assert.lengthOf((yield* service.listSuggestions({ botId })).suggestions, 0);
      }).pipe(Effect.provide(fixture.layer));
    });
  }),
);

it.effect("does nothing when bots are disabled in settings", () =>
  Effect.gen(function* () {
    const fixture = makeLayer({ settings: { botsEnabled: false } });
    return yield* Effect.gen(function* () {
      yield* TestClockSet(localAt({ year: 2026, month: 11, day: 2, hour: 8, minute: 5 }));
      const service = yield* BotService.BotService;
      yield* service.upsert(botInput);
      yield* service.upsertItem({
        botId,
        title: "Waiting",
        body: "Blocked",
        status: "waiting",
        waitingReason: "Decision",
      });
      const result = yield* service.runDueBotAutomations();
      assert.deepEqual(result, { botsEnabled: false, outcomes: [] });
      assert.lengthOf((yield* service.listSuggestions({ botId })).suggestions, 0);
      const lookAround = yield* service.getLookAround({ botId });
      assert.isUndefined(lookAround.status.lastAttemptAt);
      assert.isUndefined(lookAround.status.lastRunAt);
    }).pipe(Effect.provide(fixture.layer));
  }),
);

it.effect("does not overlap concurrent sweeps", () =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    const fixture = makeLayer({ gateList: { started, release } });
    return yield* Effect.gen(function* () {
      yield* TestClockSet(localAt({ year: 2026, month: 11, day: 2, hour: 8, minute: 5 }));
      const service = yield* BotService.BotService;
      yield* service.upsert(botInput);
      yield* service.upsertItem({
        botId,
        title: "Waiting",
        body: "Blocked",
        status: "waiting",
        waitingReason: "Decision",
      });

      const firstFiber = yield* service.runDueBotAutomations().pipe(Effect.forkChild);
      yield* Deferred.await(started);
      const second = yield* service.runDueBotAutomations();
      assert.deepEqual(second, { botsEnabled: true, outcomes: [] });
      yield* Deferred.succeed(release, undefined);
      const first = yield* Fiber.await(firstFiber);
      assert.equal(first._tag, "Success");
      if (first._tag === "Success") {
        assert.isAbove(first.value.outcomes.length, 0);
      }
    }).pipe(Effect.provide(fixture.layer));
  }),
);

const TestClockSet = (value: DateTime.DateTime) => TestClock.setTime(DateTime.toEpochMillis(value));
