import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  BOT_ITEM_WAITING_REASON_MAX_CHARS,
  BotId,
  CommandId,
  MessageId,
  NodeId,
  ORCHESTRATOR_MCP_RUNNING_TASK_NEXT,
  PROVIDER_SEND_TURN_MAX_INPUT_CHARS,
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
import * as DateTime from "effect/DateTime";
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
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as BotService from "./BotService.ts";
import * as BotStore from "./BotStore.ts";

const platform = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);
const projectId = ProjectId.make("project-1");
const botId = BotId.make("bot-service-test");
const homeThreadId = ThreadId.make("thread:home");
const nextThreadId = ThreadId.make("thread:home-next");

const botInput: BotUpsertInput = {
  id: botId,
  name: "Reviewer",
  purpose: "Review changes carefully",
  homeProjectId: projectId,
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
  runtimeMode: "full-access",
  interactionMode: "default",
  workspaceStrategy: { type: "root" },
};

interface CapturedLaunch {
  readonly commandId: CommandId;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly modelSelection: BotUpsertInput["modelSelection"];
  readonly runtimeMode: string;
  readonly interactionMode: string;
  readonly workspaceStrategy: BotUpsertInput["workspaceStrategy"];
  readonly initialText: string;
  readonly messageId: string | undefined;
  readonly senderThreadId: ThreadId | undefined;
  readonly createdBy: string | undefined;
  readonly creationSource: string | undefined;
}

