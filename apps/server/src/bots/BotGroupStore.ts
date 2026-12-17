import {
  BOT_GROUP_MAX_MEMBERS,
  BOT_HANDOFF_NOTE_MAX_CHARS,
  BotError,
  BotGroupId,
  BotGroupItemHandoffId,
  BotGroupItemId,
  BotGroupMessageId,
  BotGroupRoomId,
  BotGroupItemReplyResult,
  BotGroupRoomSettings,
  BotGroupSettings,
  botGroupItemAssigneeEquals,
  botItemValidationMessage,
  isBotError,
  type BotGroup,
  type BotGroupItem,
  type BotGroupItemAssignee,
  type BotGroupItemDeleteInput,
  type BotGroupItemDeleteResult,
  type BotGroupItemHandoff,
  type BotGroupItemHandoffInput,
  type BotGroupItemHandoffResult,
  type BotGroupItemListInput,
  type BotGroupItemListResult,
  type BotGroupItemUpsertResult,
  type BotGroupItemUpsertServiceInput,
  type BotGroupListResult,
  type BotGroupMember,
  type BotGroupMemberAddInput,
  type BotGroupMessage,
  type BotGroupMessageListInput,
  type BotGroupMessageListResult,
  type BotGroupMessageSendResult,
  type BotGroupRoom,
  type BotGroupRoomDeleteInput,
  type BotGroupRoomListInput,
  type BotGroupRoomMutationResult,
  type BotGroupRoomSettingsInput,
  type BotGroupRoomUpsertInput,
  type BotGroupUpsertServiceInput,
  type BotId,
  type BotItemStatus,
  type ProjectId,
  type RuntimeRequestId,
  type ThreadId,
} from "@t3tools/contracts";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

interface GroupRow {
  readonly group_id: string;
  readonly name: string;
  readonly home_project_id: string;
  readonly settings_json: string;
  readonly created_at: string;
  readonly updated_at: string;
}

interface MemberRow {
  readonly group_id: string;
  readonly bot_id: string;
  readonly member_name: string;
  readonly sort_order: number;
  readonly created_at: string;
}

interface RoomRow {
  readonly room_id: string;
  readonly group_id: string;
  readonly name: string;
  readonly settings_json: string;
  readonly created_at: string;
  readonly updated_at: string;
}

interface MessageRow {
  readonly message_id: string;
  readonly group_id: string;
  readonly room_id: string;
  readonly sender_kind: string;
  readonly sender_bot_id: string | null;
  readonly text: string;
  readonly mention_bot_ids_json: string;
  readonly target_bot_ids_json: string;
  readonly client_request_id: string | null;
  readonly reply_to_message_id: string | null;
  readonly root_message_id: string | null;
  readonly chain_depth: number;
  readonly source_thread_id: string | null;
  readonly source_run_id: string | null;
  readonly created_at: string;
  readonly seq: number;
}

interface ItemRow {
  readonly runtime_request_id?: string | null;
  readonly runtime_request_thread_id?: string | null;
  readonly item_id: string;
  readonly group_id: string;
  readonly room_id: string | null;
  readonly title: string;
  readonly body: string;
  readonly status: string;
  readonly waiting_reason: string | null;
  readonly suggested_replies_json: string;
  readonly assignee_kind: string;
  readonly assignee_bot_id: string | null;
  readonly source_thread_id: string | null;
  readonly created_at: string;
  readonly updated_at: string;
  readonly closed_at: string | null;
}

interface HandoffRow {
  readonly handoff_id: string;
  readonly item_id: string;
  readonly group_id: string;
  readonly from_kind: string;
  readonly from_bot_id: string | null;
  readonly to_kind: string;
  readonly to_bot_id: string | null;
  readonly note: string | null;
  readonly created_at: string;
}

export interface BotGroupRemovalEffects {
  readonly removedMemberBotIds: ReadonlyArray<BotId>;
  readonly interrupted: ReadonlyArray<{
    readonly botId: BotId;
    readonly projectId: ProjectId;
    readonly threadId: string;
    readonly sourceMessageIds: ReadonlyArray<string>;
  }>;
}

export interface BotGroupStoreService {
  readonly listGroups: () => Effect.Effect<BotGroupListResult, BotError>;
  readonly findGroup: (groupId: BotGroupId) => Effect.Effect<BotGroup | null, BotError>;
  readonly getGroupMembers: (
    groupId: BotGroupId,
  ) => Effect.Effect<ReadonlyArray<BotGroupMember>, BotError>;
  readonly upsertGroup: (
    input: BotGroupUpsertServiceInput & {
      readonly id: BotGroupId;
      readonly settings: BotGroupSettings;
    },
  ) => Effect.Effect<
    { readonly group: BotGroup; readonly effects: BotGroupRemovalEffects },
    BotError
  >;
  readonly deleteGroup: (
    groupId: BotGroupId,
  ) => Effect.Effect<
    { readonly groupId: BotGroupId; readonly effects: BotGroupRemovalEffects },
    BotError
  >;
  readonly addMember: (
    input: BotGroupMemberAddInput,
  ) => Effect.Effect<{ readonly group: BotGroup }, BotError>;
  readonly removeMember: (input: {
    readonly groupId: BotGroupId;
    readonly botId: BotId;
  }) => Effect.Effect<
    { readonly group: BotGroup; readonly effects: BotGroupRemovalEffects },
    BotError
  >;
  readonly subscribeGroups: () => Stream.Stream<BotGroupListResult, BotError>;
  readonly findRoom: (roomId: BotGroupRoomId) => Effect.Effect<BotGroupRoom | null, BotError>;
  readonly listRooms: (
    input: BotGroupRoomListInput,
  ) => Effect.Effect<{ readonly rooms: ReadonlyArray<BotGroupRoom> }, BotError>;
  readonly upsertRoom: (
    input: BotGroupRoomUpsertInput & {
      readonly id: BotGroupRoomId;
      readonly settings?: BotGroupRoomSettingsInput;
    },
  ) => Effect.Effect<BotGroupRoomMutationResult, BotError>;
  readonly deleteRoom: (
    input: BotGroupRoomDeleteInput,
  ) => Effect.Effect<
    { readonly roomId: BotGroupRoomId; readonly effects: BotGroupRemovalEffects },
    BotError
  >;
  readonly subscribeRooms: (
    input: BotGroupRoomListInput,
  ) => Stream.Stream<{ readonly rooms: ReadonlyArray<BotGroupRoom> }, BotError>;
  readonly findMessage: (
    messageId: BotGroupMessageId,
  ) => Effect.Effect<BotGroupMessage | null, BotError>;
  readonly findMessageByClientRequestId: (
    roomId: BotGroupRoomId,
    clientRequestId: string,
  ) => Effect.Effect<BotGroupMessage | null, BotError>;
  readonly insertMessage: (
    input: Omit<BotGroupMessage, "id" | "createdAt"> & { readonly id: BotGroupMessageId },
  ) => Effect.Effect<{ readonly message: BotGroupMessage; readonly replayed: boolean }, BotError>;
  readonly ensureAutomationMessage: (input: {
    readonly id: BotGroupMessageId;
    readonly groupId: BotGroupId;
    readonly roomId: BotGroupRoomId;
    readonly botId: BotId;
    readonly text: string;
  }) => Effect.Effect<BotGroupMessage, BotError>;
  readonly listMessages: (
    input: BotGroupMessageListInput,
  ) => Effect.Effect<BotGroupMessageListResult, BotError>;
  readonly subscribeMessages: (
    input: BotGroupMessageListInput,
  ) => Stream.Stream<BotGroupMessageListResult, BotError>;
  readonly countBotMessagesInChain: (
    rootMessageId: BotGroupMessageId,
  ) => Effect.Effect<number, BotError>;
  readonly chainSenderBotIds: (
    rootMessageId: BotGroupMessageId,
  ) => Effect.Effect<ReadonlyArray<BotId>, BotError>;
  readonly isMember: (groupId: BotGroupId, botId: BotId) => Effect.Effect<boolean, BotError>;
  readonly listItems: (
    input: BotGroupItemListInput,
  ) => Effect.Effect<BotGroupItemListResult, BotError>;
  readonly findItem: (itemId: BotGroupItemId) => Effect.Effect<BotGroupItem | null, BotError>;
  readonly upsertItem: (
    input: BotGroupItemUpsertServiceInput & { readonly id: BotGroupItemId },
  ) => Effect.Effect<BotGroupItemUpsertResult, BotError>;
  readonly deleteItem: (
    input: BotGroupItemDeleteInput,
  ) => Effect.Effect<BotGroupItemDeleteResult, BotError>;
  readonly handoffItem: (
    input: BotGroupItemHandoffInput,
  ) => Effect.Effect<BotGroupItemHandoffResult, BotError>;
  readonly findItemHandoff: (input: {
    readonly itemId: BotGroupItemId;
    readonly clientRequestId: string;
  }) => Effect.Effect<BotGroupItemHandoff | null, BotError>;
  readonly findItemReply: (input: {
    readonly itemId: BotGroupItemId;
    readonly clientRequestId: string;
  }) => Effect.Effect<BotGroupItemReplyResult | null, BotError>;
  readonly findItemRequest: (itemId: BotGroupItemId) => Effect.Effect<
    {
      readonly threadId: ThreadId;
      readonly requestId: RuntimeRequestId;
    } | null,
    BotError
  >;
  readonly listItemRequestAssociations: () => Effect.Effect<
    ReadonlyArray<{
      readonly item: BotGroupItem;
      readonly threadId: ThreadId;
      readonly requestId: RuntimeRequestId;
    }>,
    BotError
  >;
  readonly listRuntimeRequestClaims: () => Effect.Effect<
    ReadonlyArray<{
      readonly threadId: ThreadId;
      readonly requestId: RuntimeRequestId;
      readonly ownerKind: "bot" | "group";
      readonly ownerId: string;
    }>,
    BotError
  >;
  readonly setItemRequestAssociation: (input: {
    readonly itemId: BotGroupItemId;
    readonly association: {
      readonly threadId: ThreadId;
      readonly requestId: RuntimeRequestId;
    } | null;
  }) => Effect.Effect<void, BotError>;
  readonly reconcileItemRuntimeRequest: (input: {
    readonly itemId: BotGroupItemId;
    readonly requestId: RuntimeRequestId;
    readonly status: "in_progress" | "open";
  }) => Effect.Effect<BotGroupItem | null, BotError>;
  readonly completeItemReply: (input: {
    readonly itemId: BotGroupItemId;
    readonly clientRequestId?: string;
    readonly text: string;
    readonly payload: {
      readonly assignee?: BotGroupItemAssignee;
      readonly message?: BotGroupMessageSendResult;
      readonly resolvedRuntimeRequestId?: RuntimeRequestId;
    };
  }) => Effect.Effect<BotGroupItemReplyResult, BotError>;
  readonly subscribeItems: (
    input: BotGroupItemListInput,
  ) => Stream.Stream<BotGroupItemListResult, BotError>;
}

