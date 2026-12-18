import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  BotFollowUpPolicy,
  BotGroupId,
  BotGroupMessageId,
  BotGroupRoomId,
  BotId,
  BotError,
  CommandId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  RuntimeRequestId,
  ScheduledTaskId,
  ThreadId,
  isBotError,
  type BotGroupListResult,
  type BotUpsertInput,
  type ProviderInteractionMode,
  type RuntimeMode,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as BotGroupService from "./BotGroupService.ts";
import * as BotGroupStore from "./BotGroupStore.ts";
import * as BotService from "./BotService.ts";
import * as BotStore from "./BotStore.ts";

const platform = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);
const projectId = ProjectId.make("project-1");
const missingProjectId = ProjectId.make("project-missing");

const botInput = (id: BotId, name: string, followUpPolicy?: BotFollowUpPolicy): BotUpsertInput => ({
  id,
  name,
  purpose: `Help as ${name}`,
  homeProjectId: projectId,
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
  runtimeMode: "full-access",
  interactionMode: "default",
  workspaceStrategy: { type: "root" },
  ...(followUpPolicy === undefined ? {} : { followUpPolicy }),
});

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

interface Captures {
  readonly launches: Array<{
    readonly threadId: ThreadId;
    readonly projectId: ProjectId;
    readonly text: string;
    readonly senderThreadId: ThreadId | undefined;
    readonly commandId: CommandId;
    readonly runtimeMode: RuntimeMode | undefined;
    readonly interactionMode: ProviderInteractionMode | undefined;
    readonly createdBy: string | undefined;
    readonly creationSource: string | undefined;
  }>;
  readonly sends: Array<{
    readonly threadId: ThreadId;
    readonly text: string;
    readonly mode: string;
    readonly messageId: string;
    readonly createdBy: string | undefined;
    readonly creationSource: string | undefined;
  }>;
  readonly interrupts: Array<{
    readonly threadId: ThreadId;
    readonly projectId: ProjectId;
    readonly runId: RunId | undefined;
    readonly reason: string | undefined;
  }>;
  readonly disabledTasks: Array<{ readonly groupId: BotGroupId; readonly botId: BotId }>;
  readonly deletedGroups: Array<BotGroupId>;
  readonly deletedRooms: Array<string>;
  readonly clearedBots: Array<BotId>;
  readonly scheduledListInputs: Array<unknown>;
  readonly shells: Map<ThreadId, ShellRecord>;
  readonly queuedCancels: Array<{ readonly threadId: string; readonly runId: string }>;
  readonly dispatches: Array<{ readonly type: string; readonly [key: string]: unknown }>;
}

const makeLayer = (options?: {
  readonly botsEnabled?: boolean;
  readonly interruptFailure?: boolean;
  readonly queuedCancelFailure?: boolean;
  readonly scheduledTasks?: ReadonlyArray<Record<string, unknown>>;
  readonly failLaunchOnCall?: number;
  readonly initialRunStatus?: string;
  readonly extraRuns?: (input: {
    readonly threadId: ThreadId;
    readonly messageId: string;
    readonly runId: RunId;
  }) => ReadonlyArray<{
    readonly id: RunId;
    readonly userMessageId: string;
    readonly ordinal: number;
    readonly status: string;
  }>;
  readonly getThreadProjection?: (threadId: ThreadId) => Effect.Effect<unknown>;
  readonly domainEvents?: Stream.Stream<unknown>;
}) => {
  const captures: Captures = {
    launches: [],
    sends: [],
    interrupts: [],
    disabledTasks: [],
    deletedGroups: [],
    deletedRooms: [],
    clearedBots: [],
    scheduledListInputs: [],
    shells: new Map(),
    queuedCancels: [],
    dispatches: [],
  };
  const threadRuns = new Map<
    string,
    Array<{
      readonly id: RunId;
      readonly userMessageId: string;
      readonly ordinal: number;
      status: string;
    }>
  >();
  let launchAttempts = 0;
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
    launch: (input) =>
      Effect.suspend(() => {
        launchAttempts += 1;
        if (options?.failLaunchOnCall === launchAttempts) {
          return Effect.fail({ message: "launch failed" } as never);
        }
        const threadId = ThreadId.make(`thread:worker-${captures.launches.length + 1}`);
        const runId = RunId.make(`run:worker-${captures.launches.length + 1}`);
        const messageId = input.initialMessage?.messageId ?? `message:${threadId}`;
        const status = options?.initialRunStatus ?? "queued";
        threadRuns.set(threadId, [
          {
            id: runId,
            userMessageId: messageId,
            ordinal: 1,
            status,
          },
          ...(options?.extraRuns?.({ threadId, messageId, runId }) ?? []),
        ]);
        captures.launches.push({
          threadId,
          projectId: input.projectId,
          text: input.initialMessage?.text ?? "",
          senderThreadId: input.initialMessage?.senderThreadId,
          commandId: input.commandId,
          runtimeMode: input.runtimeMode,
          interactionMode: input.interactionMode,
          createdBy: input.createdBy as string | undefined,
          creationSource: input.creationSource as string | undefined,
        });
        captures.shells.set(threadId, defaultShell(threadId));
        return Effect.succeed({
          threadId,
          resumed: false,
          projection: {
            runs: [
              {
                id: runId,
                ordinal: 1,
                status,
              },
            ],
          },
        } as never);
      }),
  });
  const management = Layer.mock(ThreadManagementService.ThreadManagementService)({
    streamDomainEvents: (options?.domainEvents ?? Stream.empty) as never,
    getThreadShell: (threadId) => Effect.succeed((captures.shells.get(threadId) ?? null) as never),
    getThreadProjection: (threadId) =>
      (options?.getThreadProjection?.(threadId) ?? Effect.succeed(null)) as never,
    getProjectThreadRecords: (input) =>
      Effect.succeed({
        thread: { id: input.threadId, projectId: input.projectId, deletedAt: null },
        runs: threadRuns.get(input.threadId) ?? [],
      } as never),
    dispatch: (command) =>
      Effect.suspend(() => {
        captures.dispatches.push(command as never);
        if (command.type === "queued-run.cancel") {
          captures.queuedCancels.push({
            threadId: command.threadId,
            runId: command.runId,
          });
          if (options?.queuedCancelFailure) {
            return Effect.fail({ message: "queued cancel failed" } as never);
          }
          const runs = threadRuns.get(command.threadId);
          const run = runs?.find((candidate) => candidate.id === command.runId);
          if (run !== undefined) run.status = "cancelled";
        }
        return Effect.succeed({ sequence: 1 } as never);
      }),
    sendToThread: (input) =>
      Effect.sync(() => {
        captures.sends.push({
          threadId: input.threadId,
          text: input.text,
          mode: input.mode,
          messageId: input.messageId,
          createdBy: input.createdBy as string | undefined,
          creationSource: input.creationSource as string | undefined,
        });
        return {
          run: { id: RunId.make(`run:send-${captures.sends.length}`), status: "queued" },
          delivery: "queued",
        } as never;
      }),
    interruptThread: (input) =>
      Effect.suspend(() => {
        captures.interrupts.push({
          threadId: input.threadId,
          projectId: input.projectId,
          runId: input.runId,
          reason: input.reason,
        });
        return options?.interruptFailure
          ? Effect.fail({ message: "interrupt failed" } as never)
          : Effect.succeed({} as never);
      }),
    waitForThread: () => Effect.never as never,
  });
  const scheduled = Layer.mock(ScheduledTaskService.ScheduledTaskService)({
    list: (input) =>
      Effect.sync(() => {
        captures.scheduledListInputs.push(input);
        return { tasks: [...(options?.scheduledTasks ?? [])] } as never;
      }),
    subscribeList: (input) => {
      captures.scheduledListInputs.push(input);
      return Stream.empty;
    },
    disableGroupMemberTasks: (input) =>
      Effect.sync(() => {
        captures.disabledTasks.push(input);
      }).pipe(Effect.asVoid),
    deleteGroupTasks: (input) =>
      Effect.sync(() => {
        captures.deletedGroups.push(input.groupId);
      }).pipe(Effect.asVoid),
    deleteRoomTasks: (input) =>
      Effect.sync(() => {
        captures.deletedRooms.push(input.roomId);
      }).pipe(Effect.asVoid),
    clearBotTasks: (input) =>
      Effect.sync(() => {
        captures.clearedBots.push(input.botId);
      }).pipe(Effect.asVoid),
  });
  const settings = Layer.mock(ServerSettings.ServerSettingsService)({
    getSettings: Effect.succeed({ botsEnabled: options?.botsEnabled ?? true } as never),
  });
  const store = BotStore.layer.pipe(
    Layer.provideMerge(SqlitePersistence.layerMemory),
    Layer.provideMerge(
      ServerConfig.layerTest(process.cwd(), { prefix: "t3-bot-groups-" }).pipe(
        Layer.provideMerge(platform),
      ),
    ),
  );
  const groupStore = BotGroupStore.layer.pipe(Layer.provideMerge(store));
  const botService = BotService.layer.pipe(
    Layer.provideMerge(groupStore),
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
  const layer = BotGroupService.layer.pipe(
    Layer.provideMerge(botService),
    Layer.provideMerge(Layer.mergeAll(projects, management, scheduled, settings)),
  );
  return { layer, captures };
};

const expectBotError = (effect: Effect.Effect<unknown, BotError>, reason: BotError["reason"]) =>
  Effect.exit(effect).pipe(
    Effect.map((exit) => {
      assert.isTrue(Exit.isFailure(exit));
      if (Exit.isFailure(exit)) {
        const error = Cause.squash(exit.cause);
        assert.isTrue(isBotError(error));
        if (isBotError(error)) assert.equal(error.reason, reason);
      }
    }),
  );

const now = "2026-11-01T00:00:00.000Z";

const createBot = (
  store: BotStore.BotStore["Service"],
  id: string,
  name: string,
  followUpPolicy?: BotFollowUpPolicy,
) => {
  const botId = BotId.make(id);
  return store.upsert({ ...botInput(botId, name, followUpPolicy), id: botId });
};

const createGroup = (
  service: BotGroupService.BotGroupService["Service"],
  input: {
    readonly id?: string;
    readonly name?: string;
    readonly memberBotIds: ReadonlyArray<string>;
    readonly mentionOnly?: boolean;
    readonly followUpPolicy?: BotFollowUpPolicy;
  },
) =>
  service.upsert({
    ...(input.id === undefined ? {} : { id: BotGroupId.make(input.id) }),
    name: input.name ?? "Review crew",
    homeProjectId: projectId,
    memberBotIds: input.memberBotIds.map((id) => BotId.make(id)),
    settings: {
      ...(input.mentionOnly === undefined ? {} : { mentionOnly: input.mentionOnly }),
      ...(input.followUpPolicy === undefined ? {} : { followUpPolicy: input.followUpPolicy }),
    },
  });

it.effect("validates groups, members, unique names, and bots-disabled mutations", () =>
  Effect.gen(function* () {
    const { layer } = makeLayer();
    return yield* Effect.gen(function* () {
      const groups = yield* BotGroupService.BotGroupService;
      const store = yield* BotStore.BotStore;
      yield* createBot(store, "bot-a", "Alpha");
      yield* createBot(store, "bot-b", "Beta");
      yield* createBot(store, "bot-c", "alpha");

      yield* expectBotError(
        createGroup(groups, { memberBotIds: ["bot-a", "bot-a"] }),
        "invalid_member",
      );
      yield* expectBotError(
        createGroup(groups, { memberBotIds: ["bot-a", "bot-c"] }),
        "invalid_member",
      );
      yield* expectBotError(createGroup(groups, { memberBotIds: ["bot-missing"] }), "not_found");
      yield* expectBotError(
        groups.upsert({
          name: "Missing project",
          homeProjectId: missingProjectId,
          memberBotIds: [],
        }),
        "project_not_found",
      );

      const created = yield* createGroup(groups, {
        id: "group-1",
        name: "Review crew",
        memberBotIds: ["bot-a", "bot-b"],
      });
      assert.equal(created.group.id, "group-1");
      assert.equal(created.group.name, "Review crew");
      assert.deepEqual(created.group.memberBotIds, [BotId.make("bot-a"), BotId.make("bot-b")]);
      assert.isTrue(created.group.settings.mentionOnly);
      assert.isTrue(created.group.settings.quietByDefault);

      yield* expectBotError(
        groups.addMember({
          groupId: BotGroupId.make("group-1"),
          botId: BotId.make("bot-c"),
        }),
        "invalid_member",
      );
      const idempotentAdd = yield* groups.addMember({
        groupId: BotGroupId.make("group-1"),
        botId: BotId.make("bot-b"),
      });
      assert.deepEqual(idempotentAdd.group.memberBotIds, [
        BotId.make("bot-a"),
        BotId.make("bot-b"),
      ]);
      yield* expectBotError(groups.get({ groupId: BotGroupId.make("missing") }), "group_not_found");

      const deleted = yield* groups.delete({
        groupId: BotGroupId.make("group-1"),
      });
      assert.equal(deleted.groupId, "group-1");
      yield* expectBotError(groups.get({ groupId: BotGroupId.make("group-1") }), "group_not_found");
    }).pipe(Effect.provide(layer));
  }),
);

it.effect("rejects group mutations while bots are disabled but keeps reads available", () =>
  Effect.gen(function* () {
    const { layer } = makeLayer({ botsEnabled: false });
    return yield* Effect.gen(function* () {
      const groups = yield* BotGroupService.BotGroupService;
      const store = yield* BotStore.BotStore;
      yield* createBot(store, "bot-a", "Alpha");
      assert.deepEqual((yield* groups.list()).groups, []);
      yield* expectBotError(
        createGroup(groups, { id: "group-disabled", memberBotIds: ["bot-a"] }),
        "bots_disabled",
      );
    }).pipe(Effect.provide(layer));
  }),
);