interface CapturedSend {
  readonly threadId: ThreadId;
  readonly text: string;
  readonly mode: string;
  readonly messageId: string;
  readonly createdBy: string | undefined;
  readonly creationSource: string | undefined;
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

const defaultShell = (threadId: ThreadId): ShellRecord => ({
  id: threadId,
  projectId,
  deletedAt: null,
  archivedAt: null,
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
  runtimeMode: "full-access",
  interactionMode: "default",
});

const testLayer = (input?: {
  readonly launches?: Array<CapturedLaunch>;
  readonly sends?: Array<CapturedSend>;
  readonly dispatches?: Array<OrchestrationV2ServerCommand>;
  readonly dispatchResult?: (command: OrchestrationV2ServerCommand) => unknown;
  readonly dispatchFailure?: { current: unknown };
  readonly onDispatch?: (command: OrchestrationV2ServerCommand) => Effect.Effect<void>;
  readonly preparedRuns?: Array<{
    readonly commandId: CommandId;
    readonly threadId: ThreadId;
    readonly runId: RunId;
  }>;
  readonly getThreadProjection?: (threadId: ThreadId) => Effect.Effect<unknown>;
  readonly getProjectThreadRecords?: (
    target: { readonly projectId: ProjectId; readonly threadId: ThreadId },
    sections?: ReadonlyArray<string>,
    options?: unknown,
  ) => Effect.Effect<unknown>;
  readonly domainEvents?: Stream.Stream<unknown>;
  readonly firstThread?: ThreadId;
  readonly nextThread?: ThreadId;
  readonly sourceThreadId?: ThreadId;
  readonly shell?: { current: ShellRecord | null };
  readonly extraProjectIds?: ReadonlyArray<ProjectId>;
  readonly nonGitProject?: boolean;
  readonly nonGitProjectIds?: ReadonlySet<ProjectId>;
  readonly scratchProject?: boolean;
  readonly waitForThread?: (input: {
    readonly projectId?: ProjectId;
    readonly threadId: ThreadId;
    readonly runId?: RunId;
  }) => Effect.Effect<unknown>;
}) => {
  const knownProjects = new Set<ProjectId>([projectId, ...(input?.extraProjectIds ?? [])]);
  const projects = Layer.mock(ProjectService.ProjectService)({
    getById: (id) =>
      knownProjects.has(id)
        ? Effect.succeedSome({
            id,
            title: `Project ${id}`,
            workspaceRoot: `/work/${id}`,
            defaultModelSelection: null,
            deletedAt: null,
          } as never)
        : Effect.succeedNone,
  });
  const managedFolders = Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
    namedProjectsRoot: "",
    isScratchProject: () => Effect.succeed(input?.scratchProject ?? false),
  });
  const launch = Layer.mock(ThreadLaunchService.ThreadLaunchService)({
    prepareRun: (prepared) =>
      Effect.sync(() => {
        input?.preparedRuns?.push(prepared);
      }),
    isNonGitProject: (id) =>
      Effect.succeed(
        input?.nonGitProjectIds !== undefined
          ? input.nonGitProjectIds.has(id)
          : (input?.nonGitProject ?? false),
      ),
    launch: (launched) =>
      Effect.sync(() => {
        const launchCount = input?.launches?.length ?? 0;
        input?.launches?.push({
          commandId: launched.commandId,
          projectId: launched.projectId,
          title: launched.title,
          modelSelection: launched.modelSelection,
          runtimeMode: launched.runtimeMode,
          interactionMode: launched.interactionMode,
          workspaceStrategy: launched.workspaceStrategy,
          initialText: launched.initialMessage?.text ?? "",
          messageId: launched.initialMessage?.messageId,
          senderThreadId: launched.initialMessage?.senderThreadId,
          createdBy: launched.createdBy,
          creationSource: launched.creationSource,
        });
        return {
          threadId:
            launchCount === 0
              ? (input?.firstThread ?? homeThreadId)
              : (input?.nextThread ?? homeThreadId),
          resumed: false,
          projection: {
            runs: [{ id: RunId.make("run:home-1"), ordinal: 1, status: "queued" }],
          },
        } as never;
      }),
  });
  const management = Layer.mock(ThreadManagementService.ThreadManagementService)({
    hasReceipt: () => Effect.succeed(false),
    streamDomainEvents: (input?.domainEvents ?? Stream.empty) as never,
    getThreadShell: (threadId) =>
      Effect.sync(() => {
        const current =
          input?.shell === undefined
            ? threadId === homeThreadId || threadId === input?.sourceThreadId
              ? defaultShell(threadId)
              : null
            : input.shell.current;
        return (current !== null && current.id === threadId ? current : null) as never;
      }),
    sendToThread: (sent) =>
      Effect.sync(() => {
        input?.sends?.push({
          threadId: sent.threadId,
          text: sent.text,
          mode: sent.mode,
          messageId: sent.messageId,
          createdBy: sent.createdBy,
          creationSource: sent.creationSource,
        });
        return {
          run: { id: RunId.make("run:home-2"), status: "queued" },
          delivery: "queued",
        } as never;
      }),
    getThreadProjection: (threadId) =>
      (input?.getThreadProjection?.(threadId) ?? Effect.succeed(null)) as never,
    getProjectThreadRecords: (target, sections, options) =>
      (input?.getProjectThreadRecords?.(target, sections, options) ??
        Effect.succeed({ turnItems: [] })) as never,
    waitForThread: (waited) => (input?.waitForThread?.(waited) ?? Effect.never) as never,
    dispatch: (command) => {
      input?.dispatches?.push(command);
      const failure = input?.dispatchFailure?.current;
      if (failure != null) return Effect.fail(failure as never);
      return Effect.gen(function* () {
        yield* input?.onDispatch?.(command) ?? Effect.void;
        const shell = input?.shell;
        const current = shell?.current ?? null;
        const targetThreadId = "threadId" in command ? command.threadId : null;
        if (shell !== undefined && current !== null && current.id === targetThreadId) {
          if (command.type === "thread.model-selection.set") {
            shell.current = { ...current, modelSelection: command.modelSelection };
          } else if (command.type === "thread.runtime-mode.set") {
            shell.current = { ...current, runtimeMode: command.runtimeMode };
          } else if (command.type === "thread.interaction-mode.set") {
            shell.current = { ...current, interactionMode: command.interactionMode };
          }
        }
        return (input?.dispatchResult?.(command) ?? {}) as never;
      });
    },
  });
  const store = BotStore.layer.pipe(
    Layer.provideMerge(SqlitePersistence.layerMemory),
    Layer.provideMerge(
      ServerConfig.layerTest(process.cwd(), { prefix: "t3-bots-service-" }).pipe(
        Layer.provideMerge(platform),
      ),
    ),
  );
  return BotService.layer.pipe(
    Layer.provideMerge(store),
    Layer.provide(
      Layer.mergeAll(
        projects,
        managedFolders,
        launch,
        management,
        Layer.mock(ScheduledTaskService.ScheduledTaskService)({ clearBotTasks: () => Effect.void }),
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

it.effect("starts the home thread with bot context, then injects only changed context", () => {
  const launches: Array<CapturedLaunch> = [];
  const sends: Array<CapturedSend> = [];
  return Effect.gen(function* () {
    const service = yield* BotService.BotService;
    const store = yield* BotStore.BotStore;
    const created = yield* service.upsert(botInput);
    assert.equal(created.bot.id, botId);
    yield* store.writeHomeFile({ botId, kind: "soul", content: "Be direct." });
    yield* store.appendMemory({ botId, text: "Prefers focused diffs." });

    const first = yield* service.send(
      { botId, text: "Please review this." },
      { modeCeiling: { runtimeMode: "auto", interactionMode: "plan" } },
    );
    assert.equal(first.threadId, homeThreadId);
    assert.equal(first.delivery, "started");
    assert.equal(first.runId, RunId.make("run:home-1"));
    assert.equal(first.status, "queued");
    assert.equal((yield* store.find(botId))?.homeThreadId, homeThreadId);
    const launch = launches[0];
    assert.equal(launch?.runtimeMode, "auto");
    assert.equal(launch?.interactionMode, "plan");
    assert.equal(launch?.workspaceStrategy.type, "root");
    assert.equal(launch?.createdBy, "user");
    assert.equal(launch?.creationSource, "web");
    assert.equal(launch?.initialText, "Please review this.");

    const firstSnapshot = yield* store.contextSnapshot(botId);
    const association = yield* store.findThreadAssociation(homeThreadId);
    assert.equal(association?.botId, botId);
    assert.equal(association?.kind, "home");
    assert.equal(association?.contextSurface, "home");
    assert.equal(association?.contextHash, firstSnapshot.hash);
    const recordedRuns = yield* store.listRuns({ botId });
    assert.lengthOf(recordedRuns.runs, 1);
    assert.equal(recordedRuns.runs[0]?.sourceKind, "manual");
    assert.equal(recordedRuns.runs[0]?.sourceMessageId, first.messageId);
    assert.equal(recordedRuns.runs[0]?.threadId, homeThreadId);
    assert.equal(recordedRuns.runs[0]?.status, "queued");
    assert.equal(recordedRuns.runs[0]?.contextHash, firstSnapshot.hash);

    const second = yield* service.send({ botId, text: "Follow up." });
    assert.equal(second.threadId, homeThreadId);
    assert.equal(second.delivery, "queued");
    assert.lengthOf(launches, 1);
    const secondSend = sends[0];
    assert.equal(secondSend?.text, "Follow up.");
    assert.equal(secondSend?.mode, "auto");
    assert.equal(secondSend?.threadId, homeThreadId);
    assert.equal(secondSend?.createdBy, "user");
    assert.equal(secondSend?.creationSource, "web");

    yield* service.writeHomeFile({
      botId,
      kind: "soul",
      content: "Now be thorough.",
      expectedRevision: 1,
    });
    yield* service.send({ botId, text: "Check again." });
    const thirdSend = sends[1];
    assert.equal(thirdSend?.text, "Check again.");
    const thirdSnapshot = yield* store.contextSnapshot(botId);
    assert.equal(
      (yield* store.findThreadAssociation(homeThreadId))?.contextHash,
      thirdSnapshot.hash,
    );

    const appended = yield* service.appendMemoryForThread({
      threadId: homeThreadId,
      text: "Remember the release branch.",
    });
    assert.equal(appended.botId, botId);
    assert.include(appended.memory.content, "Remember the release branch.");
    assert.isAbove(appended.memory.revision, 1);
  }).pipe(Effect.provide(testLayer({ launches, sends })));
});

it.effect("validates the bot's project and rejects memory writes from unrelated threads", () =>
  Effect.gen(function* () {
    const service = yield* BotService.BotService;
    const missing = yield* service
      .upsert({ ...botInput, homeProjectId: ProjectId.make("project-missing") })
      .pipe(Effect.flip);
    assert.isTrue(isBotError(missing));
    if (isBotError(missing)) assert.equal(missing.reason, "project_not_found");

    const unrelated = yield* service
      .appendMemoryForThread({
        threadId: ThreadId.make("thread:unknown"),
        text: "Nope",
      })
      .pipe(Effect.flip);
    assert.isTrue(isBotError(unrelated));
    if (isBotError(unrelated)) assert.equal(unrelated.reason, "not_bot_thread");
  }).pipe(Effect.provide(testLayer())),
);

it.effect("blocks messages and mentions while bots are disabled and preserves stored data", () =>
  Effect.gen(function* () {
    const service = yield* BotService.BotService;
    yield* service.upsert(botInput);
    yield* service.upsertItem({ botId, title: "Keep this item", status: "open" });

    const sendFailure = yield* service.send({ botId, text: "Blocked" }).pipe(Effect.flip);
    assert.isTrue(isBotError(sendFailure));
    if (isBotError(sendFailure)) assert.equal(sendFailure.reason, "bots_disabled");

    const mentionFailure = yield* service
      .mention({ targetBotId: botId, sourceThreadId: ThreadId.make("thread:source"), text: "Hi" })
      .pipe(Effect.flip);
    assert.isTrue(isBotError(mentionFailure));
    if (isBotError(mentionFailure)) assert.equal(mentionFailure.reason, "bots_disabled");

    const switchFailure = yield* service
      .switchAgent({ botId, modelSelection: botInput.modelSelection })
      .pipe(Effect.flip);
    assert.isTrue(isBotError(switchFailure));
    if (isBotError(switchFailure)) assert.equal(switchFailure.reason, "bots_disabled");

    assert.lengthOf((yield* service.list()).bots, 1);
    assert.lengthOf((yield* service.listItems({ botId })).items, 1);
  }).pipe(
    Effect.provide(Layer.merge(testLayer(), ServerSettings.layerTest({ botsEnabled: false }))),
  ),
);

it.effect(
  "derives a stable bot id from a command id or clientRequestId for idempotent creates",
  () =>
    Effect.gen(function* () {
      const service = yield* BotService.BotService;
      const first = yield* service.upsert({
        ...botInput,
        id: undefined,
        commandId: CommandId.make("create-bot-once"),
      });
      const replay = yield* service.upsert({
        ...botInput,
        id: undefined,
        commandId: CommandId.make("create-bot-once"),
      });
      assert.equal(replay.bot.id, first.bot.id);
      assert.equal(replay.bot.createdAt, first.bot.createdAt);

      const publicFirst = yield* service.upsert({
        ...botInput,
        id: undefined,
        clientRequestId: "create-bot-client-once",
      });
      const publicReplay = yield* service.upsert({
        ...botInput,
        id: undefined,
        clientRequestId: "create-bot-client-once",
      });
      assert.equal(publicReplay.bot.id, publicFirst.bot.id);
      assert.equal(publicReplay.bot.createdAt, publicFirst.bot.createdAt);
    }).pipe(Effect.provide(testLayer())),
);

it.effect("refuses messaging an existing home thread above the caller's mode ceiling", () => {
  const launches: Array<CapturedLaunch> = [];
  const sends: Array<CapturedSend> = [];
  return Effect.gen(function* () {
    const service = yield* BotService.BotService;
    const store = yield* BotStore.BotStore;
    yield* service.upsert(botInput);
    yield* service.send({ botId, text: "Start home." });
    assert.lengthOf(launches, 1);

    const runtimeRefused = yield* service
      .send(
        { botId, text: "Nope." },
        { modeCeiling: { runtimeMode: "auto", interactionMode: "default" } },
      )
      .pipe(Effect.flip);
    assert.isTrue(isBotError(runtimeRefused));
    if (isBotError(runtimeRefused)) assert.equal(runtimeRefused.reason, "mode_ceiling");

    const interactionRefused = yield* service
      .send(
        { botId, text: "Nope." },
        { modeCeiling: { runtimeMode: "full-access", interactionMode: "plan" } },
      )
      .pipe(Effect.flip);
    assert.isTrue(isBotError(interactionRefused));
    if (isBotError(interactionRefused)) assert.equal(interactionRefused.reason, "mode_ceiling");
    assert.lengthOf(sends, 0);

    const allowed = yield* service.send(
      { botId, text: "Allowed." },
      { modeCeiling: { runtimeMode: "full-access", interactionMode: "default" } },
    );
    assert.equal(allowed.threadId, homeThreadId);
    assert.lengthOf(sends, 1);
    assert.isNotNull(yield* store.findThreadAssociation(homeThreadId));
  }).pipe(Effect.provide(testLayer({ launches, sends })));
});

it.effect("stamps MCP provenance on bot sends and keeps stable ids for a clientRequestId", () => {
  const sends: Array<CapturedSend> = [];
  return Effect.gen(function* () {
    const service = yield* BotService.BotService;
    yield* service.upsert(botInput);
    yield* service.send({ botId, text: "Start home." });
    yield* service.send({
      botId,
      text: "From an agent.",
      clientRequestId: "mcp-send-1",
      createdBy: "agent",
      creationSource: "mcp",
    });
    const first = sends[0];
    assert.equal(first?.createdBy, "agent");
    assert.equal(first?.creationSource, "mcp");
    assert.isTrue(first?.messageId.startsWith("bot-message:") ?? false);
    const association = sends.length;
    assert.equal(association, 1);
    yield* service.send({
      botId,
      text: "From an agent.",
      clientRequestId: "mcp-send-1",
      createdBy: "agent",
      creationSource: "mcp",
    });
    assert.equal(sends[1]?.messageId, first?.messageId);
  }).pipe(Effect.provide(testLayer({ sends })));
});

it.effect("recovers a stale homeThreadId by clearing the binding and launching a new home", () => {
  const launches: Array<CapturedLaunch> = [];
  const shell = { current: defaultShell(homeThreadId) as ShellRecord | null };
  return Effect.gen(function* () {
    const service = yield* BotService.BotService;
    const store = yield* BotStore.BotStore;
    yield* service.upsert(botInput);
    yield* service.send({ botId, text: "First home." });
    assert.equal((yield* store.find(botId))?.homeThreadId, homeThreadId);

    shell.current = {
      ...defaultShell(homeThreadId),
      deletedAt: "2026-11-01T00:00:00.000Z",
    };
    const next = yield* service.send({ botId, text: "Second home." });
    assert.equal(next.threadId, nextThreadId);
    assert.equal((yield* store.find(botId))?.homeThreadId, nextThreadId);
    assert.isNull(yield* store.findThreadAssociation(homeThreadId));
    const moved = yield* store.findThreadAssociation(nextThreadId);
    assert.equal(moved?.botId, botId);
    assert.equal(moved?.kind, "home");
    assert.lengthOf(launches, 2);
  }).pipe(Effect.provide(testLayer({ launches, shell, nextThread: nextThreadId })));
});

it.effect("replaces an archived home thread with a new home thread", () => {
  const launches: Array<CapturedLaunch> = [];
  const sends: Array<CapturedSend> = [];
  const shell = { current: defaultShell(homeThreadId) as ShellRecord | null };
  return Effect.gen(function* () {
    const service = yield* BotService.BotService;
    const store = yield* BotStore.BotStore;
    yield* service.upsert(botInput);
    yield* service.send({ botId, text: "First home." });
    assert.equal((yield* store.find(botId))?.homeThreadId, homeThreadId);

    shell.current = {
      ...defaultShell(homeThreadId),
      archivedAt: "2026-11-01T00:00:00.000Z",
    };
    const next = yield* service.send({ botId, text: "Second home." });
    assert.equal(next.threadId, nextThreadId);
    assert.equal((yield* store.find(botId))?.homeThreadId, nextThreadId);
    assert.isNull(yield* store.findThreadAssociation(homeThreadId));
    assert.equal((yield* store.findThreadAssociation(nextThreadId))?.botId, botId);
    assert.lengthOf(sends, 0);
    assert.lengthOf(launches, 2);
  }).pipe(Effect.provide(testLayer({ launches, sends, shell, nextThread: nextThreadId })));
});

it.effect("keeps persisted bot messages clean and enforces the provider input limit", () => {
  const launches: Array<CapturedLaunch> = [];
  return Effect.gen(function* () {
    const service = yield* BotService.BotService;
    const store = yield* BotStore.BotStore;
    yield* service.upsert(botInput);
    yield* store.writeHomeFile({ botId, kind: "soul", content: "S".repeat(12_000) });
    yield* store.appendMemory({ botId, text: "M".repeat(16_000) });
    const text = "u".repeat(PROVIDER_SEND_TURN_MAX_INPUT_CHARS - 5_000);
    yield* service.send({ botId, text });
    const launched = launches[0];
    assert.equal(launched?.initialText, text);

    yield* store.writeHomeFile({ botId, kind: "soul", content: "Changed soul." });
    const tooLarge = "v".repeat(PROVIDER_SEND_TURN_MAX_INPUT_CHARS + 1);
    const refused = yield* service.send({ botId, text: tooLarge }).pipe(Effect.flip);
    assert.isTrue(isBotError(refused));
    if (isBotError(refused)) assert.equal(refused.reason, "context_too_large");
  }).pipe(Effect.provide(testLayer({ launches })));
});

it.effect(
  "upserts items idempotently, validates waiting fields, and hands off through the service",
  () =>
    Effect.gen(function* () {
      const service = yield* BotService.BotService;
      yield* service.upsert(botInput);
      const first = yield* service.upsertItem({
        botId,
        clientRequestId: "item-once",
        title: "First item",
        status: "open",
      });
      const replay = yield* service.upsertItem({
        botId,
        clientRequestId: "item-once",
        title: "First item",
        status: "open",
      });
      assert.equal(replay.item.id, first.item.id);
      assert.equal(replay.item.createdAt, first.item.createdAt);

      const invalid = yield* service
        .upsertItem({ botId, title: "Waiting", status: "waiting" })
        .pipe(Effect.flip);
      assert.isTrue(isBotError(invalid));
      if (isBotError(invalid)) assert.equal(invalid.reason, "invalid_item");

      const waiting = yield* service.upsertItem({
        botId,
        id: first.item.id,
        title: "First item",
        status: "needs_you",
        waitingReason: "Pick one",
        suggestedReplies: ["A", "B"],
      });
      assert.equal(waiting.item.status, "needs_you");
      assert.deepEqual(waiting.item.suggestedReplies, ["A", "B"]);

      const handed = yield* service.handoffItem({ itemId: first.item.id, to: "user" });
      assert.equal(handed.item.assignee, "user");
      assert.equal(handed.item.waitingReason, "Pick one");
      const handedBack = yield* service.handoffItem({ itemId: first.item.id, to: "bot" });
      assert.equal(handedBack.item.assignee, "bot");
      assert.equal(handedBack.item.status, "in_progress");
      assert.deepEqual(handedBack.item.suggestedReplies, []);

      const listed = yield* service.listItems({ botId });
      assert.lengthOf(listed.items, 1);
      assert.lengthOf(listed.handoffs, 2);

      yield* service.deleteItem({ itemId: first.item.id });
      assert.lengthOf((yield* service.listItems({ botId })).items, 0);
    }).pipe(Effect.provide(testLayer())),
);

it.effect(
  "replies to waiting items answer pending runtime requests and fall back to bot messages",
  () => {
    const dispatches: Array<OrchestrationV2ServerCommand> = [];
    const launches: Array<CapturedLaunch> = [];
    const sourceThreadId = ThreadId.make("thread:item-source");
    const requestId = RuntimeRequestId.make("runtime-request-1");
    const userInputThreadId = ThreadId.make("thread:user-input-source");
    const userInputRequestId = RuntimeRequestId.make("runtime-request-2");
    const createdAt = { epochMillis: 0 } as never;
    const projection = (
      id: RuntimeRequestId,
      requestKind: string,
      item: Record<string, unknown>,
    ) => ({
      runtimeRequests: [
        {
          id,
          nodeId: "node-1",
          providerTurnId: null,
          nativeRequestRef: null,
          kind: requestKind,
          status: "pending",
          responseCapability: {
            type: "live",
            providerSessionId: "session-1",
            supportsFeedback: true,
          },
          createdAt,
        },
      ],
      turnItems: [item],
    });
    return Effect.gen(function* () {
      const service = yield* BotService.BotService;
      yield* service.upsert(botInput);
      const waiting = yield* service.upsertItem({
        botId,
        title: "Deploy staging",
        status: "needs_you",
        waitingReason: "Approve deployment?",
        suggestedReplies: ["approve"],
        sourceThreadId,
        runtimeRequestId: requestId,
      });
      const answered = yield* service.replyItem({
        itemId: waiting.item.id,
        text: "approve",
        clientRequestId: "reply-approve-1",
      });
      assert.equal(answered.item.status, "in_progress");
      assert.deepEqual(answered.item.suggestedReplies, []);
      assert.equal(answered.resolvedRuntimeRequestId, requestId);
      assert.lengthOf(dispatches, 1);
      const approvalDispatch = dispatches[0];
      assert.equal(approvalDispatch?.type, "runtime-request.respond");
      if (approvalDispatch?.type === "runtime-request.respond") {
        assert.equal(approvalDispatch.threadId, sourceThreadId);
        assert.equal(approvalDispatch.requestId, requestId);
        assert.equal(approvalDispatch.decision, "accept");
      }
      const replay = yield* service.replyItem({
        itemId: waiting.item.id,
        text: "approve",
        clientRequestId: "reply-approve-1",
      });
      assert.equal(replay.resolvedRuntimeRequestId, requestId);
      assert.lengthOf(dispatches, 1);

      const question = yield* service.upsertItem({
        botId,
        title: "Choose target",
        status: "waiting",
        waitingReason: "Where should it go?",
        sourceThreadId: userInputThreadId,
        runtimeRequestId: userInputRequestId,
      });
      const questionReply = yield* service.replyItem({
        itemId: question.item.id,
        text: "Production",
        clientRequestId: "reply-question-1",
      });
      assert.equal(questionReply.resolvedRuntimeRequestId, userInputRequestId);
      const questionDispatch = dispatches[1];
      assert.equal(questionDispatch?.type, "runtime-request.respond");
      if (questionDispatch?.type === "runtime-request.respond") {
        assert.deepEqual(questionDispatch.answers, { target: "Production" });
      }

      const fallback = yield* service.upsertItem({
        botId,
        title: "Needs a message",
        status: "needs_you",
        waitingReason: "Anything else?",
      });
      const messaged = yield* service.replyItem({
        itemId: fallback.item.id,
        text: "Continue from the item",
        clientRequestId: "reply-message-1",
      });
      assert.equal(messaged.item.status, "in_progress");
      assert.isUndefined(messaged.resolvedRuntimeRequestId);
      assert.equal(messaged.send?.delivery, "started");
      assert.lengthOf(launches, 1);
      assert.include(launches[0]?.initialText ?? "", "Continue from the item");
    }).pipe(
      Effect.provide(
        testLayer({
          dispatches,
          launches,
          getThreadProjection: (threadId) =>
            Effect.succeed(
              threadId === sourceThreadId
                ? projection(requestId, "command", {
                    type: "approval_request",
                    requestKind: "command",
                    requestId,
                    options: [
                      { decision: "accept", label: "Allow" },
                      { decision: "decline", label: "Deny" },
                    ],
                  })
                : threadId === userInputThreadId
                  ? projection(userInputRequestId, "user_input", {
                      type: "user_input_request",
                      requestId: userInputRequestId,
                      questions: [
                        {
                          id: "target",
                          header: "Target",
                          question: "Where should it go?",
                          options: [
                            { label: "Production", description: "Live" },
                            { label: "Staging", description: "Preview" },
                          ],
                        },
                      ],
                    })
                  : null,
            ),
        }),
      ),
    );
  },
);

it.effect("handoff to the bot respects caller mode ceilings", () => {
  const launches: Array<CapturedLaunch> = [];
  return Effect.gen(function* () {
    const service = yield* BotService.BotService;
    const store = yield* BotStore.BotStore;
    yield* service.upsert(botInput);
    yield* store.setHomeThread({ botId, threadId: homeThreadId, contextHash: "hash" });
    const waiting = yield* service.upsertItem({
      botId,
      title: "Hand back",
      status: "needs_you",
      waitingReason: "Ready for the bot",
    });
    yield* service.handoffItem({ itemId: waiting.item.id, to: "user" });
    const blocked = yield* service
      .handoffItem(
        { itemId: waiting.item.id, to: "bot" },
        { modeCeiling: { runtimeMode: "approval-required", interactionMode: "plan" } },
      )
      .pipe(Effect.flip);
    assert.isTrue(isBotError(blocked));
    if (isBotError(blocked)) assert.equal(blocked.reason, "mode_ceiling");
    assert.lengthOf(launches, 0);
    const item = yield* service.findItem(waiting.item.id);
    assert.equal(item?.status, "needs_you");
  }).pipe(Effect.provide(testLayer({ launches })));
});

it.effect("reconciles waiting items when runtime requests resolve in the background", () =>
  Effect.gen(function* () {
    const sourceThreadId = ThreadId.make("thread:item-event-source");
    const requestId = RuntimeRequestId.make("runtime-request-event");
    const gate = yield* Deferred.make<unknown>();
    let requestStatus = "pending";
    const layer = testLayer({
      domainEvents: Stream.fromEffect(Deferred.await(gate)).pipe(
        Stream.map(() => ({ type: "runtime-request.updated" })),
      ),
      getThreadProjection: () =>
        Effect.sync(() => ({
          runtimeRequests: [
            {
              id: requestId,
              nodeId: "node-1",
              providerTurnId: null,
              nativeRequestRef: null,
              kind: "command",
              status: requestStatus,
              responseCapability: { type: "live", providerSessionId: "session-1" },
              createdAt: { epochMillis: 0 },
            },
          ],
          turnItems: [
            {
              type: "approval_request",
              requestKind: "command",
              requestId,
              options: [{ decision: "accept", label: "Allow" }],
            },
          ],
        })),
    });
    yield* Effect.gen(function* () {
      const service = yield* BotService.BotService;
      yield* service.upsert(botInput);
      const waiting = yield* service.upsertItem({
        botId,
        title: "Waiting on approval",
        status: "needs_you",
        waitingReason: "Approve command",
        sourceThreadId,
        runtimeRequestId: requestId,
      });
      const subscribed = yield* Deferred.make<void>();
      const reconciled = yield* Deferred.make<void>();
      const fiber = yield* service.subscribeItems({ botId }).pipe(
        Stream.tap((result) =>
          result.items.some((item) => item.id === waiting.item.id)
            ? Deferred.succeed(subscribed, undefined).pipe(Effect.asVoid)
            : Effect.void,
        ),
        Stream.filter((result) =>
          result.items.some((item) => item.id === waiting.item.id && item.status === "in_progress"),
        ),
        Stream.runForEach(() => Deferred.succeed(reconciled, undefined).pipe(Effect.asVoid)),
        Effect.forkChild({ startImmediately: true }),
      );
      yield* Deferred.await(subscribed);
      requestStatus = "resolved";
      yield* Deferred.succeed(gate, undefined);
      yield* Deferred.await(reconciled);
      yield* Fiber.interrupt(fiber);
      const item = yield* service.findItem(waiting.item.id);
      assert.equal(item?.status, "in_progress");
      assert.isUndefined(item?.waitingReason);
    }).pipe(Effect.provide(layer));
  }),
);

it.effect(
  "a reply to a waiting item whose runtime request already resolved is sent to the bot",
  () =>
    Effect.gen(function* () {
      const dispatches: Array<OrchestrationV2ServerCommand> = [];
      const launches: Array<CapturedLaunch> = [];
      const sourceThreadId = ThreadId.make("thread:item-stale-source");
      const requestId = RuntimeRequestId.make("runtime-request-stale");
      let requestStatus = "pending";
      const layer = testLayer({
        dispatches,
        launches,
        getThreadProjection: () =>
          Effect.sync(() => ({
            runtimeRequests: [
              {
                id: requestId,
                nodeId: "node-1",
                providerTurnId: null,
                nativeRequestRef: null,
                kind: "command",
                status: requestStatus,
                responseCapability: { type: "live", providerSessionId: "session-1" },
                createdAt: { epochMillis: 0 },
              },
            ],
            turnItems: [
              {
                type: "approval_request",
                requestKind: "command",
                requestId,
                options: [{ decision: "accept", label: "Allow" }],
              },
            ],
          })),
      });
      yield* Effect.gen(function* () {
        const service = yield* BotService.BotService;
        yield* service.upsert(botInput);
        const waiting = yield* service.upsertItem({
          botId,
          title: "Approve deploy",
          status: "needs_you",
          waitingReason: "Approve command",
          sourceThreadId,
        });
        requestStatus = "resolved";
        const replied = yield* service.replyItem({
          itemId: waiting.item.id,
          text: "Continue after the approval",
          clientRequestId: "reply-stale-1",
        });
        assert.equal(replied.item.status, "in_progress");
        assert.isUndefined(replied.resolvedRuntimeRequestId);
        assert.isDefined(replied.send);
        assert.lengthOf(dispatches, 0);
        assert.lengthOf(launches, 1);
        assert.include(launches[0]?.initialText ?? "", "Continue after the approval");
      }).pipe(Effect.provide(layer));
    }),
);

it.effect(
  "mentions start a bot worker thread with bot context, source provenance and stable ids",
  () => {
    const launches: Array<CapturedLaunch> = [];
    const sourceThreadId = ThreadId.make("thread:source");
    const workerThreadId = ThreadId.make("thread:worker-mention");
    const shell = { current: defaultShell(sourceThreadId) as ShellRecord | null };
    return Effect.gen(function* () {
      const service = yield* BotService.BotService;
      const store = yield* BotStore.BotStore;
      yield* service.upsert(botInput);
      yield* store.writeHomeFile({ botId, kind: "soul", content: "Be direct." });

      const mentioned = yield* service.mention(
        {
          targetBotId: botId,
          sourceThreadId,
          text: "Please check this PR.",
          clientRequestId: "mention-1",
        },
        { modeCeiling: { runtimeMode: "auto", interactionMode: "plan" } },
      );
      assert.equal(mentioned.botId, botId);
      assert.equal(mentioned.threadId, workerThreadId);
      assert.equal(mentioned.sourceThreadId, sourceThreadId);
      assert.equal(mentioned.delivery, "started");
      assert.equal(mentioned.status, "queued");
      assert.equal(mentioned.runId, RunId.make("run:home-1"));
      assert.isTrue(mentioned.messageId.startsWith("bot-message:"));

      const linkedItems = yield* service.listItems({ botId });
      assert.lengthOf(linkedItems.items, 1);
      assert.equal(linkedItems.items[0]?.id, mentioned.itemId);
      assert.equal(linkedItems.items[0]?.title, "Please check this PR.");
      assert.equal(linkedItems.items[0]?.body, "Please check this PR.");
      assert.equal(linkedItems.items[0]?.status, "in_progress");
      assert.equal(linkedItems.items[0]?.assignee, "bot");
      assert.equal(linkedItems.items[0]?.sourceThreadId, sourceThreadId);

      const launch = launches[0];
      assert.equal(launch?.projectId, projectId);
      assert.equal(launch?.messageId, mentioned.messageId);
      assert.equal(launch?.senderThreadId, sourceThreadId);
      assert.equal(launch?.runtimeMode, "auto");
      assert.equal(launch?.interactionMode, "plan");
      assert.equal(launch?.createdBy, "user");
      assert.equal(launch?.creationSource, "web");
      assert.equal(launch?.workspaceStrategy.type, "root");
      assert.equal(launch?.initialText, "Please check this PR.");

      const snapshot = yield* store.contextSnapshot(botId);
      const association = yield* store.findThreadAssociation(workerThreadId);
      assert.equal(association?.botId, botId);
      assert.equal(association?.kind, "worker");
      assert.equal(association?.contextSurface, "mention");
      assert.equal(association?.contextHash, snapshot.hash);
      assert.equal(association?.sourceThreadId, sourceThreadId);
      assert.isNull((yield* store.find(botId))?.homeThreadId);
      const recorded = yield* store.listRuns({ botId });
      assert.lengthOf(recorded.runs, 1);
      assert.equal(recorded.runs[0]?.sourceKind, "mention");
      assert.equal(recorded.runs[0]?.sourceMessageId, mentioned.messageId);
      assert.equal(recorded.runs[0]?.sourceThreadId, sourceThreadId);
      assert.equal(recorded.runs[0]?.threadId, workerThreadId);
      assert.equal(recorded.runs[0]?.status, "queued");
      assert.equal(recorded.runs[0]?.contextHash, snapshot.hash);

      const replay = yield* service.mention(
        {
          targetBotId: botId,
          sourceThreadId,
          text: "Please check this PR.",
          clientRequestId: "mention-1",
        },
        { modeCeiling: { runtimeMode: "auto", interactionMode: "plan" } },
      );
      assert.equal(replay.threadId, mentioned.threadId);
      assert.equal(replay.messageId, mentioned.messageId);
      assert.equal(replay.itemId, mentioned.itemId);
      assert.lengthOf((yield* service.listItems({ botId })).items, 1);
      assert.equal(launches[1]?.messageId, launches[0]?.messageId);
      assert.equal(launches[1]?.runtimeMode, "auto");
      assert.equal(launches[1]?.interactionMode, "plan");
      assert.isTrue(launches[0]?.commandId.startsWith("bot-mention:") ?? false);

      yield* service.mention({
        targetBotId: botId,
        sourceThreadId,
        text: "From an agent.",
        clientRequestId: "mention-2",
        createdBy: "agent",
        creationSource: "mcp",
      });
      assert.equal(launches[2]?.createdBy, "agent");
      assert.equal(launches[2]?.creationSource, "mcp");

      const missingSource = yield* service
        .mention({
          targetBotId: botId,
          sourceThreadId: ThreadId.make("thread:missing"),
          text: "Hello",
        })
        .pipe(Effect.flip);
      assert.isTrue(isBotError(missingSource));
      if (isBotError(missingSource)) assert.equal(missingSource.reason, "source_thread_not_found");

      const missingBot = yield* service
        .mention({
          targetBotId: BotId.make("bot-missing"),
          sourceThreadId,
          text: "Hello",
        })
        .pipe(Effect.flip);
      assert.isTrue(isBotError(missingBot));
      if (isBotError(missingBot)) assert.equal(missingBot.reason, "not_found");

      shell.current = {
        ...defaultShell(sourceThreadId),
        projectId: ProjectId.make("project-other"),
      };
      const foreignSource = yield* service
        .mention({
          targetBotId: botId,
          sourceThreadId,
          text: "Hello from another project",
        })
        .pipe(Effect.flip);
      assert.isTrue(isBotError(foreignSource));
      if (isBotError(foreignSource)) assert.equal(foreignSource.reason, "project_mismatch");

      shell.current = {
        ...defaultShell(sourceThreadId),
        deletedAt: "2026-11-01T00:00:00.000Z",
      };
      const deletedSource = yield* service
        .mention({
          targetBotId: botId,
          sourceThreadId,
          text: "Hello again",
        })
        .pipe(Effect.flip);
      assert.isTrue(isBotError(deletedSource));
      if (isBotError(deletedSource)) assert.equal(deletedSource.reason, "source_thread_not_found");
    }).pipe(
      Effect.provide(
        testLayer({
          launches,
          sourceThreadId,
          firstThread: workerThreadId,
          nextThread: workerThreadId,
          shell,
        }),
      ),
    );
  },
);

it.effect("fails closed for worktree launches on non-Git and Scratch projects", () =>
  Effect.gen(function* () {
    const sourceThreadId = ThreadId.make("thread:source-worktree");
    for (const scenario of [
      { nonGitProject: true, scratchProject: false },
      { nonGitProject: false, scratchProject: true },
    ]) {
      const launches: Array<CapturedLaunch> = [];
      yield* Effect.gen(function* () {
        const service = yield* BotService.BotService;
        yield* service.upsert({
          ...botInput,
          workspaceStrategy: { type: "worktree", baseRef: "main" },
        });
        const refusedSend = yield* service.send({ botId, text: "Start home." }).pipe(Effect.flip);
        assert.isTrue(isBotError(refusedSend));
        if (isBotError(refusedSend)) assert.equal(refusedSend.reason, "worktree_unavailable");
        const refusedMention = yield* service
          .mention({ targetBotId: botId, sourceThreadId, text: "Check this." })
          .pipe(Effect.flip);
        assert.isTrue(isBotError(refusedMention));
        if (isBotError(refusedMention)) {
          assert.equal(refusedMention.reason, "worktree_unavailable");
        }
        assert.lengthOf(launches, 0);
      }).pipe(Effect.provide(testLayer({ launches, sourceThreadId, ...scenario })));
    }
  }),
);

it.effect(
  "defaults omitted follow-up policy to steer, queues under queue policy, and honors explicit modes",
  () => {
    const launches: Array<CapturedLaunch> = [];
    const sends: Array<CapturedSend> = [];
    return Effect.gen(function* () {
      const service = yield* BotService.BotService;
      const store = yield* BotStore.BotStore;
      yield* service.upsert(botInput);
      yield* service.send({ botId, text: "Start home." });
      assert.lengthOf(launches, 1);

      yield* service.send({ botId, text: "Default follow-up." });
      assert.equal(sends[0]?.mode, "auto");
      yield* service.send({ botId, text: "Auto follow-up.", mode: "auto" });
      assert.equal(sends[1]?.mode, "auto");
      yield* service.send({ botId, text: "Explicit steer.", mode: "steer" });
      assert.equal(sends[2]?.mode, "steer");
      yield* service.send({ botId, text: "Explicit restart.", mode: "restart" });
      assert.equal(sends[3]?.mode, "restart");

      yield* service.upsert({ ...botInput, followUpPolicy: "queue" });
      assert.equal((yield* store.find(botId))?.followUpPolicy, "queue");
      yield* service.upsert(botInput);
      assert.equal((yield* store.find(botId))?.followUpPolicy, "queue");
      yield* service.send({ botId, text: "Queue policy default." });
      assert.equal(sends[4]?.mode, "queue");
      yield* service.send({ botId, text: "Auto under queue policy.", mode: "auto" });
      assert.equal(sends[5]?.mode, "queue");
      yield* service.send({ botId, text: "Explicit steer under queue policy.", mode: "steer" });
      assert.equal(sends[6]?.mode, "steer");

      yield* service.upsert({ ...botInput, followUpPolicy: "steer" });
      assert.equal((yield* store.find(botId))?.followUpPolicy, "steer");
      yield* service.upsert(botInput);
      assert.equal((yield* store.find(botId))?.followUpPolicy, "steer");
      yield* service.send({ botId, text: "Steer policy default." });
      assert.equal(sends[7]?.mode, "auto");
      yield* service.send({ botId, text: "Queue under steer policy.", mode: "queue" });
      assert.equal(sends[8]?.mode, "queue");
    }).pipe(Effect.provide(testLayer({ launches, sends })));
  },
);

it.effect("associates worker threads spawned from a bot thread", () =>
  Effect.gen(function* () {
    const service = yield* BotService.BotService;
    const store = yield* BotStore.BotStore;
    yield* service.upsert(botInput);
    yield* store.recordThreadAssociation({
      threadId: homeThreadId,
      botId,
      kind: "home",
      contextHash: "hash",
    });
    const workerId = ThreadId.make("thread:worker-1");
    yield* service.recordWorkerThreadFromParent({
      parentThreadId: homeThreadId,
      threadId: workerId,
    });
    const worker = yield* store.findThreadAssociation(workerId);
    assert.equal(worker?.botId, botId);
    assert.equal(worker?.kind, "worker");
    assert.isNull(worker?.contextHash);

    const unrelated = ThreadId.make("thread:worker-2");
    yield* service.recordWorkerThreadFromParent({
      parentThreadId: ThreadId.make("thread:unrelated"),
      threadId: unrelated,
    });
    assert.isNull(yield* store.findThreadAssociation(unrelated));
  }).pipe(Effect.provide(testLayer())),
);

it.effect(
  "switches defaults and dispatches only changed commands to the active home thread",
  () => {
    const dispatches: Array<OrchestrationV2ServerCommand> = [];
    const shell = { current: defaultShell(homeThreadId) as ShellRecord | null };
    return Effect.gen(function* () {
      const service = yield* BotService.BotService;
      const store = yield* BotStore.BotStore;
      yield* service.upsert(botInput);
      yield* store.setHomeThread({ botId, threadId: homeThreadId, contextHash: "hash" });

      const switched = yield* service.switchAgent({
        botId,
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.1" },
        runtimeMode: "full-access",
        interactionMode: "default",
      });
      assert.equal(switched.threadId, homeThreadId);
      assert.isTrue(switched.appliedToThread);
      assert.equal(switched.bot.modelSelection.model, "gpt-5.1");
      assert.deepEqual(
        dispatches.map((command) => command.type),
        ["thread.model-selection.set"],
      );
      const modelCommand = dispatches[0];
      if (modelCommand?.type === "thread.model-selection.set") {
        assert.equal(modelCommand.threadId, homeThreadId);
        assert.equal(modelCommand.modelSelection.model, "gpt-5.1");
      }

      const unchanged = yield* service.switchAgent({
        botId,
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.1" },
        runtimeMode: "full-access",
        interactionMode: "default",
      });
      assert.equal(unchanged.threadId, homeThreadId);
      assert.isTrue(unchanged.appliedToThread);
      assert.lengthOf(dispatches, 1);

      shell.current = { ...defaultShell(homeThreadId), runtimeMode: "auto" };
      const lowered = yield* service.switchAgent(
        {
          botId,
          modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.2" },
          runtimeMode: "approval-required",
          interactionMode: "plan",
          clientRequestId: "switch-lower",
        },
        { modeCeiling: { runtimeMode: "auto", interactionMode: "default" } },
      );
      assert.equal(lowered.bot.modelSelection.model, "gpt-5.2");
      assert.equal(lowered.bot.runtimeMode, "approval-required");
      assert.equal(lowered.bot.interactionMode, "plan");
      assert.deepEqual(
        dispatches.slice(1).map((command) => command.type),
        ["thread.model-selection.set", "thread.runtime-mode.set", "thread.interaction-mode.set"],
      );
      const runtimeCommand = dispatches[2];
      if (runtimeCommand?.type === "thread.runtime-mode.set") {
        assert.equal(runtimeCommand.runtimeMode, "approval-required");
      }
      const interactionCommand = dispatches[3];
      if (interactionCommand?.type === "thread.interaction-mode.set") {
        assert.equal(interactionCommand.interactionMode, "plan");
      }
      const loweredCommandIds = dispatches.slice(1).map((command) => command.commandId);
      assert.deepEqual(
        loweredCommandIds.map((commandId) => commandId.split(":")[2]),
        ["model", "runtime", "interaction"],
      );

      shell.current = { ...defaultShell(homeThreadId), runtimeMode: "auto" };
      yield* service.switchAgent(
        {
          botId,
          modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.2" },
          runtimeMode: "approval-required",
          interactionMode: "plan",
          clientRequestId: "switch-lower",
        },
        { modeCeiling: { runtimeMode: "auto", interactionMode: "default" } },
      );
      assert.deepEqual(
        dispatches.slice(4).map((command) => command.commandId),
        loweredCommandIds,
      );
    }).pipe(Effect.provide(testLayer({ dispatches, shell })));
  },
);

it.effect(
  "lowering bot defaults updates a live home thread and later sends use the lower mode",
  () => {
    const dispatches: Array<OrchestrationV2ServerCommand> = [];
    const launches: Array<CapturedLaunch> = [];
    const sends: Array<CapturedSend> = [];
    const shell = { current: defaultShell(homeThreadId) as ShellRecord | null };
    return Effect.gen(function* () {
      const service = yield* BotService.BotService;
      yield* service.upsert(botInput);
      yield* service.send({ botId, text: "Start home." });
      assert.lengthOf(launches, 1);

      yield* service.upsert({
        ...botInput,
        runtimeMode: "approval-required",
        interactionMode: "plan",
      });
      assert.deepEqual(
        dispatches.map((command) => command.type),
        ["thread.runtime-mode.set", "thread.interaction-mode.set"],
      );
      const runtimeCommand = dispatches[0];
      if (runtimeCommand?.type === "thread.runtime-mode.set") {
        assert.equal(runtimeCommand.runtimeMode, "approval-required");
        assert.equal(runtimeCommand.threadId, homeThreadId);
      }
      const interactionCommand = dispatches[1];
      if (interactionCommand?.type === "thread.interaction-mode.set") {
        assert.equal(interactionCommand.interactionMode, "plan");
      }
      assert.equal(shell.current?.runtimeMode, "approval-required");
      assert.equal(shell.current?.interactionMode, "plan");

      yield* service.send(
        { botId, text: "Follow up at the lower mode." },
        { modeCeiling: { runtimeMode: "auto", interactionMode: "plan" } },
      );
      assert.lengthOf(sends, 1);

      shell.current = defaultShell(homeThreadId);
      yield* service.send(
        { botId, text: "Repair stale thread modes before sending." },
        { modeCeiling: { runtimeMode: "auto", interactionMode: "plan" } },
      );
      assert.lengthOf(sends, 2);
      assert.equal(shell.current?.runtimeMode, "approval-required");
      assert.equal(shell.current?.interactionMode, "plan");
      assert.deepEqual(
        dispatches.slice(2).map((command) => command.type),
        ["thread.runtime-mode.set", "thread.interaction-mode.set"],
      );
    }).pipe(Effect.provide(testLayer({ dispatches, launches, sends, shell })));
  },
);

it.effect("updates only bot defaults when the home thread is archived, deleted, or missing", () => {
  const dispatches: Array<OrchestrationV2ServerCommand> = [];
  const shell = { current: defaultShell(homeThreadId) as ShellRecord | null };
  const noHomeBotId = BotId.make("bot-service-no-home");
  return Effect.gen(function* () {
    const service = yield* BotService.BotService;
    const store = yield* BotStore.BotStore;
    yield* service.upsert(botInput);
    yield* store.setHomeThread({ botId, threadId: homeThreadId, contextHash: "hash" });
    shell.current = {
      ...defaultShell(homeThreadId),
      archivedAt: "2026-11-01T00:00:00.000Z",
    };
    const archived = yield* service.switchAgent({
      botId,
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.1" },
    });
    assert.isNull(archived.threadId);
    assert.isFalse(archived.appliedToThread);
    assert.equal(archived.bot.modelSelection.model, "gpt-5.1");
    assert.lengthOf(dispatches, 0);

    shell.current = {
      ...defaultShell(homeThreadId),
      deletedAt: "2026-11-01T00:00:00.000Z",
    };
    const deleted = yield* service.switchAgent({
      botId,
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.2" },
    });
    assert.isNull(deleted.threadId);
    assert.isFalse(deleted.appliedToThread);
    assert.equal(deleted.bot.modelSelection.model, "gpt-5.2");
    assert.lengthOf(dispatches, 0);

    yield* service.upsert({ ...botInput, id: noHomeBotId });
    const noHome = yield* service.switchAgent({
      botId: noHomeBotId,
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.3" },
    });
    assert.isNull(noHome.threadId);
    assert.isFalse(noHome.appliedToThread);
    assert.equal(noHome.bot.modelSelection.model, "gpt-5.3");
    assert.lengthOf(dispatches, 0);
  }).pipe(Effect.provide(testLayer({ dispatches, shell })));
});

it.effect("reports agent_switch_failed and keeps bot defaults when dispatch fails", () => {
  const dispatches: Array<OrchestrationV2ServerCommand> = [];
  const dispatchFailure: { current: unknown } = { current: null };
  const shell = { current: defaultShell(homeThreadId) as ShellRecord | null };
  return Effect.gen(function* () {
    const service = yield* BotService.BotService;
    const store = yield* BotStore.BotStore;
    yield* service.upsert(botInput);
    yield* store.setHomeThread({ botId, threadId: homeThreadId, contextHash: "hash" });
    dispatchFailure.current = new Error("dispatch failed");
    const failed = yield* service
      .switchAgent({
        botId,
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.1" },
        runtimeMode: "auto",
      })
      .pipe(Effect.flip);
    assert.isTrue(isBotError(failed));
    if (isBotError(failed)) assert.equal(failed.reason, "agent_switch_failed");
    assert.lengthOf(dispatches, 1);
    const bot = yield* store.find(botId);
    assert.equal(bot?.modelSelection.model, "gpt-5");
    assert.equal(bot?.runtimeMode, "full-access");
  }).pipe(Effect.provide(testLayer({ dispatches, dispatchFailure, shell })));
});

it.effect("finishes a manual bot run when its thread run completes", () => {
  const launches: Array<CapturedLaunch> = [];
  const sends: Array<CapturedSend> = [];
  return Effect.gen(function* () {
    const service = yield* BotService.BotService;
    const store = yield* BotStore.BotStore;
    yield* service.upsert(botInput);
    const completed = yield* Deferred.make<void>();
    const subscriber = yield* store.subscribeRuns({ botId }).pipe(
      Stream.runForEach(({ runs }) =>
        runs.some((run) => run.status === "succeeded")
          ? Deferred.succeed(completed, undefined)
          : Effect.void,
      ),
      Effect.forkChild({ startImmediately: true }),
    );
    const sent = yield* service.send({ botId, text: "Run this." });
    yield* Deferred.await(completed);
    yield* Fiber.interrupt(subscriber);
    const run = (yield* store.listRuns({ botId })).runs.find(
      (candidate) => candidate.sourceMessageId === sent.messageId,
    );
    assert.equal(run?.status, "succeeded");
    assert.isNotNull(run?.finishedAt);
  }).pipe(
    Effect.provide(
      testLayer({
        launches,
        sends,
        waitForThread: (waited) =>
          Effect.succeed({
            threadId: waited.threadId,
            run: { id: waited.runId, status: "completed", userMessageId: "" },
            timedOut: false,
          }),
      }),
    ),
  );
});

it.effect("preserves concurrent bot edits when switching the home thread agent", () => {
  const dispatches: Array<OrchestrationV2ServerCommand> = [];
  const shell = { current: defaultShell(homeThreadId) as ShellRecord | null };
  const concurrent: { upsert?: () => Effect.Effect<void> } = {};
  return Effect.gen(function* () {
    const service = yield* BotService.BotService;
    const store = yield* BotStore.BotStore;
    yield* service.upsert(botInput);
    yield* store.setHomeThread({ botId, threadId: homeThreadId, contextHash: "hash" });
    concurrent.upsert = () =>
      store
        .upsert({
          ...botInput,
          id: botId,
          name: "Renamed while switching",
          purpose: "Updated purpose",
          settings: { note: "kept" },
        })
        .pipe(Effect.asVoid, Effect.orDie);
    const switched = yield* service.switchAgent({
      botId,
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.1" },
    });
    assert.equal(switched.bot.name, "Renamed while switching");
    assert.equal(switched.bot.purpose, "Updated purpose");
    assert.deepEqual(switched.bot.settings, { note: "kept" });
    assert.equal(switched.bot.modelSelection.model, "gpt-5.1");
    const stored = yield* store.find(botId);
    assert.equal(stored?.name, "Renamed while switching");
    assert.deepEqual(stored?.settings, { note: "kept" });
  }).pipe(
    Effect.provide(
      testLayer({
        dispatches,
        shell,
        onDispatch: () => concurrent.upsert?.() ?? Effect.void,
      }),
    ),
  );
});

it.effect("enforces caller mode ceilings without downgrading omitted bot defaults", () => {
  const dispatches: Array<OrchestrationV2ServerCommand> = [];
  const shell = {
    current: {
      ...defaultShell(homeThreadId),
      runtimeMode: "auto" as const,
      interactionMode: "plan" as const,
    } as ShellRecord | null,
  };
  return Effect.gen(function* () {
    const service = yield* BotService.BotService;
    const store = yield* BotStore.BotStore;
    yield* service.upsert(botInput);
    yield* store.setHomeThread({ botId, threadId: homeThreadId, contextHash: "hash" });
    const switched = yield* service.switchAgent(
      {
        botId,
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.1" },
      },
      { modeCeiling: { runtimeMode: "auto", interactionMode: "plan" } },
    );
    assert.equal(switched.bot.modelSelection.model, "gpt-5.1");
    assert.equal(switched.bot.runtimeMode, "full-access");
    assert.equal(switched.bot.interactionMode, "default");
    assert.deepEqual(
      dispatches.map((command) => command.type),
      ["thread.model-selection.set"],
    );

    const raised = yield* service
      .switchAgent(
        {
          botId,
          modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.2" },
          runtimeMode: "full-access",
        },
        { modeCeiling: { runtimeMode: "auto", interactionMode: "plan" } },
      )
      .pipe(Effect.flip);
    assert.isTrue(isBotError(raised));
    if (isBotError(raised)) assert.equal(raised.reason, "mode_ceiling");
    assert.equal((yield* store.find(botId))?.modelSelection.model, "gpt-5.1");
    assert.lengthOf(dispatches, 1);

    shell.current = defaultShell(homeThreadId);
    const aboveThread = yield* service
      .switchAgent(
        {
          botId,
          modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.2" },
        },
        { modeCeiling: { runtimeMode: "auto", interactionMode: "plan" } },
      )
      .pipe(Effect.flip);
    assert.isTrue(isBotError(aboveThread));
    if (isBotError(aboveThread)) assert.equal(aboveThread.reason, "mode_ceiling");
    assert.equal((yield* store.find(botId))?.modelSelection.model, "gpt-5.1");
    assert.lengthOf(dispatches, 1);
  }).pipe(Effect.provide(testLayer({ dispatches, shell })));
});

it.effect("keeps each pending runtime request available to only one waiting item", () => {
  const dispatches: Array<OrchestrationV2ServerCommand> = [];
  const launches: Array<CapturedLaunch> = [];
  const sourceThreadId = ThreadId.make("thread:claimed-request-source");
  const requestId = RuntimeRequestId.make("runtime-request-claimed");
  const projection = {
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
        options: [{ decision: "accept", label: "Allow" }],
      },
    ],
  };
  return Effect.gen(function* () {
    const service = yield* BotService.BotService;
    const store = yield* BotStore.BotStore;
    yield* service.upsert(botInput);
    const first = yield* service.upsertItem({
      botId,
      title: "First approval",
      status: "needs_you",
      waitingReason: "Approve command",
      sourceThreadId,
      runtimeRequestId: requestId,
    });
    const second = yield* service.upsertItem({
      botId,
      title: "Second approval",
      status: "needs_you",
      waitingReason: "Approve command too",
      sourceThreadId,
    });
    assert.equal((yield* store.findItemRequest(first.item.id))?.requestId, requestId);
    assert.isNull(yield* store.findItemRequest(second.item.id));

    const secondReply = yield* service.replyItem({
      itemId: second.item.id,
      text: "Approve",
      clientRequestId: "second-claim-reply",
    });
    assert.isUndefined(secondReply.resolvedRuntimeRequestId);
    assert.lengthOf(dispatches, 0);
    assert.lengthOf(launches, 1);

    const firstReply = yield* service.replyItem({
      itemId: first.item.id,
      text: "Approve",
      clientRequestId: "first-claim-reply",
    });
    assert.equal(firstReply.resolvedRuntimeRequestId, requestId);
    assert.lengthOf(dispatches, 1);
    const respond = dispatches[0];
    assert.equal(respond?.type, "runtime-request.respond");
    if (respond?.type === "runtime-request.respond") {
      assert.equal(respond.requestId, requestId);
      assert.equal(respond.decision, "accept");
    }
  }).pipe(
    Effect.provide(
      testLayer({
        dispatches,
        launches,
        getThreadProjection: (threadId) =>
          Effect.succeed(threadId === sourceThreadId ? projection : null),
      }),
    ),
  );
});

it.effect("keeps waiting item request associations across transient projection failures", () => {
  const sourceThreadId = ThreadId.make("thread:transient-request-source");
  const requestId = RuntimeRequestId.make("runtime-request-transient");
  let mode: "fail" | "pending" | "resolved" = "pending";
  const projection = () => ({
    runtimeRequests: [
      {
        id: requestId,
        nodeId: "node-1",
        providerTurnId: null,
        nativeRequestRef: null,
        kind: "command",
        status: mode === "resolved" ? "resolved" : "pending",
        responseCapability: { type: "live", providerSessionId: "session-1" },
        createdAt: { epochMillis: 0 },
      },
    ],
    turnItems: [
      {
        type: "approval_request",
        requestKind: "command",
        requestId,
        options: [{ decision: "accept", label: "Allow" }],
      },
    ],
  });
  return Effect.gen(function* () {
    const service = yield* BotService.BotService;
    const store = yield* BotStore.BotStore;
    yield* service.upsert(botInput);
    const waiting = yield* service.upsertItem({
      botId,
      title: "Approve transiently",
      status: "needs_you",
      waitingReason: "Approve command",
      sourceThreadId,
      runtimeRequestId: requestId,
    });
    assert.equal((yield* store.findItemRequest(waiting.item.id))?.requestId, requestId);

    mode = "fail";
    yield* service.listItems({ botId });
    assert.equal((yield* store.findItemRequest(waiting.item.id))?.requestId, requestId);
  }).pipe(
    Effect.provide(
      testLayer({
        getThreadProjection: (threadId) =>
          threadId === sourceThreadId
            ? mode === "fail"
              ? Effect.die("projection unavailable")
              : Effect.sync(projection)
            : Effect.succeed(null),
      }),
    ),
  );
});

it.effect("clears a waiting item request association when its source thread changes", () => {
  const sourceThreadId = ThreadId.make("thread:association-source");
  const nextThreadId = ThreadId.make("thread:association-next");
  const requestId = RuntimeRequestId.make("runtime-request-association-source");
  const projection = {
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
        options: [{ decision: "accept", label: "Allow" }],
      },
    ],
  };
  return Effect.gen(function* () {
    const service = yield* BotService.BotService;
    const store = yield* BotStore.BotStore;
    yield* service.upsert(botInput);
    const waiting = yield* service.upsertItem({
      botId,
      title: "Approve source",
      status: "needs_you",
      waitingReason: "Approve command",
      sourceThreadId,
      runtimeRequestId: requestId,
    });
    assert.equal((yield* store.findItemRequest(waiting.item.id))?.requestId, requestId);

    const moved = yield* service.upsertItem({
      id: waiting.item.id,
      botId,
      title: "Approve moved source",
      status: "needs_you",
      waitingReason: "Approve command",
      sourceThreadId: nextThreadId,
    });
    assert.equal(moved.item.sourceThreadId, nextThreadId);
    assert.isNull(yield* store.findItemRequest(waiting.item.id));
  }).pipe(
    Effect.provide(
      testLayer({
        getThreadProjection: (threadId) =>
          Effect.succeed(threadId === sourceThreadId ? projection : null),
      }),
    ),
  );
});

