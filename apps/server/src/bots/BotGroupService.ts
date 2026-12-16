import {
  BOT_GROUP_MAX_BOT_MESSAGES_PER_CHAIN,
  BOT_GROUP_MAX_CHAIN_DEPTH,
  BOT_GROUP_MAX_FANOUT,
  BOT_GROUP_MAX_MENTION_TARGETS,
  BotError,
  BotGroupId,
  BotGroupItemId,
  BotGroupMessageId,
  BotGroupRoomId,
  CommandId,
  botItemValidationMessage,
  type BotGroup,
  type BotGroupDelivery,
  type BotGroupDeleteInput,
  type BotGroupDeleteResult,
  type BotGroupGetInput,
  type BotGroupGetResult,
  type BotGroupItem,
  type BotGroupItemDeleteInput,
  type BotGroupItemDeleteResult,
  type BotGroupItemHandoffInput,
  type BotGroupItemHandoffResult,
  type BotGroupItemListInput,
  type BotGroupItemListResult,
  type BotGroupItemUpsertResult,
  type BotGroupItemUpsertServiceInput,
  type BotGroupListResult,
  type BotGroupMemberAddInput,
  type BotGroupMemberMutationResult,
  type BotGroupMemberRemoveInput,
  type BotGroupMember,
  type BotGroupMessage,
  type BotGroupMessageListInput,
  type BotGroupMessageListResult,
  type BotGroupMessageSendInput,
  type BotGroupMessageSendResult,
  type BotGroupMentionResult,
  type BotGroupMentionServiceInput,
  type BotGroupMutationResult,
  type BotGroupRoomDeleteInput,
  type BotGroupRoomDeleteResult,
  type BotGroupRoomListInput,
  type BotGroupRoom,
  type BotGroupRoomListResult,
  type BotGroupRoomMutationResult,
  type BotGroupRoomUpsertInput,
  type BotGroupRoomView,
  type BotGroupUpsertServiceInput,
  type BotId,
  type ThreadId,
} from "@t3tools/contracts";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import * as ProjectService from "../project/ProjectService.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as BotService from "./BotService.ts";
import * as BotStore from "./BotStore.ts";
import * as BotGroupStore from "./BotGroupStore.ts";
import {
  formatBotGroupRoomPrompt,
  parseBotGroupMentions,
  resolveBotGroupFollowUpPolicy,
} from "./groupContext.ts";

const activeStatuses = new Set(["queued", "running", "waiting", "needs_you"]);

export class BotGroupService extends Context.Service<
  BotGroupService,
  {
    readonly list: () => Effect.Effect<BotGroupListResult, BotError>;
    readonly get: (input: BotGroupGetInput) => Effect.Effect<BotGroupGetResult, BotError>;
    readonly subscribe: () => Stream.Stream<BotGroupListResult, BotError>;
    readonly upsert: (
      input: BotGroupUpsertServiceInput,
    ) => Effect.Effect<BotGroupMutationResult, BotError>;
    readonly delete: (input: BotGroupDeleteInput) => Effect.Effect<BotGroupDeleteResult, BotError>;
    readonly addMember: (
      input: BotGroupMemberAddInput,
    ) => Effect.Effect<BotGroupMemberMutationResult, BotError>;
    readonly removeMember: (
      input: BotGroupMemberRemoveInput,
    ) => Effect.Effect<BotGroupMemberMutationResult, BotError>;
    readonly roomsList: (
      input: BotGroupRoomListInput,
    ) => Effect.Effect<BotGroupRoomListResult, BotError>;
    readonly roomsSubscribe: (
      input: BotGroupRoomListInput,
    ) => Stream.Stream<BotGroupRoomListResult, BotError>;
    readonly roomUpsert: (
      input: BotGroupRoomUpsertInput,
    ) => Effect.Effect<BotGroupRoomMutationResult, BotError>;
    readonly roomDelete: (
      input: BotGroupRoomDeleteInput,
    ) => Effect.Effect<BotGroupRoomDeleteResult, BotError>;
    readonly messagesSubscribe: (
      input: BotGroupMessageListInput,
    ) => Stream.Stream<BotGroupMessageListResult, BotError>;
    readonly messagesList: (
      input: BotGroupMessageListInput,
    ) => Effect.Effect<BotGroupMessageListResult, BotError>;
    readonly sendMessage: (
      input: BotGroupMessageSendInput,
    ) => Effect.Effect<BotGroupMessageSendResult, BotError>;
    readonly mentionFromBot: (
      input: BotGroupMentionServiceInput,
      options?: BotService.BotSendOptions,
    ) => Effect.Effect<BotGroupMentionResult, BotError>;
    readonly itemsList: (
      input: BotGroupItemListInput,
    ) => Effect.Effect<BotGroupItemListResult, BotError>;
    readonly itemFind: (itemId: BotGroupItemId) => Effect.Effect<BotGroupItem | null, BotError>;
    readonly itemsSubscribe: (
      input: BotGroupItemListInput,
    ) => Stream.Stream<BotGroupItemListResult, BotError>;
    readonly itemUpsert: (
      input: BotGroupItemUpsertServiceInput,
    ) => Effect.Effect<BotGroupItemUpsertResult, BotError>;
    readonly itemDelete: (
      input: BotGroupItemDeleteInput,
    ) => Effect.Effect<BotGroupItemDeleteResult, BotError>;
    readonly itemHandoff: (
      input: BotGroupItemHandoffInput,
    ) => Effect.Effect<BotGroupItemHandoffResult, BotError>;
  }