it.effect("routes room messages by mentions and fans out only when mention-only is off", () =>
  Effect.gen(function* () {
    const { layer, captures } = makeLayer();
    return yield* Effect.gen(function* () {
      const groups = yield* BotGroupService.BotGroupService;
      const store = yield* BotStore.BotStore;
      for (let index = 1; index <= 6; index += 1) {
        yield* createBot(store, `bot-${index}`, `M${index}`);
      }
      const groupId = BotGroupId.make("group-fanout");
      yield* createGroup(groups, {
        id: groupId,
        memberBotIds: ["bot-1", "bot-2", "bot-3", "bot-4", "bot-5", "bot-6"],
        mentionOnly: false,
      });
      const { room } = yield* groups.roomUpsert({ groupId, name: "Lobby" });
      const unaddressed = yield* groups.sendMessage({
        roomId: room.id,
        text: "hello everyone",
      });
      assert.lengthOf(unaddressed.deliveries, 5);
      assert.deepEqual(unaddressed.message.mentionBotIds, []);
      assert.deepEqual(unaddressed.message.targetBotIds, [
        BotId.make("bot-1"),
        BotId.make("bot-2"),
        BotId.make("bot-3"),
        BotId.make("bot-4"),
        BotId.make("bot-5"),
      ]);
      assert.lengthOf(captures.launches, 5);
      assert.include(captures.launches[0]?.text ?? "", "# Bot Group Room");
      assert.include(captures.launches[0]?.text ?? "", "hello everyone");

      const mentioned = yield* groups.sendMessage({
        roomId: room.id,
        text: "@M6 please take this",
      });
      assert.deepEqual(mentioned.message.mentionBotIds, [BotId.make("bot-6")]);
      assert.deepEqual(mentioned.message.targetBotIds, [BotId.make("bot-6")]);
      assert.deepEqual(
        mentioned.deliveries.map((delivery) => delivery.botId),
        ["bot-6"],
      );
      assert.lengthOf(captures.launches, 6);

      const views = yield* groups.roomsList({ groupId });
      const lobby = views.rooms.find((view) => view.room.id === room.id);
      assert.isDefined(lobby);
      const bot6State = lobby?.memberStates.find((state) => state.botId === "bot-6");
      assert.equal(bot6State?.status, "queued");
      assert.isDefined(bot6State?.threadId);

      const quietGroupId = BotGroupId.make("group-mention-only");
      yield* createGroup(groups, {
        id: quietGroupId,
        memberBotIds: ["bot-1"],
      });
      const { room: quietRoom } = yield* groups.roomUpsert({
        groupId: quietGroupId,
        name: "Quiet",
      });
      const quietUnaddressed = yield* groups.sendMessage({
        roomId: quietRoom.id,
        text: "no mention",
      });
      assert.lengthOf(quietUnaddressed.deliveries, 0);
      assert.deepEqual(quietUnaddressed.message.targetBotIds, []);

      const quietAddressed = yield* groups.sendMessage({
        roomId: quietRoom.id,
        text: "explicit target",
        mentionBotIds: [BotId.make("bot-1")],
      });
      assert.deepEqual(quietAddressed.message.mentionBotIds, [BotId.make("bot-1")]);
      assert.lengthOf(quietAddressed.deliveries, 1);
    }).pipe(Effect.provide(layer));
  }),
);

it.effect("uses room, group, and member follow-up precedence when a member is busy", () =>
  Effect.gen(function* () {
    const { layer, captures } = makeLayer();
    return yield* Effect.gen(function* () {
      const groups = yield* BotGroupService.BotGroupService;
      const store = yield* BotStore.BotStore;
      const workerId = BotId.make("bot-worker");
      yield* createBot(store, workerId, "Worker", "steer");
      const groupId = BotGroupId.make("group-busy");
      yield* createGroup(groups, { id: groupId, memberBotIds: [workerId] });
      const { room } = yield* groups.roomUpsert({ groupId, name: "Busy" });

      const send = () =>
        groups.sendMessage({
          roomId: room.id,
          text: "next task",
          mentionBotIds: [workerId],
        });

      yield* send();
      assert.lengthOf(captures.launches, 1);
      const workerThread = captures.launches[0]!.threadId;

      yield* send();
      assert.lengthOf(captures.sends, 1);
      assert.equal(captures.sends[0]?.threadId, workerThread);
      assert.equal(captures.sends[0]?.mode, "steer");

      yield* groups.upsert({
        id: groupId,
        name: "Review crew",
        homeProjectId: projectId,
        memberBotIds: [workerId],
        settings: { followUpPolicy: "queue" },
      });
      yield* send();
      assert.equal(captures.sends[1]?.mode, "queue");

      yield* groups.roomUpsert({
        id: room.id,
        groupId,
        settings: { followUpPolicy: "steer" },
      });
      yield* send();
      assert.equal(captures.sends[2]?.mode, "steer");

      yield* groups.upsert({
        id: groupId,
        name: "Review crew",
        homeProjectId: projectId,
        memberBotIds: [workerId],
        settings: { followUpPolicy: "steer" },
      });
      yield* groups.roomUpsert({
        id: room.id,
        groupId,
        settings: { followUpPolicy: "queue" },
      });
      yield* send();
      assert.equal(captures.sends[3]?.mode, "queue");

      // Omitting followUpPolicy preserves existing room/group settings; null explicitly resets to inherit.
      yield* groups.roomUpsert({ id: room.id, groupId, settings: {} });
      yield* send();
      assert.equal(captures.sends[4]?.mode, "queue");

      yield* groups.roomUpsert({ id: room.id, groupId, settings: { followUpPolicy: null } });
      yield* send();
      assert.equal(captures.sends[5]?.mode, "steer");

      yield* groups.upsert({
        id: groupId,
        name: "Review crew",
        homeProjectId: projectId,
        memberBotIds: [workerId],
        settings: { followUpPolicy: null },
      });
      yield* store.upsert({ ...botInput(workerId, "Worker", "queue"), id: workerId });
      yield* send();
      assert.equal(captures.sends[6]?.mode, "queue");
      assert.lengthOf(captures.launches, 1);
    }).pipe(Effect.provide(layer));
  }),
);

it.effect("replays messages idempotently and enforces structured bot mentions", () =>
  Effect.gen(function* () {
    const { layer, captures } = makeLayer();
    return yield* Effect.gen(function* () {
      const groups = yield* BotGroupService.BotGroupService;
      const store = yield* BotStore.BotStore;
      const alpha = BotId.make("bot-alpha");
      const beta = BotId.make("bot-beta");
      const gamma = BotId.make("bot-gamma");
      const outsider = BotId.make("bot-outsider");
      yield* createBot(store, alpha, "Alpha");
      yield* createBot(store, beta, "Beta");
      yield* createBot(store, gamma, "Gamma");
      yield* createBot(store, outsider, "Outsider");
      const groupId = BotGroupId.make("group-mention");
      yield* createGroup(groups, {
        id: groupId,
        memberBotIds: [alpha, beta, gamma],
      });
      const { room } = yield* groups.roomUpsert({ groupId, name: "Standup" });
      const { room: otherRoom } = yield* groups.roomUpsert({
        groupId,
        name: "Second",
      });

      const sent = yield* groups.sendMessage({
        roomId: room.id,
        text: "@Alpha start the review",
        clientRequestId: "user-msg-1",
      });
      assert.deepEqual(sent.message.mentionBotIds, [alpha]);
      assert.lengthOf(sent.deliveries, 1);
      assert.lengthOf(captures.launches, 1);
      const alphaThread = captures.launches[0]!.threadId;

      const replayedSend = yield* groups.sendMessage({
        roomId: room.id,
        text: "different text on replay",
        clientRequestId: "user-msg-1",
      });
      assert.equal(replayedSend.message.id, sent.message.id);
      assert.equal(replayedSend.message.text, "@Alpha start the review");
      assert.lengthOf(replayedSend.deliveries, 1);
      assert.lengthOf(captures.launches, 1);

      const mention = yield* groups.mentionFromBot({
        callerThreadId: alphaThread,
        roomId: room.id,
        text: "Beta, take a look",
        mentionBotIds: [beta],
        clientRequestId: "bot-msg-1",
      });
      assert.equal(mention.message.senderKind, "bot");
      assert.equal(mention.message.senderBotId, alpha);
      assert.equal(mention.message.replyToMessageId, sent.message.id);
      assert.equal(mention.message.rootMessageId, sent.message.id);
      assert.equal(mention.message.chainDepth, 1);
      assert.deepEqual(
        mention.deliveries.map((delivery) => delivery.botId),
        [beta],
      );
      assert.lengthOf(captures.launches, 2);
      const betaThread = captures.launches[1]!.threadId;

      const replayedMention = yield* groups.mentionFromBot({
        callerThreadId: alphaThread,
        roomId: room.id,
        text: "Beta, take a look",
        mentionBotIds: [beta],
        clientRequestId: "bot-msg-1",
      });
      assert.equal(replayedMention.message.id, mention.message.id);
      assert.lengthOf(replayedMention.deliveries, 1);
      assert.lengthOf(captures.launches, 2);

      yield* expectBotError(
        groups.mentionFromBot({
          callerThreadId: ThreadId.make("thread:not-a-bot"),
          roomId: room.id,
          text: "hello",
          mentionBotIds: [beta],
        }),
        "not_bot_thread",
      );
      yield* expectBotError(
        groups.mentionFromBot({
          callerThreadId: alphaThread,
          roomId: otherRoom.id,
          text: "wrong room",
          mentionBotIds: [beta],
        }),
        "invalid_room",
      );
      yield* expectBotError(
        groups.mentionFromBot({
          callerThreadId: alphaThread,
          roomId: room.id,
          text: "self",
          mentionBotIds: [alpha],
        }),
        "bot_loop_detected",
      );
      yield* expectBotError(
        groups.mentionFromBot({
          callerThreadId: alphaThread,
          roomId: room.id,
          text: "outside",
          mentionBotIds: [outsider],
        }),
        "not_group_member",
      );
      yield* expectBotError(
        groups.mentionFromBot({
          callerThreadId: betaThread,
          roomId: room.id,
          text: "back to alpha",
          mentionBotIds: [alpha],
        }),
        "bot_loop_detected",
      );

      const betaRuns = (yield* store.listRuns({
        botId: beta,
        groupId,
        roomId: room.id,
        groupMessageId: mention.message.id,
      })).runs;
      const betaRun = betaRuns[0];
      assert.isDefined(betaRun);
      yield* store.finishRun({
        botId: beta,
        commandId: betaRun!.commandId,
        status: "cancelled",
        finishedAt: now,
      });
      yield* expectBotError(
        groups.mentionFromBot({
          callerThreadId: betaThread,
          roomId: room.id,
          text: "cancelled run",
          mentionBotIds: [gamma],
        }),
        "run_cancelled",
      );
    }).pipe(Effect.provide(layer));
  }),
);

it.effect("budgets bot chains, detects depth, and resets the budget on a new human message", () =>
  Effect.gen(function* () {
    const { layer, captures } = makeLayer();
    return yield* Effect.gen(function* () {
      const groups = yield* BotGroupService.BotGroupService;
      const store = yield* BotStore.BotStore;
      const groupStore = yield* BotGroupStore.BotGroupStore;
      const alpha = BotId.make("bot-alpha");
      const beta = BotId.make("bot-beta");
      const gamma = BotId.make("bot-gamma");
      const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" };
      yield* createBot(store, alpha, "Alpha");
      yield* createBot(store, beta, "Beta");
      yield* createBot(store, gamma, "Gamma");
      const groupId = BotGroupId.make("group-chain");
      yield* createGroup(groups, { id: groupId, memberBotIds: [alpha, beta, gamma] });
      const { room } = yield* groups.roomUpsert({ groupId, name: "Chain" });

      const oldRoot = BotGroupMessageId.make("old-root");
      yield* groupStore.insertMessage({
        id: oldRoot,
        groupId,
        roomId: room.id,
        senderKind: "user",
        text: "old thread",
        mentionBotIds: [],
        targetBotIds: [],
        rootMessageId: oldRoot,
        chainDepth: 0,
      });
      for (let index = 0; index < 8; index += 1) {
        yield* groupStore.insertMessage({
          id: BotGroupMessageId.make(`old-bot-${index}`),
          groupId,
          roomId: room.id,
          senderKind: "bot",
          senderBotId: alpha,
          text: `bot message ${index}`,
          mentionBotIds: [],
          targetBotIds: [],
          replyToMessageId: oldRoot,
          rootMessageId: oldRoot,
          chainDepth: 1,
        });
      }

      const human = yield* groups.sendMessage({
        roomId: room.id,
        text: "@Gamma please start a new chain",
      });
      assert.equal(human.message.rootMessageId, human.message.id);
      assert.equal(human.message.chainDepth, 0);
      assert.lengthOf(captures.launches, 1);
      const gammaThread = captures.launches[0]!.threadId;

      const freshMention = yield* groups.mentionFromBot({
        callerThreadId: gammaThread,
        roomId: room.id,
        text: "@Beta thank you",
        mentionBotIds: [beta],
      });
      assert.equal(freshMention.message.rootMessageId, human.message.id);
      assert.equal(freshMention.message.chainDepth, 1);
      assert.lengthOf(freshMention.deliveries, 1);

      const { room: depthRoom } = yield* groups.roomUpsert({
        groupId,
        name: "Depth",
      });
      const depthRoot = BotGroupMessageId.make("depth-root");
      const depthParent = BotGroupMessageId.make("depth-parent");
      yield* groupStore.insertMessage({
        id: depthRoot,
        groupId,
        roomId: depthRoom.id,
        senderKind: "user",
        text: "depth root",
        mentionBotIds: [],
        targetBotIds: [],
        rootMessageId: depthRoot,
        chainDepth: 0,
      });
      yield* groupStore.insertMessage({
        id: depthParent,
        groupId,
        roomId: depthRoom.id,
        senderKind: "bot",
        senderBotId: alpha,
        text: "depth parent",
        mentionBotIds: [],
        targetBotIds: [],
        replyToMessageId: depthRoot,
        rootMessageId: depthRoot,
        chainDepth: 4,
      });
      const depthThread = ThreadId.make("thread:depth-caller");
      yield* store.recordThreadAssociation({
        threadId: depthThread,
        botId: gamma,
        kind: "worker",
        contextHash: "hash-depth",
        groupId,
        roomId: depthRoom.id,
      });
      yield* store.recordRun({
        botId: gamma,
        sourceKind: "mention",
        groupId,
        roomId: depthRoom.id,
        groupMessageId: depthParent,
        commandId: CommandId.make("cmd-depth"),
        threadId: depthThread,
        modelSelection,
        status: "running",
        startedAt: now,
      });
      yield* expectBotError(
        groups.mentionFromBot({
          callerThreadId: depthThread,
          roomId: depthRoom.id,
          text: "too deep",
          mentionBotIds: [beta],
        }),
        "bot_loop_detected",
      );

      const { room: budgetRoom } = yield* groups.roomUpsert({
        groupId,
        name: "Budget",
      });
      const budgetRoot = BotGroupMessageId.make("budget-root");
      yield* groupStore.insertMessage({
        id: budgetRoot,
        groupId,
        roomId: budgetRoom.id,
        senderKind: "user",
        text: "budget root",
        mentionBotIds: [],
        targetBotIds: [],
        rootMessageId: budgetRoot,
        chainDepth: 0,
      });
      let budgetParent = budgetRoot;
      for (let index = 0; index < 8; index += 1) {
        budgetParent = BotGroupMessageId.make(`budget-bot-${index}`);
        yield* groupStore.insertMessage({
          id: budgetParent,
          groupId,
          roomId: budgetRoom.id,
          senderKind: "bot",
          senderBotId: alpha,
          text: `budget message ${index}`,
          mentionBotIds: [],
          targetBotIds: [],
          replyToMessageId: budgetRoot,
          rootMessageId: budgetRoot,
          chainDepth: 1,
        });
      }
      const budgetThread = ThreadId.make("thread:budget-caller");
      yield* store.recordThreadAssociation({
        threadId: budgetThread,
        botId: gamma,
        kind: "worker",
        contextHash: "hash-budget",
        groupId,
        roomId: budgetRoom.id,
      });
      yield* store.recordRun({
        botId: gamma,
        sourceKind: "mention",
        groupId,
        roomId: budgetRoom.id,
        groupMessageId: budgetParent,
        commandId: CommandId.make("cmd-budget"),
        threadId: budgetThread,
        modelSelection,
        status: "running",
        startedAt: now,
      });
      yield* expectBotError(
        groups.mentionFromBot({
          callerThreadId: budgetThread,
          roomId: budgetRoom.id,
          text: "over budget",
          mentionBotIds: [beta],
        }),
        "mention_budget_exceeded",
      );
    }).pipe(Effect.provide(layer));
  }),
);

