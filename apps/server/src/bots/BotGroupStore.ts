import {
  BOT_GROUP_MAX_MEMBERS,
  BOT_HANDOFF_NOTE_MAX_CHARS,
  BotAvatar,
  BotError,
  BotGroupId,
  BotGroupItemHandoffId,
  BotGroupItemId,
  BotGroupMessageId,
  BotGroupRoomId,
  BotGroupItemReplyResult,
  BotGroupRoomSettings,
  BotGroupSettings,
  BotSlug,
  botGroupItemAssigneeEquals,
  botItemValidationMessage,
  isBotError,
  type BotGroup,
  type BotGroupDelivery,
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
  type BotGroupMessageSourceKind,
  type BotGroupRoom,
  type BotGroupRoomDeleteInput,
  type BotGroupRoomListInput,
  type BotGroupRoomMutationResult,
  type BotGroupRoomSettingsInput,
  type BotGroupRoomUpsertInput,
  type BotGroupUpsertServiceInput,
  type BotId,
  type BotItemRequestKind,
  type BotItemRequestState,
  type BotItemStatus,
  type BotRunId,
  type BotRunStatus,
  type MessageId,
  OrchestrationV2UserInputQuestion,
  type ProjectId,
  ProviderApprovalOption,
  type RuntimeRequestId,
  type ScheduledTaskId,
  type ThreadId,
} from "@t3tools/contracts";
import type { BotItemRuntimeRequestMetadataInput } from "./BotStore.ts";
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
  readonly request_kind?: string | null;
  readonly request_state?: string | null;
  readonly request_prompt?: string | null;
  readonly approval_options_json?: string | null;
  readonly approval_supports_feedback?: number | null;
  readonly user_input_questions_json?: string | null;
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

export const BOT_RUN_REPLY_CLIENT_REQUEST_PREFIX = "bot-run-reply:";

interface RunProjectionRow {
  readonly run_id: string;
  readonly bot_id: string;
  readonly source_kind: string;
  readonly source_task_id: string | null;
  readonly group_message_id: string | null;
  readonly thread_id: string | null;
  readonly status: string;
  readonly error: string | null;
}

export interface BotGroupReplyBackfillCandidate {
  readonly id: BotRunId;
  readonly botId: BotId;
  readonly groupId: BotGroupId;
  readonly roomId: BotGroupRoomId;
  readonly groupMessageId?: BotGroupMessageId;
  readonly sourceKind: string;
  readonly sourceTaskId?: ScheduledTaskId;
  readonly sourceMessageId?: MessageId;
  readonly threadId: ThreadId;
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
  readonly listRunsMissingReplyBackfill: (
    roomId?: BotGroupRoomId,
  ) => Effect.Effect<ReadonlyArray<BotGroupReplyBackfillCandidate>, BotError>;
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
  /** Waiting items of one group raised from one source thread; more than one makes inference ambiguous. */
  readonly countWaitingItemsForSourceThread: (input: {
    readonly groupId: BotGroupItem["groupId"];
    readonly threadId: ThreadId;
  }) => Effect.Effect<number, BotError>;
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
      readonly metadata?: BotItemRuntimeRequestMetadataInput;
    } | null;
  }) => Effect.Effect<void, BotError>;
  readonly markItemRuntimeRequestStale: (input: {
    readonly itemId: BotGroupItemId;
    readonly requestId: RuntimeRequestId;
    readonly requestState: "stale" | "cancelled";
  }) => Effect.Effect<BotGroupItem | null, BotError>;
  readonly reconcileItemRuntimeRequest: (input: {
    readonly itemId: BotGroupItemId;
    readonly requestId: RuntimeRequestId;
    readonly status: "in_progress" | "open";
  }) => Effect.Effect<BotGroupItem | null, BotError>;
  readonly completeItemReply: (input: {
    readonly itemId: BotGroupItemId;
    readonly clientRequestId?: string;
    readonly text: string;
    readonly allowOpen?: boolean;
    readonly allowInProgress?: boolean;
    readonly payload: {
      readonly assignee?: BotGroupItemAssignee;
      readonly message?: BotGroupMessageSendResult;
      readonly resolvedRuntimeRequestId?: RuntimeRequestId;
    };
  }) => Effect.Effect<BotGroupItemReplyResult, BotError>;
  readonly subscribeItems: (
    input: BotGroupItemListInput,
  ) => Stream.Stream<BotGroupItemListResult, BotError>;
  readonly notifyItemsChanged: Effect.Effect<void>;
}

export class BotGroupStore extends Context.Service<BotGroupStore, BotGroupStoreService>()(
  "t3/bots/BotGroupStore",
) {}

const isBotGroupError = isBotError;

const storageError = (cause: unknown) => new BotError({ reason: "storage", cause });
const mapBotError = (cause: unknown) => (isBotGroupError(cause) ? cause : storageError(cause));

