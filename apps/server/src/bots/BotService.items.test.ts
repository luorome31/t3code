import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  BotId,
  BotItemId,
  CommandId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  isBotError,
  type BotUpsertInput,
  type OrchestrationV2ServerCommand,
  type ProviderInteractionMode,
  type RuntimeMode,
} from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as BotService from "./BotService.ts";
import * as BotStore from "./BotStore.ts";

const platform = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);
const projectA = ProjectId.make("project-a");
const projectB = ProjectId.make("project-b");
const botAlpha = BotId.make("bot-alpha");
const botBeta = BotId.make("bot-beta");
const botOtherProject = BotId.make("bot-other");

const makeBotInput = (id: BotId, name: string, homeProjectId: ProjectId): BotUpsertInput => ({
  id,
  name,
  purpose: `${name} helper`,
  homeProjectId,
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
  runtimeMode: "full-access",
  interactionMode: "default",
  workspaceStrategy: { type: "root" },
});

interface CapturedLaunch {
  readonly commandId: CommandId;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly threadId: ThreadId;
  readonly initialText: string;
  readonly senderThreadId: ThreadId | undefined;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
  readonly createdBy: string | undefined;
  readonly creationSource: string | undefined;
}

interface CapturedSend {
  readonly commandId: CommandId;
  readonly threadId: ThreadId;
  readonly text: string;
}

interface ShellRecord {
  readonly id: ThreadId;
  readonly projectId: ProjectId;
  readonly deletedAt: string | null;
  readonly archivedAt: string | null;
  readonly modelSelection: BotUpsertInput["modelSelection"];
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
}

const makeShell = (id: ThreadId, projectId = projectA): ShellRecord => ({
  id,
  projectId,
  deletedAt: null,
  archivedAt: null,
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
  runtimeMode: "full-access",
  interactionMode: "default",
});