it.effect(
  "fails a reply without consuming the item when the source projection is unavailable",
  () => {
    const sourceThreadId = ThreadId.make("thread:reply-projection-failure");
    const requestId = RuntimeRequestId.make("runtime-request-reply-projection-failure");
    let unavailable = false;
    const projection = {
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
          options: [{ decision: "accept", label: "Allow" }],
        },
      ],
    };
    return Effect.gen(function* () {
      const service = yield* BotService.BotService;
      const store = yield* BotStore.BotStore;
      yield* service.upsert(botInput);
      const waiting = yield* service.upsertItem({
        botId,
        title: "Approve unavailable",
        status: "needs_you",
        waitingReason: "Approve command",
        sourceThreadId,
        runtimeRequestId: requestId,
      });
      unavailable = true;
      const failed = yield* service
        .replyItem({
          itemId: waiting.item.id,
          text: "Approve",
          clientRequestId: "reply-projection-failure",
        })
        .pipe(Effect.flip);
      assert.isTrue(isBotError(failed));
      if (isBotError(failed)) assert.equal(failed.reason, "reply_failed");
      const unchanged = yield* store.findItem(waiting.item.id);
      assert.equal(unchanged?.status, "needs_you");
      assert.equal((yield* store.findItemRequest(waiting.item.id))?.requestId, requestId);
    }).pipe(
      Effect.provide(
        testLayer({
          getThreadProjection: (threadId) =>
            threadId === sourceThreadId
              ? unavailable
                ? Effect.die("projection unavailable")
                : Effect.succeed(projection)
              : Effect.succeed(null),
        }),
      ),
    );
  },
);