it.effect(
  "validates shared group items, handoffs them idempotently, and moves items on member removal",
  () =>
    Effect.gen(function* () {
      const { layer, captures } = makeLayer();
      return yield* Effect.gen(function* () {
        const groups = yield* BotGroupService.BotGroupService;
        const store = yield* BotStore.BotStore;
        const alpha = BotId.make("bot-alpha");
        const beta = BotId.make("bot-beta");
        const outsider = BotId.make("bot-outsider");
        yield* createBot(store, alpha, "Alpha");
        yield* createBot(store, beta, "Beta");
        yield* createBot(store, outsider, "Outsider");
        const groupId = BotGroupId.make("group-items");
        yield* createGroup(groups, { id: groupId, memberBotIds: [alpha, beta] });
        const { room } = yield* groups.roomUpsert({ groupId, name: "Items" });
        const otherGroupId = BotGroupId.make("group-other");
        yield* createGroup(groups, { id: otherGroupId, memberBotIds: [beta] });
        const { room: otherRoom } = yield* groups.roomUpsert({
          groupId: otherGroupId,
          name: "Other",
        });

        yield* expectBotError(
          groups.itemUpsert({
            groupId,
            title: "Invalid waiting",
            status: "waiting",
          }),
          "invalid_group_item",
        );
        yield* expectBotError(
          groups.itemUpsert({
            groupId,
            title: "Outsider",
            status: "open",
            assignee: { kind: "bot", botId: outsider },
          }),
          "not_group_member",
        );
        yield* expectBotError(
          groups.itemUpsert({
            groupId,
            roomId: otherRoom.id,
            title: "Wrong room",
            status: "open",
          }),
          "invalid_room",
        );

        const created = yield* groups.itemUpsert({
          groupId,
          roomId: room.id,
          title: "Review release",
          status: "waiting",
          waitingReason: "Need approval",
          suggestedReplies: ["approve"],
          assignee: { kind: "bot", botId: alpha },
          clientRequestId: "item-req-1",
        });
        const retried = yield* groups.itemUpsert({
          groupId,
          roomId: room.id,
          title: "Review release",
          status: "waiting",
          waitingReason: "Need approval",
          suggestedReplies: ["approve"],
          assignee: { kind: "bot", botId: alpha },
          clientRequestId: "item-req-1",
        });
        assert.equal(retried.item.id, created.item.id);

        const handoff = yield* groups.itemHandoff({
          itemId: created.item.id,
          to: { kind: "bot", botId: beta },
          note: "Beta owns this now",
          clientRequestId: "handoff-1",
        });
        assert.equal(handoff.item.status, "in_progress");
        assert.deepEqual(handoff.item.assignee, { kind: "bot", botId: beta });
        assert.isUndefined(handoff.item.waitingReason);
        assert.deepEqual(handoff.item.suggestedReplies, []);
        assert.deepEqual(handoff.handoff.from, { kind: "bot", botId: alpha });
        assert.deepEqual(handoff.handoff.to, { kind: "bot", botId: beta });
        assert.lengthOf(captures.launches, 1);
        assert.equal(captures.launches[0]?.projectId, projectId);
        assert.include(captures.launches[0]?.text ?? "", "# Bot group item handoff");
        assert.include(captures.launches[0]?.text ?? "", "Beta owns this now");
        const betaRuns = (yield* store.listRuns({ botId: beta })).runs;
        assert.equal(betaRuns[0]?.sourceKind, "handoff");
        assert.equal(betaRuns[0]?.threadId, captures.launches[0]?.threadId);

        const replayedHandoff = yield* groups.itemHandoff({
          itemId: created.item.id,
          to: { kind: "bot", botId: beta },
          note: "Beta owns this now",
          clientRequestId: "handoff-1",
        });
        assert.equal(replayedHandoff.handoff.id, handoff.handoff.id);
        assert.lengthOf(captures.launches, 1);
        yield* expectBotError(
          groups.itemHandoff({
            itemId: created.item.id,
            to: { kind: "user" },
            note: "Beta owns this now",
            clientRequestId: "handoff-1",
          }),
          "invalid_group_handoff",
        );

        const terminal = yield* groups.itemUpsert({
          groupId,
          title: "Done item",
          status: "done",
          assignee: { kind: "user" },
        });
        yield* expectBotError(
          groups.itemHandoff({ itemId: terminal.item.id, to: { kind: "bot", botId: beta } }),
          "invalid_group_handoff",
        );
        yield* expectBotError(
          groups.itemHandoff({ itemId: terminal.item.id, to: { kind: "user" } }),
          "invalid_group_handoff",
        );

        const beforeDelete = yield* groups.itemsList({ groupId });
        assert.lengthOf(beforeDelete.handoffs, 1);
        yield* groups.itemDelete({ itemId: created.item.id });
        const afterDelete = yield* groups.itemsList({ groupId });
        assert.isNull(yield* groups.itemFind(created.item.id));
        assert.lengthOf(afterDelete.handoffs, 0);

        const active = yield* groups.itemUpsert({
          groupId,
          roomId: room.id,
          title: "Active work",
          status: "in_progress",
          assignee: { kind: "bot", botId: alpha },
        });
        const sent = yield* groups.sendMessage({
          roomId: room.id,
          text: "@Alpha take this",
        });
        assert.lengthOf(sent.deliveries, 1);
        const alphaThread = sent.deliveries[0]!.threadId!;
        const removed = yield* groups.removeMember({ groupId, botId: alpha });
        assert.deepEqual(removed.group.memberBotIds, [beta]);
        assert.deepEqual(captures.disabledTasks, [{ groupId, botId: alpha }]);
        assert.lengthOf(captures.interrupts, 0);
        assert.isTrue(captures.queuedCancels.some((entry) => entry.threadId === alphaThread));
        const runs = (yield* store.listRuns({ botId: alpha, groupId, roomId: room.id })).runs;
        assert.isTrue(runs.length > 0);
        assert.isTrue(runs.every((run) => run.status === "cancelled"));
        const moved = yield* groups.itemFind(active.item.id);
        assert.deepEqual(moved?.assignee, { kind: "user" });
        assert.equal(moved?.status, "needs_you");
        assert.include(moved?.waitingReason ?? "", "removed");
        yield* expectBotError(
          groups.mentionFromBot({
            callerThreadId: alphaThread,
            roomId: room.id,
            text: "still here?",
            mentionBotIds: [beta],
          }),
          "member_removed",
        );
        yield* expectBotError(
          groups.sendMessage({
            roomId: room.id,
            text: "are you there?",
            mentionBotIds: [alpha],
          }),
          "not_group_member",
        );
        yield* expectBotError(
          groups.itemUpsert({
            groupId,
            title: "Reassign removed",
            status: "open",
            assignee: { kind: "bot", botId: alpha },
          }),
          "not_group_member",
        );
      }).pipe(Effect.provide(layer));
    }),
);

it.effect("group item handoff forwards caller mode ceilings", () =>
  Effect.gen(function* () {
    const { layer, captures } = makeLayer();
    yield* Effect.gen(function* () {
      const groups = yield* BotGroupService.BotGroupService;
      const store = yield* BotStore.BotStore;
      const alpha = BotId.make("bot-alpha");
      yield* createBot(store, alpha, "Alpha");
      const groupId = BotGroupId.make("group-item-handoff-ceiling");
      yield* createGroup(groups, { id: groupId, memberBotIds: [alpha] });
      const { room } = yield* groups.roomUpsert({ groupId, name: "Items" });
      const item = yield* groups.itemUpsert({
        groupId,
        roomId: room.id,
        title: "Alpha takes this within limits",
        status: "waiting",
        waitingReason: "Ready for Alpha",
        assignee: { kind: "user" },
      });
      yield* groups.itemHandoff(
        {
          itemId: item.item.id,
          to: { kind: "bot", botId: alpha },
          clientRequestId: "handoff-ceiling",
        },
        { modeCeiling: { runtimeMode: "approval-required", interactionMode: "plan" } },
      );
      assert.lengthOf(captures.launches, 1);
      assert.equal(captures.launches[0]?.runtimeMode, "approval-required");
      assert.equal(captures.launches[0]?.interactionMode, "plan");
    }).pipe(Effect.provide(layer));
  }),
);

it.effect("member removal surfaces interruption failures after cleaning up remaining state", () =>
  Effect.gen(function* () {
    const { layer, captures } = makeLayer({
      interruptFailure: true,
      initialRunStatus: "running",
    });
    return yield* Effect.gen(function* () {
      const groups = yield* BotGroupService.BotGroupService;
      const store = yield* BotStore.BotStore;
      const alpha = BotId.make("bot-alpha");
      const beta = BotId.make("bot-beta");
      yield* createBot(store, alpha, "Alpha");
      yield* createBot(store, beta, "Beta");
      const groupId = BotGroupId.make("group-interrupt");
      yield* createGroup(groups, { id: groupId, memberBotIds: [alpha, beta] });
      const { room } = yield* groups.roomUpsert({ groupId, name: "Room" });
      const sent = yield* groups.sendMessage({
        roomId: room.id,
        text: "@Alpha running",
      });
      assert.lengthOf(sent.deliveries, 1);
      const alphaThread = captures.launches[0]!.threadId;
      const removed = yield* groups.removeMember({ groupId, botId: alpha }).pipe(Effect.flip);
      assert.isTrue(isBotError(removed));
      if (isBotError(removed)) assert.equal(removed.reason, "storage");
      assert.deepEqual((yield* groups.get({ groupId })).group.memberBotIds, [beta]);
      assert.lengthOf(captures.interrupts, 1);
      assert.equal(captures.interrupts[0]?.threadId, alphaThread);
      assert.equal(captures.interrupts[0]?.runId, RunId.make(`run:worker-1`));
      assert.lengthOf(captures.queuedCancels, 0);
      assert.deepEqual(captures.disabledTasks, [{ groupId, botId: alpha }]);
      const runs = (yield* store.listRuns({ botId: alpha, groupId })).runs;
      assert.isTrue(runs.every((run) => run.status === "cancelled"));
    }).pipe(Effect.provide(layer));
  }),
);

it.effect("member removal reports queued cancellation failures and still cleans up", () =>
  Effect.gen(function* () {
    const { layer, captures } = makeLayer({ queuedCancelFailure: true });
    return yield* Effect.gen(function* () {
      const groups = yield* BotGroupService.BotGroupService;
      const store = yield* BotStore.BotStore;
      const alpha = BotId.make("bot-alpha");
      const beta = BotId.make("bot-beta");
      yield* createBot(store, alpha, "Alpha");
      yield* createBot(store, beta, "Beta");
      const groupId = BotGroupId.make("group-queued-cancel-failure");
      yield* createGroup(groups, { id: groupId, memberBotIds: [alpha, beta] });
      const { room } = yield* groups.roomUpsert({ groupId, name: "Room" });
      yield* groups.sendMessage({ roomId: room.id, text: "@Alpha queued" });
      const removed = yield* groups.removeMember({ groupId, botId: alpha }).pipe(Effect.flip);
      assert.isTrue(isBotError(removed));
      if (isBotError(removed)) assert.equal(removed.reason, "storage");
      assert.deepEqual((yield* groups.get({ groupId })).group.memberBotIds, [beta]);
      assert.lengthOf(captures.queuedCancels, 1);
      assert.lengthOf(captures.interrupts, 0);
      assert.deepEqual(captures.disabledTasks, [{ groupId, botId: alpha }]);
      const runs = (yield* store.listRuns({ botId: alpha, groupId })).runs;
      assert.isTrue(runs.every((run) => run.status === "cancelled"));
    }).pipe(Effect.provide(layer));
  }),
);