>()("t3/bots/BotGroupService") {}

const make = Effect.gen(function* () {
  const groups = yield* BotGroupStore.BotGroupStore;
  const bots = yield* BotStore.BotStore;
  const botService = yield* BotService.BotService;
  const projects = yield* ProjectService.ProjectService;
  const threadManagement = yield* ThreadManagementService.ThreadManagementService;
  const digest = yield* Digest.Digest;
  const random = yield* SecureRandom.SecureRandom;
  const groupLocks = yield* KeyedLock.make<BotGroupId>();
  const scheduledTasks = yield* Effect.serviceOption(ScheduledTaskService.ScheduledTaskService);

  const hashKey = (value: string) =>
    digest
      .digestHex(Digest.sha256, new TextEncoder().encode(value))
      .pipe(Effect.mapError((cause) => new BotError({ reason: "storage", cause })));

  const botsEnabled = Effect.fn("BotGroupService.botsEnabled")(function* () {
    const settings = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
    if (Option.isNone(settings)) return true;
    return yield* settings.value.getSettings.pipe(
      Effect.map((current) => current.botsEnabled),
      Effect.orElseSucceed(() => false),
    );
  });

  const requireBotsEnabled = Effect.fn("BotGroupService.requireBotsEnabled")(function* (
    botId?: BotId,
  ) {
    if (yield* botsEnabled()) return;
    return yield* new BotError({
      reason: "bots_disabled",
      ...(botId === undefined ? {} : { botId }),
    });
  });

  const requireProject = Effect.fn("BotGroupService.requireProject")(function* (
    projectId: BotGroupUpsertServiceInput["homeProjectId"],
  ) {
    const project = yield* projects
      .getById(projectId)
      .pipe(Effect.mapError((cause) => new BotError({ reason: "storage", cause })));
    if (Option.isNone(project) || project.value.deletedAt !== null) {
      return yield* new BotError({ reason: "project_not_found" });
    }
    return project.value;
  });

  const interruptRemovedThreads = (
    interrupted: ReadonlyArray<{
      readonly botId: BotId;
      readonly projectId: BotGroupUpsertServiceInput["homeProjectId"];
      readonly threadId: string;
    }>,
  ) =>
    Effect.forEach(
      interrupted,
      (entry) =>
        random.uuidV4().pipe(
          Effect.flatMap((uuid) =>
            threadManagement.interruptThread({
              projectId: entry.projectId,
              commandId: CommandId.make(`bot-group-removed:${uuid}`),
              threadId: entry.threadId as ThreadId,
              reason: "Bot was removed from the group.",
            }),
          ),
          Effect.catchCause((cause) =>
            Effect.logWarning("Could not interrupt removed bot group member thread.", {
              botId: entry.botId,
              threadId: entry.threadId,
              cause,
            }),
          ),
        ),
      { discard: true },
    );

  const applyRemovalEffects = Effect.fn("BotGroupService.applyRemovalEffects")(function* (
    groupId: BotGroupId,
    effects: BotGroupStore.BotGroupRemovalEffects,
  ) {
    yield* interruptRemovedThreads(effects.interrupted);
    const scheduled = Option.getOrUndefined(scheduledTasks);
    if (scheduled === undefined) return;
    for (const botId of effects.removedMemberBotIds) {
      yield* scheduled.disableGroupMemberTasks({ groupId, botId }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not disable removed group member automations.", {
            groupId,
            botId,
            cause,
          }),
        ),
      );
    }
  });

  const get = Effect.fn("BotGroupService.get")(function* (input: BotGroupGetInput) {
    const group = yield* groups.findGroup(input.groupId);
    if (group === null) return yield* new BotError({ reason: "group_not_found" });
    const members = yield* groups.getGroupMembers(group.id);
    const rooms = (yield* groups.listRooms({ groupId: group.id })).rooms;
    return { group, members, rooms } satisfies BotGroupGetResult;
  });

  const upsert = Effect.fn("BotGroupService.upsert")(function* (input: BotGroupUpsertServiceInput) {
    yield* requireBotsEnabled();
    yield* requireProject(input.homeProjectId);
    const existingGroupId = input.id;
    let groupId = existingGroupId;
    if (groupId === undefined) {
      const key =
        input.commandId !== undefined
          ? input.commandId
          : input.clientRequestId !== undefined
            ? `bot-group-client:${input.clientRequestId}`
            : null;
      groupId =
        key === null
          ? BotGroupId.make(`bot-group-${yield* random.uuidV4()}`)
          : BotGroupId.make(`bot-group-${(yield* hashKey(key)).slice(0, 32)}`);
    }
    return yield* groupLocks.withLock(
      groupId,
      Effect.gen(function* () {
        const existing = yield* groups.findGroup(groupId);
        const settings = {
          mentionOnly: input.settings?.mentionOnly ?? existing?.settings.mentionOnly ?? true,
          quietByDefault:
            input.settings?.quietByDefault ?? existing?.settings.quietByDefault ?? true,
          ...(input.settings?.followUpPolicy === undefined
            ? existing?.settings.followUpPolicy === undefined
              ? {}
              : { followUpPolicy: existing.settings.followUpPolicy }
            : { followUpPolicy: input.settings.followUpPolicy }),
        };
        const memberBotIds = input.memberBotIds ?? existing?.memberBotIds ?? [];
        const result = yield* groups.upsertGroup({
          ...input,
          id: groupId,
          memberBotIds,
          settings,
        });
        yield* applyRemovalEffects(groupId, result.effects);
        return { group: result.group } satisfies BotGroupMutationResult;
      }),
    );
  });

  const deleteGroup = Effect.fn("BotGroupService.delete")(function* (input: BotGroupDeleteInput) {
    yield* requireBotsEnabled();
    return yield* groupLocks.withLock(
      input.groupId,
      Effect.gen(function* () {
        const result = yield* groups.deleteGroup(input.groupId);
        yield* applyRemovalEffects(input.groupId, result.effects);
        const scheduled = Option.getOrUndefined(scheduledTasks);
        if (scheduled !== undefined) {
          yield* scheduled.deleteGroupTasks({ groupId: input.groupId }).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Could not delete the group's schedule tasks.", {
                groupId: input.groupId,
                cause,
              }),
            ),
          );
        }
        return { groupId: result.groupId } satisfies BotGroupDeleteResult;
      }),
    );
  });

  const addMember = Effect.fn("BotGroupService.addMember")(function* (
    input: BotGroupMemberAddInput,
  ) {
    yield* requireBotsEnabled(input.botId);
    return yield* groupLocks.withLock(
      input.groupId,
      Effect.gen(function* () {
        const result = yield* groups.addMember(input);
        return { group: result.group } satisfies BotGroupMemberMutationResult;
      }),
    );
  });

  const removeMember = Effect.fn("BotGroupService.removeMember")(function* (
    input: BotGroupMemberRemoveInput,
  ) {
    yield* requireBotsEnabled(input.botId);
    return yield* groupLocks.withLock(
      input.groupId,
      Effect.gen(function* () {
        const result = yield* groups.removeMember(input);
        yield* applyRemovalEffects(input.groupId, result.effects);
        return { group: result.group } satisfies BotGroupMemberMutationResult;
      }),
    );
  });

  const roomUpsert = Effect.fn("BotGroupService.roomUpsert")(function* (
    input: BotGroupRoomUpsertInput,
  ) {
    yield* requireBotsEnabled();
    const roomId =
      input.id ??
      (input.clientRequestId === undefined
        ? BotGroupRoomId.make(`bot-group-room-${yield* random.uuidV4()}`)
        : BotGroupRoomId.make(
            `bot-group-room-${(yield* hashKey(
              `bot-group-room:${input.groupId}:${input.clientRequestId}`,
            )).slice(0, 32)}`,
          ));
    return yield* groupLocks.withLock(
      input.groupId,
      groups.upsertRoom({
        id: roomId,
        groupId: input.groupId,
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(input.settings === undefined ? {} : { settings: input.settings }),
        ...(input.clientRequestId === undefined ? {} : { clientRequestId: input.clientRequestId }),
      }),
    );
  });

  const roomDelete = Effect.fn("BotGroupService.roomDelete")(function* (
    input: BotGroupRoomDeleteInput,
  ) {
    yield* requireBotsEnabled();
    const room = yield* groups.findRoom(input.roomId);
    if (room === null) return yield* new BotError({ reason: "room_not_found" });
    return yield* groupLocks.withLock(
      room.groupId,
      Effect.gen(function* () {
        const result = yield* groups.deleteRoom(input);
        yield* applyRemovalEffects(room.groupId, result.effects);
        const scheduled = Option.getOrUndefined(scheduledTasks);
        if (scheduled !== undefined) {
          yield* scheduled.deleteRoomTasks({ roomId: input.roomId }).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Could not delete the room's schedule tasks.", {
                roomId: input.roomId,
                cause,
              }),
            ),
          );
        }
        return { roomId: result.roomId } satisfies BotGroupRoomDeleteResult;
      }),
    );
  });

  const buildRoomView = Effect.fn("BotGroupService.buildRoomView")(function* (room: BotGroupRoom) {
    const group = yield* groups.findGroup(room.groupId);
    const memberIds = group?.memberBotIds ?? [];
    const runs = (yield* bots.listRuns({ groupId: room.groupId, roomId: room.id, limit: 200 }))
      .runs;
    const memberStates = memberIds.map((botId) => {
      const botRuns = runs.filter((run) => run.botId === botId);
      const active = botRuns.find((run) => activeStatuses.has(run.status));
      if (active !== undefined) {
        return {
          botId,
          status: active.status as BotGroupRoomView["memberStates"][number]["status"],
          runId: active.id,
          ...(active.threadId === undefined ? {} : { threadId: active.threadId }),
          updatedAt: active.startedAt,
        };
      }
      return { botId, status: "idle" as const };
    });
    const { items: allItems, handoffs: allHandoffs } = yield* groups.listItems({
      groupId: room.groupId,
    });
    const items = allItems.filter((item) => item.roomId === undefined || item.roomId === room.id);
    const itemIds = new Set(items.map((item) => item.id));
    const handoffs = allHandoffs.filter((handoff) => itemIds.has(handoff.itemId));
    const scheduled = Option.getOrUndefined(scheduledTasks);
    const automations =
      scheduled === undefined
        ? []
        : (yield* scheduled
            .list({
              groupId: room.groupId,
              capabilities: ["cron", "rrule", "precheck"],
            })
            .pipe(Effect.mapError((cause) => new BotError({ reason: "storage", cause })))).tasks
            .filter((task) => task.roomId === undefined || task.roomId === room.id)
            .map((task) => {
              const { webhook: _webhook, ...rest } = task;
              return rest;
            });
    return {
      room,
      memberStates,
      items,
      handoffs,
      automations,
    } satisfies BotGroupRoomView;
  });

  const roomViews = Effect.fn("BotGroupService.roomViews")(function* (
    input: BotGroupRoomListInput,
  ) {
    const { rooms } = yield* groups.listRooms(input);
    const views: Array<BotGroupRoomView> = [];
    for (const room of rooms) {
      views.push(yield* buildRoomView(room));
    }
    return { rooms: views } satisfies BotGroupRoomListResult;
  });

  const subscribe = (): Stream.Stream<BotGroupListResult, BotError> =>
    Stream.unwrap(
      Effect.sync(() => {
        const groupChanges = groups.subscribeGroups().pipe(
          Stream.drop(1),
          Stream.map(() => undefined),
        );
        const botChanges = bots.subscribe().pipe(
          Stream.drop(1),
          Stream.map(() => undefined),
        );
        return Stream.concat(
          Stream.fromEffect(groups.listGroups()),
          Stream.merge(groupChanges, botChanges).pipe(Stream.mapEffect(() => groups.listGroups())),
        );
      }),
    );

  const roomsSubscribe = (
    input: BotGroupRoomListInput,
  ): Stream.Stream<BotGroupRoomListResult, BotError> =>
    Stream.unwrap(
      Effect.sync(() => {
        const roomChanges = groups.subscribeRooms(input).pipe(
          Stream.drop(1),
          Stream.map(() => undefined),
        );
        const botChanges = bots.subscribe().pipe(
          Stream.drop(1),
          Stream.map(() => undefined),
        );
        const runChanges = bots
          .subscribeRuns({
            ...(input.groupId === undefined ? {} : { groupId: input.groupId }),
            limit: 1,
          })
          .pipe(
            Stream.drop(1),
            Stream.map(() => undefined),
          );
        const scheduled = Option.getOrUndefined(scheduledTasks);
        const taskChanges =
          scheduled === undefined
            ? Stream.empty
            : scheduled
                .subscribeList({
                  ...(input.groupId === undefined ? {} : { groupId: input.groupId }),
                  capabilities: ["cron", "rrule", "precheck"],
                })
                .pipe(
                  Stream.drop(1),
                  Stream.map(() => undefined),
                  Stream.mapError((cause) => new BotError({ reason: "storage", cause })),
                );
        return Stream.concat(
          Stream.fromEffect(roomViews(input)),
          Stream.merge(
            Stream.merge(Stream.merge(roomChanges, botChanges), runChanges),
            taskChanges,
          ).pipe(Stream.mapEffect(() => roomViews(input))),
        );
      }),
    );

  const messageRunsByBot = Effect.fn("BotGroupService.messageRunsByBot")(function* (
    message: BotGroupMessage,
  ) {
    const runs = (yield* bots.listRuns({
      groupId: message.groupId,
      roomId: message.roomId,
      groupMessageId: message.id,
      limit: 200,
    })).runs;
    const byBot = new Map<BotId, (typeof runs)[number]>();
    for (const run of runs) {
      if (!byBot.has(run.botId)) byBot.set(run.botId, run);
    }
    return byBot;
  });

  const messageReplayResult = Effect.fn("BotGroupService.messageReplayResult")(function* (
    message: BotGroupMessage,
  ) {
    const byBot = yield* messageRunsByBot(message);
    const deliveries: Array<BotGroupDelivery> = message.targetBotIds.flatMap((botId) => {
      const run = byBot.get(botId);
      if (run === undefined) return [];
      return [
        {
          botId: run.botId,
          ...(run.threadId === undefined ? {} : { threadId: run.threadId }),
          botRunId: run.id,
          status: run.status,
        },
      ];
    });
    return { message, deliveries } satisfies BotGroupMessageSendResult;
  });

  const dispatchTargets = Effect.fn("BotGroupService.dispatchTargets")(function* (
    input: {
      readonly group: BotGroup;
      readonly room: BotGroupRoom;
      readonly members: ReadonlyArray<BotGroupMember>;
      readonly message: BotGroupMessage;
      readonly targets: ReadonlyArray<BotId>;
      readonly senderLabel: string;
      readonly sourceKind: BotService.BotGroupMemberRunInput["sourceKind"];
      readonly sourceThreadId?: ThreadId;
      readonly clientRequestId?: string;
    },
    options?: BotService.BotSendOptions,
  ) {
    const deliveries: Array<BotGroupDelivery> = [];
    for (const botId of input.targets) {
      const bot = yield* bots.find(botId);
      if (bot === null) continue;
      const followUpPolicy = resolveBotGroupFollowUpPolicy(input.room, input.group, bot);
      const prompt = formatBotGroupRoomPrompt({
        group: input.group,
        room: input.room,
        members: input.members,
        senderLabel: input.senderLabel,
        text: input.message.text,
      });
      const delivery = yield* botService.runGroupMember(
        {
          botId,
          groupId: input.group.id,
          roomId: input.room.id,
          groupMessageId: input.message.id,
          prompt,
          followUpPolicy,
          sourceKind: input.sourceKind,
          ...(input.sourceThreadId === undefined ? {} : { sourceThreadId: input.sourceThreadId }),
          ...(input.clientRequestId === undefined
            ? {}
            : { clientRequestId: `${input.clientRequestId}:${botId}` }),
        },
        {
          ...(options?.modeCeiling === undefined ? {} : { modeCeiling: options.modeCeiling }),
          createdBy: options?.createdBy ?? "user",
          creationSource: options?.creationSource ?? "web",
        },
      );
      deliveries.push(delivery);
    }
    return deliveries;
  });

  const replayWithDispatch = Effect.fn("BotGroupService.replayWithDispatch")(function* (
    input: {
      readonly group: BotGroup;
      readonly room: BotGroupRoom;
      readonly members: ReadonlyArray<BotGroupMember>;
      readonly message: BotGroupMessage;
      readonly senderLabel: string;
      readonly sourceKind: BotService.BotGroupMemberRunInput["sourceKind"];
      readonly sourceThreadId?: ThreadId;
    },
    options?: BotService.BotSendOptions,
  ) {
    const byBot = yield* messageRunsByBot(input.message);
    const memberIds = new Set(input.members.map((member) => member.botId));
    const missing = input.message.targetBotIds.filter(
      (botId) => !byBot.has(botId) && memberIds.has(botId),
    );
    if (missing.length > 0 && input.message.clientRequestId !== undefined) {
      yield* dispatchTargets(
        {
          group: input.group,
          room: input.room,
          members: input.members,
          message: input.message,
          targets: missing,
          senderLabel: input.senderLabel,
          sourceKind: input.sourceKind,
          ...(input.sourceThreadId === undefined ? {} : { sourceThreadId: input.sourceThreadId }),
          clientRequestId: input.message.clientRequestId,
        },
        options,
      );
    }
    return yield* messageReplayResult(input.message);
  });

  const sendMessage = Effect.fn("BotGroupService.sendMessage")(function* (
    input: BotGroupMessageSendInput,
  ) {
    const initialRoom = yield* groups.findRoom(input.roomId);
    if (initialRoom === null) return yield* new BotError({ reason: "room_not_found" });
    return yield* groupLocks.withLock(
      initialRoom.groupId,
      Effect.gen(function* () {
        const room = yield* groups.findRoom(input.roomId);
        if (room === null) return yield* new BotError({ reason: "room_not_found" });
        const group = yield* groups.findGroup(room.groupId);
        if (group === null) return yield* new BotError({ reason: "group_not_found" });
        yield* requireBotsEnabled();
        const members = yield* groups.getGroupMembers(group.id);
        if (input.clientRequestId !== undefined) {
          const existing = yield* groups.findMessageByClientRequestId(
            room.id,
            input.clientRequestId,
          );
          if (existing !== null) {
            if (existing.senderKind !== "user") {
              return yield* new BotError({ reason: "invalid_group" });
            }
            return yield* replayWithDispatch({
              group,
              room,
              members,
              message: existing,
              senderLabel: "user",
              sourceKind: "mention",
            });
          }
        }
        const memberIds = new Set(members.map((member) => member.botId));
        for (const botId of input.mentionBotIds ?? []) {
          if (!memberIds.has(botId)) {
            return yield* new BotError({ reason: "not_group_member", botId });
          }
        }
        const parsedMentions = parseBotGroupMentions(input.text, members);
        const mentionSet = new Set<BotId>(parsedMentions);
        for (const botId of input.mentionBotIds ?? []) mentionSet.add(botId);
        const mentionBotIds = members
          .map((member) => member.botId)
          .filter((botId) => mentionSet.has(botId));
        const targets =
          mentionBotIds.length > 0
            ? mentionBotIds
            : group.settings.mentionOnly
              ? []
              : members.slice(0, BOT_GROUP_MAX_FANOUT).map((member) => member.botId);
        const messageId =
          input.clientRequestId === undefined
            ? BotGroupMessageId.make(`bot-group-message-${yield* random.uuidV4()}`)
            : BotGroupMessageId.make(
                `bot-group-message-${(yield* hashKey(
                  `bot-group-message:${room.id}:${input.clientRequestId}`,
                )).slice(0, 32)}`,
              );
        const inserted = yield* groups.insertMessage({
          id: messageId,
          groupId: group.id,
          roomId: room.id,
          senderKind: "user",
          text: input.text,
          mentionBotIds,
          targetBotIds: targets,
          ...(input.clientRequestId === undefined
            ? {}
            : { clientRequestId: input.clientRequestId }),
          rootMessageId: messageId,
          chainDepth: 0,
        });
        if (inserted.replayed) {
          return yield* replayWithDispatch({
            group,
            room,
            members,
            message: inserted.message,
            senderLabel: "user",
            sourceKind: "mention",
          });
        }
        const deliveries = yield* dispatchTargets(
          {
            group,
            room,
            members,
            message: inserted.message,
            targets,
            senderLabel: "user",
            sourceKind: "mention",
            ...(input.clientRequestId === undefined
              ? {}
              : { clientRequestId: input.clientRequestId }),
          },
          { createdBy: "user", creationSource: "web" },
        );
        return { message: inserted.message, deliveries } satisfies BotGroupMessageSendResult;
      }),
    );
  });

  const botSenderLabel = Effect.fn("BotGroupService.botSenderLabel")(function* (botId: BotId) {
    const bot = yield* bots.find(botId);
    return `bot ${bot?.name ?? botId}`;
  });

  const mentionFromBot = Effect.fn("BotGroupService.mentionFromBot")(function* (
    input: BotGroupMentionServiceInput,
    options?: BotService.BotSendOptions,
  ) {
    const association = yield* bots.findThreadAssociation(input.callerThreadId);
    if (association === null) return yield* new BotError({ reason: "not_bot_thread" });
    const callerBotId = association.botId;
    const roomId = input.roomId ?? association.roomId;
    if (roomId === undefined) return yield* new BotError({ reason: "invalid_room" });
    if (association.roomId !== undefined && association.roomId !== roomId) {
      return yield* new BotError({ reason: "invalid_room" });
    }
    const initialRoom = yield* groups.findRoom(roomId);
    if (initialRoom === null) return yield* new BotError({ reason: "room_not_found" });
    if (association.groupId !== undefined && association.groupId !== initialRoom.groupId) {
      return yield* new BotError({ reason: "invalid_room" });
    }
    return yield* groupLocks.withLock(
      initialRoom.groupId,
      Effect.gen(function* () {
        const room = yield* groups.findRoom(roomId);
        if (room === null) return yield* new BotError({ reason: "room_not_found" });
        const group = yield* groups.findGroup(room.groupId);
        if (group === null) return yield* new BotError({ reason: "group_not_found" });
        yield* requireBotsEnabled(callerBotId);
        if (association.groupId !== group.id || association.roomId !== room.id) {
          return yield* new BotError({ reason: "invalid_room", botId: callerBotId });
        }
        const dispatchOptions: BotService.BotSendOptions = {
          ...(options?.modeCeiling === undefined ? {} : { modeCeiling: options.modeCeiling }),
          createdBy: input.createdBy ?? options?.createdBy ?? "user",
          creationSource: input.creationSource ?? options?.creationSource ?? "web",
        };
        if (!(yield* groups.isMember(group.id, callerBotId))) {
          return yield* new BotError({ reason: "member_removed", botId: callerBotId });
        }
        const callerRuns = (yield* bots.listRuns({
          botId: callerBotId,
          limit: 200,
        })).runs;
        const latestRun = callerRuns.find((run) => run.threadId === input.callerThreadId);
        if (latestRun === undefined) {
          return yield* new BotError({ reason: "invalid_room", botId: callerBotId });
        }
        if (latestRun.status === "cancelled") {
          return yield* new BotError({ reason: "run_cancelled", botId: callerBotId });
        }
        if (latestRun.groupId !== group.id || latestRun.roomId !== room.id) {
          return yield* new BotError({ reason: "invalid_room", botId: callerBotId });
        }
        if (input.clientRequestId !== undefined) {
          const existing = yield* groups.findMessageByClientRequestId(
            room.id,
            input.clientRequestId,
          );
          if (existing !== null) {
            if (
              existing.senderKind !== "bot" ||
              existing.senderBotId !== callerBotId ||
              existing.sourceThreadId !== input.callerThreadId
            ) {
              return yield* new BotError({ reason: "invalid_room", botId: callerBotId });
            }
            const members = yield* groups.getGroupMembers(group.id);
            const senderLabel = yield* botSenderLabel(callerBotId);
            return yield* replayWithDispatch(
              {
                group,
                room,
                members,
                message: existing,
                senderLabel,
                sourceKind: "mention",
                ...(existing.sourceThreadId === undefined
                  ? {}
                  : { sourceThreadId: existing.sourceThreadId }),
              },
              dispatchOptions,
            );
          }
        }
        if (!activeStatuses.has(latestRun.status) || latestRun.groupMessageId === undefined) {
          return yield* new BotError({ reason: "invalid_room", botId: callerBotId });
        }
        const callerGroupMessageId = latestRun.groupMessageId;
        const members = yield* groups.getGroupMembers(group.id);
        const memberIds = new Set(members.map((member) => member.botId));
        const targets = [...new Set(input.mentionBotIds)];
        if (targets.length === 0 || targets.length > BOT_GROUP_MAX_MENTION_TARGETS) {
          return yield* new BotError({ reason: "mention_budget_exceeded", botId: callerBotId });
        }
        for (const target of targets) {
          if (!memberIds.has(target)) {
            return yield* new BotError({ reason: "not_group_member", botId: target });
          }
        }
        const parent = yield* groups.findMessage(callerGroupMessageId);
        if (parent === null) {
          return yield* new BotError({ reason: "group_message_not_found", botId: callerBotId });
        }
        const root = parent.rootMessageId ?? parent.id;
        const chainDepth = parent.chainDepth + 1;
        if (targets.includes(callerBotId)) {
          return yield* new BotError({ reason: "bot_loop_detected", botId: callerBotId });
        }
        if (chainDepth > BOT_GROUP_MAX_CHAIN_DEPTH) {
          return yield* new BotError({ reason: "bot_loop_detected", botId: callerBotId });
        }
        const chainSenders = yield* groups.chainSenderBotIds(root);
        if (targets.some((target) => chainSenders.includes(target))) {
          return yield* new BotError({ reason: "bot_loop_detected", botId: callerBotId });
        }
        const botMessagesInChain = yield* groups.countBotMessagesInChain(root);
        if (botMessagesInChain >= BOT_GROUP_MAX_BOT_MESSAGES_PER_CHAIN) {
          return yield* new BotError({ reason: "mention_budget_exceeded", botId: callerBotId });
        }
        const messageId =
          input.clientRequestId === undefined
            ? BotGroupMessageId.make(`bot-group-message-${yield* random.uuidV4()}`)
            : BotGroupMessageId.make(
                `bot-group-message-${(yield* hashKey(
                  `bot-group-message:${room.id}:${input.clientRequestId}`,
                )).slice(0, 32)}`,
              );
        const inserted = yield* groups.insertMessage({
          id: messageId,
          groupId: group.id,
          roomId: room.id,
          senderKind: "bot",
          senderBotId: callerBotId,
          text: input.text,
          mentionBotIds: targets,
          targetBotIds: targets,
          ...(input.clientRequestId === undefined
            ? {}
            : { clientRequestId: input.clientRequestId }),
          replyToMessageId: parent.id,
          rootMessageId: root,
          chainDepth,
          sourceThreadId: input.callerThreadId,
        });
        const senderLabel = `bot ${(yield* bots.find(callerBotId))?.name ?? callerBotId}`;
        if (inserted.replayed) {
          return yield* replayWithDispatch(
            {
              group,
              room,
              members,
              message: inserted.message,
              senderLabel,
              sourceKind: "mention",
              sourceThreadId: input.callerThreadId,
            },
            dispatchOptions,
          );
        }
        const deliveries = yield* dispatchTargets(
          {
            group,
            room,
            members,
            message: inserted.message,
            targets,
            senderLabel,
            sourceKind: "mention",
            sourceThreadId: input.callerThreadId,
            ...(input.clientRequestId === undefined
              ? {}
              : { clientRequestId: input.clientRequestId }),
          },
          dispatchOptions,
        );
        return { message: inserted.message, deliveries } satisfies BotGroupMentionResult;
      }),
    );
  });

  const itemUpsert = Effect.fn("BotGroupService.itemUpsert")(function* (
    input: BotGroupItemUpsertServiceInput,
  ) {
    yield* requireBotsEnabled();
    if (botItemValidationMessage(input) !== null) {
      return yield* new BotError({ reason: "invalid_group_item" });
    }
    let itemId = input.id;
    if (itemId === undefined) {
      const key =
        input.commandId !== undefined
          ? input.commandId
          : input.clientRequestId !== undefined
            ? `bot-group-item:${input.groupId}:${input.clientRequestId}`
            : null;
      itemId =
        key === null
          ? BotGroupItemId.make(`bot-group-item-${yield* random.uuidV4()}`)
          : BotGroupItemId.make(`bot-group-item-${(yield* hashKey(key)).slice(0, 32)}`);
    }
    return yield* groups.upsertItem({
      ...input,
      id: itemId,
      createdBy: input.createdBy ?? "user",
      creationSource: input.creationSource ?? "web",
    });
  });

  return BotGroupService.of({
    list: groups.listGroups,
    get,
    subscribe,
    upsert,
    delete: deleteGroup,
    addMember,
    removeMember,
    roomsList: roomViews,
    roomsSubscribe,
    roomUpsert,
    roomDelete,
    messagesSubscribe: groups.subscribeMessages,
    messagesList: groups.listMessages,
    sendMessage,
    mentionFromBot,
    itemsList: groups.listItems,
    itemFind: groups.findItem,
    itemsSubscribe: groups.subscribeItems,
    itemUpsert,
    itemDelete: Effect.fn("BotGroupService.itemDelete")(function* (input) {
      yield* requireBotsEnabled();
      return yield* groups.deleteItem(input);
    }),
    itemHandoff: Effect.fn("BotGroupService.itemHandoff")(function* (input) {
      yield* requireBotsEnabled();
      return yield* groups.handoffItem(input);
    }),
  });
});

export const layer = Layer.effect(BotGroupService, make);