it.effect("reads one projection snapshot when reconciling waiting item requests", () => {
  const sourceThreadId = ThreadId.make("thread:single-snapshot-source");
  const requestId = RuntimeRequestId.make("runtime-request-snapshot");
  let reads = 0;
  let mode: "flip" | "resolved" = "flip";
  const projection = (status: string) => ({
    runtimeRequests: [
      {
        id: requestId,
        nodeId: "node-1",
        providerTurnId: null,
        nativeRequestRef: null,
        kind: "command",
        status,
        responseCapability: { type: "live", providerSessionId: "session-1" },
        createdAt: { epochMillis: 0 },
      },
    ],
    turnItems: [
      {
        type: "approval_request",
        requestKind: "command",
        requestId,
        options: [{ decision: "accept", label: "Allow" }],
      },
    ],
  });
  return Effect.gen(function* () {
    const service = yield* BotService.BotService;
    const store = yield* BotStore.BotStore;
    yield* service.upsert(botInput);
    const waiting = yield* service.upsertItem({
      botId,
      title: "Approve snapshot",
      status: "needs_you",
      waitingReason: "Approve command",
      sourceThreadId,
      runtimeRequestId: requestId,
    });
    reads = 0;
    mode = "flip";
    yield* service.listItems({ botId });
    assert.equal(reads, 1);
    assert.equal((yield* store.findItemRequest(waiting.item.id))?.requestId, requestId);
  }).pipe(
    Effect.provide(
      testLayer({
        getThreadProjection: (threadId) => {
          if (threadId !== sourceThreadId) return Effect.succeed(null);
          reads += 1;
          if (mode === "flip") {
            mode = "resolved";
            return Effect.succeed(projection("pending"));
          }
          return Effect.succeed(projection("resolved"));
        },
      }),
    ),
  );
});