it.effect(
  "room views request full schedule capabilities, strip webhook endpoints, and follow scheduled changes",
  () =>
    Effect.gen(function* () {
      const roomId = BotGroupRoomId.make("room-view");
      const otherRoomId = BotGroupRoomId.make("room-other");
      const groupId = BotGroupId.make("group-view");
      const alpha = BotId.make("bot-alpha");
      const baseTask = {
        id: "task:cron",
        title: "Hourly check",
        prompt: "Check the release",
        enabled: true,
        schedule: { type: "cron", expression: "0 * * * *" },
        projectId,
        botId: alpha,
        groupId,
        roomId,
        createdAt: now,
        updatedAt: now,
        runtimeMode: "full-access",
        interactionMode: "default",
        workspaceStrategy: { type: "root" },
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
        inheritsBotDefaults: true,
        lastRunStatus: "skipped",
        runCount: 0,
        webhook: {
          path: "/api/hooks/task:cron/secret-token",
          url: null,
          hasSecret: true,
        },
      };
      const { layer, captures } = makeLayer({
        scheduledTasks: [baseTask, { ...baseTask, id: "task:other-room", roomId: otherRoomId }],
      });
      return yield* Effect.gen(function* () {
        const groups = yield* BotGroupService.BotGroupService;
        const store = yield* BotStore.BotStore;
        yield* createBot(store, alpha, "Alpha");
        yield* createGroup(groups, { id: groupId, memberBotIds: [alpha] });
        yield* groups.roomUpsert({ id: roomId, groupId, name: "Lobby" });
        yield* groups.roomUpsert({ id: otherRoomId, groupId, name: "Back office" });

        const views = yield* groups.roomsList({ groupId });
        assert.lengthOf(views.rooms, 2);
        assert.lengthOf(captures.scheduledListInputs, 1);
        const view = views.rooms.find((entry) => entry.room.id === roomId);
        assert.isDefined(view);
        assert.lengthOf(view?.automations ?? [], 1);
        const otherView = views.rooms.find((entry) => entry.room.id === otherRoomId);
        assert.lengthOf(otherView?.automations ?? [], 1);
        const automation = view?.automations[0] as unknown as Record<string, unknown>;
        assert.notProperty(automation, "webhook");
        assert.equal((automation.schedule as { type: string }).type, "cron");
        assert.equal(automation.lastRunStatus, "skipped");
        assert.notInclude(JSON.stringify(view?.automations), "secret-token");
        assert.deepEqual(captures.scheduledListInputs[0], {
          groupId,
          capabilities: ["cron", "rrule", "precheck"],
        });

        yield* Stream.runHead(groups.roomsSubscribe({ groupId }));
        assert.isTrue(
          captures.scheduledListInputs.length >= 2 &&
            captures.scheduledListInputs.every(
              (input) =>
                typeof input === "object" &&
                input !== null &&
                JSON.stringify((input as { capabilities?: unknown }).capabilities) ===
                  JSON.stringify(["cron", "rrule", "precheck"]),
            ),
        );

        yield* groups.roomDelete({ roomId });
        assert.deepEqual(captures.deletedRooms, [roomId]);
        yield* groups.delete({ groupId });
        assert.deepEqual(captures.deletedGroups, [groupId]);
      }).pipe(Effect.provide(layer));
    }),
);

it.effect(
  "forwards sendMessage mode ceilings and provenance for initial and replay dispatches",
  () =>
    Effect.gen(function* () {
      const { layer, captures } = makeLayer();
      return yield* Effect.gen(function* () {
        const groups = yield* BotGroupService.BotGroupService;
        const store = yield* BotStore.BotStore;
        const alpha = BotId.make("bot-alpha");
        yield* createBot(store, alpha, "Alpha");
        const groupId = BotGroupId.make("group-send-options");
        yield* createGroup(groups, { id: groupId, memberBotIds: [alpha] });
        const { room } = yield* groups.roomUpsert({ groupId, name: "Room" });

        const sent = yield* groups.sendMessage(
          {
            roomId: room.id,
            text: "@Alpha start",
            clientRequestId: "send-options-initial",
          },
          {
            modeCeiling: { runtimeMode: "approval-required", interactionMode: "plan" },
            createdBy: "agent",
            creationSource: "mcp",
          },
        );
        assert.lengthOf(sent.deliveries, 1);
        assert.equal(captures.launches[0]?.runtimeMode, "approval-required");
        assert.equal(captures.launches[0]?.interactionMode, "plan");
        assert.equal(captures.launches[0]?.createdBy, "agent");
        assert.equal(captures.launches[0]?.creationSource, "mcp");
      }).pipe(Effect.provide(layer));
    }),
);

it.effect("forwards sendMessage mode ceilings on replay after a partial dispatch failure", () =>
  Effect.gen(function* () {
    const { layer, captures } = makeLayer({ failLaunchOnCall: 1 });
    return yield* Effect.gen(function* () {
      const groups = yield* BotGroupService.BotGroupService;
      const store = yield* BotStore.BotStore;
      const alpha = BotId.make("bot-alpha");
      yield* createBot(store, alpha, "Alpha");
      const groupId = BotGroupId.make("group-send-options-replay");
      yield* createGroup(groups, { id: groupId, memberBotIds: [alpha] });
      const { room } = yield* groups.roomUpsert({ groupId, name: "Room" });

      const failed = yield* Effect.exit(
        groups.sendMessage({
          roomId: room.id,
          text: "@Alpha replay",
          clientRequestId: "send-options-replay",
        }),
      );
      assert.isTrue(Exit.isFailure(failed));
      assert.lengthOf(captures.launches, 0);

      const replayed = yield* groups.sendMessage(
        {
          roomId: room.id,
          text: "@Alpha replay",
          clientRequestId: "send-options-replay",
        },
        {
          modeCeiling: { runtimeMode: "approval-required", interactionMode: "plan" },
          createdBy: "agent",
          creationSource: "mcp",
        },
      );
      assert.lengthOf(replayed.deliveries, 1);
      assert.lengthOf(captures.launches, 1);
      assert.equal(captures.launches[0]?.runtimeMode, "approval-required");
      assert.equal(captures.launches[0]?.interactionMode, "plan");
      assert.equal(captures.launches[0]?.createdBy, "agent");
      assert.equal(captures.launches[0]?.creationSource, "mcp");
    }).pipe(Effect.provide(layer));
  }),
);

it.effect("bot mentions forward caller mode ceilings and provenance to launch and follow-up", () =>
  Effect.gen(function* () {
    const { layer, captures } = makeLayer();
    return yield* Effect.gen(function* () {
      const groups = yield* BotGroupService.BotGroupService;
      const store = yield* BotStore.BotStore;
      const alpha = BotId.make("bot-alpha");
      const beta = BotId.make("bot-beta");
      yield* createBot(store, alpha, "Alpha");
      yield* createBot(store, beta, "Beta");
      const groupId = BotGroupId.make("group-mention-options");
      yield* createGroup(groups, { id: groupId, memberBotIds: [alpha, beta] });
      const { room } = yield* groups.roomUpsert({ groupId, name: "Room" });

      const sent = yield* groups.sendMessage({
        roomId: room.id,
        text: "@Alpha start",
      });
      assert.lengthOf(sent.deliveries, 1);
      const alphaThread = captures.launches[0]!.threadId;
      assert.equal(captures.launches[0]!.createdBy, "user");
      assert.equal(captures.launches[0]!.creationSource, "web");
      assert.equal(captures.launches[0]!.runtimeMode, "full-access");
      assert.equal(captures.launches[0]!.interactionMode, "default");

      const ceiling = { runtimeMode: "approval-required", interactionMode: "plan" } as const;
      const mention = yield* groups.mentionFromBot(
        {
          callerThreadId: alphaThread,
          roomId: room.id,
          text: "Beta take a look",
          mentionBotIds: [beta],
          createdBy: "agent",
          creationSource: "mcp",
        },
        { modeCeiling: ceiling },
      );
      assert.lengthOf(mention.deliveries, 1);
      const betaThread = captures.launches[1]!.threadId;
      assert.equal(captures.launches[1]!.createdBy, "agent");
      assert.equal(captures.launches[1]!.creationSource, "mcp");
      assert.equal(captures.launches[1]!.runtimeMode, "approval-required");
      assert.equal(captures.launches[1]!.interactionMode, "plan");
      assert.equal(captures.launches[1]!.senderThreadId, alphaThread);

      yield* expectBotError(
        groups.mentionFromBot(
          {
            callerThreadId: alphaThread,
            roomId: room.id,
            text: "Beta follow up above ceiling",
            mentionBotIds: [beta],
            createdBy: "agent",
            creationSource: "mcp",
          },
          { modeCeiling: ceiling },
        ),
        "mode_ceiling",
      );
      assert.lengthOf(captures.launches, 2);
      assert.lengthOf(captures.sends, 0);

      const followUp = yield* groups.mentionFromBot({
        callerThreadId: alphaThread,
        roomId: room.id,
        text: "Beta follow up",
        mentionBotIds: [beta],
        createdBy: "agent",
        creationSource: "mcp",
      });
      assert.lengthOf(followUp.deliveries, 1);
      assert.lengthOf(captures.sends, 1);
      assert.equal(captures.sends[0]!.threadId, betaThread);
      assert.equal(captures.sends[0]!.createdBy, "agent");
      assert.equal(captures.sends[0]!.creationSource, "mcp");
    }).pipe(Effect.provide(layer));
  }),
);

it.effect(
  "terminal bot-assigned items keep their status when a member is removed or a bot is deleted",
  () =>
    Effect.gen(function* () {
      const { layer, captures } = makeLayer();
      return yield* Effect.gen(function* () {
        const groups = yield* BotGroupService.BotGroupService;
        const bots = yield* BotService.BotService;
        const store = yield* BotStore.BotStore;
        const alpha = BotId.make("bot-alpha");
        const beta = BotId.make("bot-beta");
        yield* createBot(store, alpha, "Alpha");
        yield* createBot(store, beta, "Beta");
        const groupId = BotGroupId.make("group-terminal");
        yield* createGroup(groups, { id: groupId, memberBotIds: [alpha, beta] });

        const alphaDone = yield* groups.itemUpsert({
          groupId,
          title: "Alpha finished",
          status: "done",
          assignee: { kind: "bot", botId: alpha },
        });
        const alphaActive = yield* groups.itemUpsert({
          groupId,
          title: "Alpha active",
          status: "in_progress",
          assignee: { kind: "bot", botId: alpha },
        });
        yield* groups.removeMember({ groupId, botId: alpha });
        const doneAfterRemoval = yield* groups.itemFind(alphaDone.item.id);
        assert.equal(doneAfterRemoval?.status, "done");
        assert.isUndefined(doneAfterRemoval?.waitingReason);
        const activeAfterRemoval = yield* groups.itemFind(alphaActive.item.id);
        assert.equal(activeAfterRemoval?.status, "needs_you");
        assert.include(activeAfterRemoval?.waitingReason ?? "", "removed");

        const betaDone = yield* groups.itemUpsert({
          groupId,
          title: "Beta finished",
          status: "closed",
          assignee: { kind: "bot", botId: beta },
        });
        const betaActive = yield* groups.itemUpsert({
          groupId,
          title: "Beta active",
          status: "needs_you",
          waitingReason: "Waiting on input",
          assignee: { kind: "bot", botId: beta },
        });
        yield* bots.delete({ botId: beta });
        assert.deepEqual(captures.clearedBots, [beta]);
        const doneAfterDelete = yield* groups.itemFind(betaDone.item.id);
        assert.equal(doneAfterDelete?.status, "closed");
        assert.isUndefined(doneAfterDelete?.waitingReason);
        const activeAfterDelete = yield* groups.itemFind(betaActive.item.id);
        assert.equal(activeAfterDelete?.status, "needs_you");
        assert.equal(activeAfterDelete?.waitingReason, "Waiting on input");
        assert.notInclude((yield* groups.get({ groupId })).group.memberBotIds, beta);
      }).pipe(Effect.provide(layer));
    }),
);

it.effect(
  "group automation room messages seed mentions while stale and non-room callers are rejected",
  () =>
    Effect.gen(function* () {
      const { layer, captures } = makeLayer();
      return yield* Effect.gen(function* () {
        const groups = yield* BotGroupService.BotGroupService;
        const groupStore = yield* BotGroupStore.BotGroupStore;
        const store = yield* BotStore.BotStore;
        const alpha = BotId.make("bot-alpha");
        const beta = BotId.make("bot-beta");
        yield* createBot(store, alpha, "Alpha");
        yield* createBot(store, beta, "Beta");
        const groupId = BotGroupId.make("group-automation");
        yield* createGroup(groups, { id: groupId, memberBotIds: [alpha, beta] });
        const { room } = yield* groups.roomUpsert({ groupId, name: "Ops" });
        const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" };

        const automation = yield* groupStore.ensureAutomationMessage({
          id: BotGroupMessageId.make("automation-msg-1"),
          groupId,
          roomId: room.id,
          botId: alpha,
          text: "Nightly check",
        });
        assert.equal(automation.senderKind, "bot");
        assert.equal(automation.senderBotId, alpha);
        assert.deepEqual(automation.mentionBotIds, []);
        assert.deepEqual(automation.targetBotIds, []);
        assert.equal(automation.rootMessageId, automation.id);
        assert.equal(automation.chainDepth, 0);

        const automationThread = ThreadId.make("thread:automation");
        yield* store.recordThreadAssociation({
          threadId: automationThread,
          botId: alpha,
          kind: "worker",
          contextHash: "hash-automation",
          groupId,
          roomId: room.id,
        });
        const automationCommandId = CommandId.make("cmd-automation");
        yield* store.recordRun({
          botId: alpha,
          sourceKind: "mention",
          groupId,
          roomId: room.id,
          groupMessageId: automation.id,
          commandId: automationCommandId,
          threadId: automationThread,
          modelSelection,
          status: "running",
          startedAt: now,
        });
        const mention = yield* groups.mentionFromBot({
          callerThreadId: automationThread,
          roomId: room.id,
          text: "Beta please follow up",
          mentionBotIds: [beta],
          clientRequestId: "automation-mention-1",
        });
        assert.equal(mention.message.replyToMessageId, automation.id);
        assert.equal(mention.message.rootMessageId, automation.id);
        assert.equal(mention.message.chainDepth, 1);
        assert.lengthOf(mention.deliveries, 1);
        assert.lengthOf(captures.launches, 1);

        yield* store.finishRun({
          botId: alpha,
          commandId: automationCommandId,
          status: "succeeded",
          finishedAt: "2026-11-01T00:00:01.000Z",
        });
        const replayed = yield* groups.mentionFromBot({
          callerThreadId: automationThread,
          roomId: room.id,
          text: "Beta please follow up",
          mentionBotIds: [beta],
          clientRequestId: "automation-mention-1",
        });
        assert.equal(replayed.message.id, mention.message.id);
        assert.lengthOf(replayed.deliveries, 1);
        assert.lengthOf(captures.launches, 1);

        yield* expectBotError(
          groups.mentionFromBot({
            callerThreadId: automationThread,
            roomId: room.id,
            text: "Stale caller",
            mentionBotIds: [beta],
          }),
          "invalid_room",
        );

        const mixedThread = ThreadId.make("thread:mixed");
        yield* store.recordThreadAssociation({
          threadId: mixedThread,
          botId: alpha,
          kind: "worker",
          contextHash: "hash-mixed",
          groupId,
          roomId: room.id,
        });
        yield* store.recordRun({
          botId: alpha,
          sourceKind: "mention",
          groupId,
          roomId: room.id,
          groupMessageId: automation.id,
          commandId: CommandId.make("cmd-mixed-old"),
          threadId: mixedThread,
          modelSelection,
          status: "running",
          startedAt: "2026-11-01T00:00:00.000Z",
        });
        yield* store.recordRun({
          botId: alpha,
          sourceKind: "mention",
          commandId: CommandId.make("cmd-mixed-new"),
          threadId: mixedThread,
          modelSelection,
          status: "running",
          startedAt: "2026-11-01T00:01:00.000Z",
        });
        yield* expectBotError(
          groups.mentionFromBot({
            callerThreadId: mixedThread,
            roomId: room.id,
            text: "Newest run is not a group run",
            mentionBotIds: [beta],
          }),
          "invalid_room",
        );
      }).pipe(Effect.provide(layer));
    }),
);

