import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  BotError,
  BotId,
  CommandId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type BotUpsertInput,
} from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as BotService from "./BotService.ts";
import * as BotStore from "./BotStore.ts";

const platform = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);
const projectId = ProjectId.make("project-recovery");
const botId = BotId.make("bot-recovery");

const botInput: BotUpsertInput = {
  id: botId,
  name: "Recovery Bot",
  purpose: "Check restart recovery",
  homeProjectId: projectId,
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
  runtimeMode: "approval-required",
  interactionMode: "default",
  workspaceStrategy: { type: "root" },
};

const makeLayer = (options?: {
  readonly seed?: (store: BotStore.BotStore["Service"]) => Effect.Effect<void, BotError>;
  readonly getThreadRecords?: (threadId: ThreadId) => Effect.Effect<unknown, never>;
  readonly waitForThread?: (input: {
    readonly threadId: ThreadId;
    readonly runId?: RunId;
  }) => Effect.Effect<unknown, never>;
}) => {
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
    getThreadRecords: (threadId) =>
      (options?.getThreadRecords === undefined
        ? Effect.die("unexpected getThreadRecords")
        : options.getThreadRecords(threadId)) as never,
    waitForThread: (input) =>
      (options?.waitForThread === undefined ? Effect.never : options.waitForThread(input)) as never,
  });
  const scheduled = Layer.mock(ScheduledTaskService.ScheduledTaskService)({});
  const baseStore = BotStore.layer.pipe(
    Layer.provideMerge(SqlitePersistence.layerMemory),
    Layer.provideMerge(
      ServerConfig.layerTest(process.cwd(), { prefix: "t3-bots-recovery-" }).pipe(
        Layer.provideMerge(platform),
      ),
    ),
  );
  const store =
    options?.seed === undefined
      ? baseStore
      : Layer.effect(
          BotStore.BotStore,
          Effect.gen(function* () {
            const real = yield* BotStore.BotStore;
            yield* options.seed!(real).pipe(Effect.orDie);
            return real;
          }),
        ).pipe(Layer.provideMerge(baseStore));
  return BotService.layer.pipe(
    Layer.provideMerge(store),
    Layer.provide(
      Layer.mergeAll(
        projects,
        managedFolders,
        launch,
        management,
        scheduled,
        Layer.mock(Scheduler.Scheduler)({ register: () => Effect.void }),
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
};

it.effect(
  "keeps a recoverable orchestration run active and tracks its outcome after restart",
  () => {
    const threadId = ThreadId.make("thread:recovered");
    const messageId = MessageId.make("message:recovered");
    const orchestrationRunId = RunId.make("run:recovered");
    return Effect.gen(function* () {
      const gate = yield* Deferred.make<{
        threadId: ThreadId;
        run: {
          id: RunId;
          userMessageId: MessageId;
          status: string;
        };
        timedOut: boolean;
      }>();
      const layer = makeLayer({
        seed: (store) =>
          Effect.gen(function* () {
            yield* store.upsert({ ...botInput, id: botId });
            yield* store.recordRun({
              botId,
              sourceKind: "manual",
              sourceMessageId: messageId,
              commandId: CommandId.make("command:recovered"),
              threadId,
              modelSelection: botInput.modelSelection,
              status: "running",
              startedAt: "2026-11-01T00:00:00.000Z",
            });
          }),
        getThreadRecords: () =>
          Effect.succeed({
            thread: { id: threadId, projectId, deletedAt: null },
            runs: [
              {
                id: orchestrationRunId,
                userMessageId: messageId,
                status: "queued",
                ordinal: 1,
                completedAt: null,
              },
            ],
          } as never),
        waitForThread: () => Deferred.await(gate) as never,
      });
      yield* Effect.gen(function* () {
        const store = yield* BotStore.BotStore;
        const finished = yield* Deferred.make<void>();
        const subscriber = yield* store.subscribeRuns({ botId }).pipe(
          Stream.runForEach(({ runs }) =>
            runs.some((run) => run.status === "succeeded")
              ? Deferred.succeed(finished, undefined).pipe(Effect.asVoid)
              : Effect.void,
          ),
          Effect.forkChild({ startImmediately: true }),
        );
        const initial = (yield* store.listRuns({ botId })).runs;
        assert.lengthOf(initial, 1);
        assert.equal(initial[0]?.status, "running");
        assert.isNull(initial[0]?.error ?? null);

        yield* Deferred.succeed(gate, {
          threadId,
          run: { id: orchestrationRunId, userMessageId: messageId, status: "completed" },
          timedOut: false,
        });
        yield* Deferred.await(finished);
        yield* Fiber.interrupt(subscriber);
        const reconciled = (yield* store.listRuns({ botId })).runs;
        assert.equal(reconciled[0]?.status, "succeeded");
        assert.isNotNull(reconciled[0]?.finishedAt);
      }).pipe(Effect.provide(layer));
    });
  },
);

it.effect(
  "marks only missing, interruptible-free, and terminal runs failed or cancelled on restart",
  () => {
    const missingThreadId = ThreadId.make("thread:missing");
    const missingMessageId = MessageId.make("message:missing");
    const cancelledThreadId = ThreadId.make("thread:cancelled");
    const cancelledMessageId = MessageId.make("message:cancelled");
    const layer = makeLayer({
      seed: (store) =>
        Effect.gen(function* () {
          yield* store.upsert({ ...botInput, id: botId });
          yield* store.recordRun({
            botId,
            sourceKind: "manual",
            sourceMessageId: missingMessageId,
            commandId: CommandId.make("command:missing"),
            threadId: missingThreadId,
            modelSelection: botInput.modelSelection,
            status: "queued",
            startedAt: "2026-11-01T00:00:00.000Z",
          });
          yield* store.recordRun({
            botId,
            sourceKind: "manual",
            sourceMessageId: cancelledMessageId,
            commandId: CommandId.make("command:cancelled"),
            threadId: cancelledThreadId,
            modelSelection: botInput.modelSelection,
            status: "running",
            startedAt: "2026-11-01T00:01:00.000Z",
          });
          yield* store.recordRun({
            botId,
            sourceKind: "automation",
            automationKind: "look_around",
            commandId: CommandId.make("command:automation"),
            modelSelection: botInput.modelSelection,
            status: "running",
            startedAt: "2026-11-01T00:02:00.000Z",
          });
        }),
      getThreadRecords: (threadId) =>
        threadId === missingThreadId
          ? Effect.fail({
              _tag: "OrchestratorProjectionError",
              threadId,
              cause: { _tag: "ProjectionStoreThreadNotFoundError", threadId },
            } as never)
          : Effect.succeed({
              thread: { id: cancelledThreadId, projectId, deletedAt: null },
              runs: [
                {
                  id: RunId.make("run:cancelled"),
                  userMessageId: cancelledMessageId,
                  status: "cancelled",
                  ordinal: 1,
                  completedAt: null,
                },
              ],
            } as never),
      waitForThread: () => Effect.die("unexpected waitForThread for terminal or missing runs"),
    });
    return Effect.gen(function* () {
      const store = yield* BotStore.BotStore;
      const runs = (yield* store.listRuns({ botId })).runs;
      const missing = runs.find((run) => run.sourceMessageId === missingMessageId);
      assert.equal(missing?.status, "failed");
      assert.equal(missing?.error, "Run was interrupted by a server restart.");
      assert.isNotNull(missing?.finishedAt);
      const cancelled = runs.find((run) => run.sourceMessageId === cancelledMessageId);
      assert.equal(cancelled?.status, "cancelled");
      assert.isNotNull(cancelled?.finishedAt);
      const automation = runs.find((run) => run.sourceKind === "automation");
      assert.equal(automation?.status, "failed");
      assert.equal(automation?.error, "Run was interrupted by a server restart.");
    }).pipe(Effect.provide(layer));
  },
);

it.effect("recovers a bot run whose message steered an existing orchestration run", () => {
  const threadId = ThreadId.make("thread:steered-recovery");
  const steeredMessageId = MessageId.make("message:steered");
  const originalMessageId = MessageId.make("message:original");
  const orchestrationRunId = RunId.make("run:steered");
  const layer = makeLayer({
    seed: (store) =>
      Effect.gen(function* () {
        yield* store.upsert({ ...botInput, id: botId });
        yield* store.recordRun({
          botId,
          sourceKind: "manual",
          sourceMessageId: steeredMessageId,
          commandId: CommandId.make("command:steered"),
          threadId,
          modelSelection: botInput.modelSelection,
          status: "running",
          startedAt: "2026-11-01T00:00:00.000Z",
        });
      }),
    getThreadRecords: () =>
      Effect.succeed({
        thread: { id: threadId, projectId, deletedAt: null },
        runs: [
          {
            id: orchestrationRunId,
            userMessageId: originalMessageId,
            status: "completed",
            ordinal: 1,
            completedAt: null,
          },
        ],
        messages: [
          {
            id: steeredMessageId,
            runId: orchestrationRunId,
            role: "user",
          },
        ],
      } as never),
    waitForThread: () => Effect.die("unexpected waitForThread for a terminal steered run"),
  });
  return Effect.gen(function* () {
    const store = yield* BotStore.BotStore;
    const runs = (yield* store.listRuns({ botId })).runs;
    assert.lengthOf(runs, 1);
    assert.equal(runs[0]?.status, "succeeded");
    assert.isNull(runs[0]?.error ?? null);
  }).pipe(Effect.provide(layer));
});