it.effect("reconciles an item reply only after its in-flight completion commits", () => {
  const dispatches: Array<OrchestrationV2ServerCommand> = [];
  const sourceThreadId = ThreadId.make("thread:reply-race-source");
  const requestId = RuntimeRequestId.make("runtime-request-reply-race");
  let status = "pending";
  return Effect.gen(function* () {
    const eventGate = yield* Deferred.make<void>();
    const releaseDispatch = yield* Deferred.make<void>();
    const dispatchStarted = yield* Deferred.make<void>();
    const layer = testLayer({
      dispatches,
      onDispatch: (command) =>
        command.type === "runtime-request.respond"
          ? Deferred.succeed(dispatchStarted, undefined).pipe(
              Effect.andThen(Deferred.await(releaseDispatch)),
            )
          : Effect.void,
      domainEvents: Stream.fromEffect(Deferred.await(eventGate)).pipe(
        Stream.map(() => ({ type: "runtime-request.updated" })),
      ),
      getThreadProjection: (threadId) =>
        Effect.succeed(
          threadId === sourceThreadId
            ? {
                runtimeRequests: [
                  {
                    id: requestId,
                    nodeId: "node-1",
                    providerTurnId: null,
                    nativeRequestRef: null,
                    kind: "command",
                    status,
                    responseCapability: { type: "live", providerSessionId: "session-1" },
                    createdAt: { epochMillis: 0 },
                  },
                ],
                turnItems: [
                  {
                    type: "approval_request",
                    requestKind: "command",
                    requestId,
                    options: [{ decision: "accept", label: "Allow" }],
                  },
                ],
              }
            : null,
        ),
    });
    yield* Effect.gen(function* () {
      const service = yield* BotService.BotService;
      yield* service.upsert(botInput);
      const waiting = yield* service.upsertItem({
        botId,
        title: "Approve during reconcile",
        status: "needs_you",
        waitingReason: "Approve command",
        sourceThreadId,
        runtimeRequestId: requestId,
      });
      const replyFiber = yield* service
        .replyItem({
          itemId: waiting.item.id,
          text: "Approve",
          clientRequestId: "reply-race-1",
        })
        .pipe(Effect.forkChild({ startImmediately: true }));
      yield* Deferred.await(dispatchStarted);
      status = "resolved";
      yield* Deferred.succeed(eventGate, undefined);
      yield* Effect.yieldNow;
      yield* Deferred.succeed(releaseDispatch, undefined);
      const replied = yield* Fiber.join(replyFiber);
      assert.equal(replied.item.status, "in_progress");
      assert.equal(replied.resolvedRuntimeRequestId, requestId);
      assert.lengthOf(dispatches, 1);
    }).pipe(Effect.provide(layer));
  });
});