it.effect("partial dispatch replay starts only the targets that never ran", () =>
  Effect.gen(function* () {
    const { layer, captures } = makeLayer({ failLaunchOnCall: 2 });
    return yield* Effect.gen(function* () {
      const groups = yield* BotGroupService.BotGroupService;
      const store = yield* BotStore.BotStore;
      const alpha = BotId.make("bot-alpha");
      const beta = BotId.make("bot-beta");
      yield* createBot(store, alpha, "Alpha");
      yield* createBot(store, beta, "Beta");
      const groupId = BotGroupId.make("group-partial");
      yield* createGroup(groups, { id: groupId, memberBotIds: [alpha, beta] });
      const { room } = yield* groups.roomUpsert({ groupId, name: "Partial" });

      const failed = yield* Effect.exit(
        groups.sendMessage({
          roomId: room.id,
          text: "@Alpha @Beta review",
          clientRequestId: "partial-1",
        }),
      );
      assert.isTrue(Exit.isFailure(failed));
      assert.lengthOf(captures.launches, 1);
      const messages = yield* groups.messagesList({ roomId: room.id });
      assert.lengthOf(messages.messages, 1);
      const message = messages.messages[0]!;

      const replayed = yield* groups.sendMessage({
        roomId: room.id,
        text: "@Alpha @Beta review",
        clientRequestId: "partial-1",
      });
      assert.equal(replayed.message.id, message.id);
      assert.deepEqual(
        replayed.deliveries.map((delivery) => delivery.botId),
        [alpha, beta],
      );
      assert.lengthOf(captures.launches, 2);
      const runs = (yield* store.listRuns({
        groupId,
        roomId: room.id,
        groupMessageId: message.id,
      })).runs;
      assert.deepEqual([...new Set(runs.map((run) => run.botId))].sort(), [alpha, beta].sort());

      const replayedAgain = yield* groups.sendMessage({
        roomId: room.id,
        text: "@Alpha @Beta review",
        clientRequestId: "partial-1",
      });
      assert.deepEqual(
        replayedAgain.deliveries.map((delivery) => delivery.botId),
        [alpha, beta],
      );
      assert.lengthOf(captures.launches, 2);
    }).pipe(Effect.provide(layer));
  }),
);

it.effect(
  "renaming a member bot updates group member names and rejects collisions atomically",
  () =>
    Effect.gen(function* () {
      const { layer } = makeLayer();
      return yield* Effect.gen(function* () {
        const groups = yield* BotGroupService.BotGroupService;
        const store = yield* BotStore.BotStore;
        const alpha = BotId.make("bot-alpha");
        const beta = BotId.make("bot-beta");
        yield* createBot(store, alpha, "Alpha");
        yield* createBot(store, beta, "Beta");
        const groupId = BotGroupId.make("group-rename");
        yield* createGroup(groups, { id: groupId, memberBotIds: [alpha, beta] });

        yield* store.upsert({ ...botInput(alpha, "Alpha Prime"), id: alpha });
        const renamed = yield* groups.get({ groupId });
        assert.equal(renamed.members.find((member) => member.botId === alpha)?.name, "Alpha Prime");

        yield* expectBotError(
          store.upsert({ ...botInput(beta, "  alpha prime  "), id: beta }),
          "invalid_member",
        );
        assert.equal((yield* store.find(beta))?.name, "Beta");
        const unchanged = yield* groups.get({ groupId });
        assert.equal(unchanged.members.find((member) => member.botId === beta)?.name, "Beta");
      }).pipe(Effect.provide(layer));
    }),
);

it.effect(
  "deleting a bot cancels active group runs and keeps its threads classified as bot threads",
  () =>
    Effect.gen(function* () {
      const { layer, captures } = makeLayer({ initialRunStatus: "running" });
      return yield* Effect.gen(function* () {
        const groups = yield* BotGroupService.BotGroupService;
        const bots = yield* BotService.BotService;
        const store = yield* BotStore.BotStore;
        const alpha = BotId.make("bot-alpha");
        const beta = BotId.make("bot-beta");
        yield* createBot(store, alpha, "Alpha");
        yield* createBot(store, beta, "Beta");
        const groupId = BotGroupId.make("group-delete-bot");
        yield* createGroup(groups, { id: groupId, memberBotIds: [alpha, beta] });
        const { room } = yield* groups.roomUpsert({ groupId, name: "Room" });
        const sent = yield* groups.sendMessage({ roomId: room.id, text: "@Alpha run" });
        assert.lengthOf(sent.deliveries, 1);
        const alphaThread = captures.launches[0]!.threadId;

        yield* bots.delete({ botId: alpha });
        assert.isTrue(
          captures.interrupts.some(
            (entry) =>
              entry.threadId === alphaThread &&
              entry.runId === RunId.make("run:worker-1") &&
              entry.reason === "Bot was deleted.",
          ),
        );
        assert.deepEqual(captures.clearedBots, [alpha]);
        assert.isNull(yield* store.find(alpha));
        assert.equal(yield* bots.threadBotId(alphaThread), alpha);
        assert.deepEqual((yield* groups.get({ groupId })).group.memberBotIds, [beta]);
      }).pipe(Effect.provide(layer));
    }),
);

it.effect(
  "deleting a bot cancels its queued work without interrupting unrelated active thread work",
  () =>
    Effect.gen(function* () {
      const { layer, captures } = makeLayer({
        initialRunStatus: "queued",
        extraRuns: () => [
          {
            id: RunId.make("run:unrelated-active"),
            userMessageId: "message:unrelated-active",
            ordinal: 3,
            status: "running",
          },
        ],
      });
      return yield* Effect.gen(function* () {
        const groups = yield* BotGroupService.BotGroupService;
        const bots = yield* BotService.BotService;
        const store = yield* BotStore.BotStore;
        const alpha = BotId.make("bot-alpha");
        yield* createBot(store, alpha, "Alpha");
        const groupId = BotGroupId.make("group-delete-bot-scoped");
        yield* createGroup(groups, { id: groupId, memberBotIds: [alpha] });
        const { room } = yield* groups.roomUpsert({ groupId, name: "Room" });
        yield* groups.sendMessage({ roomId: room.id, text: "@Alpha queued" });
        const alphaThread = captures.launches[0]!.threadId;

        yield* bots.delete({ botId: alpha });
        assert.deepEqual(captures.queuedCancels, [
          { threadId: alphaThread, runId: RunId.make("run:worker-1") },
        ]);
        assert.lengthOf(captures.interrupts, 0);
        assert.isNull(yield* store.find(alpha));
      }).pipe(Effect.provide(layer));
    }),
);

it.effect("applies group quietByDefault to group member worker threads", () =>
  Effect.gen(function* () {
    const { layer, captures } = makeLayer();
    return yield* Effect.gen(function* () {
      const groups = yield* BotGroupService.BotGroupService;
      const store = yield* BotStore.BotStore;
      const alpha = BotId.make("bot-alpha");
      yield* createBot(store, alpha, "Alpha");
      const groupId = BotGroupId.make("group-quiet");
      const created = yield* groups.upsert({
        id: groupId,
        name: "Loud group",
        homeProjectId: projectId,
        memberBotIds: [alpha],
        settings: { mentionOnly: false, quietByDefault: false },
      });
      assert.isFalse(created.group.settings.quietByDefault);
      const { room } = yield* groups.roomUpsert({ groupId, name: "Loud room" });
      const sent = yield* groups.sendMessage({ roomId: room.id, text: "hello" });
      assert.lengthOf(sent.deliveries, 1);
      const workerThread = captures.launches[0]!.threadId;
      assert.isFalse(yield* store.isThreadQuiet(workerThread));
      assert.notInclude(yield* store.listQuietThreadIds(), workerThread);

      yield* groups.upsert({
        id: groupId,
        name: "Loud group",
        homeProjectId: projectId,
        memberBotIds: [alpha],
        settings: { mentionOnly: false, quietByDefault: true },
      });
      assert.isTrue(yield* store.isThreadQuiet(workerThread));
      assert.include(yield* store.listQuietThreadIds(), workerThread);
    }).pipe(Effect.provide(layer));
  }),
);

it.effect("republishes group lists when membership or rooms change", () =>
  Effect.gen(function* () {
    const { layer } = makeLayer();
    return yield* Effect.gen(function* () {
      const groups = yield* BotGroupService.BotGroupService;
      const store = yield* BotStore.BotStore;
      const sql = yield* SqlClient.SqlClient;
      const alpha = BotId.make("bot-a");
      const beta = BotId.make("bot-b");
      yield* createBot(store, alpha, "Alpha");
      yield* createBot(store, beta, "Beta");
      const groupId = BotGroupId.make("group-cache");
      yield* createGroup(groups, { id: groupId, memberBotIds: [alpha] });
      const snapshots = yield* Queue.unbounded<BotGroupListResult>();
      const subscriber = yield* groups.subscribe().pipe(
        Stream.runForEach((snapshot) => Queue.offer(snapshots, snapshot).pipe(Effect.asVoid)),
        Effect.forkChild({ startImmediately: true }),
      );
      const initial = yield* Queue.take(snapshots);
      assert.deepEqual(initial.groups[0]?.memberBotIds, [alpha]);
      yield* Effect.yieldNow;
      const old = "2000-01-01T00:00:00.000Z";
      const reset = sql`UPDATE bot_groups SET updated_at = ${old} WHERE group_id = ${groupId}`;

      yield* reset;
      yield* groups.addMember({ groupId, botId: beta });
      const afterAdd = yield* Queue.take(snapshots);
      assert.notEqual(afterAdd.groups[0]?.updatedAt, old);
      assert.deepEqual(afterAdd.groups[0]?.memberBotIds, [alpha, beta]);

      yield* reset;
      yield* groups.removeMember({ groupId, botId: beta });
      assert.notEqual((yield* Queue.take(snapshots)).groups[0]?.updatedAt, old);

      yield* reset;
      const { room } = yield* groups.roomUpsert({ groupId, name: "Room" });
      assert.notEqual((yield* Queue.take(snapshots)).groups[0]?.updatedAt, old);

      yield* reset;
      yield* groups.roomDelete({ roomId: room.id });
      assert.notEqual((yield* Queue.take(snapshots)).groups[0]?.updatedAt, old);
      yield* Fiber.interrupt(subscriber);
    }).pipe(Effect.provide(layer));
  }),
);

it.effect("replies to waiting group items answer the member's pending runtime request", () =>
  Effect.gen(function* () {
    const sourceThreadId = ThreadId.make("thread:group-item-source");
    const requestId = RuntimeRequestId.make("runtime-request-group-1");
    let requestStatus = "pending";
    const { layer, captures } = makeLayer({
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
                    options: [{ decision: "accept", label: "Approve" }],
                  },
                ],
              }
            : null,
        ),
    });
    return yield* Effect.gen(function* () {
      const groups = yield* BotGroupService.BotGroupService;
      const store = yield* BotStore.BotStore;
      yield* createBot(store, "bot-a", "Alpha");
      const groupId = BotGroupId.make("group-item-reply");
      yield* createGroup(groups, { id: groupId, memberBotIds: ["bot-a"] });
      const { room } = yield* groups.roomUpsert({ groupId, name: "Reply room" });
      yield* store.recordThreadAssociation({
        threadId: sourceThreadId,
        botId: BotId.make("bot-a"),
        kind: "worker",
        contextHash: "hash-reply",
        groupId,
        roomId: room.id,
      });
      yield* store.recordRun({
        botId: BotId.make("bot-a"),
        sourceKind: "mention",
        groupId,
        roomId: room.id,
        commandId: CommandId.make("cmd-group-reply-active"),
        threadId: sourceThreadId,
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
        status: "running",
        startedAt: "2026-06-17T00:00:00.000Z",
      });
      const created = yield* groups.itemUpsert({
        groupId,
        roomId: room.id,
        title: "Approve deploy",
        status: "needs_you",
        waitingReason: "Waiting for approval",
        suggestedReplies: ["Approve"],
        assignee: { kind: "bot", botId: BotId.make("bot-a") },
        sourceThreadId,
      });
      const answered = yield* groups.itemReply({
        itemId: created.item.id,
        text: "Approve",
        clientRequestId: "group-item-reply-1",
      });
      assert.equal(answered.item.status, "in_progress");
      assert.deepEqual(answered.item.suggestedReplies, []);
      assert.equal(answered.resolvedRuntimeRequestId, requestId);
      const respond = captures.dispatches.find(
        (command) => command.type === "runtime-request.respond",
      );
      assert.isDefined(respond);
      assert.equal(respond?.threadId, sourceThreadId);
      assert.equal(respond?.decision, "accept");
      const replay = yield* groups.itemReply({
        itemId: created.item.id,
        text: "Approve",
        clientRequestId: "group-item-reply-1",
      });
      assert.equal(replay.resolvedRuntimeRequestId, requestId);
      assert.lengthOf(
        captures.dispatches.filter((command) => command.type === "runtime-request.respond"),
        1,
      );

      const stale = yield* groups.itemUpsert({
        groupId,
        roomId: room.id,
        title: "Approve after direct answer",
        status: "needs_you",
        waitingReason: "Waiting for approval",
        assignee: { kind: "bot", botId: BotId.make("bot-a") },
        sourceThreadId,
      });
      requestStatus = "resolved";
      const fallback = yield* groups.itemReply({
        itemId: stale.item.id,
        text: "Continue in the room",
        clientRequestId: "group-item-reply-stale",
      });
      assert.equal(fallback.item.status, "in_progress");
      assert.isUndefined(fallback.resolvedRuntimeRequestId);
      assert.equal(fallback.message?.message.text, "Continue in the room");
      assert.lengthOf(
        captures.dispatches.filter((command) => command.type === "runtime-request.respond"),
        1,
      );
    }).pipe(Effect.provide(layer));
  }),
);

