import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  BotId,
  CommandId,
  PROVIDER_SEND_TURN_MAX_INPUT_CHARS,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  isBotError,
  type BotUpsertInput,
  type ProviderInteractionMode,
  type RuntimeMode,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectService from "../project/ProjectService.ts";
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
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
}

const defaultShell = (threadId: ThreadId): ShellRecord => ({
  id: threadId,
  projectId,
  deletedAt: null,
  archivedAt: null,
  runtimeMode: "full-access",
  interactionMode: "default",
});

const testLayer = (input?: {
  readonly launches?: Array<CapturedLaunch>;
  readonly sends?: Array<CapturedSend>;
  readonly nextThread?: ThreadId;
  readonly shell?: { current: ShellRecord | null };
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
  const launch = Layer.mock(ThreadLaunchService.ThreadLaunchService)({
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
          createdBy: launched.createdBy,
          creationSource: launched.creationSource,
        });
        return {
          threadId:
            input?.nextThread !== undefined && launchCount > 0 ? input.nextThread : homeThreadId,
          resumed: false,
          projection: {
            runs: [{ id: RunId.make("run:home-1"), ordinal: 1, status: "queued" }],
          },
        } as never;
      }),
  });
  const management = Layer.mock(ThreadManagementService.ThreadManagementService)({
    getThreadShell: (threadId) =>
      Effect.sync(() => {
        const current =
          input?.shell === undefined
            ? threadId === homeThreadId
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
    Layer.provide(Layer.mergeAll(projects, launch, management)),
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
    assert.include(launch?.initialText ?? "", "# Bot Context");
    assert.include(launch?.initialText ?? "", "Reviewer");
    assert.include(launch?.initialText ?? "", "Review changes carefully");
    assert.include(launch?.initialText ?? "", "Be direct.");
    assert.include(launch?.initialText ?? "", "Prefers focused diffs.");
    assert.include(launch?.initialText ?? "", "Please review this.");

    const firstSnapshot = yield* store.contextSnapshot(botId);
    const association = yield* store.findThreadAssociation(homeThreadId);
    assert.equal(association?.botId, botId);
    assert.equal(association?.kind, "home");
    assert.equal(association?.contextHash, firstSnapshot.hash);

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
    assert.include(thirdSend?.text ?? "", "# Bot Context");
    assert.include(thirdSend?.text ?? "", "Now be thorough.");
    assert.include(thirdSend?.text ?? "", "Check again.");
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

it.effect("truncates bot context deterministically to stay within the provider input limit", () => {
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
    assert.isAtMost(launched?.initialText.length ?? Infinity, PROVIDER_SEND_TURN_MAX_INPUT_CHARS);
    assert.isAbove(launched?.initialText.length ?? 0, PROVIDER_SEND_TURN_MAX_INPUT_CHARS - 100);
    assert.include(launched?.initialText ?? "", "[… bot context truncated]");
    assert.isTrue(launched?.initialText.endsWith(text) ?? false);

    yield* store.writeHomeFile({ botId, kind: "soul", content: "Changed soul." });
    const tooLarge = "v".repeat(PROVIDER_SEND_TURN_MAX_INPUT_CHARS);
    const refused = yield* service.send({ botId, text: tooLarge }).pipe(Effect.flip);
    assert.isTrue(isBotError(refused));
    if (isBotError(refused)) assert.equal(refused.reason, "context_too_large");
  }).pipe(Effect.provide(testLayer({ launches })));
});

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