it.effect("accepts replies longer than a handoff note", () => {
  const launches: Array<CapturedLaunch> = [];
  return Effect.gen(function* () {
    const service = yield* BotService.BotService;
    yield* service.upsert(botInput);
    const waiting = yield* service.upsertItem({
      botId,
      title: "Long reply",
      status: "needs_you",
      waitingReason: "Need more detail",
    });
    yield* service.handoffItem({ itemId: waiting.item.id, to: "user" });
    const longText = "x".repeat(1_001);
    const replied = yield* service.replyItem({
      itemId: waiting.item.id,
      text: longText,
      clientRequestId: "long-reply-1",
    });
    assert.equal(replied.item.status, "in_progress");
    assert.equal(replied.handoff?.note, longText.slice(0, 1_000));
  }).pipe(Effect.provide(testLayer({ launches })));
});

it.effect("unifies native composer send and home model/mode sync with BotService lifecycle", () =>
  Effect.gen(function* () {
    const service = yield* BotService.BotService;
    const store = yield* BotStore.BotStore;
    yield* service.upsert(botInput);
    yield* service.writeHomeFile({ botId, kind: "soul", content: "Original soul." });
    const initialSnapshot = yield* store.contextSnapshot(botId);
    yield* store.setHomeThread({
      botId,
      threadId: homeThreadId,
      contextHash: initialSnapshot.hash,
    });

    // When soul changes, native composer message.dispatch refreshes context once without duplication.
    yield* service.writeHomeFile({
      botId,
      kind: "soul",
      content: "Updated soul.",
      expectedRevision: 1,
    });
    const updatedSnapshot = yield* store.contextSnapshot(botId);
    const nativeCommand = {
      type: "message.dispatch" as const,
      commandId: CommandId.make("native-cmd-1"),
      threadId: homeThreadId,
      messageId: MessageId.make("native-msg-1"),
      text: "Check the PR.",
      attachments: [],
      createdBy: "user" as const,
      creationSource: "web" as const,
      dispatchMode: { type: "start_immediately" as const },
    };
    const prepared = yield* service.prepareNativeThreadCommand(nativeCommand);
    assert.isNotNull(prepared.botContext);
    assert.equal(prepared.botContext?.injectedContext, false);
    assert.equal(prepared.botContext?.contextHash, updatedSnapshot.hash);
    assert.equal(prepared.command.type, "message.dispatch");
    if (prepared.command.type === "message.dispatch") {
      assert.equal(prepared.command.text, "Check the PR.");
    }

    yield* service.recordNativeThreadCommandOutcome({
      command: prepared.command,
      botContext: prepared.botContext,
      storedEvents: [],
      replayed: false,
    });
    const runs = (yield* store.listRuns({ botId })).runs;
    assert.equal(runs[0]?.sourceMessageId, nativeCommand.messageId);
    assert.equal(runs[0]?.contextHash, updatedSnapshot.hash);

    // Second native send with unchanged context does not re-inject bot context.
    const secondPrepared = yield* service.prepareNativeThreadCommand({
      ...nativeCommand,
      commandId: CommandId.make("native-cmd-2"),
      messageId: MessageId.make("native-msg-2"),
      text: "Follow up.",
    });
    assert.equal(secondPrepared.botContext?.injectedContext, false);
    if (secondPrepared.command.type === "message.dispatch") {
      assert.equal(secondPrepared.command.text, "Follow up.");
    }

    // Native model switch on Bot Home thread syncs bot defaults.
    const newModel = {
      instanceId: ProviderInstanceId.make("codex"),
      model: "gpt-5.4-mini",
    };
    yield* service.recordNativeThreadCommandOutcome({
      command: {
        type: "thread.model-selection.set",
        commandId: CommandId.make("native-model-1"),
        threadId: homeThreadId,
        modelSelection: newModel,
      },
      botContext: null,
      storedEvents: [],
      replayed: false,
    });
    assert.deepEqual((yield* store.find(botId))?.modelSelection, newModel);
  }).pipe(Effect.provide(testLayer())),
);

it.effect("blocks native composer send on bot threads when botsEnabled is false", () =>
  Effect.gen(function* () {
    const service = yield* BotService.BotService;
    const store = yield* BotStore.BotStore;
    yield* service.upsert(botInput);
    yield* store.setHomeThread({ botId, threadId: homeThreadId, contextHash: "h" });
    const failure = yield* service
      .prepareNativeThreadCommand({
        type: "message.dispatch",
        commandId: CommandId.make("native-disabled-1"),
        threadId: homeThreadId,
        messageId: MessageId.make("native-disabled-msg-1"),
        text: "Should be blocked.",
        attachments: [],
        createdBy: "user",
        creationSource: "web",
        dispatchMode: { type: "start_immediately" },
      })
      .pipe(Effect.flip);
    assert.isTrue(isBotError(failure));
    if (isBotError(failure)) assert.equal(failure.reason, "bots_disabled");
  }).pipe(
    Effect.provide(Layer.merge(testLayer(), ServerSettings.layerTest({ botsEnabled: false }))),
  ),
);

it.effect(
  "tracks native composer steer onto a busy bot thread to terminal state instead of leaving an untracked queued run",
  () =>
    Effect.gen(function* () {
      const activeRunId = RunId.make("run:busy-home-1");
      const releaseRun = yield* Deferred.make<void>();
      const finished = yield* Deferred.make<void>();
      const layer = testLayer({
        getThreadProjection: (threadId) =>
          Effect.succeed(
            threadId === homeThreadId
              ? {
                  runs: [
                    {
                      id: activeRunId,
                      ordinal: 1,
                      userMessageId: MessageId.make("msg-initial-1"),
                      status: "running",
                    },
                  ],
                  runtimeRequests: [],
                  turnItems: [],
                }
              : null,
          ),
        waitForThread: (waited) =>
          Effect.gen(function* () {
            assert.equal(waited.runId, activeRunId);
            yield* Deferred.await(releaseRun);
            return {
              timedOut: false,
              run: { id: activeRunId, status: "completed" },
            };
          }),
      });

      yield* Effect.gen(function* () {
        const service = yield* BotService.BotService;
        const store = yield* BotStore.BotStore;
        yield* service.upsert(botInput);
        yield* store.setHomeThread({ botId, threadId: homeThreadId, contextHash: "h" });

        const steerCommand = {
          type: "message.dispatch" as const,
          commandId: CommandId.make("native-steer-1"),
          threadId: homeThreadId,
          messageId: MessageId.make("native-steer-msg-1"),
          text: "Also check the tests.",
          attachments: [],
          createdBy: "user" as const,
          creationSource: "web" as const,
          dispatchMode: { type: "steer_active" as const, targetRunId: activeRunId },
        };
        const prepared = yield* service.prepareNativeThreadCommand(steerCommand);
        const watcher = yield* store.subscribeRuns({ botId }).pipe(
          Stream.filter((result) =>
            result.runs.some(
              (run) => run.commandId === steerCommand.commandId && run.status === "succeeded",
            ),
          ),
          Stream.runForEach(() => Deferred.succeed(finished, undefined).pipe(Effect.asVoid)),
          Effect.forkChild({ startImmediately: true }),
        );

        // Steer produces no run.created/run.updated event in storedEvents.
        yield* service.recordNativeThreadCommandOutcome({
          command: prepared.command,
          botContext: prepared.botContext,
          storedEvents: [],
          replayed: false,
        });

        yield* Deferred.succeed(releaseRun, undefined);
        yield* Deferred.await(finished);
        yield* Fiber.interrupt(watcher);

        const runs = (yield* store.listRuns({ botId })).runs;
        const steerRun = runs.find((run) => run.commandId === steerCommand.commandId);
        assert.isDefined(steerRun);
        assert.equal(steerRun?.status, "succeeded");
        assert.isDefined(steerRun?.finishedAt);
      }).pipe(Effect.provide(layer));
    }),
);

it.effect(
  "protects bot home chats from settle, snooze, and archive while allowing worker threads",
  () =>
    Effect.gen(function* () {
      const workerThreadId = ThreadId.make("thread:worker-lifecycle");
      const service = yield* BotService.BotService;
      const store = yield* BotStore.BotStore;
      yield* service.upsert(botInput);
      yield* store.setHomeThread({ botId, threadId: homeThreadId, contextHash: "h" });
      yield* store.recordThreadAssociation({
        threadId: workerThreadId,
        botId,
        kind: "worker",
      });

      const protectedCommands = [
        {
          type: "thread.settle" as const,
          commandId: CommandId.make("cmd-settle-home"),
          threadId: homeThreadId,
        },
        {
          type: "thread.archive" as const,
          commandId: CommandId.make("cmd-archive-home"),
          threadId: homeThreadId,
        },
        {
          type: "thread.snooze" as const,
          commandId: CommandId.make("cmd-snooze-home"),
          threadId: homeThreadId,
          snoozedUntil: "2026-12-31T00:00:00.000Z",
        },
      ];
      for (const cmd of protectedCommands) {
        const err = yield* service.prepareNativeThreadCommand(cmd).pipe(Effect.flip);
        assert.equal(err.reason, "home_thread_protected");
        assert.equal(err.botId, botId);
      }

      // Worker threads are NOT protected from settle/archive/snooze
      const workerResult = yield* service.prepareNativeThreadCommand({
        type: "thread.settle",
        commandId: CommandId.make("cmd-settle-worker"),
        threadId: workerThreadId,
      });
      assert.equal(workerResult.command.type, "thread.settle");
      assert.isNull(workerResult.botContext);
    }).pipe(Effect.provide(testLayer())),
);

it.effect(
  "validates managedProjectIds and launches butler mentions inside the source thread's project",
  () =>
    Effect.gen(function* () {
      const projectB = ProjectId.make("project-b");
      const projectNonGit = ProjectId.make("project-nongit");
      const sourceThreadB = ThreadId.make("thread:source-b");
      const launches: Array<CapturedLaunch> = [];
      const shell = {
        current: {
          ...defaultShell(sourceThreadB),
          projectId: projectB,
        },
      };
      const layer = testLayer({
        launches,
        shell,
        extraProjectIds: [projectB, projectNonGit],
        nonGitProjectIds: new Set([projectNonGit]),
      });

      yield* Effect.gen(function* () {
        const service = yield* BotService.BotService;
        // Unknown managedProjectId fails validation
        const missing = yield* service
          .upsert({
            ...botInput,
            managedProjectIds: [ProjectId.make("project-missing")],
          })
          .pipe(Effect.flip);
        assert.equal(missing.reason, "project_not_found");

        // Multi-project butler bot with worktree strategy
        yield* service.upsert({
          ...botInput,
          managedProjectIds: [projectB, projectNonGit],
          workspaceStrategy: { type: "worktree", baseRef: "main" },
        });

        // Mention from Project B launches worker inside Project B
        const mentioned = yield* service.mention({
          targetBotId: botId,
          sourceThreadId: sourceThreadB,
          text: "Review Project B PR",
        });
        assert.equal(mentioned.botId, botId);
        assert.equal(launches.length, 1);
        assert.equal(launches[0]?.projectId, projectB);

        // Worktree availability is checked against sourceShell.projectId, not homeProjectId
        shell.current = {
          ...defaultShell(sourceThreadB),
          projectId: projectNonGit,
        };
        const nonGitError = yield* service
          .mention({
            targetBotId: botId,
            sourceThreadId: sourceThreadB,
            text: "Try non-git project",
          })
          .pipe(Effect.flip);
        assert.equal(nonGitError.reason, "worktree_unavailable");

        // existing_worktree belongs to homeProjectId, so cross-project launches fall back to root
        yield* service.upsert({
          ...botInput,
          managedProjectIds: [projectB],
          workspaceStrategy: { type: "existing_worktree", worktreePath: "/tmp/home-wt" },
        });
        shell.current = {
          ...defaultShell(sourceThreadB),
          projectId: projectB,
        };
        yield* service.mention({
          targetBotId: botId,
          sourceThreadId: sourceThreadB,
          text: "Cross-project existing worktree fallback",
        });
        assert.deepEqual(launches[1]?.projectId, projectB);
        assert.deepEqual(launches[1]?.workspaceStrategy, { type: "root" });

        // Home-project mentions keep the configured existing_worktree strategy
        shell.current = {
          ...defaultShell(sourceThreadB),
          projectId,
        };
        yield* service.mention({
          targetBotId: botId,
          sourceThreadId: sourceThreadB,
          text: "Home-project existing worktree kept",
        });
        assert.deepEqual(launches[2]?.projectId, projectId);
        assert.deepEqual(launches[2]?.workspaceStrategy, {
          type: "existing_worktree",
          worktreePath: "/tmp/home-wt",
        });
      }).pipe(Effect.provide(layer));
    }),
);