const makeDepsLayer = (input: {
  readonly launches: Array<CapturedLaunch>;
  readonly sends: Array<CapturedSend>;
  readonly dispatches: Array<OrchestrationV2ServerCommand>;
  readonly shells: Map<ThreadId, ShellRecord>;
  readonly projections: Map<ThreadId, unknown>;
  readonly domainEvents?: Stream.Stream<unknown>;
  readonly waitForThread?: (waited: {
    readonly threadId: ThreadId;
    readonly runId?: RunId;
  }) => Effect.Effect<unknown>;
  readonly getThreadRecords?: (threadId: ThreadId) => Effect.Effect<unknown>;
  readonly nextLaunchThreadId?: () => ThreadId;
  readonly launchRuns?: (
    threadId: ThreadId,
    launchCount: number,
  ) => ReadonlyArray<{ readonly id: RunId; readonly ordinal: number; readonly status: string }>;
}) => {
  let launchCounter = 0;
  let sendCounter = 0;
  const projects = Layer.mock(ProjectService.ProjectService)({
    getById: (id) =>
      id === projectA || id === projectB
        ? Effect.succeedSome({
            id,
            workspaceRoot: `/work/${id}`,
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
    launch: (launched) =>
      Effect.sync(() => {
        launchCounter += 1;
        const threadId =
          input.nextLaunchThreadId?.() ?? ThreadId.make(`thread:launched-${launchCounter}`);
        if (!input.shells.has(threadId)) {
          input.shells.set(threadId, makeShell(threadId, launched.projectId));
        }
        input.launches.push({
          commandId: launched.commandId,
          projectId: launched.projectId,
          title: launched.title,
          threadId,
          initialText: launched.initialMessage?.text ?? "",
          senderThreadId: launched.initialMessage?.senderThreadId,
          runtimeMode: launched.runtimeMode,
          interactionMode: launched.interactionMode,
          createdBy: launched.createdBy,
          creationSource: launched.creationSource,
        });
        return {
          threadId,
          resumed: false,
          projection: {
            runs: input.launchRuns?.(threadId, launchCounter) ?? [
              { id: RunId.make(`run:launch-${launchCounter}`), ordinal: 1, status: "running" },
            ],
          },
        } as never;
      }),
  });
  const management = Layer.mock(ThreadManagementService.ThreadManagementService)({
    streamDomainEvents: (input.domainEvents ?? Stream.empty) as never,
    getThreadShell: (threadId) => Effect.sync(() => (input.shells.get(threadId) ?? null) as never),
    sendToThread: (sent) =>
      Effect.sync(() => {
        sendCounter += 1;
        input.sends.push({
          commandId: sent.commandId,
          threadId: sent.threadId,
          text: sent.text,
        });
        return {
          run: { id: RunId.make(`run:send-${sendCounter}`), status: "running" },
          delivery: "started",
        } as never;
      }),
    getThreadProjection: (threadId) =>
      Effect.sync(() => (input.projections.get(threadId) ?? null) as never),
    getThreadRecords: (threadId) =>
      (input.getThreadRecords?.(threadId) ?? Effect.die("unexpected getThreadRecords")) as never,
    waitForThread: (waited) => (input.waitForThread?.(waited) ?? Effect.never) as never,
    dispatch: (command) =>
      Effect.sync(() => {
        input.dispatches.push(command);
        return {} as never;
      }),
  });
  return Layer.mergeAll(
    projects,
    managedFolders,
    launch,
    management,
    Layer.mock(ScheduledTaskService.ScheduledTaskService)({ clearBotTasks: () => Effect.void }),
    Layer.mock(Scheduler.Scheduler)({ register: () => Effect.void }),
    Layer.mock(TextGeneration.TextGeneration)({}),
    Layer.mock(ServerSettings.ServerSettingsService)({
      getSettings: Effect.succeed({ botsEnabled: true } as never),
    }),
    platform,
  );
};

const makeTestLayer = (input: Parameters<typeof makeDepsLayer>[0]) => {
  const store = BotStore.layer.pipe(
    Layer.provideMerge(SqlitePersistence.layerMemory),
    Layer.provideMerge(
      ServerConfig.layerTest(process.cwd(), { prefix: "t3-bots-items-" }).pipe(
        Layer.provideMerge(platform),
      ),
    ),
  );
  return BotService.layer.pipe(Layer.provideMerge(store), Layer.provide(makeDepsLayer(input)));
};

it.effect(
  "does not let an unassociated manual item answer an unrelated pending request on sourceThreadId",
  () => {
    const launches: Array<CapturedLaunch> = [];
    const sends: Array<CapturedSend> = [];
    const dispatches: Array<OrchestrationV2ServerCommand> = [];
    const userThreadId = ThreadId.make("thread:human-source");
    const unrelatedRequestId = RuntimeRequestId.make("req-unrelated");
    const shells = new Map<ThreadId, ShellRecord>([[userThreadId, makeShell(userThreadId)]]);
    const projections = new Map<ThreadId, unknown>([
      [
        userThreadId,
        {
          runtimeRequests: [
            {
              id: unrelatedRequestId,
              nodeId: "node-1",
              providerTurnId: null,
              nativeRequestRef: null,
              kind: "command",
              status: "pending",
              responseCapability: {
                type: "live",
                providerSessionId: "session-1",
                supportsFeedback: true,
              },
              createdAt: { epochMillis: 0 },
            },
          ],
          turnItems: [
            {
              type: "approval_request",
              requestKind: "command",
              requestId: unrelatedRequestId,
              prompt: "Run rm -rf dist?",
              options: [
                { decision: "accept", label: "Allow" },
                { decision: "decline", label: "Deny" },
              ],
            },
          ],
        },
      ],
    ]);

    return Effect.gen(function* () {
      const service = yield* BotService.BotService;
      yield* service.upsert(makeBotInput(botAlpha, "Alpha", projectA));
      // Manual item linked to user's thread, without any explicit runtimeRequestId.
      const manual = yield* service.upsertItem({
        botId: botAlpha,
        title: "Need copy review",
        status: "needs_you",
        waitingReason: "Can I update the README?",
        sourceThreadId: userThreadId,
      });
      assert.isUndefined(manual.item.runtimeRequestId);

      const replied = yield* service.replyItem({
        itemId: manual.item.id,
        text: "Yes",
        clientRequestId: "reply-manual-yes",
      });
      assert.isUndefined(replied.resolvedRuntimeRequestId);
      assert.lengthOf(dispatches, 0);
      assert.isDefined(replied.send);
      assert.include(launches[0]?.initialText ?? "", "Need copy review");
      assert.include(launches[0]?.initialText ?? "", "Yes");
    }).pipe(Effect.provide(makeTestLayer({ launches, sends, dispatches, shells, projections })));
  },
);

it.effect(
  "auto-syncs provider approval and user-input requests into needs_you with native options, supports structured replies, and marks stale on restart",
  () =>
    Effect.gen(function* () {
      const launches: Array<CapturedLaunch> = [];
      const sends: Array<CapturedSend> = [];
      const dispatches: Array<OrchestrationV2ServerCommand> = [];
      const eventQueue = yield* Queue.unbounded<unknown>();
      const sourceThreadId = ThreadId.make("thread:mention-origin");
      const workerThreadId = ThreadId.make("thread:alpha-worker");
      const approvalReqId = RuntimeRequestId.make("req-approval-1");
      const shells = new Map<ThreadId, ShellRecord>([
        [sourceThreadId, makeShell(sourceThreadId)],
        [workerThreadId, makeShell(workerThreadId)],
      ]);
      const projections = new Map<ThreadId, unknown>();

      const layer = makeTestLayer({
        launches,
        sends,
        dispatches,
        shells,
        projections,
        domainEvents: Stream.fromQueue(eventQueue),
        nextLaunchThreadId: () => workerThreadId,
      });

      yield* Effect.gen(function* () {
        const service = yield* BotService.BotService;
        yield* service.upsert(makeBotInput(botAlpha, "Alpha", projectA));

        const mentioned = yield* service.mention({
          targetBotId: botAlpha,
          sourceThreadId,
          text: "Deploy staging and verify smoke tests",
          clientRequestId: "mention-approval-flow",
        });
        assert.equal(mentioned.threadId, workerThreadId);

        // Provider raises a live approval request on the bot's worker thread.
        projections.set(workerThreadId, {
          runtimeRequests: [
            {
              id: approvalReqId,
              nodeId: "node-1",
              providerTurnId: null,
              nativeRequestRef: null,
              kind: "command",
              status: "pending",
              responseCapability: {
                type: "live",
                providerSessionId: "session-1",
                supportsFeedback: true,
              },
              createdAt: { epochMillis: 1 },
            },
          ],
          turnItems: [
            {
              type: "approval_request",
              requestKind: "command",
              requestId: approvalReqId,
              prompt: "Run staging deploy script?",
              reason: "Needs approval to run deploy.sh",
              options: [
                { decision: "accept", label: "Allow once" },
                { decision: "acceptForSession", label: "Allow for session" },
                { decision: "decline", label: "Deny" },
              ],
            },
          ],
        });

        const synced = yield* Deferred.make<void>();
        const watcher = yield* service.subscribeItems({ botId: botAlpha }).pipe(
          Stream.filter((list) =>
            list.items.some(
              (item) =>
                item.id === mentioned.itemId &&
                item.status === "needs_you" &&
                item.runtimeRequestId === approvalReqId &&
                item.requestState === "pending",
            ),
          ),
          Stream.runForEach(() => Deferred.succeed(synced, undefined).pipe(Effect.asVoid)),
          Effect.forkChild({ startImmediately: true }),
        );
        yield* Queue.offer(eventQueue, {
          type: "runtime-request.updated",
          threadId: workerThreadId,
        });
        yield* Deferred.await(synced);
        yield* Fiber.interrupt(watcher);

        const item = yield* service.findItem(mentioned.itemId);
        assert.equal(item?.status, "needs_you");
        assert.equal(item?.workerThreadId, workerThreadId);
        assert.equal(item?.sourceThreadId, sourceThreadId);
        assert.equal(item?.runtimeRequestId, approvalReqId);
        assert.equal(item?.requestKind, "approval");
        assert.equal(item?.requestState, "pending");
        assert.equal(item?.approvalSupportsFeedback, true);
        assert.deepEqual(item?.approvalOptions, [
          { decision: "accept", label: "Allow once" },
          { decision: "acceptForSession", label: "Allow for session" },
          { decision: "decline", label: "Deny" },
        ]);
        assert.deepEqual(item?.suggestedReplies, ["Allow once", "Allow for session", "Deny"]);

        // Run status should also reflect needs_you.
        const runsWhileWaiting = (yield* service.listRuns({ botId: botAlpha })).runs;
        assert.equal(runsWhileWaiting[0]?.status, "needs_you");

        // Ambiguous text MUST NOT auto-approve or auto-decline.
        const ambiguous = yield* service
          .replyItem({ itemId: mentioned.itemId, text: "先看看测试结果" })
          .pipe(Effect.flip);
        assert.isTrue(isBotError(ambiguous));
        if (isBotError(ambiguous)) assert.equal(ambiguous.reason, "invalid_reply");
        assert.lengthOf(dispatches, 0);

        // Resume and status-only upsert MUST REFUSE to skip a live unanswered approval.
        const skippedByResume = yield* service
          .replyItem({ itemId: mentioned.itemId, resume: true })
          .pipe(Effect.flip);
        assert.isTrue(isBotError(skippedByResume));
        if (isBotError(skippedByResume)) assert.equal(skippedByResume.reason, "invalid_reply");

        const skippedByUpsert = yield* service
          .upsertItem({
            id: mentioned.itemId,
            botId: botAlpha,
            title: item!.title,
            status: "in_progress",
          })
          .pipe(Effect.flip);
        assert.isTrue(isBotError(skippedByUpsert));
        if (isBotError(skippedByUpsert)) assert.equal(skippedByUpsert.reason, "invalid_item");

        // Native structured decision answers the exact request.
        const answered = yield* service.replyItem({
          itemId: mentioned.itemId,
          decision: "acceptForSession",
          clientRequestId: "structured-approve-1",
        });
        assert.equal(answered.item.status, "in_progress");
        assert.equal(answered.resolvedRuntimeRequestId, approvalReqId);
        assert.equal(dispatches.length, 1);
        const cmd = dispatches[0];
        assert.equal(cmd?.type, "runtime-request.respond");
        if (cmd?.type === "runtime-request.respond") {
          assert.equal(cmd.threadId, workerThreadId);
          assert.equal(cmd.requestId, approvalReqId);
          assert.equal(cmd.decision, "acceptForSession");
        }

        // Now raise a second request and expire it (simulating restart stale).
        const staleReqId = RuntimeRequestId.make("req-stale-2");
        projections.set(workerThreadId, {
          runtimeRequests: [
            {
              id: staleReqId,
              nodeId: "node-2",
              providerTurnId: null,
              nativeRequestRef: null,
              kind: "command",
              status: "pending",
              responseCapability: { type: "live", providerSessionId: "session-1" },
              createdAt: { epochMillis: 2 },
            },
          ],
          turnItems: [
            {
              type: "approval_request",
              requestKind: "command",
              requestId: staleReqId,
              prompt: "Push tag?",
              options: [{ decision: "accept", label: "Allow" }],
            },
          ],
        });
        const staleSynced = yield* Deferred.make<void>();
        const staleWatcher = yield* service.subscribeItems({ botId: botAlpha }).pipe(
          Stream.filter((list) =>
            list.items.some(
              (entry) =>
                entry.id === mentioned.itemId &&
                entry.runtimeRequestId === staleReqId &&
                entry.requestState === "pending",
            ),
          ),
          Stream.runForEach(() => Deferred.succeed(staleSynced, undefined).pipe(Effect.asVoid)),
          Effect.forkChild({ startImmediately: true }),
        );
        yield* Queue.offer(eventQueue, {
          type: "runtime-request.updated",
          threadId: workerThreadId,
        });
        yield* Deferred.await(staleSynced);
        yield* Fiber.interrupt(staleWatcher);
        assert.equal((yield* service.findItem(mentioned.itemId))?.requestState, "pending");

        // Server restart marks runtime request expired & not_resumable.
        projections.set(workerThreadId, {
          runtimeRequests: [
            {
              id: staleReqId,
              nodeId: "node-2",
              providerTurnId: null,
              nativeRequestRef: null,
              kind: "command",
              status: "expired",
              responseCapability: { type: "not_resumable", reason: "Server restarted" },
              createdAt: { epochMillis: 2 },
            },
          ],
          turnItems: [],
        });
        yield* service.listItems({ botId: botAlpha });
        const staleItem = yield* service.findItem(mentioned.itemId);
        assert.equal(staleItem?.status, "needs_you");
        assert.equal(staleItem?.requestState, "stale");
        assert.deepEqual(staleItem?.suggestedReplies, []);
        assert.isUndefined(staleItem?.approvalOptions);

        // Structured decision against a stale request MUST be rejected.
        const staleApprove = yield* service
          .replyItem({ itemId: mentioned.itemId, decision: "accept" })
          .pipe(Effect.flip);
        assert.isTrue(isBotError(staleApprove));
        if (isBotError(staleApprove)) assert.equal(staleApprove.reason, "invalid_reply");

        // Explicit Resume against a stale item truly resumes execution in the worker thread!
        const resumed = yield* service.replyItem({
          itemId: mentioned.itemId,
          resume: true,
          text: "Re-run push step",
          clientRequestId: "resume-stale-1",
        });
        assert.equal(resumed.item.status, "in_progress");
        assert.equal(resumed.send?.threadId, workerThreadId);
        assert.equal(sends.length, 1);
        assert.equal(sends[0]?.threadId, workerThreadId);
        assert.include(sends[0]?.text ?? "", "Re-run push step");
        assert.include(sends[0]?.text ?? "", mentioned.itemId);
      }).pipe(Effect.provide(layer));
    }),
);

it.effect(
  "supports local same-project bot-to-bot handoff, queues when old run is active, recovers across restart, and preserves history and links",
  () =>
    Effect.gen(function* () {
      const launches: Array<CapturedLaunch> = [];
      const sends: Array<CapturedSend> = [];
      const dispatches: Array<OrchestrationV2ServerCommand> = [];
      const runFinishGate = yield* Deferred.make<unknown>();
      const betaRunFinishGate = yield* Deferred.make<unknown>();
      const sourceThreadId = ThreadId.make("thread:handoff-origin");
      const alphaWorkerThreadId = ThreadId.make("thread:alpha-handoff-worker");
      const betaWorkerThreadId = ThreadId.make("thread:beta-handoff-worker");
      let launchIndex = 0;
      const shells = new Map<ThreadId, ShellRecord>([
        [sourceThreadId, makeShell(sourceThreadId, projectA)],
      ]);
      const projections = new Map<ThreadId, unknown>();

      const layer = makeTestLayer({
        launches,
        sends,
        dispatches,
        shells,
        projections,
        nextLaunchThreadId: () => {
          launchIndex += 1;
          return launchIndex === 1 ? alphaWorkerThreadId : betaWorkerThreadId;
        },
        waitForThread: (waited) =>
          waited.threadId === alphaWorkerThreadId
            ? Deferred.await(runFinishGate)
            : waited.threadId === betaWorkerThreadId
              ? Deferred.await(betaRunFinishGate)
              : Effect.never,
      });

      yield* Effect.gen(function* () {
        const service = yield* BotService.BotService;
        yield* service.upsert(makeBotInput(botAlpha, "Alpha", projectA));
        yield* service.upsert(makeBotInput(botBeta, "Beta", projectA));
        yield* service.upsert(makeBotInput(botOtherProject, "Other", projectB));

        // Start an active run on Alpha via mention.
        const mentioned = yield* service.mention({
          targetBotId: botAlpha,
          sourceThreadId,
          text: "Investigate flaky test",
          clientRequestId: "mention-handoff-1",
        });

        // Cross-project handoff must fail with project_mismatch.
        const wrongProject = yield* service
          .handoffItem({
            itemId: mentioned.itemId,
            to: "bot",
            targetBotId: botOtherProject,
          })
          .pipe(Effect.flip);
        assert.isTrue(isBotError(wrongProject));
        if (isBotError(wrongProject)) assert.equal(wrongProject.reason, "project_mismatch");

        // Same-project handoff while Alpha's run is still active -> queued!
        const queued = yield* service.handoffItem({
          itemId: mentioned.itemId,
          to: "bot",
          targetBotId: botBeta,
          note: "Please verify fix on CI",
          clientRequestId: "handoff-alpha-to-beta",
        });
        assert.equal(queued.queued, true);
        assert.equal(queued.handoff.status, "queued");
        assert.equal(queued.handoff.fromBotId, botAlpha);
        assert.equal(queued.handoff.targetBotId, botBeta);
        assert.equal(queued.item.botId, botAlpha);
        assert.equal(queued.item.pendingHandoffTargetBotId, botBeta);
        assert.lengthOf(launches, 1); // Beta NOT woken yet!

        // Idempotent replay while still queued.
        const replay = yield* service.handoffItem({
          itemId: mentioned.itemId,
          to: "bot",
          targetBotId: botBeta,
          note: "Please verify fix on CI",
          clientRequestId: "handoff-alpha-to-beta",
        });
        assert.equal(replay.handoff.id, queued.handoff.id);
        assert.equal(replay.queued, true);
        assert.lengthOf(launches, 1);

        // Watch for Beta to take ownership when Alpha's run finishes.
        const delivered = yield* Deferred.make<void>();
        const watcher = yield* service.subscribeItems({ botId: botBeta }).pipe(
          Stream.filter((list) =>
            list.items.some(
              (item) =>
                item.id === mentioned.itemId &&
                item.botId === botBeta &&
                item.pendingHandoffId === undefined,
            ),
          ),
          Stream.runForEach(() => Deferred.succeed(delivered, undefined).pipe(Effect.asVoid)),
          Effect.forkChild({ startImmediately: true }),
        );

        // Complete Alpha's active run.
        yield* Deferred.succeed(runFinishGate, {
          timedOut: false,
          run: { id: RunId.make("run:launch-1"), status: "completed", completedAt: null },
        });
        yield* Deferred.await(delivered);
        yield* Fiber.interrupt(watcher);

        assert.lengthOf(launches, 2);
        assert.equal(launches[1]?.threadId, betaWorkerThreadId);
        assert.include(launches[1]?.initialText ?? "", "Please verify fix on CI");
        assert.include(launches[1]?.initialText ?? "", sourceThreadId);
        assert.include(launches[1]?.initialText ?? "", alphaWorkerThreadId);

        const betaList = yield* service.listItems({ botId: botBeta });
        assert.lengthOf(betaList.items, 1);
        assert.equal(betaList.items[0]?.id, mentioned.itemId);
        assert.equal(betaList.items[0]?.status, "in_progress");
        assert.equal(betaList.items[0]?.sourceThreadId, sourceThreadId);
        assert.equal(betaList.items[0]?.workerThreadId, betaWorkerThreadId);
        assert.equal(betaList.handoffs.length, 1);
        assert.equal(betaList.handoffs[0]?.status, "delivered");
        assert.equal(betaList.handoffs[0]?.targetThreadId, betaWorkerThreadId);

        // Once Beta's worker run completes, the handed-off item converges to done.
        const betaDone = yield* Deferred.make<void>();
        const betaDoneWatcher = yield* service.subscribeItems({ botId: botBeta }).pipe(
          Stream.filter((list) =>
            list.items.some((item) => item.id === mentioned.itemId && item.status === "done"),
          ),
          Stream.runForEach(() => Deferred.succeed(betaDone, undefined).pipe(Effect.asVoid)),
          Effect.forkChild({ startImmediately: true }),
        );
        yield* Deferred.succeed(betaRunFinishGate, {
          timedOut: false,
          run: { id: RunId.make("run:launch-2"), status: "completed", completedAt: null },
        });
        yield* Deferred.await(betaDone);
        yield* Fiber.interrupt(betaDoneWatcher);
        const betaCompleted = yield* service.findItem(mentioned.itemId);
        assert.equal(betaCompleted?.status, "done");
        assert.isDefined(betaCompleted?.closedAt);

        // Replay after delivery does NOT wake Beta a second time.
        const replayAfter = yield* service.handoffItem({
          itemId: mentioned.itemId,
          to: "bot",
          targetBotId: botBeta,
          note: "Please verify fix on CI",
          clientRequestId: "handoff-alpha-to-beta",
        });
        assert.equal(replayAfter.handoff.id, queued.handoff.id);
        assert.equal(replayAfter.handoff.status, "delivered");
        assert.lengthOf(launches, 2);
      }).pipe(Effect.provide(layer));

      // Restart recovery: a queued handoff whose old run completed before restart is delivered on boot.
      const storeLayer = BotStore.layer.pipe(
        Layer.provideMerge(SqlitePersistence.layerMemory),
        Layer.provideMerge(
          ServerConfig.layerTest(process.cwd(), { prefix: "t3-bots-handoff-restart-" }).pipe(
            Layer.provideMerge(platform),
          ),
        ),
      );
      const restartLaunches: Array<CapturedLaunch> = [];
      const restartSends: Array<CapturedSend> = [];
      const restartDispatches: Array<OrchestrationV2ServerCommand> = [];
      const restartSourceThreadId = ThreadId.make("thread:handoff-restart-source");
      const restartAlphaWorkerId = ThreadId.make("thread:handoff-restart-alpha");
      const restartBetaWorkerId = ThreadId.make("thread:handoff-restart-beta");
      let restartLaunchIndex = 0;
      const restartShells = new Map<ThreadId, ShellRecord>([
        [restartSourceThreadId, makeShell(restartSourceThreadId, projectA)],
      ]);
      const restartProjections = new Map<ThreadId, unknown>();

      const firstBootDeps = makeDepsLayer({
        launches: restartLaunches,
        sends: restartSends,
        dispatches: restartDispatches,
        shells: restartShells,
        projections: restartProjections,
        nextLaunchThreadId: () => {
          restartLaunchIndex += 1;
          return restartLaunchIndex === 1 ? restartAlphaWorkerId : restartBetaWorkerId;
        },
        waitForThread: () => Effect.never,
      });

      const secondBootDeps = makeDepsLayer({
        launches: restartLaunches,
        sends: restartSends,
        dispatches: restartDispatches,
        shells: restartShells,
        projections: restartProjections,
        nextLaunchThreadId: () => restartBetaWorkerId,
        getThreadRecords: (threadId) =>
          Effect.succeed({
            thread: { id: threadId, projectId: projectA },
            runs: [
              {
                id: RunId.make("run:launch-1"),
                ordinal: 1,
                status: "completed",
                userMessageId: "msg-1",
                completedAt: null,
              },
            ],
            messages: [],
          }),
        waitForThread: () => Effect.never,
      });

      yield* Effect.gen(function* () {
        const queuedItemId = yield* Effect.gen(function* () {
          const service = yield* BotService.BotService;
          yield* service.upsert(makeBotInput(botAlpha, "Alpha", projectA));
          yield* service.upsert(makeBotInput(botBeta, "Beta", projectA));
          const mentioned = yield* service.mention({
            targetBotId: botAlpha,
            sourceThreadId: restartSourceThreadId,
            text: "Finish release checklist",
            clientRequestId: "mention-restart-1",
          });
          const queued = yield* service.handoffItem({
            itemId: mentioned.itemId,
            to: "bot",
            targetBotId: botBeta,
            note: "Complete after restart",
            clientRequestId: "handoff-restart-1",
          });
          assert.equal(queued.queued, true);
          assert.lengthOf(restartLaunches, 1);
          return mentioned.itemId;
        }).pipe(Effect.provide(BotService.layer.pipe(Layer.provide(firstBootDeps))));

        // Second boot reconciles Alpha's completed run and delivers the queued handoff to Beta.
        yield* Effect.gen(function* () {
          const service = yield* BotService.BotService;
          const betaList = yield* service.listItems({ botId: botBeta });
          assert.lengthOf(betaList.items, 1);
          assert.equal(betaList.items[0]?.id, queuedItemId);
          assert.equal(betaList.items[0]?.botId, botBeta);
          assert.equal(betaList.items[0]?.workerThreadId, restartBetaWorkerId);
          assert.isUndefined(betaList.items[0]?.pendingHandoffId);
          assert.equal(betaList.handoffs[0]?.status, "delivered");
          assert.equal(betaList.handoffs[0]?.targetThreadId, restartBetaWorkerId);
          assert.lengthOf(restartLaunches, 2);
        }).pipe(Effect.provide(BotService.layer.pipe(Layer.provide(secondBootDeps))));
      }).pipe(Effect.provide(storeLayer));
    }),
);

it.effect(
  "creates a needs_you item for an item-less bot run's native request, and never for a historical or unrelated thread",
  () =>
    Effect.gen(function* () {
      const launches: Array<CapturedLaunch> = [];
      const sends: Array<CapturedSend> = [];
      const dispatches: Array<OrchestrationV2ServerCommand> = [];
      const homeThreadId = ThreadId.make("thread:alpha-home");
      const strangerThreadId = ThreadId.make("thread:stranger");
      const historicalThreadId = ThreadId.make("thread:alpha-history");
      const requestId = RuntimeRequestId.make("req-itemless");
      const eventQueue = yield* Queue.unbounded<unknown>();
      const projectionFor = (id: RuntimeRequestId) => ({
        runtimeRequests: [
          {
            id,
            nodeId: "node-1",
            providerTurnId: null,
            nativeRequestRef: null,
            kind: "command",
            status: "pending",
            responseCapability: { type: "live", providerSessionId: "s", supportsFeedback: false },
            createdAt: { epochMillis: 1 },
          },
        ],
        turnItems: [
          {
            type: "approval_request",
            requestKind: "command",
            requestId: id,
            prompt: "Run migrations?",
            options: [
              { decision: "accept", label: "Allow" },
              { decision: "decline", label: "Deny" },
            ],
          },
        ],
      });
      const shells = new Map<ThreadId, ShellRecord>([
        [homeThreadId, makeShell(homeThreadId)],
        [strangerThreadId, makeShell(strangerThreadId)],
        [historicalThreadId, makeShell(historicalThreadId)],
      ]);
      const projections = new Map<ThreadId, unknown>([
        [homeThreadId, projectionFor(requestId)],
        [strangerThreadId, projectionFor(RuntimeRequestId.make("req-stranger"))],
        [historicalThreadId, projectionFor(RuntimeRequestId.make("req-history"))],
      ]);

      return Effect.gen(function* () {
        const service = yield* BotService.BotService;
        const store = yield* BotStore.BotStore;
        yield* service.upsert(makeBotInput(botAlpha, "Alpha", projectA));
        for (const threadId of [homeThreadId, historicalThreadId]) {
          yield* store.recordThreadAssociation({ threadId, botId: botAlpha, kind: "home" });
        }
        const startedAt = "2026-01-01T00:00:00.000Z";
        const base = {
          botId: botAlpha,
          sourceKind: "manual" as const,
          modelSelection: makeBotInput(botAlpha, "Alpha", projectA).modelSelection,
        };
        yield* store.recordRun({
          ...base,
          commandId: CommandId.make("cmd-history"),
          threadId: historicalThreadId,
          status: "succeeded",
          startedAt,
          finishedAt: startedAt,
        });
        yield* store.recordRun({
          ...base,
          commandId: CommandId.make("cmd-live"),
          threadId: homeThreadId,
          status: "running",
          startedAt,
        });

        const synced = yield* Deferred.make<void>();
        const watcher = yield* service.subscribeItems({ botId: botAlpha }).pipe(
          Stream.filter((list) => list.items.some((item) => item.status === "needs_you")),
          Stream.runForEach(() => Deferred.succeed(synced, undefined).pipe(Effect.asVoid)),
          Effect.forkChild({ startImmediately: true }),
        );
        // Events are handled in order, so the unrelated ones are fully processed before home's.
        for (const threadId of [strangerThreadId, historicalThreadId, homeThreadId, homeThreadId]) {
          yield* Queue.offer(eventQueue, { type: "runtime-request.updated", threadId });
        }
        yield* Deferred.await(synced);
        yield* Fiber.interrupt(watcher);

        const items = (yield* service.listItems({ botId: botAlpha })).items;
        assert.lengthOf(items, 1);
        assert.equal(items[0]?.status, "needs_you");
        assert.equal(items[0]?.workerThreadId, homeThreadId);
        assert.equal(items[0]?.runtimeRequestId, requestId);
        assert.equal(items[0]?.requestState, "pending");
        assert.equal(
          (yield* service.listRuns({ botId: botAlpha })).runs.find(
            (r) => r.commandId === "cmd-live",
          )?.status,
          "needs_you",
        );

        // Resolving the approval in the center Chat UI reconciles the itemless run's item immediately.
        projections.set(homeThreadId, {
          runtimeRequests: [
            {
              id: requestId,
              nodeId: "node-1",
              providerTurnId: null,
              nativeRequestRef: null,
              kind: "command",
              status: "resolved",
              responseCapability: { type: "live", providerSessionId: "s", supportsFeedback: false },
              createdAt: { epochMillis: 1 },
              resolvedAt: { epochMillis: 2 },
            },
          ],
          turnItems: [],
        });
        const resolvedSynced = yield* Deferred.make<void>();
        const resolvedWatcher = yield* service.subscribeItems({ botId: botAlpha }).pipe(
          Stream.filter((list) =>
            list.items.some(
              (item) =>
                item.id === items[0]?.id &&
                item.status === "in_progress" &&
                item.runtimeRequestId === undefined,
            ),
          ),
          Stream.runForEach(() => Deferred.succeed(resolvedSynced, undefined).pipe(Effect.asVoid)),
          Effect.forkChild({ startImmediately: true }),
        );
        yield* Queue.offer(eventQueue, { type: "runtime-request.updated", threadId: homeThreadId });
        yield* Deferred.await(resolvedSynced);
        yield* Fiber.interrupt(resolvedWatcher);

        // Once the itemless run completes, reconciliation closes the temporary approval item to done.
        yield* store.finishRun({
          botId: botAlpha,
          commandId: CommandId.make("cmd-live"),
          status: "succeeded",
          finishedAt: "2026-01-01T00:01:00.000Z",
        });
        const closedSynced = yield* Deferred.make<void>();
        const closedWatcher = yield* service.subscribeItems({ botId: botAlpha }).pipe(
          Stream.filter((list) =>
            list.items.some((item) => item.id === items[0]?.id && item.status === "done"),
          ),
          Stream.runForEach(() => Deferred.succeed(closedSynced, undefined).pipe(Effect.asVoid)),
          Effect.forkChild({ startImmediately: true }),
        );
        yield* Queue.offer(eventQueue, { type: "runtime-request.updated", threadId: homeThreadId });
        yield* Deferred.await(closedSynced);
        yield* Fiber.interrupt(closedWatcher);
      }).pipe(
        Effect.provide(
          makeTestLayer({
            launches,
            sends,
            dispatches,
            shells,
            projections,
            domainEvents: Stream.fromQueue(eventQueue),
          }),
        ),
      );
    }),
);

it.effect(
  "attributes a native request to the thread's latest run, not an older or hand-edited item",
  () =>
    Effect.gen(function* () {
      const launches: Array<CapturedLaunch> = [];
      const sends: Array<CapturedSend> = [];
      const dispatches: Array<OrchestrationV2ServerCommand> = [];
      const closedThread = ThreadId.make("thread:alpha-closed");
      const editedThread = ThreadId.make("thread:alpha-edited");
      const eventQueue = yield* Queue.unbounded<unknown>();
      const projectionFor = (id: RuntimeRequestId) => ({
        runtimeRequests: [
          {
            id,
            nodeId: "node-1",
            providerTurnId: null,
            nativeRequestRef: null,
            kind: "command",
            status: "pending",
            responseCapability: { type: "live", providerSessionId: "s", supportsFeedback: false },
            createdAt: { epochMillis: 1 },
          },
        ],
        turnItems: [
          {
            type: "approval_request",
            requestKind: "command",
            requestId: id,
            prompt: "Run it?",
            options: [
              { decision: "accept", label: "Allow" },
              { decision: "decline", label: "Deny" },
            ],
          },
        ],
      });
      const shells = new Map<ThreadId, ShellRecord>([
        [closedThread, makeShell(closedThread)],
        [editedThread, makeShell(editedThread)],
      ]);
      const projections = new Map<ThreadId, unknown>([
        [closedThread, projectionFor(RuntimeRequestId.make("req-closed-turn2"))],
        [editedThread, projectionFor(RuntimeRequestId.make("req-edited-turn2"))],
      ]);

      return Effect.gen(function* () {
        const service = yield* BotService.BotService;
        const store = yield* BotStore.BotStore;
        yield* service.upsert(makeBotInput(botAlpha, "Alpha", projectA));
        const base = {
          botId: botAlpha,
          sourceKind: "manual" as const,
          modelSelection: makeBotInput(botAlpha, "Alpha", projectA).modelSelection,
        };
        for (const threadId of [closedThread, editedThread]) {
          yield* store.recordThreadAssociation({ threadId, botId: botAlpha, kind: "home" });
        }
        // Thread 1: turn one produced a now-closed item; turn two is an item-less live run.
        const closedItem = BotItemId.make("item-closed-turn1");
        yield* store.upsertItem({
          id: closedItem,
          botId: botAlpha,
          title: "turn one",
          status: "closed",
          workerThreadId: closedThread,
          createdBy: "user",
          creationSource: "web",
        });
        yield* store.recordRun({
          ...base,
          commandId: CommandId.make("cmd-closed-1"),
          threadId: closedThread,
          itemId: closedItem,
          status: "succeeded",
          startedAt: "2026-01-01T00:00:00.000Z",
          finishedAt: "2026-01-01T00:01:00.000Z",
        });
        yield* store.recordRun({
          ...base,
          commandId: CommandId.make("cmd-closed-2"),
          threadId: closedThread,
          status: "running",
          startedAt: "2026-01-01T01:00:00.000Z",
        });
        // Thread 2: an old item was just hand-edited, but the live run belongs to a newer item.
        const newItem = BotItemId.make("item-edited-turn2");
        const oldItem = BotItemId.make("item-edited-turn1");
        yield* store.upsertItem({
          id: newItem,
          botId: botAlpha,
          title: "turn two",
          status: "in_progress",
          workerThreadId: editedThread,
          createdBy: "user",
          creationSource: "web",
        });
        yield* store.upsertItem({
          id: oldItem,
          botId: botAlpha,
          title: "turn one (edited later)",
          status: "in_progress",
          workerThreadId: editedThread,
          createdBy: "user",
          creationSource: "web",
        });
        yield* store.recordRun({
          ...base,
          commandId: CommandId.make("cmd-edited-1"),
          threadId: editedThread,
          itemId: oldItem,
          status: "succeeded",
          startedAt: "2026-01-01T00:00:00.000Z",
          finishedAt: "2026-01-01T00:01:00.000Z",
        });
        yield* store.recordRun({
          ...base,
          commandId: CommandId.make("cmd-edited-2"),
          threadId: editedThread,
          itemId: newItem,
          status: "running",
          startedAt: "2026-01-01T01:00:00.000Z",
        });

        const synced = yield* Deferred.make<void>();
        const watcher = yield* service.subscribeItems({ botId: botAlpha }).pipe(
          Stream.filter(
            (list) => list.items.filter((item) => item.runtimeRequestId !== undefined).length >= 2,
          ),
          Stream.runForEach(() => Deferred.succeed(synced, undefined).pipe(Effect.asVoid)),
          Effect.forkChild({ startImmediately: true }),
        );
        for (const threadId of [closedThread, editedThread]) {
          yield* Queue.offer(eventQueue, { type: "runtime-request.updated", threadId });
        }
        yield* Deferred.await(synced);
        yield* Fiber.interrupt(watcher);

        const items = (yield* service.listItems({ botId: botAlpha })).items;
        const byId = (id: string) => items.find((item) => item.id === id);
        assert.equal(byId(closedItem)?.status, "closed");
        assert.isUndefined(byId(closedItem)?.runtimeRequestId);
        assert.isUndefined(byId(oldItem)?.runtimeRequestId);
        assert.equal(byId(newItem)?.runtimeRequestId, "req-edited-turn2");
        const fresh = items.filter((item) => item.runtimeRequestId === "req-closed-turn2");
        assert.lengthOf(fresh, 1);
        assert.equal(fresh[0]?.status, "needs_you");
      }).pipe(
        Effect.provide(
          makeTestLayer({
            launches,
            sends,
            dispatches,
            shells,
            projections,
            domainEvents: Stream.fromQueue(eventQueue),
          }),
        ),
      );
    }),
);

it.effect(
  "blocks upsertItem status flip via clientRequestId when an existing item has a live pending runtime request",
  () => {
    const launches: Array<CapturedLaunch> = [];
    const sends: Array<CapturedSend> = [];
    const dispatches: Array<OrchestrationV2ServerCommand> = [];
    const workerThreadId = ThreadId.make("thread:client-req-guard");
    const requestId = RuntimeRequestId.make("req-client-guard");
    const shells = new Map<ThreadId, ShellRecord>([[workerThreadId, makeShell(workerThreadId)]]);
    const projections = new Map<ThreadId, unknown>([
      [
        workerThreadId,
        {
          runtimeRequests: [
            {
              id: requestId,
              nodeId: "node-1",
              providerTurnId: null,
              nativeRequestRef: null,
              kind: "command",
              status: "pending",
              responseCapability: { type: "live", providerSessionId: "session-1" },
              createdAt: { epochMillis: 0 },
            },
          ],
          turnItems: [
            {
              type: "approval_request",
              requestKind: "command",
              requestId,
              prompt: "Approve deploy?",
              options: [{ decision: "accept", label: "Allow" }],
            },
          ],
        },
      ],
    ]);

    return Effect.gen(function* () {
      const service = yield* BotService.BotService;
      yield* service.upsert(makeBotInput(botAlpha, "Alpha", projectA));
      const created = yield* service.upsertItem({
        botId: botAlpha,
        title: "Deploy check",
        status: "needs_you",
        waitingReason: "Waiting for approval",
        workerThreadId,
        runtimeRequestId: requestId,
        runtimeRequestThreadId: workerThreadId,
        clientRequestId: "same-client-key",
      });
      assert.equal(created.item.runtimeRequestId, requestId);
      assert.equal(created.item.requestState, "pending");

      // Re-upserting with the same clientRequestId (even with runtimeRequestId) must not bypass the live request guard.
      const error = yield* service
        .upsertItem({
          botId: botAlpha,
          title: "Deploy check",
          status: "in_progress",
          clientRequestId: "same-client-key",
        })
        .pipe(Effect.flip);
      assert.isTrue(isBotError(error));
      if (isBotError(error)) assert.equal(error.reason, "invalid_item");
      const errorWithRequestId = yield* service
        .upsertItem({
          botId: botAlpha,
          title: "Deploy check",
          status: "in_progress",
          runtimeRequestId: requestId,
          clientRequestId: "same-client-key",
        })
        .pipe(Effect.flip);
      assert.isTrue(isBotError(errorWithRequestId));
      if (isBotError(errorWithRequestId)) assert.equal(errorWithRequestId.reason, "invalid_item");
    }).pipe(Effect.provide(makeTestLayer({ launches, sends, dispatches, shells, projections })));
  },
);

it.effect(
  "preserves modeCeiling and provenance across queued cross-bot handoff delivery and restart recovery",
  () => {
    const launches: Array<CapturedLaunch> = [];
    const sends: Array<CapturedSend> = [];
    const dispatches: Array<OrchestrationV2ServerCommand> = [];
    const shells = new Map<ThreadId, ShellRecord>();
    const projections = new Map<ThreadId, unknown>();

    return Effect.gen(function* () {
      const waitGate = yield* Deferred.make<void>();
      const delivered = yield* Deferred.make<void>();
      let firstRunId: RunId | undefined;
      const layer = makeTestLayer({
        launches,
        sends,
        dispatches,
        shells,
        projections,
        waitForThread: ({ runId }) =>
          Effect.gen(function* () {
            if (firstRunId === undefined && runId !== undefined) {
              firstRunId = runId;
              yield* Deferred.await(waitGate);
              return { timedOut: false, run: { id: runId, status: "completed" } };
            }
            yield* Deferred.succeed(delivered, undefined);
            return yield* Effect.never;
          }),
      });

      yield* Effect.gen(function* () {
        const service = yield* BotService.BotService;
        const store = yield* BotStore.BotStore;
        yield* service.upsert(makeBotInput(botAlpha, "Alpha", projectA));
        yield* service.upsert(makeBotInput(botBeta, "Beta", projectA));

        const sourceThreadId = ThreadId.make("thread:source-h1");
        shells.set(sourceThreadId, makeShell(sourceThreadId, projectA));
        const mentioned = yield* service.mention({
          targetBotId: botAlpha,
          sourceThreadId,
          text: "Start alpha work",
        });

        // Restricted MCP caller hands off to full-access Beta while Alpha's run is still active.
        const queued = yield* service.handoffItem(
          {
            itemId: mentioned.itemId,
            to: "bot",
            targetBotId: botBeta,
            note: "Continue safely",
            clientRequestId: "handoff-h1",
          },
          {
            modeCeiling: { runtimeMode: "approval-required", interactionMode: "plan" },
            createdBy: "agent",
            creationSource: "mcp",
          },
        );
        assert.equal(queued.queued, true);
        assert.equal(launches.length, 1);

        // Persisted queued handoff carries modeCeiling and provenance across restarts.
        const queuedRecords = yield* store.listQueuedHandoffs({ itemId: mentioned.itemId });
        assert.equal(queuedRecords.length, 1);
        assert.deepEqual(queuedRecords[0]?.modeCeiling, {
          runtimeMode: "approval-required",
          interactionMode: "plan",
        });
        assert.equal(queuedRecords[0]?.createdBy, "agent");
        assert.equal(queuedRecords[0]?.creationSource, "mcp");

        // Completing Alpha's run delivers the queued handoff clamped to the persisted ceiling.
        yield* Deferred.succeed(waitGate, undefined);
        yield* Deferred.await(delivered);
        assert.equal(launches.length, 2);
        assert.equal(launches[1]?.runtimeMode, "approval-required");
        assert.equal(launches[1]?.interactionMode, "plan");
        assert.equal(launches[1]?.createdBy, "agent");
        assert.equal(launches[1]?.creationSource, "mcp");
      }).pipe(Effect.provide(layer));
    });
  },
);

it.effect(
  "does not claim a pending runtime request belonging to a different orchestration run",
  () => {
    const launches: Array<CapturedLaunch> = [];
    const sends: Array<CapturedSend> = [];
    const dispatches: Array<OrchestrationV2ServerCommand> = [];
    const shells = new Map<ThreadId, ShellRecord>();
    const projections = new Map<ThreadId, unknown>();

    return Effect.gen(function* () {
      const domainEventQueue = yield* Queue.unbounded<unknown>();
      const layer = makeTestLayer({
        launches,
        sends,
        dispatches,
        shells,
        projections,
        domainEvents: Stream.fromQueue(domainEventQueue),
      });

      yield* Effect.gen(function* () {
        const service = yield* BotService.BotService;
        const store = yield* BotStore.BotStore;
        yield* service.upsert(makeBotInput(botAlpha, "Alpha", projectA));

        const sourceThreadId = ThreadId.make("thread:source-h5");
        shells.set(sourceThreadId, makeShell(sourceThreadId, projectA));
        const mentioned = yield* service.mention({
          targetBotId: botAlpha,
          sourceThreadId,
          text: "Do work",
        });
        const workerThreadId = mentioned.threadId;
        const foreignRequestId = RuntimeRequestId.make("req-foreign-run");
        projections.set(workerThreadId, {
          runtimeRequests: [
            {
              id: foreignRequestId,
              nodeId: "node:run:run%3Aother-manual-turn:root",
              providerTurnId: null,
              nativeRequestRef: null,
              kind: "command",
              status: "pending",
              responseCapability: { type: "live", providerSessionId: "session-1" },
              createdAt: { epochMillis: 0 },
            },
          ],
          turnItems: [
            {
              type: "approval_request",
              runId: RunId.make("run:other-manual-turn"),
              requestKind: "command",
              requestId: foreignRequestId,
              prompt: "Approve foreign turn?",
              options: [{ decision: "accept", label: "Allow" }],
            },
          ],
        });

        const owner = yield* store.latestRunOwnerForThread(workerThreadId);
        assert.equal(owner?.orchestrationRunId, mentioned.runId);

        // Trigger request sync on the worker thread and verify the foreign request is NOT claimed.
        yield* Queue.offer(domainEventQueue, {
          type: "runtime-request.updated",
          threadId: workerThreadId,
        });
        const listed = yield* service.listItems({ botId: botAlpha });
        const item = listed.items.find((entry) => entry.id === mentioned.itemId);
        assert.isUndefined(item?.runtimeRequestId);
        assert.notEqual(item?.status, "needs_you");
      }).pipe(Effect.provide(layer));
    });
  },
);

it.effect(
  "does not prematurely deliver a queued cross-bot handoff when waitForThread times out on a running run",
  () => {
    const launches: Array<CapturedLaunch> = [];
    const sends: Array<CapturedSend> = [];
    const dispatches: Array<OrchestrationV2ServerCommand> = [];
    const shells = new Map<ThreadId, ShellRecord>();
    const projections = new Map<ThreadId, unknown>();

    return Effect.gen(function* () {
      const timedOutSeen = yield* Deferred.make<void>();
      const layer = makeTestLayer({
        launches,
        sends,
        dispatches,
        shells,
        projections,
        waitForThread: ({ runId }) =>
          Effect.gen(function* () {
            yield* Deferred.succeed(timedOutSeen, undefined);
            return { timedOut: true, run: { id: runId, status: "running" } };
          }),
      });

      yield* Effect.gen(function* () {
        const service = yield* BotService.BotService;
        const store = yield* BotStore.BotStore;
        yield* service.upsert(makeBotInput(botAlpha, "Alpha", projectA));
        yield* service.upsert(makeBotInput(botBeta, "Beta", projectA));

        const sourceThreadId = ThreadId.make("thread:source-h6");
        shells.set(sourceThreadId, makeShell(sourceThreadId, projectA));
        const mentioned = yield* service.mention({
          targetBotId: botAlpha,
          sourceThreadId,
          text: "Long running task",
        });
        yield* Deferred.await(timedOutSeen);

        const queued = yield* service.handoffItem({
          itemId: mentioned.itemId,
          to: "bot",
          targetBotId: botBeta,
          note: "Wait until alpha really finishes",
        });
        assert.equal(queued.queued, true);
        assert.equal(launches.length, 1);
        const stillQueued = yield* store.listQueuedHandoffs({ itemId: mentioned.itemId });
        assert.equal(stillQueued.length, 1);
      }).pipe(Effect.provide(layer));
    });
  },
);

it.effect("allows replying to open and in_progress items while rejecting terminal items", () => {
  const launches: Array<CapturedLaunch> = [];
  const sends: Array<CapturedSend> = [];
  const dispatches: Array<OrchestrationV2ServerCommand> = [];
  const shells = new Map<ThreadId, ShellRecord>();
  const projections = new Map<ThreadId, unknown>();

  return Effect.gen(function* () {
    const service = yield* BotService.BotService;
    yield* service.upsert(makeBotInput(botAlpha, "Alpha", projectA));

    const openItem = yield* service.upsertItem({
      botId: botAlpha,
      title: "Planned work",
      status: "open",
    });
    const started = yield* service.replyItem({
      itemId: openItem.item.id,
      text: "Start with the tests",
      clientRequestId: "reply-open",
    });
    assert.equal(started.item.status, "in_progress");
    assert.isDefined(started.send);

    const steered = yield* service.replyItem({
      itemId: openItem.item.id,
      text: "Also check edge cases",
      clientRequestId: "reply-in-progress",
    });
    assert.equal(steered.item.status, "in_progress");
    assert.isDefined(steered.send);

    yield* service.upsertItem({
      id: openItem.item.id,
      botId: botAlpha,
      title: "Planned work",
      status: "done",
    });
    const closedErr = yield* service
      .replyItem({
        itemId: openItem.item.id,
        text: "Too late",
      })
      .pipe(Effect.flip);
    assert.isTrue(isBotError(closedErr));
    if (isBotError(closedErr)) assert.equal(closedErr.reason, "invalid_item");
  }).pipe(Effect.provide(makeTestLayer({ launches, sends, dispatches, shells, projections })));
});

it.effect(
  "converges mention items, pre-sets workerThreadId before launch returns, and avoids deadlock when replyItem launches a missing run",
  () =>
    Effect.gen(function* () {
      // 1. Pre-sets item.workerThreadId before threadLaunch.launch returns and converges mention outcomes.
      const storeLayer = BotStore.layer.pipe(
        Layer.provideMerge(SqlitePersistence.layerMemory),
        Layer.provideMerge(
          ServerConfig.layerTest(process.cwd(), { prefix: "t3-bots-mention-lifecycle-" }).pipe(
            Layer.provideMerge(platform),
          ),
        ),
      );
      const sourceThreadId = ThreadId.make("thread:mention-lifecycle-source");
      const shells = new Map<ThreadId, ShellRecord>([
        [sourceThreadId, makeShell(sourceThreadId, projectA)],
      ]);
      const projections = new Map<ThreadId, unknown>();
      const gates = new Map<ThreadId, Deferred.Deferred<unknown>>();
      const workerIds = [1, 2, 3].map((index) => ThreadId.make(`thread:mention-worker-${index}`));
      for (const workerId of workerIds) {
        gates.set(workerId, yield* Deferred.make<unknown>());
      }
      const seenWorkerThreadIdAtLaunch: Array<{
        readonly preallocatedThreadId: ThreadId;
        readonly storedWorkerThreadId: ThreadId | undefined;
      }> = [];
      let launchSeq = 0;

      yield* Effect.gen(function* () {
        const store = yield* BotStore.BotStore;
        const deps = Layer.mergeAll(
          Layer.mock(ProjectService.ProjectService)({
            getById: (id) =>
              id === projectA
                ? Effect.succeedSome({
                    id,
                    workspaceRoot: `/work/${id}`,
                    defaultModelSelection: null,
                    deletedAt: null,
                  } as never)
                : Effect.succeedNone,
          }),
          Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
            namedProjectsRoot: "",
            isScratchProject: () => Effect.succeed(false),
          }),
          Layer.mock(ThreadLaunchService.ThreadLaunchService)({
            isNonGitProject: () => Effect.succeed(false),
            launch: (launched) =>
              Effect.gen(function* () {
                launchSeq += 1;
                const items = (yield* store.listItems({ botId: botAlpha })).items;
                const latest = items.find(
                  (candidate) => candidate.workerThreadId === launched.threadId,
                );
                seenWorkerThreadIdAtLaunch.push({
                  preallocatedThreadId: launched.threadId!,
                  storedWorkerThreadId: latest?.workerThreadId,
                });
                const resolvedThreadId = workerIds[launchSeq - 1]!;
                shells.set(resolvedThreadId, makeShell(resolvedThreadId, launched.projectId));
                return {
                  threadId: resolvedThreadId,
                  resumed: false,
                  projection: {
                    runs: [
                      { id: RunId.make(`run:mention-${launchSeq}`), ordinal: 1, status: "running" },
                    ],
                  },
                } as never;
              }).pipe(Effect.orDie),
          }),
          Layer.mock(ThreadManagementService.ThreadManagementService)({
            streamDomainEvents: Stream.empty as never,
            getThreadShell: (threadId) =>
              Effect.sync(() => (shells.get(threadId) ?? null) as never),
            getThreadProjection: (threadId) =>
              Effect.sync(() => (projections.get(threadId) ?? null) as never),
            waitForThread: (waited) => {
              const gate = gates.get(waited.threadId);
              return (gate === undefined ? Effect.never : Deferred.await(gate)) as never;
            },
          }),
          Layer.mock(ScheduledTaskService.ScheduledTaskService)({
            clearBotTasks: () => Effect.void,
          }),
          Layer.mock(Scheduler.Scheduler)({ register: () => Effect.void }),
          Layer.mock(TextGeneration.TextGeneration)({}),
          Layer.mock(ServerSettings.ServerSettingsService)({
            getSettings: Effect.succeed({ botsEnabled: true } as never),
          }),
          platform,
        );

        yield* Effect.gen(function* () {
          const service = yield* BotService.BotService;
          yield* service.upsert(makeBotInput(botAlpha, "Alpha", projectA));
          const m1 = yield* service.mention({
            targetBotId: botAlpha,
            sourceThreadId,
            text: "Complete me",
            clientRequestId: "m-1",
          });
          const m2 = yield* service.mention({
            targetBotId: botAlpha,
            sourceThreadId,
            text: "Fail me",
            clientRequestId: "m-2",
          });
          const m3 = yield* service.mention({
            targetBotId: botAlpha,
            sourceThreadId,
            text: "Cancel me",
            clientRequestId: "m-3",
          });

          assert.lengthOf(seenWorkerThreadIdAtLaunch, 3);
          for (const observed of seenWorkerThreadIdAtLaunch) {
            assert.equal(observed.storedWorkerThreadId, observed.preallocatedThreadId);
          }
          assert.equal((yield* store.findItem(m1.itemId))?.workerThreadId, workerIds[0]);
          assert.equal((yield* store.findItem(m2.itemId))?.workerThreadId, workerIds[1]);
          assert.equal((yield* store.findItem(m3.itemId))?.workerThreadId, workerIds[2]);

          const settled = yield* Deferred.make<void>();
          const watcher = yield* service.subscribeItems({ botId: botAlpha }).pipe(
            Stream.filter((list) => {
              const byId = new Map(list.items.map((item) => [item.id, item]));
              return (
                byId.get(m1.itemId)?.status === "done" &&
                byId.get(m2.itemId)?.status === "needs_you" &&
                byId.get(m3.itemId)?.status === "closed"
              );
            }),
            Stream.runForEach(() => Deferred.succeed(settled, undefined).pipe(Effect.asVoid)),
            Effect.forkChild({ startImmediately: true }),
          );

          yield* Deferred.succeed(gates.get(workerIds[0]!)!, {
            timedOut: false,
            run: { id: RunId.make("run:mention-1"), status: "completed", completedAt: null },
          });
          yield* Deferred.succeed(gates.get(workerIds[1]!)!, {
            timedOut: false,
            run: { id: RunId.make("run:mention-2"), status: "failed", completedAt: null },
          });
          yield* Deferred.succeed(gates.get(workerIds[2]!)!, {
            timedOut: false,
            run: { id: RunId.make("run:mention-3"), status: "cancelled", completedAt: null },
          });
          yield* Deferred.await(settled);
          yield* Fiber.interrupt(watcher);

          assert.equal((yield* store.findItem(m2.itemId))?.waitingReason, "The run failed.");
        }).pipe(Effect.provide(BotService.layer.pipe(Layer.provide(deps))));
      }).pipe(Effect.provide(storeLayer));

      // 2. replyItem launching a missing run (runs: []) does not deadlock and settles to needs_you.
      const missingLaunches: Array<CapturedLaunch> = [];
      const missingSends: Array<CapturedSend> = [];
      const missingDispatches: Array<OrchestrationV2ServerCommand> = [];
      const missingShells = new Map<ThreadId, ShellRecord>();
      const missingProjections = new Map<ThreadId, unknown>();

      yield* Effect.gen(function* () {
        const service = yield* BotService.BotService;
        yield* service.upsert(makeBotInput(botAlpha, "Alpha", projectA));
        const openItem = yield* service.upsertItem({
          botId: botAlpha,
          title: "Retry missing run",
          status: "open",
        });

        const settledNeedsYou = yield* Deferred.make<void>();
        const watcher = yield* service.subscribeItems({ botId: botAlpha }).pipe(
          Stream.filter((list) =>
            list.items.some(
              (item) =>
                item.id === openItem.item.id &&
                item.status === "needs_you" &&
                item.waitingReason === "The bot run was not found.",
            ),
          ),
          Stream.runForEach(() => Deferred.succeed(settledNeedsYou, undefined).pipe(Effect.asVoid)),
          Effect.forkChild({ startImmediately: true }),
        );

        const replied = yield* service.replyItem({
          itemId: openItem.item.id,
          text: "Please retry",
          clientRequestId: "reply-missing-run",
        });
        assert.isNull(replied.send?.runId ?? null);

        yield* Deferred.await(settledNeedsYou);
        yield* Fiber.interrupt(watcher);

        const finalItem = yield* service.findItem(openItem.item.id);
        assert.equal(finalItem?.status, "needs_you");
        assert.equal(finalItem?.waitingReason, "The bot run was not found.");
      }).pipe(
        Effect.provide(
          makeTestLayer({
            launches: missingLaunches,
            sends: missingSends,
            dispatches: missingDispatches,
            shells: missingShells,
            projections: missingProjections,
            launchRuns: () => [],
          }),
        ),
      );
    }),
);