export class BotGroupStore extends Context.Service<BotGroupStore, BotGroupStoreService>()(
  "t3/bots/BotGroupStore",
) {}

const isBotGroupError = isBotError;

const storageError = (cause: unknown) => new BotError({ reason: "storage", cause });
const mapBotError = (cause: unknown) => (isBotGroupError(cause) ? cause : storageError(cause));

const decodeSettingsJson = Schema.decodeUnknownEffect(Schema.fromJsonString(BotGroupSettings));
const encodeSettingsJson = Schema.encodeEffect(Schema.fromJsonString(BotGroupSettings));
const decodeRoomSettingsJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(BotGroupRoomSettings),
);
const encodeRoomSettingsJson = Schema.encodeEffect(Schema.fromJsonString(BotGroupRoomSettings));
const decodeIdArray = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Array(Schema.String)),
);
const encodeIdArray = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)));
const encodeGroupItemReplyResultJson = Schema.encodeEffect(
  Schema.fromJsonString(BotGroupItemReplyResult),
);
const decodeGroupItemReplyResultJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(BotGroupItemReplyResult),
);

const iso = (value: DateTime.DateTime) => DateTime.formatIso(DateTime.toUtc(value));

const memberKey = (groupId: BotGroupId) => `group:${groupId}`;
const roomKey = (roomId: BotGroupRoomId) => `room:${roomId}`;

const toMessage = Effect.fnUntraced(function* (row: MessageRow) {
  const mentionBotIds = yield* decodeIdArray(row.mention_bot_ids_json);
  const targetBotIds = yield* decodeIdArray(row.target_bot_ids_json);
  return {
    id: row.message_id as BotGroupMessageId,
    groupId: row.group_id as BotGroupId,
    roomId: row.room_id as BotGroupRoomId,
    senderKind: row.sender_kind as BotGroupMessage["senderKind"],
    ...(row.sender_bot_id === null ? {} : { senderBotId: row.sender_bot_id as BotId }),
    text: row.text,
    mentionBotIds: mentionBotIds as ReadonlyArray<BotId>,
    targetBotIds: targetBotIds as ReadonlyArray<BotId>,
    ...(row.client_request_id === null ? {} : { clientRequestId: row.client_request_id }),
    ...(row.reply_to_message_id === null
      ? {}
      : { replyToMessageId: row.reply_to_message_id as BotGroupMessageId }),
    ...(row.root_message_id === null
      ? {}
      : { rootMessageId: row.root_message_id as BotGroupMessageId }),
    chainDepth: row.chain_depth,
    ...(row.source_thread_id === null
      ? {}
      : { sourceThreadId: row.source_thread_id as BotGroupMessage["sourceThreadId"] }),
    ...(row.source_run_id === null
      ? {}
      : { sourceRunId: row.source_run_id as BotGroupMessage["sourceRunId"] }),
    createdAt: row.created_at,
  } satisfies BotGroupMessage;
});

const toAssignee = (kind: string, botId: string | null): BotGroupItemAssignee =>
  kind === "bot" && botId !== null ? { kind: "bot", botId: botId as BotId } : { kind: "user" };

const toHandoff = (row: HandoffRow): BotGroupItemHandoff => ({
  id: row.handoff_id as BotGroupItemHandoffId,
  itemId: row.item_id as BotGroupItemId,
  groupId: row.group_id as BotGroupId,
  from: toAssignee(row.from_kind, row.from_bot_id),
  to: toAssignee(row.to_kind, row.to_bot_id),
  ...(row.note === null ? {} : { note: row.note }),
  createdAt: row.created_at,
});

