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
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  isBotError,
  type BotGroupListResult,
  type BotUpsertInput,
  type ProviderInteractionMode,
  type RuntimeMode,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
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
    readonly reason: string | undefined;
  }>;
  readonly disabledTasks: Array<{ readonly groupId: BotGroupId; readonly botId: BotId }>;
  readonly deletedGroups: Array<BotGroupId>;
  readonly deletedRooms: Array<string>;
  readonly clearedBots: Array<BotId>;
  readonly scheduledListInputs: Array<unknown>;
  readonly shells: Map<ThreadId, ShellRecord>;
}

const makeLayer = (options?: {
  readonly botsEnabled?: boolean;
  readonly interruptFailure?: boolean;
  readonly scheduledTasks?: ReadonlyArray<Record<string, unknown>>;
  readonly failLaunchOnCall?: number;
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
  };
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
                id: RunId.make(`run:worker-${captures.launches.length}`),
                ordinal: 1,
                status: "queued",
              },
            ],
          },
        } as never);
      }),
  });
  const management = Layer.mock(ThreadManagementService.ThreadManagementService)({
    getThreadShell: (threadId) => Effect.succeed((captures.shells.get(threadId) ?? null) as never),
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
        Layer.mock(Scheduler.Scheduler)({ register: () => Effect.void }),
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

        const replayedHandoff = yield* groups.itemHandoff({
          itemId: created.item.id,
          to: { kind: "bot", botId: beta },
          note: "Beta owns this now",
          clientRequestId: "handoff-1",
        });
        assert.equal(replayedHandoff.handoff.id, handoff.handoff.id);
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
        const alphaThread = captures.launches[0]!.threadId;
        const removed = yield* groups.removeMember({ groupId, botId: alpha });
        assert.deepEqual(removed.group.memberBotIds, [beta]);
        assert.deepEqual(captures.disabledTasks, [{ groupId, botId: alpha }]);
        assert.isTrue(
          captures.interrupts.some(
            (entry) => entry.threadId === alphaThread && entry.projectId === projectId,
          ),
        );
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

it.effect("member removal succeeds even when interrupting the active thread fails", () =>
  Effect.gen(function* () {
    const { layer, captures } = makeLayer({ interruptFailure: true });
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
      const removed = yield* groups.removeMember({ groupId, botId: alpha });
      assert.deepEqual(removed.group.memberBotIds, [beta]);
      assert.lengthOf(captures.interrupts, 1);
      assert.equal(captures.interrupts[0]?.threadId, alphaThread);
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
        scheduledTasks: [
          baseTask,
          { ...baseTask, id: "task:other-room", roomId: BotGroupRoomId.make("room-other") },
        ],
      });
      return yield* Effect.gen(function* () {
        const groups = yield* BotGroupService.BotGroupService;
        const store = yield* BotStore.BotStore;
        yield* createBot(store, alpha, "Alpha");
        yield* createGroup(groups, { id: groupId, memberBotIds: [alpha] });
        yield* groups.roomUpsert({ id: roomId, groupId, name: "Lobby" });

        const views = yield* groups.roomsList({ groupId });
        const view = views.rooms.find((entry) => entry.room.id === roomId);
        assert.isDefined(view);
        assert.lengthOf(view?.automations ?? [], 1);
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
      const { layer, captures } = makeLayer();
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
            (entry) => entry.threadId === alphaThread && entry.reason === "Bot was deleted.",
          ),
        );
        assert.deepEqual(captures.clearedBots, [alpha]);
        assert.isNull(yield* store.find(alpha));
        assert.equal(yield* bots.threadBotId(alphaThread), alpha);
        assert.deepEqual((yield* groups.get({ groupId })).group.memberBotIds, [beta]);
      }).pipe(Effect.provide(layer));
    }),
);

it.effect("keeps group member worker threads quiet even when quietByDefault is false", () =>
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
      assert.isTrue(yield* store.isThreadQuiet(workerThread));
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