it.effect(
  "native message.dispatch on a cross-project Butler worker thread tracks the run in the worker's projectId",
  () =>
    Effect.gen(function* () {
      const projectB = ProjectId.make("project-butler-native-b");
      const workerThreadId = ThreadId.make("thread:butler-worker-b");
      const waitedProjects: Array<ProjectId> = [];
      const tracked = yield* Deferred.make<void>();
      const shell = {
        current: {
          ...defaultShell(workerThreadId),
          projectId: projectB,
        },
      };
      const layer = testLayer({
        shell,
        extraProjectIds: [projectB],
        waitForThread: (waited) =>
          Effect.gen(function* () {
            if (waited.projectId !== undefined) {
              waitedProjects.push(waited.projectId);
            }
            yield* Deferred.succeed(tracked, undefined);
            return { timedOut: false, run: { id: waited.runId, status: "completed" } };
          }),
      });

      yield* Effect.gen(function* () {
        const service = yield* BotService.BotService;
        const store = yield* BotStore.BotStore;
        yield* service.upsert({
          ...botInput,
          managedProjectIds: [projectB],
        });
        const initialSnapshot = yield* store.contextSnapshot(botId);
        yield* store.recordThreadAssociation({
          threadId: workerThreadId,
          botId,
          kind: "worker",
          contextHash: initialSnapshot.hash,
        });

        const dispatchCommand = {
          type: "message.dispatch" as const,
          commandId: CommandId.make("cmd:native-worker-b"),
          threadId: workerThreadId,
          messageId: MessageId.make("msg:native-worker-b"),
          text: "Continue in project B",
          attachments: [],
          createdBy: "user" as const,
          creationSource: "web" as const,
          dispatchMode: { type: "start_immediately" as const },
        };
        const prepared = yield* service.prepareNativeThreadCommand(dispatchCommand);
        assert.equal(prepared.botContext?.projectId, projectB);
        assert.equal(prepared.botContext?.kind, "worker");

        const nativeRunId = RunId.make("run:native-worker-b");
        yield* service.recordNativeThreadCommandOutcome({
          command: prepared.command,
          botContext: prepared.botContext,
          storedEvents: [
            {
              event: {
                type: "run.created",
                payload: {
                  id: nativeRunId,
                  userMessageId: dispatchCommand.messageId,
                  status: "running",
                },
              } as never,
            },
          ],
          replayed: false,
        });

        yield* Deferred.await(tracked);
        // Yield once so finishRun commits after waitForThread resolves.
        const runs = yield* store.listRuns({ botId });
        const recorded = runs.runs.find((entry) => entry.commandId === dispatchCommand.commandId);
        assert.deepEqual(waitedProjects, [projectB]);
        assert.equal(recorded?.orchestrationRunId, nativeRunId);
        assert.notEqual(recorded?.status, "failed");
      }).pipe(Effect.provide(layer));
    }),
);

it.effect("refreshes worker context once after MEMORY.md update when resuming via replyItem", () =>
  Effect.gen(function* () {
    const workerThreadId = ThreadId.make("thread:worker-context-refresh");
    const sourceThreadId = ThreadId.make("thread:source-context-refresh");
    const launches: Array<CapturedLaunch> = [];
    const sends: Array<CapturedSend> = [];
    const shell = {
      current: defaultShell(sourceThreadId) as ShellRecord | null,
    };
    const layer = testLayer({
      launches,
      sends,
      shell,
      firstThread: workerThreadId,
    });

    yield* Effect.gen(function* () {
      const service = yield* BotService.BotService;
      const store = yield* BotStore.BotStore;
      yield* service.upsert(botInput);

      const mentioned = yield* service.mention({
        targetBotId: botId,
        sourceThreadId,
        text: "Start worker",
      });
      assert.equal(mentioned.threadId, workerThreadId);

      // Update MEMORY.md so the worker's contextHash is stale.
      yield* store.writeHomeFile({
        botId,
        kind: "memory",
        content: "Always check migrations before shipping.",
      });
      const updatedSnapshot = yield* store.contextSnapshot(botId);

      shell.current = defaultShell(workerThreadId);
      yield* service.replyItem({
        itemId: mentioned.itemId,
        resume: true,
        clientRequestId: "resume-with-updated-memory-1",
      });
      assert.equal(sends.length, 1);
      assert.notInclude(sends[0]?.text ?? "", "# Bot Context");
      assert.include(sends[0]?.text ?? "", "Start worker");

      const updatedAssoc = yield* store.findThreadAssociation(workerThreadId);
      assert.equal(updatedAssoc?.kind, "worker");
      assert.equal(updatedAssoc?.contextHash, updatedSnapshot.hash);

      // Second resume with unchanged MEMORY.md does not re-inject context.
      yield* service.replyItem({
        itemId: mentioned.itemId,
        resume: true,
        clientRequestId: "resume-with-updated-memory-2",
      });
      assert.equal(sends.length, 2);
      assert.notInclude(sends[1]?.text ?? "", "# Bot Context");
    }).pipe(Effect.provide(layer));
  }),
);

it.effect(
  "rotateHomeSession demotes the previous home thread to worker and clears homeThreadId",
  () =>
    Effect.gen(function* () {
      const firstHomeThreadId = ThreadId.make("thread:home-session-1");
      const secondHomeThreadId = ThreadId.make("thread:home-session-2");
      const launches: Array<CapturedLaunch> = [];
      const sends: Array<CapturedSend> = [];
      const shell = {
        current: null as ShellRecord | null,
      };
      const layer = testLayer({
        launches,
        sends,
        shell,
        firstThread: firstHomeThreadId,
        nextThread: secondHomeThreadId,
      });

      yield* Effect.gen(function* () {
        const service = yield* BotService.BotService;
        const store = yield* BotStore.BotStore;
        yield* service.upsert(botInput);

        // Rotating before any Home Chat exists is a safe no-op.
        const beforeFirst = yield* service.rotateHomeSession({ botId });
        assert.equal(beforeFirst.previousHomeThreadId, null);
        assert.equal(beforeFirst.bot.homeThreadId, null);
        assert.equal(beforeFirst.memoryUpkeepTriggered, false);

        // First send creates the initial Home Chat.
        const firstSend = yield* service.send({
          botId,
          text: "Start first home session",
          clientRequestId: "rotate-send-1",
        });
        assert.equal(firstSend.threadId, firstHomeThreadId);
        const assocBefore = yield* store.findThreadAssociation(firstHomeThreadId);
        assert.equal(assocBefore?.kind, "home");
        assert.equal(assocBefore?.contextSurface, "home");

        // Rotate Home Chat without memory distillation.
        const rotated = yield* service.rotateHomeSession({
          botId,
          distillMemory: false,
        });
        assert.equal(rotated.previousHomeThreadId, firstHomeThreadId);
        assert.equal(rotated.bot.homeThreadId, null);
        assert.equal(rotated.memoryUpkeepTriggered, false);

        const assocAfter = yield* store.findThreadAssociation(firstHomeThreadId);
        assert.equal(assocAfter?.botId, botId);
        assert.equal(assocAfter?.kind, "worker");
        assert.equal(assocAfter?.contextSurface, "worker");

        // Next send launches a brand-new Home Chat while keeping the old one as a worker chat.
        const secondSend = yield* service.send({
          botId,
          text: "Start second home session",
          clientRequestId: "rotate-send-2",
        });
        assert.equal(secondSend.threadId, secondHomeThreadId);
        assert.equal(launches.length, 2);

        const botAfterSecond = yield* store.find(botId);
        assert.equal(botAfterSecond?.homeThreadId, secondHomeThreadId);
        const secondAssoc = yield* store.findThreadAssociation(secondHomeThreadId);
        assert.equal(secondAssoc?.kind, "home");

        // Rotating with distillMemory: true runs best-effort memory upkeep before rotating.
        const rotatedWithDistill = yield* service.rotateHomeSession({
          botId,
          distillMemory: true,
        });
        assert.equal(rotatedWithDistill.previousHomeThreadId, secondHomeThreadId);
        assert.equal(rotatedWithDistill.bot.homeThreadId, null);
        assert.equal(rotatedWithDistill.memoryUpkeepTriggered, true);
        const secondAssocAfter = yield* store.findThreadAssociation(secondHomeThreadId);
        assert.equal(secondAssocAfter?.kind, "worker");
        assert.equal(secondAssocAfter?.contextSurface, "worker");
      }).pipe(Effect.provide(layer));
    }),
);

it.effect(
  "dispatchWork creates a tracked item, dispatches delegated_task.request with completionWake always, prepares worktrees, and links worker records",
  () =>
    Effect.gen(function* () {
      const dispatches: Array<OrchestrationV2ServerCommand> = [];
      const preparedRuns: Array<{
        readonly commandId: CommandId;
        readonly threadId: ThreadId;
        readonly runId: RunId;
      }> = [];
      const parentRunId = RunId.make("run:home-active");
      const parentRootNodeId = NodeId.make("node:home-root");
      const firstWorkerThreadId = ThreadId.make("thread:worker-dispatch-1");
      const secondWorkerThreadId = ThreadId.make("thread:worker-dispatch-2");
      let dispatchCount = 0;

      const layer = testLayer({
        dispatches,
        preparedRuns,
        getThreadProjection: (threadId) =>
          Effect.succeed(
            threadId === homeThreadId
              ? {
                  thread: {
                    id: homeThreadId,
                    projectId,
                    deletedAt: null,
                    runtimeMode: "full-access",
                    interactionMode: "default",
                    worktreePath: null,
                  },
                  runs: [
                    {
                      id: parentRunId,
                      ordinal: 1,
                      status: "running",
                      rootNodeId: parentRootNodeId,
                    },
                  ],
                }
              : null,
          ),
        dispatchResult: (command) => {
          if (command.type !== "delegated_task.request") return {};
          dispatchCount += 1;
          const workerThreadId = dispatchCount === 1 ? firstWorkerThreadId : secondWorkerThreadId;
          const taskId = NodeId.make(`node:task-${dispatchCount}`);
          const childRunId = RunId.make(`run:worker-${dispatchCount}`);
          const userMessageId = MessageId.make(`message:worker-${dispatchCount}`);
          return {
            sequence: dispatchCount,
            storedEvents: [
              {
                event: {
                  type: "subagent.updated",
                  threadId: command.parentThreadId,
                  payload: {
                    id: taskId,
                    origin: "app_owned",
                    childThreadId: workerThreadId,
                  },
                },
              },
              {
                event: {
                  type: "run.created",
                  threadId: workerThreadId,
                  payload: {
                    id: childRunId,
                    userMessageId,
                    status: command.workspaceStrategy === undefined ? "running" : "preparing",
                    ...(command.workspaceStrategy === undefined
                      ? {}
                      : { workspacePreparation: { strategy: command.workspaceStrategy } }),
                  },
                },
              },
            ],
          };
        },
      });

      yield* Effect.gen(function* () {
        const service = yield* BotService.BotService;
        const store = yield* BotStore.BotStore;
        yield* service.upsert(botInput);
        yield* store.setHomeThread({ botId, threadId: homeThreadId, contextHash: "hash-home" });

        const result = yield* service.dispatchWork({
          callerThreadId: homeThreadId,
          title: "Audit failing tests",
          task: "Investigate why test X fails and fix it.",
          clientRequestId: "dispatch-work-1",
        });

        assert.equal(result.botId, botId);
        assert.equal(result.taskId, NodeId.make("node:task-1"));
        assert.equal(result.threadId, firstWorkerThreadId);
        assert.equal(result.projectId, projectId);
        assert.equal(result.runId, RunId.make("run:worker-1"));
        assert.equal(result.status, "running");
        assert.equal(result.next, ORCHESTRATOR_MCP_RUNNING_TASK_NEXT);

        const delegated = dispatches.find((cmd) => cmd.type === "delegated_task.request");
        assert.isDefined(delegated);
        if (delegated?.type === "delegated_task.request") {
          assert.equal(delegated.parentThreadId, homeThreadId);
          assert.equal(delegated.parentRunId, parentRunId);
          assert.equal(delegated.parentNodeId, parentRootNodeId);
          assert.equal(delegated.projectId, projectId);
          assert.equal(delegated.completionWake, "always");
          assert.equal(delegated.task, "Investigate why test X fails and fix it.");
          assert.isUndefined(delegated.workspaceStrategy);
        }

        const item = yield* store.findItem(result.itemId);
        assert.isNotNull(item);
        assert.equal(item?.status, "in_progress");
        assert.equal(item?.assignee, "bot");
        assert.equal(item?.sourceThreadId, homeThreadId);
        assert.equal(item?.workerThreadId, firstWorkerThreadId);

        const workerAssoc = yield* store.findThreadAssociation(firstWorkerThreadId);
        assert.equal(workerAssoc?.botId, botId);
        assert.equal(workerAssoc?.kind, "worker");
        assert.equal(workerAssoc?.sourceThreadId, homeThreadId);

        const runs = (yield* store.listRuns({ botId })).runs;
        const recorded = runs.find((run) => run.threadId === firstWorkerThreadId);
        assert.isDefined(recorded);
        assert.equal(recorded?.sourceKind, "manual");
        assert.equal(recorded?.itemId, result.itemId);
        assert.equal(recorded?.sourceThreadId, homeThreadId);
        assert.equal(recorded?.orchestrationRunId, RunId.make("run:worker-1"));

        // Worktree isolation passes workspaceStrategy and invokes threadLaunch.prepareRun.
        const worktreeResult = yield* service.dispatchWork({
          callerThreadId: homeThreadId,
          title: "Edit in worktree",
          task: "Implement feature in an isolated worktree.",
          isolation: "worktree",
          clientRequestId: "dispatch-work-2",
        });
        assert.equal(worktreeResult.threadId, secondWorkerThreadId);
        assert.equal(worktreeResult.status, "preparing");
        assert.equal(preparedRuns.length, 1);
        assert.equal(preparedRuns[0]?.threadId, secondWorkerThreadId);
        assert.equal(preparedRuns[0]?.runId, RunId.make("run:worker-2"));
        const secondCmd = dispatches.at(-1);
        assert.equal(secondCmd?.type, "delegated_task.request");
        if (secondCmd?.type === "delegated_task.request") {
          assert.deepEqual(secondCmd.workspaceStrategy, {
            type: "worktree",
            baseRef: "HEAD",
            startFromOrigin: false,
          });
        }
      }).pipe(Effect.provide(layer));
    }),
);