const GROUP_META_SETTINGS_KEY = "__t3GroupMeta";
const BOT_IDENTITY_SETTINGS_KEY = "__t3BotIdentity";

const decodeJsonRecord = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);
const decodeJsonRecordOption = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);
const encodeJsonRecord = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);
const decodeGroupSettings = Schema.decodeUnknownEffect(BotGroupSettings);
const encodeGroupSettings = Schema.encodeEffect(BotGroupSettings);
const decodeBotAvatarOption = Schema.decodeUnknownOption(BotAvatar);
const decodeBotGroupRoomIdOption = Schema.decodeUnknownOption(BotGroupRoomId);
const decodeBotSlugOption = Schema.decodeUnknownOption(BotSlug);

const decodeGroupSettingsAndMeta = Effect.fnUntraced(function* (settingsJson: string) {
  const raw = yield* decodeJsonRecord(settingsJson);
  const publicRaw: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key === GROUP_META_SETTINGS_KEY) continue;
    publicRaw[key] = value;
  }
  const settings = yield* decodeGroupSettings(publicRaw);
  const metaRaw = raw[GROUP_META_SETTINGS_KEY];
  if (metaRaw === null || typeof metaRaw !== "object" || Array.isArray(metaRaw)) {
    return { settings } as {
      readonly settings: BotGroupSettings;
      readonly avatar?: BotAvatar;
      readonly mainRoomId?: BotGroupRoomId;
    };
  }
  const meta = metaRaw as Record<string, unknown>;
  const decodedAvatar = decodeBotAvatarOption(meta.avatar);
  const decodedMainRoomId = decodeBotGroupRoomIdOption(meta.mainRoomId);
  return {
    settings,
    ...(decodedAvatar._tag === "Some" ? { avatar: decodedAvatar.value } : {}),
    ...(decodedMainRoomId._tag === "Some" ? { mainRoomId: decodedMainRoomId.value } : {}),
  } as {
    readonly settings: BotGroupSettings;
    readonly avatar?: BotAvatar;
    readonly mainRoomId?: BotGroupRoomId;
  };
});

const encodeGroupSettingsAndMeta = Effect.fnUntraced(function* (
  settings: BotGroupSettings,
  meta: {
    readonly avatar?: BotAvatar;
    readonly mainRoomId?: BotGroupRoomId;
  },
) {
  const encodedSettings = (yield* encodeGroupSettings(settings)) as Record<string, unknown>;
  const record: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(encodedSettings)) {
    if (key === GROUP_META_SETTINGS_KEY) continue;
    record[key] = value;
  }
  const metaPayload: Record<string, string> = {};
  if (meta.avatar !== undefined) metaPayload.avatar = meta.avatar;
  if (meta.mainRoomId !== undefined) metaPayload.mainRoomId = meta.mainRoomId;
  if (Object.keys(metaPayload).length > 0) {
    record[GROUP_META_SETTINGS_KEY] = metaPayload;
  }
  return yield* encodeJsonRecord(record);
});

const extractMemberIdentityFromBotSettingsJson = (
  settingsJson: string | null,
): {
  readonly slug?: BotSlug;
  readonly avatar?: BotAvatar;
} => {
  if (settingsJson === null) return {};
  const decoded = decodeJsonRecordOption(settingsJson);
  if (decoded._tag !== "Some") return {};
  const identityRaw = decoded.value[BOT_IDENTITY_SETTINGS_KEY];
  if (identityRaw === null || typeof identityRaw !== "object" || Array.isArray(identityRaw)) {
    return {};
  }
  const identity = identityRaw as Record<string, unknown>;
  const decodedSlug = decodeBotSlugOption(identity.slug);
  const decodedAvatar = decodeBotAvatarOption(identity.avatar);
  return {
    ...(decodedSlug._tag === "Some" ? { slug: decodedSlug.value } : {}),
    ...(decodedAvatar._tag === "Some" ? { avatar: decodedAvatar.value } : {}),
  };
};
const decodeRoomSettingsJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(BotGroupRoomSettings),
);
const encodeRoomSettingsJson = Schema.encodeEffect(Schema.fromJsonString(BotGroupRoomSettings));
const decodeIdArray = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Array(Schema.String)),
);
const encodeIdArray = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)));
const decodeApprovalOptionsJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Array(ProviderApprovalOption)),
);
const encodeApprovalOptionsJson = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Array(ProviderApprovalOption)),
);
const decodeUserInputQuestionsJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Array(OrchestrationV2UserInputQuestion)),
);
const encodeUserInputQuestionsJson = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Array(OrchestrationV2UserInputQuestion)),
);
const encodeGroupItemReplyResultJson = Schema.encodeEffect(
  Schema.fromJsonString(BotGroupItemReplyResult),
);
const decodeGroupItemReplyResultJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(BotGroupItemReplyResult),
);