it.effect("group runtime request updates reconcile subscribed items", () =>
  Effect.gen(function* () {
    const sourceThreadId = ThreadId.make("thread:group-item-event-source");
    const requestId = RuntimeRequestId.make("runtime-request-group-event");
    const gate = yield* Deferred.make<unknown>();
    let requestStatus = "pending";
    const { layer } = makeLayer({
      domainEvents: Stream.fromEffect(Deferred.await(gate)).pipe(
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
                    options: [{ decision: "accept", label: "Approve" }],
                  },
                ],
              }
            : null,
        ),
    });
    yield* Effect.gen(function* () {
      const groups = yield* BotGroupService.BotGroupService;
      const store = yield* BotStore.BotStore;
      yield* createBot(store, "bot-a", "Alpha");
      const groupId = BotGroupId.make("group-item-event");
      yield* createGroup(groups, { id: groupId, memberBotIds: ["bot-a"] });
      yield* store.recordThreadAssociation({
        threadId: sourceThreadId,
        botId: BotId.make("bot-a"),
        kind: "worker",
        contextHash: "hash-event",
        groupId,
      });
      yield* store.recordRun({
        botId: BotId.make("bot-a"),
        sourceKind: "mention",
        groupId,
        commandId: CommandId.make("cmd-group-event-active"),
        threadId: sourceThreadId,
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
        status: "running",
        startedAt: "2026-06-17T00:00:00.000Z",
      });
      const waiting = yield* groups.itemUpsert({
        groupId,
        title: "Waiting on approval",
        status: "needs_you",
        waitingReason: "Approve command",
        assignee: { kind: "bot", botId: BotId.make("bot-a") },
        sourceThreadId,
      });
      const subscribed = yield* Deferred.make<void>();
      const reconciled = yield* Deferred.make<void>();
      const fiber = yield* groups.itemsSubscribe({ groupId }).pipe(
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
      const item = yield* groups.itemFind(waiting.item.id);
      assert.equal(item?.status, "in_progress");
      assert.isUndefined(item?.waitingReason);
    }).pipe(Effect.provide(layer));
  }),
);

it.effect("group quiet default changes refresh bot live subscribers", () =>
  Effect.gen(function* () {
    const { layer } = makeLayer();
    yield* Effect.gen(function* () {
      const groups = yield* BotGroupService.BotGroupService;
      const bots = yield* BotService.BotService;
      const store = yield* BotStore.BotStore;
      const botId = BotId.make("bot-a");
      yield* createBot(store, "bot-a", "Alpha");
      const groupId = BotGroupId.make("group-quiet-live");
      yield* createGroup(groups, { id: groupId, memberBotIds: ["bot-a"] });
      const workerThreadId = ThreadId.make("thread:group-quiet-live");
      yield* store.recordThreadAssociation({
        threadId: workerThreadId,
        botId,
        kind: "worker",
        groupId,
      });
      const subscribed = yield* Deferred.make<void>();
      const updated = yield* Deferred.make<void>();
      const fiber = yield* bots.subscribe().pipe(
        Stream.tap((result) =>
          result.threads.some((association) => association.threadId === workerThreadId)
            ? Deferred.succeed(subscribed, undefined).pipe(Effect.asVoid)
            : Effect.void,
        ),
        Stream.filter((result) =>
          result.threads.some(
            (association) => association.threadId === workerThreadId && association.quiet === false,
          ),
        ),
        Stream.runForEach(() => Deferred.succeed(updated, undefined).pipe(Effect.asVoid)),
        Effect.forkChild({ startImmediately: true }),
      );
      yield* Deferred.await(subscribed);
      yield* groups.upsert({
        id: groupId,
        name: "Review crew",
        homeProjectId: projectId,
        memberBotIds: [botId],
        settings: { quietByDefault: false },
      });
      yield* Deferred.await(updated);
      yield* Fiber.interrupt(fiber);
      const associations = (yield* bots.list()).threads.filter(
        (association) => association.threadId === workerThreadId,
      );
      assert.equal(associations[0]?.quiet, false);
    }).pipe(Effect.provide(layer));
  }),
);

it.effect("member removal leaves unrelated thread work queued and active", () =>
  Effect.gen(function* () {
    const { layer, captures } = makeLayer({
      initialRunStatus: "queued",
      extraRuns: () => [
        {
          id: RunId.make("run:unrelated-queued"),
          userMessageId: "message:unrelated-queued",
          ordinal: 2,
          status: "queued",
        },
        {
          id: RunId.make("run:unrelated-active"),
          userMessageId: "message:unrelated-active",
          ordinal: 3,
          status: "running",
        },
      ],
    });
    return yield* Effect.gen(function* () {
      const groups = yield* BotGroupService.BotGroupService;
      const store = yield* BotStore.BotStore;
      const alpha = BotId.make("bot-alpha");
      const beta = BotId.make("bot-beta");
      yield* createBot(store, alpha, "Alpha");
      yield* createBot(store, beta, "Beta");
      const groupId = BotGroupId.make("group-scoped-removal");
      yield* createGroup(groups, { id: groupId, memberBotIds: [alpha, beta] });
      const { room } = yield* groups.roomUpsert({ groupId, name: "Room" });
      yield* groups.sendMessage({ roomId: room.id, text: "@Alpha handle this" });
      const alphaThread = captures.launches[0]!.threadId;

      yield* groups.removeMember({ groupId, botId: alpha });
      assert.deepEqual(captures.queuedCancels, [
        { threadId: alphaThread, runId: RunId.make("run:worker-1") },
      ]);
      assert.lengthOf(captures.interrupts, 0);
    }).pipe(Effect.provide(layer));
  }),
);

it.effect("keeps each pending group runtime request available to only one waiting item", () =>
  Effect.gen(function* () {
    const sourceThreadId = ThreadId.make("thread:group-request-claim");
    const requestId = RuntimeRequestId.make("runtime-request-group-claim");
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
          options: [{ decision: "accept", label: "Approve" }],
        },
      ],
    };
    const { layer, captures } = makeLayer({
      getThreadProjection: (threadId) =>
        Effect.succeed(threadId === sourceThreadId ? projection : null),
    });
    return yield* Effect.gen(function* () {
      const groups = yield* BotGroupService.BotGroupService;
      const store = yield* BotStore.BotStore;
      const groupStore = yield* BotGroupStore.BotGroupStore;
      const alpha = BotId.make("bot-alpha");
      yield* createBot(store, alpha, "Alpha");
      const groupId = BotGroupId.make("group-request-claim");
      yield* createGroup(groups, { id: groupId, memberBotIds: [alpha] });
      const { room } = yield* groups.roomUpsert({ groupId, name: "Room" });
      yield* store.recordThreadAssociation({
        threadId: sourceThreadId,
        botId: alpha,
        kind: "worker",
        contextHash: "hash-claim",
        groupId,
        roomId: room.id,
      });
      yield* store.recordRun({
        botId: alpha,
        sourceKind: "mention",
        groupId,
        roomId: room.id,
        commandId: CommandId.make("cmd-group-claim-active"),
        threadId: sourceThreadId,
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
        status: "running",
        startedAt: "2026-06-17T00:00:00.000Z",
      });
      const first = yield* groups.itemUpsert({
        groupId,
        roomId: room.id,
        title: "First request",
        status: "needs_you",
        waitingReason: "Waiting for approval",
        assignee: { kind: "bot", botId: alpha },
        sourceThreadId,
      });
      const second = yield* groups.itemUpsert({
        groupId,
        roomId: room.id,
        title: "Second request",
        status: "needs_you",
        waitingReason: "Waiting for approval",
        assignee: { kind: "bot", botId: alpha },
        sourceThreadId,
      });
      assert.equal((yield* groupStore.findItemRequest(first.item.id))?.requestId, requestId);
      assert.isNull(yield* groupStore.findItemRequest(second.item.id));

      const secondReply = yield* groups.itemReply({
        itemId: second.item.id,
        text: "Approve",
        clientRequestId: "group-claim-second",
      });
      assert.isUndefined(secondReply.resolvedRuntimeRequestId);
      assert.lengthOf(
        captures.dispatches.filter((command) => command.type === "runtime-request.respond"),
        0,
      );

      const firstReply = yield* groups.itemReply({
        itemId: first.item.id,
        text: "Approve",
        clientRequestId: "group-claim-first",
      });
      assert.equal(firstReply.resolvedRuntimeRequestId, requestId);
      assert.lengthOf(
        captures.dispatches.filter((command) => command.type === "runtime-request.respond"),
        1,
      );
    }).pipe(Effect.provide(layer));
  }),
);

it.effect(
  "does not infer a request onto either of several waiting items sharing one source thread",
  () =>
    Effect.gen(function* () {
      const sourceThreadId = ThreadId.make("thread:group-ambiguous");
      const requestId = RuntimeRequestId.make("runtime-request-group-ambiguous");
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
            options: [{ decision: "accept", label: "Approve" }],
          },
        ],
      };
      let visible = false;
      const { layer, captures } = makeLayer({
        getThreadProjection: (threadId) =>
          Effect.succeed(
            threadId === sourceThreadId && visible
              ? projection
              : threadId === sourceThreadId
                ? { runtimeRequests: [], turnItems: [] }
                : null,
          ),
      });
      return yield* Effect.gen(function* () {
        const groups = yield* BotGroupService.BotGroupService;
        const store = yield* BotStore.BotStore;
        const groupStore = yield* BotGroupStore.BotGroupStore;
        const alpha = BotId.make("bot-alpha");
        yield* createBot(store, alpha, "Alpha");
        const groupId = BotGroupId.make("group-ambiguous");
        yield* createGroup(groups, { id: groupId, memberBotIds: [alpha] });
        const { room } = yield* groups.roomUpsert({ groupId, name: "Room" });
        yield* store.recordThreadAssociation({
          threadId: sourceThreadId,
          botId: alpha,
          kind: "worker",
          contextHash: "hash-ambiguous",
          groupId,
          roomId: room.id,
        });
        const raise = (title: string) =>
          groups.itemUpsert({
            groupId,
            roomId: room.id,
            title,
            status: "needs_you",
            waitingReason: "Waiting",
            assignee: { kind: "bot", botId: alpha },
            sourceThreadId,
          });
        const first = yield* raise("First");
        const second = yield* raise("Second");
        visible = true;
        // Replying to one resolves it as a plain room message, so only the first reply is judged
        // while both are still waiting.
        const reply = yield* groups.itemReply({
          itemId: first.item.id,
          text: "Approve",
          clientRequestId: "ambiguous-first",
        });
        assert.isUndefined(reply.resolvedRuntimeRequestId);
        for (const item of [first.item, second.item]) {
          assert.isNull(yield* groupStore.findItemRequest(item.id));
        }
        assert.lengthOf(
          captures.dispatches.filter((command) => command.type === "runtime-request.respond"),
          0,
        );
      }).pipe(Effect.provide(layer));
    }),
);

it.effect("accepts group replies longer than a handoff note", () =>
  Effect.gen(function* () {
    const { layer } = makeLayer();
    return yield* Effect.gen(function* () {
      const groups = yield* BotGroupService.BotGroupService;
      const store = yield* BotStore.BotStore;
      const groupStore = yield* BotGroupStore.BotGroupStore;
      const alpha = BotId.make("bot-alpha");
      yield* createBot(store, alpha, "Alpha");
      const groupId = BotGroupId.make("group-long-reply");
      yield* createGroup(groups, { id: groupId, memberBotIds: [alpha] });
      const created = yield* groups.itemUpsert({
        groupId,
        title: "Long group reply",
        status: "needs_you",
        waitingReason: "Waiting for details",
        assignee: { kind: "user" },
      });
      const longText = "y".repeat(1_001);
      const replied = yield* groupStore.completeItemReply({
        itemId: created.item.id,
        text: longText,
        payload: { assignee: { kind: "bot", botId: alpha } },
      });
      assert.equal(replied.item.status, "in_progress");
      assert.equal(replied.handoff?.note, longText.slice(0, 1_000));
    }).pipe(Effect.provide(layer));
  }),
);