it.effect(
  "dispatchWork supports cross-project covered managedProjectId and rejects uncovered projects",
  () =>
    Effect.gen(function* () {
      const coveredProjectId = ProjectId.make("project-covered");
      const uncoveredProjectId = ProjectId.make("project-uncovered");
      const dispatches: Array<OrchestrationV2ServerCommand> = [];
      const workerThreadId = ThreadId.make("thread:worker-cross-project");

      const layer = testLayer({
        dispatches,
        extraProjectIds: [coveredProjectId, uncoveredProjectId],
        getThreadProjection: (threadId) =>
          Effect.succeed(
            threadId === homeThreadId
              ? {
                  thread: {
                    id: homeThreadId,
                    projectId,
                    deletedAt: null,
                    runtimeMode: "full-access",
                    interactionMode: "default",
                    worktreePath: null,
                  },
                  runs: [
                    {
                      id: RunId.make("run:home-cross"),
                      ordinal: 1,
                      status: "running",
                      rootNodeId: NodeId.make("node:home-cross-root"),
                    },
                  ],
                }
              : null,
          ),
        dispatchResult: (command) =>
          command.type === "delegated_task.request"
            ? {
                sequence: 1,
                storedEvents: [
                  {
                    event: {
                      type: "subagent.updated",
                      threadId: command.parentThreadId,
                      payload: {
                        id: NodeId.make("node:task-cross"),
                        origin: "app_owned",
                        childThreadId: workerThreadId,
                      },
                    },
                  },
                  {
                    event: {
                      type: "run.created",
                      threadId: workerThreadId,
                      payload: {
                        id: RunId.make("run:worker-cross"),
                        userMessageId: MessageId.make("message:worker-cross"),
                        status: "running",
                      },
                    },
                  },
                ],
              }
            : {},
      });

      yield* Effect.gen(function* () {
        const service = yield* BotService.BotService;
        const store = yield* BotStore.BotStore;
        yield* service.upsert({
          ...botInput,
          managedProjectIds: [coveredProjectId],
        });
        yield* store.setHomeThread({ botId, threadId: homeThreadId, contextHash: "hash-home" });

        const ok = yield* service.dispatchWork({
          callerThreadId: homeThreadId,
          projectId: coveredProjectId,
          title: "Cross-project task",
          task: "Inspect the covered project.",
        });
        assert.equal(ok.projectId, coveredProjectId);
        const cmd = dispatches.find((entry) => entry.type === "delegated_task.request");
        assert.equal(cmd?.type, "delegated_task.request");
        if (cmd?.type === "delegated_task.request") {
          assert.equal(cmd.projectId, coveredProjectId);
        }

        const rejected = yield* service
          .dispatchWork({
            callerThreadId: homeThreadId,
            projectId: uncoveredProjectId,
            title: "Out-of-scope task",
            task: "Should be rejected.",
          })
          .pipe(Effect.flip);
        assert.isTrue(isBotError(rejected));
        if (isBotError(rejected)) {
          assert.equal(rejected.reason, "project_mismatch");
        }
      }).pipe(Effect.provide(layer));
    }),
);

it.effect("dispatchWork rejects non-bot threads, worker threads, and disabled bots", () =>
  Effect.gen(function* () {
    const workerThreadId = ThreadId.make("thread:existing-worker");
    const nonBotThreadId = ThreadId.make("thread:plain-user");
    const layer = testLayer();

    yield* Effect.gen(function* () {
      const service = yield* BotService.BotService;
      const store = yield* BotStore.BotStore;
      yield* service.upsert(botInput);
      yield* store.setHomeThread({ botId, threadId: homeThreadId, contextHash: "hash-home" });
      yield* store.recordThreadAssociation({
        threadId: workerThreadId,
        botId,
        kind: "worker",
        sourceThreadId: homeThreadId,
      });

      const fromNonBot = yield* service
        .dispatchWork({
          callerThreadId: nonBotThreadId,
          title: "Not a bot thread",
          task: "Should fail.",
        })
        .pipe(Effect.flip);
      assert.isTrue(isBotError(fromNonBot));
      if (isBotError(fromNonBot)) assert.equal(fromNonBot.reason, "not_bot_thread");

      const fromWorker = yield* service
        .dispatchWork({
          callerThreadId: workerThreadId,
          title: "Recursive worker dispatch",
          task: "Should fail.",
        })
        .pipe(Effect.flip);
      assert.isTrue(isBotError(fromWorker));
      if (isBotError(fromWorker)) assert.equal(fromWorker.reason, "tool_denied");
    }).pipe(Effect.provide(layer));

    const disabledLayer = Layer.merge(
      testLayer(),
      ServerSettings.layerTest({ botsEnabled: false }),
    );
    yield* Effect.gen(function* () {
      const service = yield* BotService.BotService;
      const store = yield* BotStore.BotStore;
      yield* service.upsert(botInput);
      yield* store.setHomeThread({ botId, threadId: homeThreadId, contextHash: "hash-home" });

      const disabled = yield* service
        .dispatchWork({
          callerThreadId: homeThreadId,
          title: "Disabled bots",
          task: "Should fail.",
        })
        .pipe(Effect.flip);
      assert.isTrue(isBotError(disabled));
      if (isBotError(disabled)) assert.equal(disabled.reason, "bots_disabled");
    }).pipe(Effect.provide(disabledLayer));
  }),
);

it.effect(
  "injects Bot ID and covered Projects into Home Chat context and refreshes when projects change",
  () =>
    Effect.gen(function* () {
      const extraProjectId = ProjectId.make("project-2");
      const launches: Array<CapturedLaunch> = [];
      const sends: Array<CapturedSend> = [];
      const layer = testLayer({
        launches,
        sends,
        extraProjectIds: [extraProjectId],
      });

      yield* Effect.gen(function* () {
        const service = yield* BotService.BotService;
        yield* service.upsert({
          ...botInput,
          managedProjectIds: [extraProjectId],
        });

        yield* service.send({
          botId,
          text: "Hello coordinator",
          clientRequestId: "home-projects-1",
        });
        assert.equal(launches.length, 1);
        assert.equal(launches[0]?.initialText, "Hello coordinator");

        // Updating covered projects keeps persisted messages clean.
        yield* service.upsert({
          ...botInput,
          managedProjectIds: null,
        });
        yield* service.send({
          botId,
          text: "Second message after scope update",
          clientRequestId: "home-projects-2",
        });
        assert.equal(sends.length, 1);
        assert.equal(sends[0]?.text, "Second message after scope update");
      }).pipe(Effect.provide(layer));
    }),
);

it.effect(
  "dispatchWork converges tracked items on terminal worker outcomes, caps waitingReason in UTF-16, and preserves explicit states",
  () =>
    Effect.gen(function* () {
      const parentRunId = RunId.make("run:home-converge");
      const parentRootNodeId = NodeId.make("node:home-converge");
      const astralError = "😀".repeat(600);
      const gates = new Map<ThreadId, Deferred.Deferred<unknown>>();
      const workerIds = [1, 2, 3, 4, 5].map((index) =>
        ThreadId.make(`thread:worker-converge-${index}`),
      );
      for (const workerId of workerIds) {
        gates.set(workerId, yield* Deferred.make<unknown>());
      }
      let dispatchIndex = 0;

      const layer = testLayer({
        getThreadProjection: (threadId) =>
          Effect.succeed(
            threadId === homeThreadId
              ? {
                  thread: {
                    id: homeThreadId,
                    projectId,
                    deletedAt: null,
                    runtimeMode: "full-access",
                    interactionMode: "default",
                    worktreePath: null,
                  },
                  runs: [
                    {
                      id: parentRunId,
                      ordinal: 1,
                      status: "running",
                      rootNodeId: parentRootNodeId,
                    },
                  ],
                }
              : null,
          ),
        getProjectThreadRecords: (target) =>
          Effect.succeed({
            turnItems:
              target.threadId === workerIds[1]
                ? [
                    {
                      type: "error",
                      id: "err-item-1",
                      runId: RunId.make("run:converge-2"),
                      nodeId: NodeId.make("node:converge-root-2"),
                      ordinal: 1,
                      status: "failed",
                      updatedAt: DateTime.makeUnsafe(100),
                      failure: { class: "provider", message: astralError },
                    },
                  ]
                : [],
          }),
        dispatchResult: (command) => {
          if (command.type !== "delegated_task.request") return {};
          const idx = dispatchIndex;
          dispatchIndex += 1;
          const workerThreadId = workerIds[idx]!;
          const taskId = NodeId.make(`node:converge-task-${idx + 1}`);
          const childRunId = RunId.make(`run:converge-${idx + 1}`);
          const userMessageId = MessageId.make(`message:converge-${idx + 1}`);
          return {
            sequence: idx + 1,
            storedEvents: [
              {
                event: {
                  type: "subagent.updated",
                  threadId: command.parentThreadId,
                  payload: { id: taskId, origin: "app_owned", childThreadId: workerThreadId },
                },
              },
              {
                event: {
                  type: "run.created",
                  threadId: workerThreadId,
                  payload: { id: childRunId, userMessageId, status: "running" },
                },
              },
            ],
          };
        },
        waitForThread: (waited) => {
          const gate = gates.get(waited.threadId);
          return gate === undefined ? Effect.never : Deferred.await(gate);
        },
      });

      yield* Effect.gen(function* () {
        const service = yield* BotService.BotService;
        const store = yield* BotStore.BotStore;
        yield* service.upsert(botInput);
        yield* store.setHomeThread({ botId, threadId: homeThreadId, contextHash: "hash-home" });

        const dispatched = [];
        for (const index of [1, 2, 3, 4, 5]) {
          dispatched.push(
            yield* service.dispatchWork({
              callerThreadId: homeThreadId,
              title: `Task ${index}`,
              task: `Run task ${index}`,
              clientRequestId: `dispatch-converge-${index}`,
            }),
          );
        }
        const [item1, item2, item3, item4, item5] = dispatched.map((entry) => entry.itemId);

        // Explicit overrides set before worker exits must be preserved.
        yield* service.upsertItem({
          id: item4!,
          botId,
          title: "Task 4",
          status: "needs_you",
          waitingReason: "Confirm deploy?",
        });
        yield* service.upsertItem({
          id: item5!,
          botId,
          title: "Task 5",
          status: "done",
        });

        const settled = yield* Deferred.make<void>();
        const itemWatcher = yield* service.subscribeItems({ botId }).pipe(
          Stream.filter((list) => {
            const byId = new Map(list.items.map((item) => [item.id, item]));
            return (
              byId.get(item1!)?.status === "done" &&
              byId.get(item2!)?.status === "needs_you" &&
              byId.get(item3!)?.status === "closed"
            );
          }),
          Stream.runForEach(() => Deferred.succeed(settled, undefined).pipe(Effect.asVoid)),
          Effect.forkChild({ startImmediately: true }),
        );
        const runsFinished = yield* Deferred.make<void>();
        const runWatcher = yield* store.subscribeRuns({ botId }).pipe(
          Stream.filter(
            (list) =>
              list.runs.length === 5 &&
              list.runs.every(
                (run) =>
                  run.status === "succeeded" ||
                  run.status === "failed" ||
                  run.status === "cancelled",
              ),
          ),
          Stream.runForEach(() => Deferred.succeed(runsFinished, undefined).pipe(Effect.asVoid)),
          Effect.forkChild({ startImmediately: true }),
        );

        yield* Deferred.succeed(gates.get(workerIds[0]!)!, {
          timedOut: false,
          run: {
            id: RunId.make("run:converge-1"),
            rootNodeId: NodeId.make("node:converge-root-1"),
            status: "completed",
            completedAt: null,
          },
        });
        yield* Deferred.succeed(gates.get(workerIds[1]!)!, {
          timedOut: false,
          run: {
            id: RunId.make("run:converge-2"),
            rootNodeId: NodeId.make("node:converge-root-2"),
            status: "failed",
            completedAt: null,
          },
        });
        yield* Deferred.succeed(gates.get(workerIds[2]!)!, {
          timedOut: false,
          run: {
            id: RunId.make("run:converge-3"),
            rootNodeId: NodeId.make("node:converge-root-3"),
            status: "cancelled",
            completedAt: null,
          },
        });
        yield* Deferred.succeed(gates.get(workerIds[3]!)!, {
          timedOut: false,
          run: {
            id: RunId.make("run:converge-4"),
            rootNodeId: NodeId.make("node:converge-root-4"),
            status: "completed",
            completedAt: null,
          },
        });
        yield* Deferred.succeed(gates.get(workerIds[4]!)!, {
          timedOut: false,
          run: {
            id: RunId.make("run:converge-5"),
            rootNodeId: NodeId.make("node:converge-root-5"),
            status: "failed",
            completedAt: null,
          },
        });

        yield* Deferred.await(settled);
        yield* Deferred.await(runsFinished);
        yield* Fiber.interrupt(itemWatcher);
        yield* Fiber.interrupt(runWatcher);

        const resolved1 = yield* store.findItem(item1!);
        const resolved2 = yield* store.findItem(item2!);
        const resolved3 = yield* store.findItem(item3!);
        const resolved4 = yield* store.findItem(item4!);
        const resolved5 = yield* store.findItem(item5!);

        assert.equal(resolved1?.status, "done");
        assert.isDefined(resolved1?.closedAt);
        assert.equal(resolved2?.status, "needs_you");
        assert.isDefined(resolved2?.waitingReason);
        assert.isAtMost(resolved2!.waitingReason!.length, BOT_ITEM_WAITING_REASON_MAX_CHARS);
        const lastCodeUnit = resolved2!.waitingReason!.charCodeAt(
          resolved2!.waitingReason!.length - 1,
        );
        assert.isFalse(lastCodeUnit >= 0xd800 && lastCodeUnit <= 0xdbff);
        assert.equal(resolved3?.status, "closed");
        assert.isDefined(resolved3?.closedAt);
        assert.equal(resolved4?.status, "needs_you");
        assert.equal(resolved4?.waitingReason, "Confirm deploy?");
        assert.equal(resolved5?.status, "done");
      }).pipe(Effect.provide(layer));
    }),
);