const iso = (value: DateTime.DateTime) => DateTime.formatIso(DateTime.toUtc(value));

const memberKey = (groupId: BotGroupId) => `group:${groupId}`;
const roomKey = (roomId: BotGroupRoomId) => `room:${roomId}`;

const toDelivery = (run: RunProjectionRow): BotGroupDelivery => ({
  botId: run.bot_id as BotId,
  ...(run.thread_id === null ? {} : { threadId: run.thread_id as ThreadId }),
  botRunId: run.run_id as BotRunId,
  status: run.status as BotRunStatus,
  ...(run.error === null ? {} : { error: run.error }),
});

const toMessage = Effect.fnUntraced(function* (
  row: MessageRow,
  context?: {
    readonly runsByGroupMessageId: ReadonlyMap<string, ReadonlyArray<RunProjectionRow>>;
    readonly runsById: ReadonlyMap<string, RunProjectionRow>;
  },
) {
  const mentionBotIds = (yield* decodeIdArray(row.mention_bot_ids_json)) as ReadonlyArray<BotId>;
  const targetBotIds = (yield* decodeIdArray(row.target_bot_ids_json)) as ReadonlyArray<BotId>;

  let sourceKind: BotGroupMessageSourceKind | undefined;
  let sourceBotRunId: BotRunId | undefined;
  let sourceTaskId: ScheduledTaskId | undefined;
  let sourceThreadId: ThreadId | undefined =
    row.source_thread_id === null ? undefined : (row.source_thread_id as ThreadId);
  let status: BotRunStatus | undefined;
  let error: string | undefined;
  let deliveries: ReadonlyArray<BotGroupDelivery> | undefined;

  if (row.client_request_id?.startsWith(BOT_RUN_REPLY_CLIENT_REQUEST_PREFIX)) {
    const replyRunId = row.client_request_id.slice(
      BOT_RUN_REPLY_CLIENT_REQUEST_PREFIX.length,
    ) as BotRunId;
    const replyRun = context?.runsById.get(replyRunId);
    sourceBotRunId = replyRunId;
    if (replyRun?.source_task_id != null) {
      sourceTaskId = replyRun.source_task_id as ScheduledTaskId;
    }
    sourceKind = replyRun?.source_kind === "automation" ? "automation" : "reply";
    status = (replyRun?.status as BotRunStatus | undefined) ?? "succeeded";
    if (replyRun?.error != null) error = replyRun.error;
    if (sourceThreadId === undefined && replyRun?.thread_id != null) {
      sourceThreadId = replyRun.thread_id as ThreadId;
    }
  } else {
    const msgRuns = context?.runsByGroupMessageId.get(row.message_id) ?? [];
    if (msgRuns.length > 0) {
      const latestByBot = new Map<BotId, RunProjectionRow>();
      for (const run of msgRuns) {
        const botId = run.bot_id as BotId;
        if (!latestByBot.has(botId)) latestByBot.set(botId, run);
      }
      const orderedRuns: Array<RunProjectionRow> = [];
      const included = new Set<BotId>();
      for (const botId of targetBotIds) {
        const run = latestByBot.get(botId);
        if (run !== undefined) {
          orderedRuns.push(run);
          included.add(botId);
        }
      }
      for (const [botId, run] of latestByBot) {
        if (!included.has(botId)) orderedRuns.push(run);
      }
      if (orderedRuns.length > 0) {
        deliveries = orderedRuns.map(toDelivery);
      }
      if (row.sender_kind === "user") {
        sourceKind = "user";
      } else {
        const automationRun = orderedRuns.find((run) => run.source_kind === "automation");
        if (automationRun !== undefined) {
          sourceKind = "automation";
          sourceBotRunId = automationRun.run_id as BotRunId;
          if (automationRun.source_task_id !== null) {
            sourceTaskId = automationRun.source_task_id as ScheduledTaskId;
          }
          if (sourceThreadId === undefined && automationRun.thread_id !== null) {
            sourceThreadId = automationRun.thread_id as ThreadId;
          }
          status = automationRun.status as BotRunStatus;
          if (automationRun.error !== null) error = automationRun.error;
        } else if (orderedRuns.some((run) => run.source_kind === "handoff")) {
          sourceKind = "handoff";
        } else {
          sourceKind = "mention";
        }
      }
    } else if (row.sender_kind === "user") {
      sourceKind = "user";
    } else if (targetBotIds.length > 0) {
      sourceKind = "mention";
    }
  }

  return {
    id: row.message_id as BotGroupMessageId,
    groupId: row.group_id as BotGroupId,
    roomId: row.room_id as BotGroupRoomId,
    senderKind: row.sender_kind as BotGroupMessage["senderKind"],
    ...(row.sender_bot_id === null ? {} : { senderBotId: row.sender_bot_id as BotId }),
    text: row.text,
    mentionBotIds,
    targetBotIds,
    ...(row.client_request_id === null ? {} : { clientRequestId: row.client_request_id }),
    ...(row.reply_to_message_id === null
      ? {}
      : { replyToMessageId: row.reply_to_message_id as BotGroupMessageId }),
    ...(row.root_message_id === null
      ? {}
      : { rootMessageId: row.root_message_id as BotGroupMessageId }),
    chainDepth: row.chain_depth,
    ...(sourceThreadId === undefined ? {} : { sourceThreadId }),
    ...(row.source_run_id === null
      ? {}
      : { sourceRunId: row.source_run_id as BotGroupMessage["sourceRunId"] }),
    ...(sourceKind === undefined ? {} : { sourceKind }),
    ...(sourceBotRunId === undefined ? {} : { sourceBotRunId }),
    ...(sourceTaskId === undefined ? {} : { sourceTaskId }),
    ...(status === undefined ? {} : { status }),
    ...(error === undefined ? {} : { error }),
    ...(deliveries === undefined ? {} : { deliveries }),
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
  const approvalOptions =
    row.approval_options_json == null
      ? undefined
      : yield* decodeApprovalOptionsJson(row.approval_options_json);
  const userInputQuestions =
    row.user_input_questions_json == null
      ? undefined
      : yield* decodeUserInputQuestionsJson(row.user_input_questions_json);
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
    ...(row.runtime_request_id == null
      ? {}
      : { runtimeRequestId: row.runtime_request_id as RuntimeRequestId }),
    ...(row.runtime_request_thread_id == null
      ? {}
      : { runtimeRequestThreadId: row.runtime_request_thread_id as ThreadId }),
    ...(row.request_kind == null ? {} : { requestKind: row.request_kind as BotItemRequestKind }),
    ...(row.request_state == null
      ? {}
      : { requestState: row.request_state as BotItemRequestState }),
    ...(row.request_prompt == null ? {} : { requestPrompt: row.request_prompt }),
    ...(approvalOptions === undefined ? {} : { approvalOptions }),
    ...(row.approval_supports_feedback == null
      ? {}
      : { approvalSupportsFeedback: row.approval_supports_feedback === 1 }),
    ...(userInputQuestions === undefined ? {} : { userInputQuestions }),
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
    const { settings, avatar, mainRoomId } = yield* decodeGroupSettingsAndMeta(row.settings_json);
    return {
      id: row.group_id as BotGroupId,
      name: row.name,
      ...(avatar === undefined ? {} : { avatar }),
      ...(mainRoomId === undefined ? {} : { mainRoomId }),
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
          const existingMeta =
            existingRow === undefined
              ? undefined
              : yield* decodeGroupSettingsAndMeta(existingRow.settings_json);
          if (
            existingRow !== undefined &&
            input.mainRoomId !== undefined &&
            input.mainRoomId !== null
          ) {
            const roomRows = yield* sql<{ readonly group_id: string }>`
              SELECT group_id FROM bot_group_rooms WHERE room_id = ${input.mainRoomId}
            `.pipe(NodeSqliteClient.readOnly);
            if (roomRows[0] === undefined || roomRows[0].group_id !== input.id) {
              return yield* new BotError({ reason: "room_not_found" });
            }
          }
          const nextAvatar: BotAvatar | undefined =
            input.avatar === undefined
              ? existingMeta?.avatar
              : input.avatar === null
                ? undefined
                : input.avatar;
          const nextMainRoomId: BotGroupRoomId | undefined =
            input.mainRoomId === undefined
              ? existingMeta?.mainRoomId
              : input.mainRoomId === null
                ? undefined
                : input.mainRoomId;
          const existingMembers = (yield* selectMemberRows(input.id)).map(
            (member) => member.bot_id as BotId,
          );
          const nextMemberSet = new Set(memberBotIds);
          const removed = existingMembers.filter((botId) => !nextMemberSet.has(botId));
          const settingsJson = yield* encodeGroupSettingsAndMeta(input.settings, {
            ...(nextAvatar === undefined ? {} : { avatar: nextAvatar }),
            ...(nextMainRoomId === undefined ? {} : { mainRoomId: nextMainRoomId }),
          }).pipe(Effect.mapError(() => new BotError({ reason: "invalid_group" })));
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
        readonly settings_json: string | null;
        readonly created_at: string;
      }>`
        SELECT m.bot_id, COALESCE(b.name, m.member_name) AS name, b.settings_json, m.created_at
        FROM bot_group_members m
        LEFT JOIN bots b ON b.bot_id = m.bot_id
        WHERE m.group_id = ${groupId}
        ORDER BY m.sort_order ASC, m.created_at ASC, m.bot_id ASC
      `.pipe(NodeSqliteClient.readOnly);
      return rows.map((row) => {
        const identity = extractMemberIdentityFromBotSettingsJson(row.settings_json);
        return {
          botId: row.bot_id as BotId,
          name: row.name,
          ...(identity.slug === undefined ? {} : { slug: identity.slug }),
          ...(identity.avatar === undefined ? {} : { avatar: identity.avatar }),
          addedAt: row.created_at,
        };
      }) satisfies ReadonlyArray<BotGroupMember>;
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
          const settings: BotGroupRoomSettings =
            input.settings === undefined || input.settings.followUpPolicy === undefined
              ? existingSettings
              : input.settings.followUpPolicy === null
                ? {}
                : { followUpPolicy: input.settings.followUpPolicy };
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
                const groupRows = yield* selectGroupRow(room.groupId);
                const groupRow = groupRows[0];
                if (groupRow !== undefined) {
                  const currentGroupMeta = yield* decodeGroupSettingsAndMeta(
                    groupRow.settings_json,
                  );
                  if (currentGroupMeta.mainRoomId === input.roomId) {
                    const nextSettingsJson = yield* encodeGroupSettingsAndMeta(
                      currentGroupMeta.settings,
                      currentGroupMeta.avatar === undefined
                        ? {}
                        : { avatar: currentGroupMeta.avatar },
                    );
                    yield* sql`
                      UPDATE bot_groups
                      SET settings_json = ${nextSettingsJson}, updated_at = ${now}
                      WHERE group_id = ${room.groupId}
                    `;
                  } else {
                    yield* sql`
                      UPDATE bot_groups SET updated_at = ${now} WHERE group_id = ${room.groupId}
                    `;
                  }
                } else {
                  yield* sql`
                    UPDATE bot_groups SET updated_at = ${now} WHERE group_id = ${room.groupId}
                  `;
                }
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

  const hydrateMessages = Effect.fnUntraced(function* (rows: ReadonlyArray<MessageRow>) {
    if (rows.length === 0) return [] as ReadonlyArray<BotGroupMessage>;
    const roomIds = [...new Set(rows.map((row) => row.room_id))];
    const runRows: Array<RunProjectionRow> = [];
    for (const roomId of roomIds) {
      const roomRuns = yield* sql<RunProjectionRow>`
        SELECT run_id, bot_id, source_kind, source_task_id, group_message_id, thread_id, status, error
        FROM bot_runs
        WHERE room_id = ${roomId}
        ORDER BY started_at DESC, run_id DESC
      `.pipe(NodeSqliteClient.readOnly);
      runRows.push(...roomRuns);
    }
    const runsByGroupMessageId = new Map<string, Array<RunProjectionRow>>();
    const runsById = new Map<string, RunProjectionRow>();
    for (const run of runRows) {
      runsById.set(run.run_id, run);
      if (run.group_message_id !== null) {
        const list = runsByGroupMessageId.get(run.group_message_id);
        if (list === undefined) {
          runsByGroupMessageId.set(run.group_message_id, [run]);
        } else {
          list.push(run);
        }
      }
    }
    return yield* Effect.forEach(
      rows,
      (row) => toMessage(row, { runsByGroupMessageId, runsById }),
      { concurrency: 1 },
    );
  });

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
      if (row === undefined) return null;
      return (yield* hydrateMessages([row]))[0] ?? null;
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
        if (row === undefined) return null;
        return (yield* hydrateMessages([row]))[0] ?? null;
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
      const messages = yield* hydrateMessages(rows);
      return { messages } satisfies BotGroupMessageListResult;
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError)),
  );

  const listRunsMissingReplyBackfill: BotGroupStoreService["listRunsMissingReplyBackfill"] =
    Effect.fn("BotGroupStore.listRunsMissingReplyBackfill")(
      function* (roomId) {
        const prefix = BOT_RUN_REPLY_CLIENT_REQUEST_PREFIX;
        const rows = yield* sql<{
          readonly run_id: string;
          readonly bot_id: string;
          readonly group_id: string;
          readonly room_id: string;
          readonly group_message_id: string | null;
          readonly source_kind: string;
          readonly source_task_id: string | null;
          readonly source_message_id: string | null;
          readonly thread_id: string;
        }>`
          SELECT r.run_id, r.bot_id, r.group_id, r.room_id, r.group_message_id,
            r.source_kind, r.source_task_id, r.source_message_id, r.thread_id
          FROM bot_runs r
          JOIN bot_group_rooms rm ON rm.room_id = r.room_id
          WHERE r.group_id IS NOT NULL
            AND r.room_id IS NOT NULL
            AND r.thread_id IS NOT NULL
            AND r.status = 'succeeded'
            ${roomId === undefined ? sql`` : sql`AND r.room_id = ${roomId}`}
            AND NOT EXISTS (
              SELECT 1 FROM bot_group_messages m
              WHERE m.room_id = r.room_id
                AND m.client_request_id = ${prefix} || r.run_id
            )
          ORDER BY COALESCE(r.finished_at, r.started_at) ASC, r.run_id ASC
          LIMIT 50
        `.pipe(NodeSqliteClient.readOnly);
        return rows.map((row) => ({
          id: row.run_id as BotRunId,
          botId: row.bot_id as BotId,
          groupId: row.group_id as BotGroupId,
          roomId: row.room_id as BotGroupRoomId,
          ...(row.group_message_id === null
            ? {}
            : { groupMessageId: row.group_message_id as BotGroupMessageId }),
          sourceKind: row.source_kind,
          ...(row.source_task_id === null
            ? {}
            : { sourceTaskId: row.source_task_id as ScheduledTaskId }),
          ...(row.source_message_id === null
            ? {}
            : { sourceMessageId: row.source_message_id as MessageId }),
          threadId: row.thread_id as ThreadId,
        }));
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
      const replyLike = `${BOT_RUN_REPLY_CLIENT_REQUEST_PREFIX}%`;
      const rows = yield* sql<{ readonly count: number }>`
      SELECT COUNT(*) AS count FROM bot_group_messages
      WHERE root_message_id = ${rootMessageId} AND sender_kind = 'bot'
        AND (
          client_request_id IS NULL
          OR client_request_id NOT LIKE ${replyLike}
          OR target_bot_ids_json != '[]'
        )
    `.pipe(NodeSqliteClient.readOnly);
      return rows[0]?.count ?? 0;
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError)),
  );

  const chainSenderBotIds: BotGroupStoreService["chainSenderBotIds"] = Effect.fn(
    "BotGroupStore.chainSenderBotIds",
  )(
    function* (rootMessageId) {
      const replyLike = `${BOT_RUN_REPLY_CLIENT_REQUEST_PREFIX}%`;
      const rows = yield* sql<{ readonly sender_bot_id: string | null }>`
      SELECT sender_bot_id FROM bot_group_messages
      WHERE root_message_id = ${rootMessageId} AND sender_kind = 'bot'
        AND sender_bot_id IS NOT NULL
        AND (
          client_request_id IS NULL
          OR client_request_id NOT LIKE ${replyLike}
          OR target_bot_ids_json != '[]'
        )
    `.pipe(NodeSqliteClient.readOnly);
      return rows.map((row) => row.sender_bot_id as BotId);
    },
    (effect) => effect.pipe(Effect.mapError(mapBotError)),
  );

  const selectItemRows = (itemId: BotGroupItemId) =>
    sql<ItemRow>`
      SELECT item_id, group_id, room_id, title, body, status, waiting_reason,
        suggested_replies_json, assignee_kind, assignee_bot_id, source_thread_id,
        runtime_request_id, runtime_request_thread_id, request_kind, request_state,
        request_prompt, approval_options_json, approval_supports_feedback,
        user_input_questions_json, created_at, updated_at, closed_at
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
          runtime_request_id, runtime_request_thread_id, request_kind, request_state,
          request_prompt, approval_options_json, approval_supports_feedback,
          user_input_questions_json, created_at, updated_at, closed_at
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
          const sourceThreadId =
            input.sourceThreadId ??
            existing?.sourceThreadId ??
            (input.runtimeRequestId !== undefined ? input.runtimeRequestThreadId : undefined);
          const waiting = input.status === "waiting" || input.status === "needs_you";
          const explicitRequestThreadId =
            input.runtimeRequestId !== undefined
              ? (input.runtimeRequestThreadId ?? sourceThreadId)
              : undefined;
          const validExplicitRequest =
            waiting &&
            input.runtimeRequestId !== undefined &&
            explicitRequestThreadId !== undefined &&
            explicitRequestThreadId === sourceThreadId;
          const keepExistingRequest =
            waiting &&
            input.runtimeRequestId === undefined &&
            existing?.runtimeRequestId !== undefined &&
            existing.runtimeRequestThreadId !== undefined &&
            existing.runtimeRequestThreadId === sourceThreadId;
          const runtimeRequestId = validExplicitRequest
            ? input.runtimeRequestId
            : keepExistingRequest
              ? existing.runtimeRequestId
              : undefined;
          const runtimeRequestThreadId = validExplicitRequest
            ? explicitRequestThreadId
            : keepExistingRequest
              ? existing.runtimeRequestThreadId
              : undefined;
          const requestState: BotItemRequestState | undefined =
            runtimeRequestId === undefined
              ? undefined
              : validExplicitRequest
                ? "pending"
                : existing?.requestState;
          const requestKind = keepExistingRequest ? existing?.requestKind : undefined;
          const requestPrompt = keepExistingRequest ? existing?.requestPrompt : undefined;
          const approvalOptions = keepExistingRequest ? existing?.approvalOptions : undefined;
          const approvalSupportsFeedback = keepExistingRequest
            ? existing?.approvalSupportsFeedback
            : undefined;
          const userInputQuestions = keepExistingRequest ? existing?.userInputQuestions : undefined;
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
            ...(runtimeRequestId === undefined ? {} : { runtimeRequestId }),
            ...(runtimeRequestThreadId === undefined ? {} : { runtimeRequestThreadId }),
            ...(requestKind === undefined ? {} : { requestKind }),
            ...(requestState === undefined ? {} : { requestState }),
            ...(requestPrompt === undefined ? {} : { requestPrompt }),
            ...(approvalOptions === undefined ? {} : { approvalOptions }),
            ...(approvalSupportsFeedback === undefined ? {} : { approvalSupportsFeedback }),
            ...(userInputQuestions === undefined ? {} : { userInputQuestions }),
            createdAt: existing?.createdAt ?? now,
            updatedAt: now,
            ...(closedAt === null ? {} : { closedAt }),
          };
          const suggestedJson = yield* encodeIdArray(item.suggestedReplies);
          const approvalOptionsJson =
            approvalOptions === undefined
              ? null
              : yield* encodeApprovalOptionsJson(approvalOptions);
          const userInputQuestionsJson =
            userInputQuestions === undefined
              ? null
              : yield* encodeUserInputQuestionsJson(userInputQuestions);
          yield* sql`
            INSERT INTO bot_group_items (
              item_id, group_id, room_id, title, body, status, waiting_reason,
              suggested_replies_json, assignee_kind, assignee_bot_id, source_thread_id,
              runtime_request_id, runtime_request_thread_id, request_kind, request_state,
              request_prompt, approval_options_json, approval_supports_feedback,
              user_input_questions_json, created_at, updated_at, closed_at
            )
            VALUES (
              ${item.id}, ${item.groupId}, ${item.roomId ?? null}, ${item.title}, ${item.body},
              ${item.status}, ${item.waitingReason ?? null}, ${suggestedJson},
              ${item.assignee.kind}, ${item.assignee.kind === "bot" ? item.assignee.botId : null},
              ${item.sourceThreadId ?? null}, ${runtimeRequestId ?? null},
              ${runtimeRequestThreadId ?? null}, ${requestKind ?? null}, ${requestState ?? null},
              ${requestPrompt ?? null}, ${approvalOptionsJson},
              ${approvalSupportsFeedback === undefined ? null : approvalSupportsFeedback ? 1 : 0},
              ${userInputQuestionsJson}, ${item.createdAt}, ${item.updatedAt},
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
              runtime_request_id = excluded.runtime_request_id,
              runtime_request_thread_id = excluded.runtime_request_thread_id,
              request_kind = excluded.request_kind,
              request_state = excluded.request_state,
              request_prompt = excluded.request_prompt,
              approval_options_json = excluded.approval_options_json,
              approval_supports_feedback = excluded.approval_supports_feedback,
              user_input_questions_json = excluded.user_input_questions_json,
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
          const {
            waitingReason: _previousWaitingReason,
            runtimeRequestId: _runtimeRequestId,
            runtimeRequestThreadId: _runtimeRequestThreadId,
            requestKind: _requestKind,
            requestState: _requestState,
            requestPrompt: _requestPrompt,
            approvalOptions: _approvalOptions,
            approvalSupportsFeedback: _approvalSupportsFeedback,
            userInputQuestions: _userInputQuestions,
            ...currentBase
          } = current;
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
                request_kind = NULL,
                request_state = NULL,
                request_prompt = NULL,
                approval_options_json = NULL,
                approval_supports_feedback = NULL,
                user_input_questions_json = NULL,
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

  const countWaitingItemsForSourceThread: BotGroupStoreService["countWaitingItemsForSourceThread"] =
    Effect.fn("BotGroupStore.countWaitingItemsForSourceThread")(
      function* (input) {
        const rows = yield* sql<{ readonly n: number }>`
          SELECT COUNT(*) AS n FROM bot_group_items
          WHERE group_id = ${input.groupId}
            AND source_thread_id = ${input.threadId}
            AND status IN ('waiting', 'needs_you')
        `.pipe(NodeSqliteClient.readOnly);
        return rows[0]?.n ?? 0;
      },
      (effect) => effect.pipe(Effect.mapError(mapBotError)),
    );

  const listItemRequestAssociations: BotGroupStoreService["listItemRequestAssociations"] =
    Effect.fn("BotGroupStore.listItemRequestAssociations")(
      function* () {
        const rows = yield* sql<ItemRow>`
          SELECT item_id, group_id, room_id, title, body, status, waiting_reason,
            suggested_replies_json, assignee_kind, assignee_bot_id, source_thread_id,
            runtime_request_id, runtime_request_thread_id, request_kind, request_state,
            request_prompt, approval_options_json, approval_supports_feedback,
            user_input_questions_json, created_at, updated_at, closed_at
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
            request_kind = NULL,
            request_state = NULL,
            request_prompt = NULL,
            approval_options_json = NULL,
            approval_supports_feedback = NULL,
            user_input_questions_json = NULL,
            updated_at = ${now}
          WHERE item_id = ${input.itemId}
        `;
      } else {
        const metadata = input.association.metadata;
        const approvalOptionsJson =
          metadata?.approvalOptions === undefined
            ? null
            : yield* encodeApprovalOptionsJson(metadata.approvalOptions);
        const userInputQuestionsJson =
          metadata?.userInputQuestions === undefined
            ? null
            : yield* encodeUserInputQuestionsJson(metadata.userInputQuestions);
        yield* sql`
          UPDATE bot_group_items SET
            runtime_request_id = ${input.association.requestId},
            runtime_request_thread_id = ${input.association.threadId},
            request_kind = ${metadata?.requestKind ?? null},
            request_state = ${metadata === undefined ? "pending" : metadata.requestState},
            request_prompt = ${metadata?.requestPrompt ?? null},
            approval_options_json = ${approvalOptionsJson},
            approval_supports_feedback = ${
              metadata?.approvalSupportsFeedback === undefined
                ? null
                : metadata.approvalSupportsFeedback
                  ? 1
                  : 0
            },
            user_input_questions_json = ${userInputQuestionsJson},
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

  const markItemRuntimeRequestStale: BotGroupStoreService["markItemRuntimeRequestStale"] =
    Effect.fn("BotGroupStore.markItemRuntimeRequestStale")(
      function* (input) {
        const now = yield* DateTime.now.pipe(Effect.map(iso));
        const rows = yield* sql<{ readonly item_id: string }>`
          UPDATE bot_group_items SET
            status = 'needs_you',
            suggested_replies_json = '[]',
            approval_options_json = NULL,
            user_input_questions_json = NULL,
            request_state = ${input.requestState},
            updated_at = ${now}
          WHERE item_id = ${input.itemId}
            AND runtime_request_id = ${input.requestId}
            AND status IN ('waiting', 'needs_you')
            AND (request_state IS NULL OR request_state = 'pending')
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

  const reconcileItemRuntimeRequest: BotGroupStoreService["reconcileItemRuntimeRequest"] =
    Effect.fn("BotGroupStore.reconcileItemRuntimeRequest")(
      function* (input) {
        const now = yield* DateTime.now.pipe(Effect.map(iso));
        const nextRequestState = input.status === "in_progress" ? "answered" : null;
        const rows = yield* sql<{ readonly item_id: string }>`
          UPDATE bot_group_items SET
            status = ${input.status},
            waiting_reason = NULL,
            suggested_replies_json = '[]',
            runtime_request_id = NULL,
            runtime_request_thread_id = NULL,
            request_kind = NULL,
            request_state = ${nextRequestState},
            request_prompt = NULL,
            approval_options_json = NULL,
            approval_supports_feedback = NULL,
            user_input_questions_json = NULL,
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
          if (
            current.status !== "waiting" &&
            current.status !== "needs_you" &&
            !(input.allowOpen === true && current.status === "open") &&
            !(input.allowInProgress === true && current.status === "in_progress")
          ) {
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
          const {
            waitingReason: _waitingReason,
            runtimeRequestId: _runtimeRequestId,
            runtimeRequestThreadId: _runtimeRequestThreadId,
            requestKind: _requestKind,
            requestState: _requestState,
            requestPrompt: _requestPrompt,
            approvalOptions: _approvalOptions,
            approvalSupportsFeedback: _approvalSupportsFeedback,
            userInputQuestions: _userInputQuestions,
            ...currentBase
          } = current;
          const nextRequestState =
            input.payload.resolvedRuntimeRequestId !== undefined
              ? ("answered" as const)
              : undefined;
          const item: BotGroupItem = {
            ...currentBase,
            status: "in_progress",
            suggestedReplies: [],
            assignee: nextAssignee,
            ...(nextRequestState === undefined ? {} : { requestState: nextRequestState }),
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
                  request_kind = NULL,
                  request_state = ${nextRequestState ?? null},
                  request_prompt = NULL,
                  approval_options_json = NULL,
                  approval_supports_feedback = NULL,
                  user_input_questions_json = NULL,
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
    listRunsMissingReplyBackfill,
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
    countWaitingItemsForSourceThread,
    listItemRequestAssociations,
    listRuntimeRequestClaims,
    setItemRequestAssociation,
    markItemRuntimeRequestStale,
    reconcileItemRuntimeRequest,
    completeItemReply,
    subscribeItems,
    notifyItemsChanged,
  });
});

export const layer = Layer.effect(BotGroupStore, make);