it.effect(
  "guards item convergence against active runs and pending requests, and converges after a resolved request on a terminal run",
  () =>
    Effect.gen(function* () {
      const launches: Array<CapturedLaunch> = [];
      const sends: Array<CapturedSend> = [];
      const dispatches: Array<OrchestrationV2ServerCommand> = [];
      const eventQueue = yield* Queue.unbounded<unknown>();
      const sourceThreadId = ThreadId.make("thread:guard-source");
      const workerThreadId = ThreadId.make("thread:guard-worker");
      const pendingRequestId = RuntimeRequestId.make("req-guard-pending");
      const oldRunGate = yield* Deferred.make<unknown>();
      const shells = new Map<ThreadId, ShellRecord>([
        [sourceThreadId, makeShell(sourceThreadId, projectA)],
      ]);
      const projections = new Map<ThreadId, unknown>();

      const layer = makeTestLayer({
        launches,
        sends,
        dispatches,
        shells,
        projections,
        domainEvents: Stream.fromQueue(eventQueue),
        nextLaunchThreadId: () => workerThreadId,
        waitForThread: (waited) =>
          waited.threadId === workerThreadId ? Deferred.await(oldRunGate) : Effect.never,
      });

      yield* Effect.gen(function* () {
        const service = yield* BotService.BotService;
        const store = yield* BotStore.BotStore;
        yield* service.upsert(makeBotInput(botAlpha, "Alpha", projectA));
        const mentioned = yield* service.mention({
          targetBotId: botAlpha,
          sourceThreadId,
          text: "Guarded task",
          clientRequestId: "guard-1",
        });

        // Add a second active run on the same item; finishing the first run must NOT close the item.
        yield* store.recordRun({
          botId: botAlpha,
          itemId: mentioned.itemId,
          sourceKind: "manual",
          commandId: CommandId.make("cmd-guard-second-active"),
          modelSelection: makeBotInput(botAlpha, "Alpha", projectA).modelSelection,
          status: "running",
          startedAt: "2099-01-01T00:00:00.000Z",
        });

        const firstRunDone = yield* Deferred.make<void>();
        const runWatcher = yield* store.subscribeRuns({ botId: botAlpha }).pipe(
          Stream.filter((list) =>
            list.runs.some((run) => run.threadId === workerThreadId && run.status === "succeeded"),
          ),
          Stream.runForEach(() => Deferred.succeed(firstRunDone, undefined).pipe(Effect.asVoid)),
          Effect.forkChild({ startImmediately: true }),
        );
        yield* Deferred.succeed(oldRunGate, {
          timedOut: false,
          run: { id: RunId.make("run:launch-1"), status: "completed", completedAt: null },
        });
        yield* Deferred.await(firstRunDone);
        yield* Fiber.interrupt(runWatcher);
        assert.equal((yield* store.findItem(mentioned.itemId))?.status, "in_progress");

        // Now mark the second run finished as well, but put a pending approval on the item first.
        yield* store.finishRun({
          botId: botAlpha,
          commandId: CommandId.make("cmd-guard-second-active"),
          status: "succeeded",
          finishedAt: "2099-01-01T00:01:00.000Z",
        });
        yield* store.syncItemRuntimeRequest({
          itemId: mentioned.itemId,
          botId: botAlpha,
          threadId: workerThreadId,
          requestId: pendingRequestId,
          title: "Approve?",
          waitingReason: "Need approval",
          suggestedReplies: [],
          metadata: {
            requestKind: "approval",
            requestState: "pending",
            requestPrompt: "Proceed?",
            approvalOptions: [],
            approvalSupportsFeedback: false,
            userInputQuestions: [],
          },
        });
        assert.equal((yield* store.findItem(mentioned.itemId))?.status, "needs_you");

        // Resolve the request on the already-terminal worker thread and emit runtime-request.updated.
        projections.set(workerThreadId, {
          runtimeRequests: [
            {
              id: pendingRequestId,
              nodeId: "node-1",
              providerTurnId: null,
              nativeRequestRef: null,
              kind: "command",
              status: "resolved",
              responseCapability: { type: "live", providerSessionId: "s" },
              createdAt: { epochMillis: 1 },
            },
          ],
          turnItems: [],
        });

        const converged = yield* Deferred.make<void>();
        const itemWatcher = yield* service.subscribeItems({ botId: botAlpha }).pipe(
          Stream.filter((list) =>
            list.items.some((item) => item.id === mentioned.itemId && item.status === "done"),
          ),
          Stream.runForEach(() => Deferred.succeed(converged, undefined).pipe(Effect.asVoid)),
          Effect.forkChild({ startImmediately: true }),
        );
        yield* Queue.offer(eventQueue, {
          type: "runtime-request.updated",
          threadId: workerThreadId,
        });
        yield* Deferred.await(converged);
        yield* Fiber.interrupt(itemWatcher);

        const finalItem = yield* store.findItem(mentioned.itemId);
        assert.equal(finalItem?.status, "done");
        assert.isDefined(finalItem?.closedAt);

        // Isolated bound-item path (no in-flight finishRun fiber): syncItemRequestAssociation
        // must itself converge a waiting item whose latest run is already terminal.
        const boundThreadId = ThreadId.make("thread:bound-terminal-worker");
        const boundRequestId = RuntimeRequestId.make("req-bound-terminal");
        const boundItemId = BotItemId.make("item-bound-terminal");
        yield* store.recordThreadAssociation({
          threadId: boundThreadId,
          botId: botAlpha,
          kind: "worker",
          contextSurface: "worker",
        });
        yield* store.upsertItem({
          id: boundItemId,
          botId: botAlpha,
          title: "Bound terminal request",
          status: "in_progress",
          workerThreadId: boundThreadId,
        });
        yield* store.recordRun({
          botId: botAlpha,
          itemId: boundItemId,
          sourceKind: "manual",
          commandId: CommandId.make("cmd-bound-terminal"),
          threadId: boundThreadId,
          modelSelection: makeBotInput(botAlpha, "Alpha", projectA).modelSelection,
          status: "succeeded",
          startedAt: "2099-02-01T00:00:00.000Z",
          finishedAt: "2099-02-01T00:01:00.000Z",
        });
        yield* store.syncItemRuntimeRequest({
          itemId: boundItemId,
          botId: botAlpha,
          threadId: boundThreadId,
          requestId: boundRequestId,
          title: "Approve?",
          waitingReason: "Need approval",
          suggestedReplies: [],
          metadata: {
            requestKind: "approval",
            requestState: "pending",
            requestPrompt: "Continue?",
            approvalOptions: [],
            approvalSupportsFeedback: false,
            userInputQuestions: [],
          },
        });
        projections.set(boundThreadId, {
          runtimeRequests: [
            {
              id: boundRequestId,
              nodeId: "node-2",
              providerTurnId: null,
              nativeRequestRef: null,
              kind: "command",
              status: "resolved",
              responseCapability: { type: "live", providerSessionId: "s" },
              createdAt: { epochMillis: 1 },
            },
          ],
          turnItems: [],
        });

        const boundConverged = yield* Deferred.make<void>();
        const boundWatcher = yield* service.subscribeItems({ botId: botAlpha }).pipe(
          Stream.filter((list) =>
            list.items.some((item) => item.id === boundItemId && item.status === "done"),
          ),
          Stream.runForEach(() => Deferred.succeed(boundConverged, undefined).pipe(Effect.asVoid)),
          Effect.forkChild({ startImmediately: true }),
        );
        yield* Queue.offer(eventQueue, {
          type: "runtime-request.updated",
          threadId: boundThreadId,
        });
        yield* Deferred.await(boundConverged);
        yield* Fiber.interrupt(boundWatcher);

        const resolvedBound = yield* store.findItem(boundItemId);
        assert.equal(resolvedBound?.status, "done");
        assert.isDefined(resolvedBound?.closedAt);
      }).pipe(Effect.provide(layer));
    }),
);