const toItem = Effect.fnUntraced(function* (row: ItemRow) {
  const suggestedReplies = yield* decodeIdArray(row.suggested_replies_json);
  return {
    id: row.item_id as BotGroupItemId,
    groupId: row.group_id as BotGroupId,
    ...(row.room_id === null ? {} : { roomId: row.room_id as BotGroupRoomId }),
    title: row.title,
    body: row.body,
    status: row.status as BotItemStatus,
    ...(row.waiting_reason === null ? {} : { waitingReason: row.waiting_reason }),
    suggestedReplies,
    assignee: toAssignee(row.assignee_kind, row.assignee_bot_id),
    ...(row.source_thread_id === null
      ? {}
      : { sourceThreadId: row.source_thread_id as BotGroupItem["sourceThreadId"] }),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.closed_at === null ? {} : { closedAt: row.closed_at }),
  } satisfies BotGroupItem;
});

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const digest = yield* Digest.Digest;
  const random = yield* SecureRandom.SecureRandom;
  const locks = yield* KeyedLock.make<string>();
  const structurePubSub = yield* PubSub.sliding<void>(1);
  const itemsPubSub = yield* PubSub.sliding<void>(1);
  const messagesPubSub = yield* PubSub.sliding<void>(1);
  const notifyStructureChanged = PubSub.publish(structurePubSub, undefined).pipe(Effect.asVoid);
  const notifyItemsChanged = PubSub.publish(itemsPubSub, undefined).pipe(Effect.asVoid);
  const notifyMessagesChanged = PubSub.publish(messagesPubSub, undefined).pipe(Effect.asVoid);

  const hashText = (text: string) =>
    digest
      .digestHex(Digest.sha256, new TextEncoder().encode(text))
      .pipe(Effect.mapError((cause) => storageError(cause)));

  const selectGroupRow = (groupId: BotGroupId) =>
    sql<GroupRow>`
      SELECT group_id, name, home_project_id, settings_json, created_at, updated_at
      FROM bot_groups WHERE group_id = ${groupId}
    `.pipe(NodeSqliteClient.readOnly);

  const selectMemberRows = (groupId?: BotGroupId) =>
    sql<MemberRow>`
      SELECT group_id, bot_id, member_name, sort_order, created_at
      FROM bot_group_members
      ${groupId === undefined ? sql`` : sql`WHERE group_id = ${groupId}`}
      ORDER BY group_id ASC, sort_order ASC, created_at ASC, bot_id ASC
    `.pipe(NodeSqliteClient.readOnly);

  const toGroup = Effect.fnUntraced(function* (row: GroupRow, memberBotIds: ReadonlyArray<BotId>) {
    const settings = yield* decodeSettingsJson(row.settings_json);
    return {
      id: row.group_id as BotGroupId,
      name: row.name,
      homeProjectId: row.home_project_id as ProjectId,
      memberBotIds,
      settings,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    } satisfies BotGroup;
  });

  const toRoom = Effect.fnUntraced(function* (row: RoomRow) {
    const settings = yield* decodeRoomSettingsJson(row.settings_json);
    return {
      id: row.room_id as BotGroupRoomId,
      groupId: row.group_id as BotGroupId,
      name: row.name,
      settings,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    } satisfies BotGroupRoom;
  });

  const readGroup = Effect.fn("BotGroupStore.readGroup")(function* (groupId: BotGroupId) {
    const rows = yield* selectGroupRow(groupId);
    const row = rows[0];
    if (row === undefined) return yield* new BotError({ reason: "group_not_found" });
    const memberBotIds = (yield* selectMemberRows(groupId)).map((member) => member.bot_id as BotId);
    return yield* toGroup(row, memberBotIds);
  });

  const requireRoom = Effect.fn("BotGroupStore.requireRoom")(function* (roomId: BotGroupRoomId) {
    const rows = yield* sql<RoomRow>`
      SELECT room_id, group_id, name, settings_json, created_at, updated_at
      FROM bot_group_rooms WHERE room_id = ${roomId}
    `.pipe(NodeSqliteClient.readOnly);
    const row = rows[0];
    if (row === undefined) return yield* new BotError({ reason: "room_not_found" });
    return yield* toRoom(row);
  });

  const isMember = Effect.fn("BotGroupStore.isMember")(
    function* (groupId: BotGroupId, botId: BotId) {
      const rows = yield* sql<{ readonly bot_id: string }>`
      SELECT bot_id FROM bot_group_members WHERE group_id = ${groupId} AND bot_id = ${botId}
    `.pipe(NodeSqliteClient.readOnly);
      return rows.length > 0;
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError)),
  );

  const requireGroupMember = Effect.fn("BotGroupStore.requireGroupMember")(function* (
    groupId: BotGroupId,
    botId: BotId,
  ) {
    if (!(yield* isMember(groupId, botId))) {
      return yield* new BotError({ reason: "not_group_member", botId });
    }
  });

  const loadBotNames = Effect.fn("BotGroupStore.loadBotNames")(function* (
    botIds: ReadonlyArray<BotId>,
  ) {
    const names = new Map<BotId, string>();
    for (const botId of botIds) {
      const rows = yield* sql<{ readonly bot_id: string; readonly name: string }>`
        SELECT bot_id, name FROM bots WHERE bot_id = ${botId}
      `.pipe(NodeSqliteClient.readOnly);
      const row = rows[0];
      if (row === undefined) return yield* new BotError({ reason: "not_found", botId });
      names.set(botId, row.name);
    }
    return names;
  });

  const cleanupRemovedMembers = Effect.fn("BotGroupStore.cleanupRemovedMembers")(function* (input: {
    readonly groupId: BotGroupId;
    readonly removedBotIds: ReadonlyArray<BotId>;
    readonly now: string;
  }) {
    const interrupted: Array<{
      readonly botId: BotId;
      readonly projectId: ProjectId;
      readonly threadId: string;
      readonly sourceMessageIds: ReadonlyArray<string>;
    }> = [];
    for (const botId of input.removedBotIds) {
      const botRows = yield* sql<{ readonly home_project_id: string }>`
        SELECT home_project_id FROM bots WHERE bot_id = ${botId}
      `.pipe(NodeSqliteClient.readOnly);
      const projectId = (botRows[0]?.home_project_id ?? "") as ProjectId;
      const cancelled = yield* sql<{
        readonly run_id: string;
        readonly thread_id: string | null;
        readonly source_message_id: string | null;
      }>`
        UPDATE bot_runs
        SET status = 'cancelled',
            finished_at = ${input.now},
            error = 'Bot was removed from the group.',
            updated_at = ${input.now}
        WHERE bot_id = ${botId} AND group_id = ${input.groupId}
          AND status IN ('queued', 'running', 'waiting', 'needs_you')
        RETURNING run_id, thread_id, source_message_id
      `;
      const byThread = new Map<
        string,
        {
          readonly botId: BotId;
          readonly projectId: ProjectId;
          readonly threadId: string;
          readonly sourceMessageIds: Array<string>;
        }
      >();
      for (const run of cancelled) {
        if (run.thread_id === null || projectId === "") continue;
        let entry = byThread.get(run.thread_id);
        if (entry === undefined) {
          entry = { botId, projectId, threadId: run.thread_id, sourceMessageIds: [] };
          byThread.set(run.thread_id, entry);
        }
        if (run.source_message_id !== null) entry.sourceMessageIds.push(run.source_message_id);
      }
      interrupted.push(...byThread.values());
      yield* sql`
        UPDATE bot_group_items
        SET assignee_kind = 'user',
            assignee_bot_id = NULL,
            status = CASE
              WHEN status IN ('done', 'closed') THEN status
              ELSE 'needs_you'
            END,
            waiting_reason = CASE
              WHEN status IN ('done', 'closed') THEN NULL
              ELSE COALESCE(waiting_reason, 'Assigned bot was removed from the group.')
            END,
            updated_at = ${input.now}
        WHERE group_id = ${input.groupId} AND assignee_kind = 'bot' AND assignee_bot_id = ${botId}
      `;
      yield* sql`
        UPDATE scheduled_tasks
        SET enabled = 0, next_run_at = NULL, updated_at = ${input.now}
        WHERE group_id = ${input.groupId} AND bot_id = ${botId}
          AND (enabled = 1 OR next_run_at IS NOT NULL)
      `;
    }
    return interrupted;
  });

  const upsertGroup: BotGroupStoreService["upsertGroup"] = Effect.fn("BotGroupStore.upsertGroup")(
    function* (input) {
      const memberBotIds = input.memberBotIds ?? [];
      return yield* locks.withLock(
        memberKey(input.id),
        Effect.gen(function* () {
          if (memberBotIds.length > BOT_GROUP_MAX_MEMBERS) {
            return yield* new BotError({ reason: "invalid_group" });
          }
          const seen = new Set<BotId>();
          for (const botId of memberBotIds) {
            if (seen.has(botId)) return yield* new BotError({ reason: "invalid_member", botId });
            seen.add(botId);
          }
          const names = yield* loadBotNames(memberBotIds);
          const normalizedNames = new Set<string>();
          for (const botId of memberBotIds) {
            const name = names.get(botId)!.trim().toLowerCase();
            if (normalizedNames.has(name)) {
              return yield* new BotError({ reason: "invalid_member", botId });
            }
            normalizedNames.add(name);
          }
          const now = yield* DateTime.now.pipe(Effect.map(iso));
          const existingRows = yield* selectGroupRow(input.id);
          const existingRow = existingRows[0];
          const existingMembers = (yield* selectMemberRows(input.id)).map(
            (member) => member.bot_id as BotId,
          );
          const nextMemberSet = new Set(memberBotIds);
          const removed = existingMembers.filter((botId) => !nextMemberSet.has(botId));
          const settingsJson = yield* encodeSettingsJson(input.settings).pipe(
            Effect.mapError(() => new BotError({ reason: "invalid_group" })),
          );
          const createdAt = existingRow?.created_at ?? now;
          const interrupted = yield* sql
            .withTransaction(
              Effect.gen(function* () {
                yield* sql`
                INSERT INTO bot_groups (
                  group_id, name, home_project_id, settings_json, created_at, updated_at
                )
                VALUES (
                  ${input.id}, ${input.name}, ${input.homeProjectId}, ${settingsJson},
                  ${createdAt}, ${now}
                )
                ON CONFLICT (group_id) DO UPDATE SET
                  name = excluded.name,
                  home_project_id = excluded.home_project_id,
                  settings_json = excluded.settings_json,
                  updated_at = excluded.updated_at
              `;
                for (const botId of removed) {
                  yield* sql`
                  DELETE FROM bot_group_members
                  WHERE group_id = ${input.id} AND bot_id = ${botId}
                `;
                }
                for (const [index, botId] of memberBotIds.entries()) {
                  const previous = (yield* selectMemberRows(input.id)).find(
                    (member) => member.bot_id === botId,
                  );
                  yield* sql`
                  INSERT INTO bot_group_members (
                    group_id, bot_id, member_name, sort_order, created_at
                  )
                  VALUES (
                    ${input.id}, ${botId}, ${names.get(botId)!}, ${index},
                    ${previous?.created_at ?? now}
                  )
                  ON CONFLICT (group_id, bot_id) DO UPDATE SET
                    member_name = excluded.member_name,
                    sort_order = excluded.sort_order
                `;
                }
                return removed.length === 0
                  ? []
                  : yield* cleanupRemovedMembers({
                      groupId: input.id,
                      removedBotIds: removed,
                      now,
                    });
              }),
            )
            .pipe(Effect.mapError(mapBotError));
          yield* notifyStructureChanged;
          const group = yield* readGroup(input.id);
          return {
            group,
            effects: {
              removedMemberBotIds: removed,
              interrupted,
            },
          };
        }).pipe(Effect.mapError(mapBotError)),
      );
    },
  );

  const addMember: BotGroupStoreService["addMember"] = Effect.fn("BotGroupStore.addMember")(
    function* (input) {
      return yield* locks.withLock(
        memberKey(input.groupId),
        Effect.gen(function* () {
          yield* readGroup(input.groupId);
          const members = yield* selectMemberRows(input.groupId);
          if (members.some((member) => member.bot_id === input.botId)) {
            return { group: yield* readGroup(input.groupId) };
          }
          if (members.length >= BOT_GROUP_MAX_MEMBERS) {
            return yield* new BotError({ reason: "invalid_member", botId: input.botId });
          }
          const names = yield* loadBotNames([input.botId]);
          const name = names.get(input.botId)!;
          const normalized = name.trim().toLowerCase();
          if (members.some((member) => member.member_name.trim().toLowerCase() === normalized)) {
            return yield* new BotError({ reason: "invalid_member", botId: input.botId });
          }
          const now = yield* DateTime.now.pipe(Effect.map(iso));
          const sortOrder =
            members.reduce((max, member) => Math.max(max, member.sort_order), -1) + 1;
          yield* sql`
            INSERT INTO bot_group_members (group_id, bot_id, member_name, sort_order, created_at)
            VALUES (${input.groupId}, ${input.botId}, ${name}, ${sortOrder}, ${now})
          `.pipe(Effect.mapError(mapBotError));
          yield* sql`
            UPDATE bot_groups SET updated_at = ${now} WHERE group_id = ${input.groupId}
          `.pipe(Effect.mapError(mapBotError));
          yield* notifyStructureChanged;
          return { group: yield* readGroup(input.groupId) };
        }).pipe(Effect.mapError(mapBotError)),
      );
    },
  );

  const removeMember: BotGroupStoreService["removeMember"] = Effect.fn(
    "BotGroupStore.removeMember",
  )(function* (input) {
    return yield* locks.withLock(
      memberKey(input.groupId),
      Effect.gen(function* () {
        yield* readGroup(input.groupId);
        if (!(yield* isMember(input.groupId, input.botId))) {
          return yield* new BotError({ reason: "not_group_member", botId: input.botId });
        }
        const now = yield* DateTime.now.pipe(Effect.map(iso));
        const interrupted = yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* sql`
              DELETE FROM bot_group_members
              WHERE group_id = ${input.groupId} AND bot_id = ${input.botId}
            `;
              yield* sql`
                UPDATE bot_groups SET updated_at = ${now} WHERE group_id = ${input.groupId}
              `;
              return yield* cleanupRemovedMembers({
                groupId: input.groupId,
                removedBotIds: [input.botId],
                now,
              });
            }),
          )
          .pipe(Effect.mapError(mapBotError));
        yield* notifyStructureChanged;
        return {
          group: yield* readGroup(input.groupId),
          effects: {
            removedMemberBotIds: [input.botId],
            interrupted,
          },
        };
      }).pipe(Effect.mapError(mapBotError)),
    );
  });

  const deleteGroup: BotGroupStoreService["deleteGroup"] = Effect.fn("BotGroupStore.deleteGroup")(
    function* (groupId) {
      return yield* locks.withLock(
        memberKey(groupId),
        Effect.gen(function* () {
          yield* readGroup(groupId);
          const members = (yield* selectMemberRows(groupId)).map(
            (member) => member.bot_id as BotId,
          );
          const now = yield* DateTime.now.pipe(Effect.map(iso));
          const interrupted = yield* sql
            .withTransaction(
              Effect.gen(function* () {
                const effects = yield* cleanupRemovedMembers({
                  groupId,
                  removedBotIds: members,
                  now,
                });
                yield* sql`
              UPDATE scheduled_tasks
              SET enabled = 0, next_run_at = NULL, updated_at = ${now}
              WHERE group_id = ${groupId} AND (enabled = 1 OR next_run_at IS NOT NULL)
            `;
                yield* sql`
              UPDATE bot_threads SET group_id = NULL, room_id = NULL
              WHERE group_id = ${groupId}
            `;
                yield* sql`DELETE FROM bot_groups WHERE group_id = ${groupId}`;
                return effects;
              }),
            )
            .pipe(Effect.mapError(mapBotError));
          yield* notifyStructureChanged;
          return {
            groupId,
            effects: {
              removedMemberBotIds: members,
              interrupted,
            },
          };
        }).pipe(Effect.mapError(mapBotError)),
      );
    },
  );

  const listGroups: BotGroupStoreService["listGroups"] = Effect.fn("BotGroupStore.listGroups")(
    function* () {
      const rows = yield* sql<GroupRow>`
        SELECT group_id, name, home_project_id, settings_json, created_at, updated_at
        FROM bot_groups ORDER BY created_at ASC, group_id ASC
      `.pipe(NodeSqliteClient.readOnly);
      const members = yield* selectMemberRows();
      const groups = yield* Effect.forEach(
        rows,
        (row) =>
          toGroup(
            row,
            members
              .filter((member) => member.group_id === row.group_id)
              .map((member) => member.bot_id as BotId),
          ),
        { concurrency: 1 },
      );
      return { groups } satisfies BotGroupListResult;
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError)),
  );

  const findGroup: BotGroupStoreService["findGroup"] = Effect.fn("BotGroupStore.findGroup")(
    function* (groupId) {
      const rows = yield* selectGroupRow(groupId);
      const row = rows[0];
      if (row === undefined) return null;
      const memberBotIds = (yield* selectMemberRows(groupId)).map(
        (member) => member.bot_id as BotId,
      );
      return yield* toGroup(row, memberBotIds);
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError)),
  );

  const getGroupMembers: BotGroupStoreService["getGroupMembers"] = Effect.fn(
    "BotGroupStore.getGroupMembers",
  )(
    function* (groupId) {
      const rows = yield* sql<{
        readonly bot_id: string;
        readonly name: string;
        readonly created_at: string;
      }>`
        SELECT m.bot_id, COALESCE(b.name, m.member_name) AS name, m.created_at
        FROM bot_group_members m
        LEFT JOIN bots b ON b.bot_id = m.bot_id
        WHERE m.group_id = ${groupId}
        ORDER BY m.sort_order ASC, m.created_at ASC, m.bot_id ASC
      `.pipe(NodeSqliteClient.readOnly);
      return rows.map((row) => ({
        botId: row.bot_id as BotId,
        name: row.name,
        addedAt: row.created_at,
      })) satisfies ReadonlyArray<BotGroupMember>;
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError)),
  );

  const subscribeGroups: BotGroupStoreService["subscribeGroups"] = () =>
    Stream.unwrap(
      Effect.gen(function* () {
        const subscription = yield* PubSub.subscribe(structurePubSub);
        return Stream.concat(
          Stream.fromEffect(listGroups()),
          Stream.fromSubscription(subscription).pipe(Stream.mapEffect(() => listGroups())),
        );
      }),
    );

  const listRooms: BotGroupStoreService["listRooms"] = Effect.fn("BotGroupStore.listRooms")(
    function* (input) {
      if (input.groupId !== undefined) yield* readGroup(input.groupId);
      const rows = yield* sql<RoomRow>`
        SELECT room_id, group_id, name, settings_json, created_at, updated_at
        FROM bot_group_rooms
        ${input.groupId === undefined ? sql`` : sql`WHERE group_id = ${input.groupId}`}
        ORDER BY created_at ASC, room_id ASC
      `.pipe(NodeSqliteClient.readOnly);
      const rooms = yield* Effect.forEach(rows, toRoom, { concurrency: 1 });
      return { rooms };
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError)),
  );

  const upsertRoom: BotGroupStoreService["upsertRoom"] = Effect.fn("BotGroupStore.upsertRoom")(
    function* (input) {
      return yield* locks.withLock(
        memberKey(input.groupId),
        Effect.gen(function* () {
          yield* readGroup(input.groupId);
          const existingRows = yield* sql<RoomRow>`
            SELECT room_id, group_id, name, settings_json, created_at, updated_at
            FROM bot_group_rooms WHERE room_id = ${input.id}
          `.pipe(NodeSqliteClient.readOnly);
          const existing = existingRows[0];
          if (existing !== undefined && existing.group_id !== input.groupId) {
            return yield* new BotError({ reason: "invalid_room" });
          }
          const existingSettings =
            existing === undefined ? {} : yield* decodeRoomSettingsJson(existing.settings_json);
          const settings = input.settings ?? existingSettings;
          const settingsJson = yield* encodeRoomSettingsJson(settings).pipe(
            Effect.mapError(() => new BotError({ reason: "invalid_room" })),
          );
          const now = yield* DateTime.now.pipe(Effect.map(iso));
          const name = input.name ?? existing?.name ?? "Room";
          yield* sql`
            INSERT INTO bot_group_rooms (
              room_id, group_id, name, settings_json, created_at, updated_at
            )
            VALUES (
              ${input.id}, ${input.groupId}, ${name}, ${settingsJson},
              ${existing?.created_at ?? now}, ${now}
            )
            ON CONFLICT (room_id) DO UPDATE SET
              name = excluded.name,
              settings_json = excluded.settings_json,
              updated_at = excluded.updated_at
          `.pipe(Effect.mapError(mapBotError));
          yield* sql`
            UPDATE bot_groups SET updated_at = ${now} WHERE group_id = ${input.groupId}
          `.pipe(Effect.mapError(mapBotError));
          yield* notifyStructureChanged;
          return { room: yield* requireRoom(input.id) } satisfies BotGroupRoomMutationResult;
        }).pipe(Effect.mapError(mapBotError)),
      );
    },
  );

  const deleteRoom: BotGroupStoreService["deleteRoom"] = Effect.fn("BotGroupStore.deleteRoom")(
    function* (input) {
      const room = yield* requireRoom(input.roomId);
      return yield* locks.withLock(
        memberKey(room.groupId),
        Effect.gen(function* () {
          const existing = yield* findRoom(input.roomId);
          if (existing === null) return yield* new BotError({ reason: "room_not_found" });
          const now = yield* DateTime.now.pipe(Effect.map(iso));
          const interrupted = yield* sql
            .withTransaction(
              Effect.gen(function* () {
                const cancelled = yield* sql<{
                  readonly bot_id: string;
                  readonly thread_id: string | null;
                  readonly source_message_id: string | null;
                }>`
                UPDATE bot_runs
                SET status = 'cancelled',
                    finished_at = ${now},
                    error = 'Bot group room was deleted.',
                    updated_at = ${now}
                WHERE room_id = ${input.roomId}
                  AND status IN ('queued', 'running', 'waiting', 'needs_you')
                RETURNING bot_id, thread_id, source_message_id
              `;
                const byKey = new Map<
                  string,
                  {
                    readonly botId: BotId;
                    readonly projectId: ProjectId;
                    readonly threadId: string;
                    readonly sourceMessageIds: Array<string>;
                  }
                >();
                for (const run of cancelled) {
                  if (run.thread_id === null) continue;
                  const botRows = yield* sql<{ readonly home_project_id: string }>`
                  SELECT home_project_id FROM bots WHERE bot_id = ${run.bot_id}
                `.pipe(NodeSqliteClient.readOnly);
                  const projectId = botRows[0]?.home_project_id;
                  if (projectId === undefined) continue;
                  const key = `${run.bot_id}\u0000${run.thread_id}`;
                  let entry = byKey.get(key);
                  if (entry === undefined) {
                    entry = {
                      botId: run.bot_id as BotId,
                      projectId: projectId as ProjectId,
                      threadId: run.thread_id,
                      sourceMessageIds: [],
                    };
                    byKey.set(key, entry);
                  }
                  if (run.source_message_id !== null) {
                    entry.sourceMessageIds.push(run.source_message_id);
                  }
                }
                const effects = [...byKey.values()];
                yield* sql`
                UPDATE scheduled_tasks
                SET enabled = 0, next_run_at = NULL, updated_at = ${now}
                WHERE room_id = ${input.roomId} AND (enabled = 1 OR next_run_at IS NOT NULL)
              `;
                yield* sql`
                UPDATE bot_threads SET room_id = NULL
                WHERE room_id = ${input.roomId}
              `;
                yield* sql`DELETE FROM bot_group_messages WHERE room_id = ${input.roomId}`;
                yield* sql`
                UPDATE bot_group_items SET room_id = NULL, updated_at = ${now}
                WHERE room_id = ${input.roomId}
              `;
                yield* sql`
                UPDATE bot_groups SET updated_at = ${now} WHERE group_id = ${room.groupId}
              `;
                yield* sql`DELETE FROM bot_group_rooms WHERE room_id = ${input.roomId}`;
                return effects;
              }),
            )
            .pipe(Effect.mapError(mapBotError));
          yield* notifyStructureChanged;
          return {
            roomId: input.roomId,
            effects: { removedMemberBotIds: [], interrupted },
          } satisfies { readonly roomId: BotGroupRoomId; readonly effects: BotGroupRemovalEffects };
        }).pipe(Effect.mapError(mapBotError)),
      );
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError)),
  );

  const findRoom: BotGroupStoreService["findRoom"] = Effect.fn("BotGroupStore.findRoom")(
    function* (roomId) {
      const rows = yield* sql<RoomRow>`
        SELECT room_id, group_id, name, settings_json, created_at, updated_at
        FROM bot_group_rooms WHERE room_id = ${roomId}
      `.pipe(NodeSqliteClient.readOnly);
      const row = rows[0];
      return row === undefined ? null : yield* toRoom(row);
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError)),
  );

  const subscribeRooms: BotGroupStoreService["subscribeRooms"] = (input) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const structure = yield* PubSub.subscribe(structurePubSub);
        const items = yield* PubSub.subscribe(itemsPubSub);
        return Stream.concat(
          Stream.fromEffect(listRooms(input)),
          Stream.merge(Stream.fromSubscription(structure), Stream.fromSubscription(items)).pipe(
            Stream.mapEffect(() => listRooms(input)),
          ),
        );
      }),
    );

  const findMessage: BotGroupStoreService["findMessage"] = Effect.fn("BotGroupStore.findMessage")(
    function* (messageId) {
      const rows = yield* sql<MessageRow>`
        SELECT message_id, group_id, room_id, sender_kind, sender_bot_id, text,
          mention_bot_ids_json, target_bot_ids_json, client_request_id, reply_to_message_id,
          root_message_id, chain_depth, source_thread_id, source_run_id, created_at,
          rowid AS seq
        FROM bot_group_messages WHERE message_id = ${messageId}
      `.pipe(NodeSqliteClient.readOnly);
      const row = rows[0];
      return row === undefined ? null : yield* toMessage(row);
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError)),
  );

  const findMessageByClientRequestId: BotGroupStoreService["findMessageByClientRequestId"] =
    Effect.fn("BotGroupStore.findMessageByClientRequestId")(
      function* (roomId, clientRequestId) {
        const rows = yield* sql<MessageRow>`
          SELECT message_id, group_id, room_id, sender_kind, sender_bot_id, text,
            mention_bot_ids_json, target_bot_ids_json, client_request_id, reply_to_message_id,
            root_message_id, chain_depth, source_thread_id, source_run_id, created_at,
            rowid AS seq
          FROM bot_group_messages
          WHERE room_id = ${roomId} AND client_request_id = ${clientRequestId}
        `.pipe(NodeSqliteClient.readOnly);
        const row = rows[0];
        return row === undefined ? null : yield* toMessage(row);
      },
      (effect) => effect.pipe(Effect.mapError(mapBotError)),
    );

  const insertMessage: BotGroupStoreService["insertMessage"] = Effect.fn(
    "BotGroupStore.insertMessage",
  )(function* (input) {
    return yield* locks.withLock(
      roomKey(input.roomId),
      Effect.gen(function* () {
        const room = yield* requireRoom(input.roomId);
        if (room.groupId !== input.groupId) {
          return yield* new BotError({ reason: "invalid_room" });
        }
        if (input.clientRequestId !== undefined) {
          const existing = yield* findMessageByClientRequestId(input.roomId, input.clientRequestId);
          if (existing !== null) return { message: existing, replayed: true };
        }
        const now = yield* DateTime.now.pipe(Effect.map(iso));
        const mentionJson = yield* encodeIdArray(input.mentionBotIds);
        const targetJson = yield* encodeIdArray(input.targetBotIds);
        yield* sql`
          INSERT INTO bot_group_messages (
            message_id, group_id, room_id, sender_kind, sender_bot_id, text,
            mention_bot_ids_json, target_bot_ids_json, client_request_id, reply_to_message_id,
            root_message_id, chain_depth, source_thread_id, source_run_id, created_at
          )
          VALUES (
            ${input.id}, ${input.groupId}, ${input.roomId}, ${input.senderKind},
            ${input.senderBotId ?? null}, ${input.text}, ${mentionJson}, ${targetJson},
            ${input.clientRequestId ?? null}, ${input.replyToMessageId ?? null},
            ${input.rootMessageId ?? null}, ${input.chainDepth},
            ${input.sourceThreadId ?? null}, ${input.sourceRunId ?? null}, ${now}
          )
        `.pipe(Effect.mapError(mapBotError));
        yield* notifyMessagesChanged;
        const stored = yield* findMessage(input.id);
        if (stored === null) return yield* storageError(new Error("Group message was not stored."));
        return { message: stored, replayed: false };
      }).pipe(Effect.mapError(mapBotError)),
    );
  });

  const ensureAutomationMessage: BotGroupStoreService["ensureAutomationMessage"] = Effect.fn(
    "BotGroupStore.ensureAutomationMessage",
  )(function* (input) {
    return yield* locks.withLock(
      roomKey(input.roomId),
      Effect.gen(function* () {
        const room = yield* requireRoom(input.roomId);
        if (room.groupId !== input.groupId) {
          return yield* new BotError({ reason: "invalid_room" });
        }
        const existing = yield* findMessage(input.id);
        if (existing !== null) return existing;
        const now = yield* DateTime.now.pipe(Effect.map(iso));
        yield* sql`
          INSERT INTO bot_group_messages (
            message_id, group_id, room_id, sender_kind, sender_bot_id, text,
            mention_bot_ids_json, target_bot_ids_json, client_request_id, reply_to_message_id,
            root_message_id, chain_depth, source_thread_id, source_run_id, created_at
          )
          VALUES (
            ${input.id}, ${input.groupId}, ${input.roomId}, 'bot', ${input.botId}, ${input.text},
            '[]', '[]', NULL, NULL, ${input.id}, 0, NULL, NULL, ${now}
          )
          ON CONFLICT (message_id) DO NOTHING
        `;
        const stored = yield* findMessage(input.id);
        if (stored === null) {
          return yield* storageError(new Error("Group automation message was not stored."));
        }
        yield* notifyMessagesChanged;
        return stored;
      }).pipe(Effect.mapError(mapBotError)),
    );
  });

  const listMessages: BotGroupStoreService["listMessages"] = Effect.fn(
    "BotGroupStore.listMessages",
  )(
    function* (input) {
      yield* requireRoom(input.roomId);
      const limit = input.limit ?? 100;
      const rows = yield* sql<MessageRow>`
      SELECT message_id, group_id, room_id, sender_kind, sender_bot_id, text,
        mention_bot_ids_json, target_bot_ids_json, client_request_id, reply_to_message_id,
        root_message_id, chain_depth, source_thread_id, source_run_id, created_at, seq
      FROM (
        SELECT message_id, group_id, room_id, sender_kind, sender_bot_id, text,
          mention_bot_ids_json, target_bot_ids_json, client_request_id, reply_to_message_id,
          root_message_id, chain_depth, source_thread_id, source_run_id, created_at,
          rowid AS seq
        FROM bot_group_messages
        WHERE room_id = ${input.roomId}
        ORDER BY created_at DESC, rowid DESC
        LIMIT ${limit}
      )
      ORDER BY created_at ASC, seq ASC
    `.pipe(NodeSqliteClient.readOnly);
      const messages = yield* Effect.forEach(rows, toMessage, { concurrency: 1 });
      return { messages } satisfies BotGroupMessageListResult;
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError)),
  );

  const subscribeMessages: BotGroupStoreService["subscribeMessages"] = (input) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const messages = yield* PubSub.subscribe(messagesPubSub);
        const structure = yield* PubSub.subscribe(structurePubSub);
        return Stream.concat(
          Stream.fromEffect(listMessages(input)),
          Stream.merge(Stream.fromSubscription(messages), Stream.fromSubscription(structure)).pipe(
            Stream.mapEffect(() => listMessages(input)),
          ),
        );
      }),
    );

  const countBotMessagesInChain: BotGroupStoreService["countBotMessagesInChain"] = Effect.fn(
    "BotGroupStore.countBotMessagesInChain",
  )(
    function* (rootMessageId) {
      const rows = yield* sql<{ readonly count: number }>`
      SELECT COUNT(*) AS count FROM bot_group_messages
      WHERE root_message_id = ${rootMessageId} AND sender_kind = 'bot'
    `.pipe(NodeSqliteClient.readOnly);
      return rows[0]?.count ?? 0;
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError)),
  );

  const chainSenderBotIds: BotGroupStoreService["chainSenderBotIds"] = Effect.fn(
    "BotGroupStore.chainSenderBotIds",
  )(
    function* (rootMessageId) {
      const rows = yield* sql<{ readonly sender_bot_id: string | null }>`
      SELECT sender_bot_id FROM bot_group_messages
      WHERE root_message_id = ${rootMessageId} AND sender_kind = 'bot'
        AND sender_bot_id IS NOT NULL
    `.pipe(NodeSqliteClient.readOnly);
      return rows.map((row) => row.sender_bot_id as BotId);
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError)),
  );

  const selectItemRows = (itemId: BotGroupItemId) =>
    sql<ItemRow>`
      SELECT item_id, group_id, room_id, title, body, status, waiting_reason,
        suggested_replies_json, assignee_kind, assignee_bot_id, source_thread_id,
        created_at, updated_at, closed_at
      FROM bot_group_items WHERE item_id = ${itemId}
    `.pipe(NodeSqliteClient.readOnly);

  const selectHandoffRows = (input: BotGroupItemListInput) =>
    sql<HandoffRow>`
      SELECT h.handoff_id, h.item_id, h.group_id, h.from_kind, h.from_bot_id, h.to_kind,
        h.to_bot_id, h.note, h.created_at
      FROM bot_group_item_handoffs h
      ${
        input.roomId === undefined
          ? sql``
          : sql`
        JOIN bot_group_items i ON i.item_id = h.item_id
      `
      }
      WHERE 1 = 1
      ${input.groupId === undefined ? sql`` : sql`AND h.group_id = ${input.groupId}`}
      ${input.roomId === undefined ? sql`` : sql`AND i.room_id = ${input.roomId}`}
      ORDER BY h.created_at ASC, h.handoff_id ASC
    `.pipe(NodeSqliteClient.readOnly);

  const listItems: BotGroupStoreService["listItems"] = Effect.fn("BotGroupStore.listItems")(
    function* (input) {
      if (input.groupId !== undefined) yield* readGroup(input.groupId);
      if (input.roomId !== undefined) yield* requireRoom(input.roomId);
      const rows = yield* sql<ItemRow>`
        SELECT item_id, group_id, room_id, title, body, status, waiting_reason,
          suggested_replies_json, assignee_kind, assignee_bot_id, source_thread_id,
          created_at, updated_at, closed_at
        FROM bot_group_items
        WHERE 1 = 1
        ${input.groupId === undefined ? sql`` : sql`AND group_id = ${input.groupId}`}
        ${input.roomId === undefined ? sql`` : sql`AND room_id = ${input.roomId}`}
        ORDER BY updated_at DESC, item_id ASC
      `.pipe(NodeSqliteClient.readOnly);
      const items = yield* Effect.forEach(rows, toItem, { concurrency: 1 });
      const handoffs = (yield* selectHandoffRows(input)).map(toHandoff);
      return { items, handoffs } satisfies BotGroupItemListResult;
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError)),
  );

  const findItem: BotGroupStoreService["findItem"] = Effect.fn("BotGroupStore.findItem")(
    function* (itemId) {
      const rows = yield* selectItemRows(itemId);
      const row = rows[0];
      return row === undefined ? null : yield* toItem(row);
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError)),
  );

  const upsertItem: BotGroupStoreService["upsertItem"] = Effect.fn("BotGroupStore.upsertItem")(
    function* (input) {
      if (botItemValidationMessage(input) !== null) {
        return yield* new BotError({ reason: "invalid_group_item" });
      }
      return yield* locks.withLock(
        memberKey(input.groupId),
        Effect.gen(function* () {
          yield* readGroup(input.groupId);
          if (input.roomId !== undefined) {
            const room = yield* requireRoom(input.roomId);
            if (room.groupId !== input.groupId) {
              return yield* new BotError({ reason: "invalid_room" });
            }
          }
          const existingRows = yield* selectItemRows(input.id);
          const existing = existingRows[0] === undefined ? null : yield* toItem(existingRows[0]);
          if (existing !== null && existing.groupId !== input.groupId) {
            return yield* new BotError({ reason: "item_conflict" });
          }
          const assignee = input.assignee ?? existing?.assignee ?? ({ kind: "user" } as const);
          if (assignee.kind === "bot") {
            yield* requireGroupMember(input.groupId, assignee.botId);
          }
          const now = yield* DateTime.now.pipe(Effect.map(iso));
          const terminal = input.status === "done" || input.status === "closed";
          const closedAt = terminal ? (existing?.closedAt ?? now) : null;
          const body = input.body ?? existing?.body ?? "";
          const roomId = input.roomId ?? existing?.roomId;
          const sourceThreadId = input.sourceThreadId ?? existing?.sourceThreadId;
          const waiting = input.status === "waiting" || input.status === "needs_you";
          const item: BotGroupItem = {
            id: input.id,
            groupId: input.groupId,
            ...(roomId === undefined ? {} : { roomId }),
            title: input.title,
            body,
            status: input.status as BotItemStatus,
            ...(input.waitingReason === undefined ? {} : { waitingReason: input.waitingReason }),
            suggestedReplies:
              input.suggestedReplies ?? (waiting ? (existing?.suggestedReplies ?? []) : []),
            assignee,
            ...(sourceThreadId === undefined ? {} : { sourceThreadId }),
            createdAt: existing?.createdAt ?? now,
            updatedAt: now,
            ...(closedAt === null ? {} : { closedAt }),
          };
          const suggestedJson = yield* encodeIdArray(item.suggestedReplies);
          yield* sql`
            INSERT INTO bot_group_items (
              item_id, group_id, room_id, title, body, status, waiting_reason,
              suggested_replies_json, assignee_kind, assignee_bot_id, source_thread_id,
              created_at, updated_at, closed_at
            )
            VALUES (
              ${item.id}, ${item.groupId}, ${item.roomId ?? null}, ${item.title}, ${item.body},
              ${item.status}, ${item.waitingReason ?? null}, ${suggestedJson},
              ${item.assignee.kind}, ${item.assignee.kind === "bot" ? item.assignee.botId : null},
              ${item.sourceThreadId ?? null}, ${item.createdAt}, ${item.updatedAt},
              ${item.closedAt ?? null}
            )
            ON CONFLICT (item_id) DO UPDATE SET
              room_id = excluded.room_id,
              title = excluded.title,
              body = excluded.body,
              status = excluded.status,
              waiting_reason = excluded.waiting_reason,
              suggested_replies_json = excluded.suggested_replies_json,
              assignee_kind = excluded.assignee_kind,
              assignee_bot_id = excluded.assignee_bot_id,
              source_thread_id = excluded.source_thread_id,
              runtime_request_id = CASE
                WHEN excluded.status IN ('waiting', 'needs_you')
                  AND excluded.source_thread_id IS NOT NULL
                  AND bot_group_items.source_thread_id = excluded.source_thread_id
                  THEN bot_group_items.runtime_request_id
                ELSE NULL
              END,
              runtime_request_thread_id = CASE
                WHEN excluded.status IN ('waiting', 'needs_you')
                  AND excluded.source_thread_id IS NOT NULL
                  AND bot_group_items.source_thread_id = excluded.source_thread_id
                  THEN bot_group_items.runtime_request_thread_id
                ELSE NULL
              END,
              updated_at = excluded.updated_at,
              closed_at = excluded.closed_at
            WHERE bot_group_items.group_id = excluded.group_id
          `.pipe(Effect.mapError(mapBotError));
          yield* notifyItemsChanged;
          return { item } satisfies BotGroupItemUpsertResult;
        }).pipe(Effect.mapError(mapBotError)),
      );
    },
  );

  const deleteItem: BotGroupStoreService["deleteItem"] = Effect.fn("BotGroupStore.deleteItem")(
    function* (input) {
      const initialRows = yield* selectItemRows(input.itemId);
      const initial = initialRows[0];
      if (initial === undefined) {
        return yield* new BotError({ reason: "group_item_not_found" });
      }
      const groupId = initial.group_id as BotGroupId;
      return yield* locks.withLock(
        memberKey(groupId),
        Effect.gen(function* () {
          yield* sql
            .withTransaction(
              Effect.gen(function* () {
                yield* sql`DELETE FROM bot_group_item_handoffs WHERE item_id = ${input.itemId}`;
                yield* sql`DELETE FROM bot_group_items WHERE item_id = ${input.itemId}`;
              }),
            )
            .pipe(Effect.mapError(mapBotError));
          yield* notifyItemsChanged;
          return { itemId: input.itemId } satisfies BotGroupItemDeleteResult;
        }).pipe(Effect.mapError(mapBotError)),
      );
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError)),
  );

  const handoffItem: BotGroupStoreService["handoffItem"] = Effect.fn("BotGroupStore.handoffItem")(
    function* (input) {
      const initialRows = yield* selectItemRows(input.itemId);
      const initial = initialRows[0];
      if (initial === undefined) {
        return yield* new BotError({ reason: "group_item_not_found" });
      }
      const groupId = initial.group_id as BotGroupId;
      return yield* locks.withLock(
        memberKey(groupId),
        Effect.gen(function* () {
          const rows = yield* selectItemRows(input.itemId);
          const row = rows[0];
          if (row === undefined) {
            return yield* new BotError({ reason: "group_item_not_found" });
          }
          const current = yield* toItem(row);
          if (input.to.kind === "bot") {
            yield* requireGroupMember(current.groupId, input.to.botId);
          }
          const stableKey =
            input.clientRequestId === undefined
              ? null
              : yield* hashText(`bot-group-handoff:${input.itemId}:${input.clientRequestId}`);
          const handoffId = BotGroupItemHandoffId.make(
            stableKey === null
              ? `bot-group-handoff-${yield* random.uuidV4()}`
              : `bot-group-handoff-${stableKey.slice(0, 32)}`,
          );
          const trimmedNote = input.note?.trim();
          const note =
            trimmedNote === undefined || trimmedNote.length === 0 ? undefined : trimmedNote;
          const existingHandoffRows = yield* sql<HandoffRow>`
          SELECT handoff_id, item_id, group_id, from_kind, from_bot_id, to_kind, to_bot_id,
            note, created_at
          FROM bot_group_item_handoffs WHERE handoff_id = ${handoffId}
        `.pipe(NodeSqliteClient.readOnly);
          if (existingHandoffRows[0] !== undefined) {
            const existingHandoff = toHandoff(existingHandoffRows[0]);
            if (
              existingHandoff.itemId !== input.itemId ||
              !botGroupItemAssigneeEquals(existingHandoff.to, input.to) ||
              existingHandoff.note !== note
            ) {
              return yield* new BotError({ reason: "invalid_group_handoff" });
            }
            return { item: current, handoff: existingHandoff } satisfies BotGroupItemHandoffResult;
          }
          const terminal = current.status === "done" || current.status === "closed";
          if (terminal || botGroupItemAssigneeEquals(current.assignee, input.to)) {
            return yield* new BotError({ reason: "invalid_group_handoff" });
          }
          const now = yield* DateTime.now.pipe(Effect.map(iso));
          let status = current.status;
          let waitingReason = current.waitingReason;
          let suggestedReplies = current.suggestedReplies;
          if (input.to.kind === "user") {
            status = "needs_you";
            waitingReason = current.waitingReason ?? note ?? "Waiting for the user.";
          }
          if (
            input.to.kind === "bot" &&
            (current.status === "needs_you" || current.status === "waiting")
          ) {
            status = "in_progress";
            waitingReason = undefined;
            suggestedReplies = [];
          }
          const { waitingReason: _previousWaitingReason, ...currentBase } = current;
          const item: BotGroupItem = {
            ...currentBase,
            status,
            ...(waitingReason === undefined ? {} : { waitingReason }),
            suggestedReplies,
            assignee: input.to,
            updatedAt: now,
          };
          const handoff: BotGroupItemHandoff = {
            id: handoffId,
            itemId: current.id,
            groupId: current.groupId,
            from: current.assignee,
            to: input.to,
            ...(note === undefined ? {} : { note }),
            createdAt: now,
          };
          const suggestedJson = yield* encodeIdArray(item.suggestedReplies);
          yield* sql
            .withTransaction(
              Effect.gen(function* () {
                yield* sql`
              UPDATE bot_group_items SET
                status = ${item.status},
                waiting_reason = ${item.waitingReason ?? null},
                suggested_replies_json = ${suggestedJson},
                assignee_kind = ${item.assignee.kind},
                assignee_bot_id = ${item.assignee.kind === "bot" ? item.assignee.botId : null},
                runtime_request_id = NULL,
                runtime_request_thread_id = NULL,
                updated_at = ${now},
                closed_at = ${item.closedAt ?? null}
              WHERE item_id = ${item.id}
            `;
                yield* sql`
              INSERT INTO bot_group_item_handoffs (
                handoff_id, item_id, group_id, from_kind, from_bot_id, to_kind, to_bot_id, note,
                created_at
              )
              VALUES (
                ${handoff.id}, ${handoff.itemId}, ${handoff.groupId}, ${handoff.from.kind},
                ${handoff.from.kind === "bot" ? handoff.from.botId : null}, ${handoff.to.kind},
                ${handoff.to.kind === "bot" ? handoff.to.botId : null}, ${handoff.note ?? null},
                ${handoff.createdAt}
              )
            `;
              }),
            )
            .pipe(Effect.mapError(mapBotError));
          yield* notifyItemsChanged;
          return { item, handoff } satisfies BotGroupItemHandoffResult;
        }).pipe(Effect.mapError(mapBotError)),
      );
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError)),
  );

  const findItemHandoff: BotGroupStoreService["findItemHandoff"] = Effect.fn(
    "BotGroupStore.findItemHandoff",
  )(
    function* (input) {
      const stableKey = yield* hashText(
        `bot-group-handoff:${input.itemId}:${input.clientRequestId}`,
      );
      const handoffId = BotGroupItemHandoffId.make(`bot-group-handoff-${stableKey.slice(0, 32)}`);
      const rows = yield* sql<HandoffRow>`
        SELECT handoff_id, item_id, group_id, from_kind, from_bot_id, to_kind, to_bot_id,
          note, created_at
        FROM bot_group_item_handoffs WHERE handoff_id = ${handoffId}
      `.pipe(NodeSqliteClient.readOnly);
      const row = rows[0];
      return row === undefined ? null : toHandoff(row);
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError)),
  );

  const selectItemReplyRow = (input: {
    readonly itemId: BotGroupItemId;
    readonly clientRequestId: string;
  }) =>
    sql<{ readonly result_json: string }>`
      SELECT result_json FROM bot_group_item_replies
      WHERE item_id = ${input.itemId} AND client_request_id = ${input.clientRequestId}
    `.pipe(NodeSqliteClient.readOnly);

  const findItemReply: BotGroupStoreService["findItemReply"] = Effect.fn(
    "BotGroupStore.findItemReply",
  )(
    function* (input) {
      const rows = yield* selectItemReplyRow(input);
      const row = rows[0];
      return row === undefined ? null : yield* decodeGroupItemReplyResultJson(row.result_json);
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError)),
  );

  const findItemRequest: BotGroupStoreService["findItemRequest"] = Effect.fn(
    "BotGroupStore.findItemRequest",
  )(
    function* (itemId) {
      const rows = yield* sql<{
        readonly runtime_request_id: string | null;
        readonly runtime_request_thread_id: string | null;
      }>`
        SELECT runtime_request_id, runtime_request_thread_id
        FROM bot_group_items WHERE item_id = ${itemId}
      `.pipe(NodeSqliteClient.readOnly);
      const row = rows[0];
      if (
        row === undefined ||
        row.runtime_request_id === null ||
        row.runtime_request_thread_id === null
      ) {
        return null;
      }
      return {
        threadId: row.runtime_request_thread_id as ThreadId,
        requestId: row.runtime_request_id as RuntimeRequestId,
      };
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError)),
  );

  const listItemRequestAssociations: BotGroupStoreService["listItemRequestAssociations"] =
    Effect.fn("BotGroupStore.listItemRequestAssociations")(
      function* () {
        const rows = yield* sql<ItemRow>`
          SELECT item_id, group_id, room_id, title, body, status, waiting_reason,
            suggested_replies_json, assignee_kind, assignee_bot_id, source_thread_id,
            created_at, updated_at, closed_at, runtime_request_id, runtime_request_thread_id
          FROM bot_group_items
          WHERE runtime_request_id IS NOT NULL
            AND runtime_request_thread_id IS NOT NULL
            AND status IN ('waiting', 'needs_you')
          ORDER BY updated_at ASC, item_id ASC
        `.pipe(NodeSqliteClient.readOnly);
        const entries: Array<{
          readonly item: BotGroupItem;
          readonly threadId: ThreadId;
          readonly requestId: RuntimeRequestId;
        }> = [];
        for (const row of rows) {
          const item = yield* toItem(row);
          entries.push({
            item,
            threadId: row.runtime_request_thread_id as ThreadId,
            requestId: row.runtime_request_id as RuntimeRequestId,
          });
        }
        return entries;
      },
      (effect) => effect.pipe(Effect.mapError(mapBotError)),
    );

  const listRuntimeRequestClaims: BotGroupStoreService["listRuntimeRequestClaims"] = Effect.fn(
    "BotGroupStore.listRuntimeRequestClaims",
  )(
    function* () {
      const rows = yield* sql<{
        readonly thread_id: string;
        readonly request_id: string;
        readonly owner_kind: "bot" | "group";
        readonly owner_id: string;
      }>`
        SELECT thread_id, request_id, owner_kind, owner_id
        FROM bot_runtime_request_claims
        ORDER BY owner_kind ASC, owner_id ASC
      `.pipe(NodeSqliteClient.readOnly);
      return rows.map((row) => ({
        threadId: row.thread_id as ThreadId,
        requestId: row.request_id as RuntimeRequestId,
        ownerKind: row.owner_kind,
        ownerId: row.owner_id,
      }));
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError)),
  );

  const setItemRequestAssociation: BotGroupStoreService["setItemRequestAssociation"] = Effect.fn(
    "BotGroupStore.setItemRequestAssociation",
  )(
    function* (input) {
      const now = yield* DateTime.now.pipe(Effect.map(iso));
      if (input.association === null) {
        yield* sql`
          UPDATE bot_group_items SET
            runtime_request_id = NULL,
            runtime_request_thread_id = NULL,
            updated_at = ${now}
          WHERE item_id = ${input.itemId}
        `;
      } else {
        yield* sql`
          UPDATE bot_group_items SET
            runtime_request_id = ${input.association.requestId},
            runtime_request_thread_id = ${input.association.threadId},
            updated_at = ${now}
          WHERE item_id = ${input.itemId}
            AND status IN ('waiting', 'needs_you')
            AND source_thread_id = ${input.association.threadId}
        `;
      }
      yield* notifyItemsChanged;
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError)),
  );

  const reconcileItemRuntimeRequest: BotGroupStoreService["reconcileItemRuntimeRequest"] =
    Effect.fn("BotGroupStore.reconcileItemRuntimeRequest")(
      function* (input) {
        const now = yield* DateTime.now.pipe(Effect.map(iso));
        const rows = yield* sql<{ readonly item_id: string }>`
          UPDATE bot_group_items SET
            status = ${input.status},
            waiting_reason = NULL,
            suggested_replies_json = '[]',
            runtime_request_id = NULL,
            runtime_request_thread_id = NULL,
            updated_at = ${now}
          WHERE item_id = ${input.itemId}
            AND runtime_request_id = ${input.requestId}
            AND status IN ('waiting', 'needs_you')
          RETURNING item_id
        `;
        if (rows.length === 0) return null;
        yield* notifyItemsChanged;
        const updatedRows = yield* selectItemRows(input.itemId);
        const updated = updatedRows[0];
        return updated === undefined ? null : yield* toItem(updated);
      },
      (effect) => effect.pipe(Effect.mapError(mapBotError)),
    );

  const completeItemReply: BotGroupStoreService["completeItemReply"] = Effect.fn(
    "BotGroupStore.completeItemReply",
  )(
    function* (input) {
      const initialRows = yield* selectItemRows(input.itemId);
      const initial = initialRows[0];
      if (initial === undefined) {
        return yield* new BotError({ reason: "group_item_not_found" });
      }
      const groupId = initial.group_id as BotGroupId;
      return yield* locks.withLock(
        memberKey(groupId),
        Effect.gen(function* () {
          yield* readGroup(groupId);
          if (input.clientRequestId !== undefined) {
            const existingRows = yield* selectItemReplyRow({
              itemId: input.itemId,
              clientRequestId: input.clientRequestId,
            });
            if (existingRows[0] !== undefined) {
              return yield* decodeGroupItemReplyResultJson(existingRows[0].result_json);
            }
          }
          const rows = yield* selectItemRows(input.itemId);
          const row = rows[0];
          if (row === undefined) return yield* new BotError({ reason: "group_item_not_found" });
          const current = yield* toItem(row);
          if (current.groupId !== groupId) return yield* new BotError({ reason: "item_conflict" });
          if (current.status !== "waiting" && current.status !== "needs_you") {
            return yield* new BotError({ reason: "invalid_group_item" });
          }
          const now = yield* DateTime.now.pipe(Effect.map(iso));
          const replyId =
            input.clientRequestId === undefined
              ? `bot-group-item-reply-${yield* random.uuidV4()}`
              : `bot-group-item-reply-${(yield* hashText(
                  `bot-group-item-reply:${input.itemId}:${input.clientRequestId}`,
                )).slice(0, 32)}`;
          const nextAssignee = input.payload.assignee ?? current.assignee;
          const changedAssignee = !botGroupItemAssigneeEquals(current.assignee, nextAssignee);
          if (nextAssignee.kind === "bot") {
            yield* requireGroupMember(groupId, nextAssignee.botId);
          }
          const handoffId = changedAssignee
            ? BotGroupItemHandoffId.make(
                `bot-group-handoff-${(yield* hashText(
                  `bot-group-item-reply-handoff:${input.itemId}:${input.clientRequestId ?? replyId}`,
                )).slice(0, 32)}`,
              )
            : null;
          const { waitingReason: _waitingReason, ...currentBase } = current;
          const item: BotGroupItem = {
            ...currentBase,
            status: "in_progress",
            suggestedReplies: [],
            assignee: nextAssignee,
            updatedAt: now,
          };
          const handoff: BotGroupItemHandoff | undefined =
            handoffId === null
              ? undefined
              : {
                  id: handoffId,
                  itemId: current.id,
                  groupId: current.groupId,
                  from: current.assignee,
                  to: nextAssignee,
                  note: input.text.slice(0, BOT_HANDOFF_NOTE_MAX_CHARS),
                  createdAt: now,
                };
          const result: BotGroupItemReplyResult = {
            item,
            ...(handoff === undefined ? {} : { handoff }),
            ...(input.payload.message === undefined ? {} : { message: input.payload.message }),
            ...(input.payload.resolvedRuntimeRequestId === undefined
              ? {}
              : { resolvedRuntimeRequestId: input.payload.resolvedRuntimeRequestId }),
          };
          const resultJson = yield* encodeGroupItemReplyResultJson(result);
          const suggestedJson = yield* encodeIdArray(item.suggestedReplies);
          yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* sql`
                UPDATE bot_group_items SET
                  status = 'in_progress',
                  waiting_reason = NULL,
                  suggested_replies_json = ${suggestedJson},
                  assignee_kind = ${item.assignee.kind},
                  assignee_bot_id = ${item.assignee.kind === "bot" ? item.assignee.botId : null},
                  runtime_request_id = NULL,
                  runtime_request_thread_id = NULL,
                  updated_at = ${now}
                WHERE item_id = ${item.id}
              `;
              if (handoff !== undefined) {
                yield* sql`
                  INSERT INTO bot_group_item_handoffs (
                    handoff_id, item_id, group_id, from_kind, from_bot_id, to_kind, to_bot_id,
                    note, created_at
                  )
                  VALUES (
                    ${handoff.id}, ${handoff.itemId}, ${handoff.groupId}, ${handoff.from.kind},
                    ${handoff.from.kind === "bot" ? handoff.from.botId : null},
                    ${handoff.to.kind}, ${handoff.to.kind === "bot" ? handoff.to.botId : null},
                    ${handoff.note ?? null}, ${handoff.createdAt}
                  )
                `;
              }
              yield* sql`
                INSERT INTO bot_group_item_replies (
                  reply_id, item_id, group_id, client_request_id, text, result_json, created_at
                )
                VALUES (
                  ${replyId}, ${input.itemId}, ${groupId}, ${input.clientRequestId ?? null},
                  ${input.text}, ${resultJson}, ${now}
                )
              `;
            }),
          );
          yield* notifyItemsChanged;
          return result;
        }),
      );
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError)),
  );

  const subscribeItems: BotGroupStoreService["subscribeItems"] = (input) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const items = yield* PubSub.subscribe(itemsPubSub);
        const structure = yield* PubSub.subscribe(structurePubSub);
        return Stream.concat(
          Stream.fromEffect(listItems(input)),
          Stream.merge(Stream.fromSubscription(items), Stream.fromSubscription(structure)).pipe(
            Stream.mapEffect(() => listItems(input)),
          ),
        );
      }),
    );

  return BotGroupStore.of({
    listGroups,
    findGroup,
    getGroupMembers,
    upsertGroup,
    deleteGroup,
    addMember,
    removeMember,
    subscribeGroups,
    findRoom,
    listRooms,
    upsertRoom,
    deleteRoom,
    subscribeRooms,
    findMessage,
    findMessageByClientRequestId,
    insertMessage,
    ensureAutomationMessage,
    listMessages,
    subscribeMessages,
    countBotMessagesInChain,
    chainSenderBotIds,
    isMember,
    listItems,
    findItem,
    upsertItem,
    deleteItem,
    handoffItem,
    findItemHandoff,
    findItemReply,
    findItemRequest,
    listItemRequestAssociations,
    listRuntimeRequestClaims,
    setItemRequestAssociation,
    reconcileItemRuntimeRequest,
    completeItemReply,
    subscribeItems,
  });
});

export const layer = Layer.effect(BotGroupStore, make);