it.effect(
  "projects persistent deliveries with errors and idempotently backfills final answers without triggering loops",
  () =>
    Effect.gen(function* () {
      const projections = new Map<ThreadId, Record<string, unknown>>();
      const { layer, captures } = makeLayer({
        getThreadProjection: (threadId) => Effect.succeed(projections.get(threadId) ?? null),
      });
      return yield* Effect.gen(function* () {
        const groups = yield* BotGroupService.BotGroupService;
        const store = yield* BotStore.BotStore;
        const groupStore = yield* BotGroupStore.BotGroupStore;
        const alpha = BotId.make("bot-alpha");
        const beta = BotId.make("bot-beta");
        yield* createBot(store, alpha, "Alpha");
        yield* createBot(store, beta, "Beta");
        const groupId = BotGroupId.make("group-backfill");
        yield* createGroup(groups, {
          id: groupId,
          memberBotIds: [alpha, beta],
          mentionOnly: false,
        });
        const { room } = yield* groups.roomUpsert({ groupId, name: "General" });
        const roomId = room.id;

        const sent = yield* groups.sendMessage({
          roomId,
          text: "Review the diff and report back.",
          clientRequestId: "backfill-msg-1",
        });
        assert.lengthOf(sent.deliveries, 2);
        const alphaDelivery = sent.deliveries.find((d) => d.botId === alpha)!;
        const betaDelivery = sent.deliveries.find((d) => d.botId === beta)!;
        const alphaRuns = (yield* store.listRuns({ botId: alpha, limit: 5 })).runs;
        const betaRuns = (yield* store.listRuns({ botId: beta, limit: 5 })).runs;
        const alphaRun = alphaRuns.find((r) => r.id === alphaDelivery.botRunId)!;
        const betaRun = betaRuns.find((r) => r.id === betaDelivery.botRunId)!;
        const launchesAfterSend = captures.launches.length;
        const sendsAfterSend = captures.sends.length;

        // Alpha succeeds with a final assistant answer; Beta fails with an error.
        const alphaRunId = RunId.make("orch-run-alpha-1");
        projections.set(alphaDelivery.threadId!, {
          thread: { id: alphaDelivery.threadId!, projectId },
          runs: [
            {
              id: alphaRunId,
              ordinal: 1,
              userMessageId: alphaRun.sourceMessageId,
              status: "completed",
            },
          ],
          messages: [],
          turnItems: [
            {
              id: "item-alpha-1",
              runId: alphaRunId,
              type: "assistant_message",
              text: "LGTM from @Alpha perspective — all checks green.",
            },
          ],
          runtimeRequests: [],
        });

        yield* store.finishRun({
          botId: alpha,
          commandId: alphaRun.commandId,
          status: "succeeded",
          finishedAt: "2026-06-17T00:01:00.000Z",
        });
        yield* store.finishRun({
          botId: beta,
          commandId: betaRun.commandId,
          status: "failed",
          finishedAt: "2026-06-17T00:01:05.000Z",
          error: "Provider rate limited",
        });

        const firstList = yield* groups.messagesList({ roomId });
        assert.lengthOf(firstList.messages, 2);

        const trigger = firstList.messages.find((m) => m.id === sent.message.id)!;
        assert.equal(trigger.sourceKind, "user");
        assert.deepEqual(
          trigger.deliveries?.map((d) => ({
            botId: d.botId,
            status: d.status,
            error: d.error,
          })),
          [
            { botId: alpha, status: "succeeded", error: undefined },
            { botId: beta, status: "failed", error: "Provider rate limited" },
          ],
        );

        const reply = firstList.messages.find((m) => m.id !== sent.message.id)!;
        assert.equal(reply.senderKind, "bot");
        assert.equal(reply.senderBotId, alpha);
        assert.equal(reply.text, "LGTM from @Alpha perspective — all checks green.");
        assert.equal(reply.replyToMessageId, sent.message.id);
        assert.equal(reply.rootMessageId, sent.message.id);
        assert.equal(reply.sourceThreadId, alphaDelivery.threadId);
        assert.equal(reply.sourceRunId, alphaRunId);
        assert.equal(reply.sourceBotRunId, alphaRun.id);
        assert.equal(reply.sourceKind, "reply");
        assert.equal(reply.status, "succeeded");
        // Strict loop prevention: self-mentions in backfilled replies never target the sender.
        assert.deepEqual(reply.mentionBotIds, []);
        assert.deepEqual(reply.targetBotIds, []);
        assert.equal(captures.launches.length, launchesAfterSend);
        assert.equal(captures.sends.length, sendsAfterSend);

        // Idempotent across repeated reads / reloads.
        const secondList = yield* groups.messagesList({ roomId });
        assert.lengthOf(secondList.messages, 2);
        assert.equal(secondList.messages[1]?.id, reply.id);

        // Group automation: succeeded run backfills reply with sourceKind="automation" & sourceTaskId;
        // failed run projects status/error onto the automation trigger without duplicating rows.
        const taskId = ScheduledTaskId.make("task-group-nightly");
        const autoOkMsgId = BotGroupMessageId.make("bot-group-auto-ok");
        yield* groupStore.ensureAutomationMessage({
          id: autoOkMsgId,
          groupId,
          roomId,
          botId: alpha,
          text: "Nightly check",
        });
        const autoThreadId = ThreadId.make("thread-auto-ok");
        const autoSourceMsgId = MessageId.make("msg-auto-ok");
        const autoOrchRunId = RunId.make("orch-run-auto-ok");
        projections.set(autoThreadId, {
          thread: { id: autoThreadId, projectId },
          runs: [
            {
              id: autoOrchRunId,
              ordinal: 1,
              userMessageId: autoSourceMsgId,
              status: "completed",
            },
          ],
          messages: [
            {
              id: "assistant-auto-1",
              runId: autoOrchRunId,
              role: "assistant",
              text: "Nightly check passed with 0 regressions.",
            },
          ],
          turnItems: [],
          runtimeRequests: [],
        });
        const autoOkRun = yield* store.recordRun({
          botId: alpha,
          sourceKind: "automation",
          sourceTaskId: taskId,
          sourceMessageId: autoSourceMsgId,
          groupId,
          roomId,
          groupMessageId: autoOkMsgId,
          commandId: CommandId.make("cmd-auto-ok"),
          threadId: autoThreadId,
          modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
          status: "succeeded",
          startedAt: "2026-06-17T00:02:00.000Z",
          finishedAt: "2026-06-17T00:02:30.000Z",
        });

        const autoFailMsgId = BotGroupMessageId.make("bot-group-auto-fail");
        yield* groupStore.ensureAutomationMessage({
          id: autoFailMsgId,
          groupId,
          roomId,
          botId: beta,
          text: "Failing check",
        });
        yield* store.recordRun({
          botId: beta,
          sourceKind: "automation",
          sourceTaskId: taskId,
          groupId,
          roomId,
          groupMessageId: autoFailMsgId,
          commandId: CommandId.make("cmd-auto-fail"),
          modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
          status: "failed",
          startedAt: "2026-06-17T00:03:00.000Z",
          finishedAt: "2026-06-17T00:03:05.000Z",
          error: "Precheck exited with code 1",
        });

        const afterAuto = yield* groups.messagesList({ roomId });
        const autoReply = afterAuto.messages.find((m) => m.replyToMessageId === autoOkMsgId);
        assert.isDefined(autoReply);
        assert.equal(autoReply?.sourceKind, "automation");
        assert.equal(autoReply?.sourceTaskId, taskId);
        assert.equal(autoReply?.sourceBotRunId, autoOkRun.id);
        assert.equal(autoReply?.status, "succeeded");
        assert.equal(autoReply?.text, "Nightly check passed with 0 regressions.");
        assert.deepEqual(autoReply?.targetBotIds, []);

        const autoFailMsg = afterAuto.messages.find((m) => m.id === autoFailMsgId);
        assert.isDefined(autoFailMsg);
        assert.equal(autoFailMsg?.sourceKind, "automation");
        assert.equal(autoFailMsg?.sourceTaskId, taskId);
        assert.equal(autoFailMsg?.status, "failed");
        assert.equal(autoFailMsg?.error, "Precheck exited with code 1");
        assert.isUndefined(afterAuto.messages.find((m) => m.replyToMessageId === autoFailMsgId));
      }).pipe(Effect.provide(layer));
    }),
);

it.effect(
  "populates native request metadata on group items, blocks upsert bypass and resume while live, and recovers via stale resume",
  () =>
    Effect.gen(function* () {
      const sourceThreadId = ThreadId.make("thread:group-item-metadata");
      const requestId = RuntimeRequestId.make("runtime-request-group-metadata");
      let responseCapability:
        | {
            readonly type: "live";
            readonly providerSessionId: string;
            readonly supportsFeedback: boolean;
          }
        | { readonly type: "not_resumable"; readonly reason: string } = {
        type: "live",
        providerSessionId: "session-1",
        supportsFeedback: true,
      };
      let requestStatus: "pending" | "expired" = "pending";
      const { layer, captures } = makeLayer({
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
                      status: requestStatus,
                      responseCapability,
                      createdAt: { epochMillis: 0 },
                    },
                  ],
                  turnItems: [
                    {
                      type: "approval_request",
                      requestKind: "command",
                      requestId,
                      prompt: "Run deploy script?",
                      options: [
                        { decision: "accept", label: "Allow" },
                        { decision: "decline", label: "Deny" },
                      ],
                    },
                  ],
                }
              : null,
          ),
      });
      return yield* Effect.gen(function* () {
        const groups = yield* BotGroupService.BotGroupService;
        const store = yield* BotStore.BotStore;
        const alpha = BotId.make("bot-alpha");
        yield* createBot(store, alpha, "Alpha");
        const groupId = BotGroupId.make("group-item-metadata");
        yield* createGroup(groups, { id: groupId, memberBotIds: [alpha] });
        const { room } = yield* groups.roomUpsert({ groupId, name: "Deploy room" });
        yield* store.recordThreadAssociation({
          threadId: sourceThreadId,
          botId: alpha,
          kind: "worker",
          contextHash: "hash-metadata",
          groupId,
          roomId: room.id,
        });
        yield* store.recordRun({
          botId: alpha,
          sourceKind: "mention",
          groupId,
          roomId: room.id,
          commandId: CommandId.make("cmd-group-metadata"),
          threadId: sourceThreadId,
          modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
          status: "running",
          startedAt: "2026-06-17T00:00:00.000Z",
        });

        const created = yield* groups.itemUpsert({
          groupId,
          roomId: room.id,
          title: "Approve deploy",
          status: "needs_you",
          waitingReason: "Waiting for approval",
          assignee: { kind: "bot", botId: alpha },
          sourceThreadId,
          runtimeRequestId: requestId,
          runtimeRequestThreadId: sourceThreadId,
        });
        assert.equal(created.item.runtimeRequestId, requestId);
        assert.equal(created.item.runtimeRequestThreadId, sourceThreadId);
        assert.equal(created.item.requestKind, "approval");
        assert.equal(created.item.requestState, "pending");
        assert.equal(created.item.requestPrompt, "Run deploy script?");
        assert.equal(created.item.approvalSupportsFeedback, true);
        assert.deepEqual(created.item.approvalOptions, [
          { decision: "accept", label: "Allow" },
          { decision: "decline", label: "Deny" },
        ]);

        // Status flip via itemUpsert cannot bypass a live pending native request (even if runtimeRequestId is supplied).
        const bypassError = yield* groups
          .itemUpsert({
            id: created.item.id,
            groupId,
            roomId: room.id,
            title: "Approve deploy",
            status: "in_progress",
            assignee: { kind: "bot", botId: alpha },
          })
          .pipe(Effect.flip);
        assert.equal(bypassError.reason, "invalid_group_item");
        const bypassWithRequestId = yield* groups
          .itemUpsert({
            id: created.item.id,
            groupId,
            roomId: room.id,
            title: "Approve deploy",
            status: "in_progress",
            assignee: { kind: "bot", botId: alpha },
            runtimeRequestId: requestId,
          })
          .pipe(Effect.flip);
        assert.equal(bypassWithRequestId.reason, "invalid_group_item");

        // Resume cannot bypass a live pending native request.
        const resumeLiveError = yield* groups
          .itemReply({
            itemId: created.item.id,
            resume: true,
            clientRequestId: "group-resume-while-live",
          })
          .pipe(Effect.flip);
        assert.equal(resumeLiveError.reason, "invalid_reply");

        // Simulate server restart: request becomes non-resumable / expired.
        requestStatus = "expired";
        responseCapability = { type: "not_resumable", reason: "Server restarted" };
        const listed = yield* groups.itemsList({ groupId });
        const staleItem = listed.items.find((entry) => entry.id === created.item.id);
        assert.equal(staleItem?.status, "needs_you");
        assert.equal(staleItem?.requestState, "stale");
        assert.isUndefined(staleItem?.approvalOptions);
        assert.deepEqual(staleItem?.suggestedReplies, []);

        // Structured decision against a stale request is rejected.
        const staleDecisionError = yield* groups
          .itemReply({
            itemId: created.item.id,
            decision: "accept",
            clientRequestId: "group-decision-stale",
          })
          .pipe(Effect.flip);
        assert.equal(staleDecisionError.reason, "invalid_reply");

        // Explicit resume against the stale item wakes the assigned bot via the room.
        const resumed = yield* groups.itemReply({
          itemId: created.item.id,
          resume: true,
          clientRequestId: "group-resume-stale",
        });
        assert.equal(resumed.item.status, "in_progress");
        assert.isUndefined(resumed.resolvedRuntimeRequestId);
        assert.isDefined(resumed.message);
        assert.include(resumed.message?.message.text ?? "", "Approve deploy");
        assert.lengthOf(
          captures.dispatches.filter((command) => command.type === "runtime-request.respond"),
          0,
        );
      }).pipe(Effect.provide(layer));
    }),
);

it.effect(
  "does not let a manual waiting group item claim an unrelated pending request without an active group run",
  () =>
    Effect.gen(function* () {
      const sourceThreadId = ThreadId.make("thread:group-manual-unrelated");
      const requestId = RuntimeRequestId.make("runtime-request-group-unrelated");
      const { layer, captures } = makeLayer({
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
                      prompt: "Run rm -rf dist?",
                      options: [{ decision: "accept", label: "Approve" }],
                    },
                  ],
                }
              : null,
          ),
      });
      return yield* Effect.gen(function* () {
        const groups = yield* BotGroupService.BotGroupService;
        const store = yield* BotStore.BotStore;
        const groupStore = yield* BotGroupStore.BotGroupStore;
        const alpha = BotId.make("bot-alpha");
        yield* createBot(store, alpha, "Alpha");
        const groupId = BotGroupId.make("group-manual-unrelated");
        yield* createGroup(groups, { id: groupId, memberBotIds: [alpha] });
        const { room } = yield* groups.roomUpsert({ groupId, name: "Room" });
        yield* store.recordThreadAssociation({
          threadId: sourceThreadId,
          botId: alpha,
          kind: "worker",
          contextHash: "hash-manual",
          groupId,
          roomId: room.id,
        });

        // No active group bot_run on sourceThreadId: manual waiting item must not claim the request.
        const manual = yield* groups.itemUpsert({
          groupId,
          roomId: room.id,
          title: "Manual check-in",
          status: "needs_you",
          waitingReason: "Can I proceed?",
          assignee: { kind: "bot", botId: alpha },
          sourceThreadId,
        });
        assert.isUndefined(manual.item.runtimeRequestId);
        assert.isNull(yield* groupStore.findItemRequest(manual.item.id));

        const replied = yield* groups.itemReply({
          itemId: manual.item.id,
          text: "Approve",
          clientRequestId: "group-manual-reply",
        });
        assert.isUndefined(replied.resolvedRuntimeRequestId);
        assert.isDefined(replied.message);
        assert.lengthOf(
          captures.dispatches.filter((command) => command.type === "runtime-request.respond"),
          0,
        );

        // Migrating the member bot to another project notifies live itemsSubscribe listeners.
        const reassigned = yield* Deferred.make<void>();
        const watcher = yield* groups.itemsSubscribe({ groupId }).pipe(
          Stream.filter((list) =>
            list.items.some(
              (entry) =>
                entry.id === manual.item.id &&
                entry.status === "needs_you" &&
                entry.assignee.kind === "user",
            ),
          ),
          Stream.runForEach(() => Deferred.succeed(reassigned, undefined).pipe(Effect.asVoid)),
          Effect.forkChild({ startImmediately: true }),
        );
        yield* store.upsert({
          ...botInput(alpha, "Alpha"),
          id: alpha,
          homeProjectId: ProjectId.make("project-other"),
        });
        yield* Deferred.await(reassigned);
        yield* Fiber.interrupt(watcher);
      }).pipe(Effect.provide(layer));
    }),
);

it.effect(
  "routes user-assigned group item replies in mentionOnly rooms to the last bot assignee or fails when ambiguous",
  () =>
    Effect.gen(function* () {
      const { layer } = makeLayer();
      return yield* Effect.gen(function* () {
        const groups = yield* BotGroupService.BotGroupService;
        const store = yield* BotStore.BotStore;
        const alpha = BotId.make("bot-alpha");
        const beta = BotId.make("bot-beta");
        yield* createBot(store, alpha, "Alpha");
        yield* createBot(store, beta, "Beta");
        const groupId = BotGroupId.make("group-m4");
        yield* createGroup(groups, {
          id: groupId,
          memberBotIds: [alpha, beta],
          mentionOnly: true,
        });
        const { room } = yield* groups.roomUpsert({ groupId, name: "Room" });

        // Item handed off from beta -> user: plain reply without @mention targets beta.
        const created = yield* groups.itemUpsert({
          groupId,
          roomId: room.id,
          title: "Needs review",
          status: "in_progress",
          assignee: { kind: "bot", botId: beta },
        });
        yield* groups.itemHandoff({
          itemId: created.item.id,
          to: { kind: "user" },
          note: "Check this",
        });
        const replied = yield* groups.itemReply({
          itemId: created.item.id,
          text: "Looks good, proceed",
          clientRequestId: "m4-handoff-reply",
        });
        assert.deepEqual(replied.item.assignee, { kind: "bot", botId: beta });
        assert.deepEqual(replied.message?.message.mentionBotIds, [beta]);

        // User-assigned item with no handoff history in a 2-bot mentionOnly group fails instead of delivering to 0 bots.
        const ambiguous = yield* groups.itemUpsert({
          groupId,
          roomId: room.id,
          title: "Ambiguous owner",
          status: "needs_you",
          waitingReason: "Need input",
          assignee: { kind: "user" },
        });
        const err = yield* groups
          .itemReply({
            itemId: ambiguous.item.id,
            text: "Go ahead",
          })
          .pipe(Effect.flip);
        assert.isTrue(isBotError(err));
        if (isBotError(err)) assert.equal(err.reason, "invalid_reply");
      }).pipe(Effect.provide(layer));
    }),
);

it.effect(
  "persists group avatar and mainRoomId without leaking internal metadata, clears mainRoomId on room delete, and projects member slug/avatar",
  () =>
    Effect.gen(function* () {
      const { layer } = makeLayer();
      return yield* Effect.gen(function* () {
        const groups = yield* BotGroupService.BotGroupService;
        const store = yield* BotStore.BotStore;
        const alpha = BotId.make("bot-meta-alpha");
        const beta = BotId.make("bot-meta-beta");
        yield* store.upsert({
          ...botInput(alpha, "Alpha"),
          id: alpha,
          slug: "alpha-scout",
          avatar: "mascot:owl-scout:indigo:glasses",
        });
        yield* store.upsert({
          ...botInput(beta, "Beta"),
          id: beta,
          slug: "beta-ops",
          avatar: "mascot:octo-ops:teal:wrench",
        });

        const groupId = BotGroupId.make("group-meta");
        const created = yield* groups.upsert({
          id: groupId,
          name: "Crew",
          avatar: "mascot:dragon-forge:amber:crown",
          homeProjectId: projectId,
          memberBotIds: [alpha, beta],
        });
        assert.equal(created.group.avatar, "mascot:dragon-forge:amber:crown");
        assert.isUndefined(created.group.mainRoomId);
        assert.notProperty(created.group.settings, "__t3GroupMeta");

        const { room: room1 } = yield* groups.roomUpsert({ groupId, name: "General" });
        const { room: room2 } = yield* groups.roomUpsert({ groupId, name: "Triage" });

        // Setting mainRoomId to a room belonging to this group succeeds; undefined avatar preserves existing avatar.
        const updatedMain = yield* groups.upsert({
          id: groupId,
          name: "Crew",
          mainRoomId: room2.id,
          homeProjectId: projectId,
          memberBotIds: [alpha, beta],
        });
        assert.equal(updatedMain.group.avatar, "mascot:dragon-forge:amber:crown");
        assert.equal(updatedMain.group.mainRoomId, room2.id);
        assert.notProperty(updatedMain.group.settings, "__t3GroupMeta");

        // Rejects mainRoomId that does not belong to the group.
        const missingRoomErr = yield* groups
          .upsert({
            id: groupId,
            name: "Crew",
            mainRoomId: BotGroupRoomId.make("room-does-not-exist"),
            homeProjectId: projectId,
          })
          .pipe(Effect.flip);
        assert.isTrue(isBotError(missingRoomErr));
        if (isBotError(missingRoomErr)) assert.equal(missingRoomErr.reason, "room_not_found");

        // list, get, and subscribe project avatar, mainRoomId, and member slug/avatar without leaking __t3GroupMeta.
        const listed = yield* groups.list();
        const listedGroup = listed.groups.find((entry) => entry.id === groupId);
        assert.equal(listedGroup?.avatar, "mascot:dragon-forge:amber:crown");
        assert.equal(listedGroup?.mainRoomId, room2.id);
        assert.notProperty(listedGroup?.settings ?? {}, "__t3GroupMeta");

        const detail = yield* groups.get({ groupId });
        assert.equal(detail.group.avatar, "mascot:dragon-forge:amber:crown");
        assert.equal(detail.group.mainRoomId, room2.id);
        assert.deepEqual(
          detail.members.map((member) => ({
            botId: member.botId,
            slug: member.slug,
            avatar: member.avatar,
          })),
          [
            { botId: alpha, slug: "alpha-scout", avatar: "mascot:owl-scout:indigo:glasses" },
            { botId: beta, slug: "beta-ops", avatar: "mascot:octo-ops:teal:wrench" },
          ],
        );

        // Deleting the room referenced by mainRoomId clears mainRoomId while preserving avatar.
        yield* groups.roomDelete({ roomId: room2.id });
        const afterRoomDelete = yield* groups.get({ groupId });
        assert.isUndefined(afterRoomDelete.group.mainRoomId);
        assert.equal(afterRoomDelete.group.avatar, "mascot:dragon-forge:amber:crown");

        // Setting mainRoomId to room1 then explicitly clearing both avatar and mainRoomId with null.
        yield* groups.upsert({
          id: groupId,
          name: "Crew",
          mainRoomId: room1.id,
          homeProjectId: projectId,
        });
        const cleared = yield* groups.upsert({
          id: groupId,
          name: "Crew",
          avatar: null,
          mainRoomId: null,
          homeProjectId: projectId,
        });
        assert.isUndefined(cleared.group.avatar);
        assert.isUndefined(cleared.group.mainRoomId);
      }).pipe(Effect.provide(layer));
    }),
);

it.effect(
  "parses @slug and @all mentions and auto-chains plain-text peer mentions with loop guards",
  () =>
    Effect.gen(function* () {
      const projections = new Map<ThreadId, Record<string, unknown>>();
      const { layer, captures } = makeLayer({
        getThreadProjection: (threadId) =>
          Effect.succeed(
            projections.get(threadId) ?? {
              id: threadId,
              runs: [],
              messages: [],
              turnItems: [],
              runtimeRequests: [],
            },
          ),
      });
      return yield* Effect.gen(function* () {
        const groups = yield* BotGroupService.BotGroupService;
        const store = yield* BotStore.BotStore;
        const alpha = BotId.make("bot-chain-alpha");
        const beta = BotId.make("bot-chain-beta");
        yield* store.upsert({
          ...botInput(alpha, "Alpha Reviewer"),
          id: alpha,
          slug: "alpha-rev",
        });
        yield* store.upsert({
          ...botInput(beta, "Beta Ops"),
          id: beta,
          slug: "beta-ops",
        });

        const groupId = BotGroupId.make("group-natural-mentions");
        yield* groups.upsert({
          id: groupId,
          name: "Ops Crew",
          homeProjectId: projectId,
          memberBotIds: [alpha, beta],
          settings: { mentionOnly: true },
        });
        const { room } = yield* groups.roomUpsert({ groupId, name: "General" });

        // @all in a mentionOnly room wakes all members up to BOT_GROUP_MAX_FANOUT.
        const allSent = yield* groups.sendMessage({
          roomId: room.id,
          text: "@all quick standup check",
          clientRequestId: "natural-all-1",
        });
        assert.deepEqual(allSent.message.targetBotIds, [alpha, beta]);

        // @slug mention wakes only the matching member.
        const slugSent = yield* groups.sendMessage({
          roomId: room.id,
          text: "Hey @alpha-rev please inspect the diff",
          clientRequestId: "natural-slug-1",
        });
        assert.deepEqual(slugSent.message.mentionBotIds, [alpha]);
        assert.deepEqual(slugSent.message.targetBotIds, [alpha]);
        const alphaDelivery = slugSent.deliveries.find((d) => d.botId === alpha)!;
        assert.isDefined(alphaDelivery.threadId);
        const alphaRuns = (yield* store.listRuns({ botId: alpha, limit: 10 })).runs;
        const alphaRun = alphaRuns.find((r) => r.groupMessageId === slugSent.message.id)!;

        // Alpha finishes and mentions @beta-ops in plain text -> auto-chains to Beta.
        const alphaRunId = RunId.make("orch-natural-alpha-1");
        projections.set(alphaDelivery.threadId!, {
          id: alphaDelivery.threadId!,
          runs: [
            {
              id: alphaRunId,
              ordinal: 1,
              userMessageId: alphaRun.sourceMessageId,
              status: "completed",
            },
          ],
          messages: [],
          turnItems: [
            {
              id: "item-natural-alpha-1",
              runId: alphaRunId,
              type: "assistant_message",
              text: "Diff looks solid. @beta-ops please run the smoke check.",
            },
          ],
          runtimeRequests: [],
        });
        const sendsBeforeChain = captures.sends.length + captures.launches.length;
        yield* store.finishRun({
          botId: alpha,
          commandId: alphaRun.commandId,
          status: "succeeded",
          finishedAt: "2026-06-17T01:00:00.000Z",
        });

        const afterAlpha = yield* groups.messagesList({ roomId: room.id });
        const alphaReply = afterAlpha.messages.find(
          (m) =>
            m.senderKind === "bot" &&
            m.senderBotId === alpha &&
            m.replyToMessageId === slugSent.message.id,
        )!;
        assert.isDefined(alphaReply);
        assert.deepEqual(alphaReply.mentionBotIds, [beta]);
        assert.deepEqual(alphaReply.targetBotIds, [beta]);
        assert.equal(alphaReply.chainDepth, 1);
        assert.isAbove(captures.sends.length + captures.launches.length, sendsBeforeChain);

        // Beta finishes and mentions @alpha-rev back -> loop guard blocks re-waking Alpha.
        const betaRuns = (yield* store.listRuns({ botId: beta, limit: 10 })).runs;
        const betaRun = betaRuns.find((r) => r.groupMessageId === alphaReply.id)!;
        assert.isDefined(betaRun);
        assert.isDefined(betaRun.threadId);
        const betaRunId = RunId.make("orch-natural-beta-1");
        projections.set(betaRun.threadId!, {
          id: betaRun.threadId!,
          runs: [
            {
              id: betaRunId,
              ordinal: 1,
              userMessageId: betaRun.sourceMessageId,
              status: "completed",
            },
          ],
          messages: [],
          turnItems: [
            {
              id: "item-natural-beta-1",
              runId: betaRunId,
              type: "assistant_message",
              text: "Smoke check passed! Thanks @alpha-rev.",
            },
          ],
          runtimeRequests: [],
        });
        const sendsBeforeBetaBackfill = captures.sends.length + captures.launches.length;
        yield* store.finishRun({
          botId: beta,
          commandId: betaRun.commandId,
          status: "succeeded",
          finishedAt: "2026-06-17T01:01:00.000Z",
        });

        const afterBeta = yield* groups.messagesList({ roomId: room.id });
        const betaReply = afterBeta.messages.find(
          (m) =>
            m.senderKind === "bot" &&
            m.senderBotId === beta &&
            m.replyToMessageId === alphaReply.id,
        )!;
        assert.isDefined(betaReply);
        assert.deepEqual(betaReply.mentionBotIds, []);
        assert.deepEqual(betaReply.targetBotIds, []);
        assert.equal(captures.sends.length + captures.launches.length, sendsBeforeBetaBackfill);
      }).pipe(Effect.provide(layer));
    }),
);
