import {
  BOT_GROUP_MAX_BOT_MESSAGES_PER_CHAIN,
  BOT_GROUP_MAX_CHAIN_DEPTH,
  BOT_GROUP_MAX_FANOUT,
  BOT_GROUP_MAX_MENTION_TARGETS,
  BOT_GROUP_MESSAGE_MAX_CHARS,
  BotError,
  BotGroupId,
  BotGroupItemId,
  BotGroupMessageId,
  BotGroupRoomId,
  CommandId,
  botGroupItemAssigneeEquals,
  botItemValidationMessage,
  isBotError,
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
  type BotGroupItemReplyInput,
  type BotGroupItemReplyResult,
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
  type BotRunId,
  type MessageId,
  type OrchestrationV2ThreadProjection,
  type RunId,
  type ScheduledTask,
  type ScheduledTaskListResult,
  type ThreadId,
} from "@t3tools/contracts";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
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
  extractPendingRuntimeRequestMetadata,
  findExplicitPendingRuntimeRequest,
  mapItemReplyToRuntimeResponse,
  unownedAnswerablePendingRuntimeRequest,
  type PendingItemRuntimeRequest,
} from "./itemReplyRuntime.ts";
import {
  formatBotGroupRoomPrompt,
  parseBotGroupAllMention,
  parseBotGroupMentions,
  resolveBotGroupFollowUpPolicy,
} from "./groupContext.ts";

const activeStatuses = new Set(["queued", "running", "waiting", "needs_you"]);

const isMissingThreadError = (value: unknown, depth = 0): boolean => {
  if (depth > 5 || typeof value !== "object" || value === null) return false;
  const tag = "_tag" in value && typeof value._tag === "string" ? value._tag : undefined;
  if (
    tag === "ThreadManagementThreadNotFoundError" ||
    tag === "ProjectionStoreThreadNotFoundError"
  ) {
    return true;
  }
  if (tag === "OrchestratorProjectionError" || tag === "ThreadManagementProjectionLoadError") {
    return isMissingThreadError("cause" in value ? value.cause : undefined, depth + 1);
  }
  return false;
};

interface RemovedThreadFailure {
  readonly botId: BotId;
  readonly threadId: string;
  readonly operation: "queued-run.cancel" | "interrupt";
  readonly cause: Cause.Cause<unknown>;
}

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
      options?: BotService.BotSendOptions,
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
      options?: BotService.BotSendOptions,
    ) => Effect.Effect<BotGroupItemHandoffResult, BotError>;
    readonly itemReply: (
      input: BotGroupItemReplyInput,
    ) => Effect.Effect<BotGroupItemReplyResult, BotError>;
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
  const itemHandoffLocks = yield* KeyedLock.make<BotGroupItemId>();
  const itemReplyLocks = yield* KeyedLock.make<BotGroupItemId>();
  const itemRequestReconcileLocks = yield* KeyedLock.make<"item-request-associations">();
  const replyBackfillLocks = yield* KeyedLock.make<string>();
  const emptyReplyRunIds = new Set<BotRunId>();
  const scheduledTasks = yield* Effect.serviceOption(ScheduledTaskService.ScheduledTaskService);
  const serviceScope = yield* Effect.scope;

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

  const readThreadProjection = Effect.fn("BotGroupService.readThreadProjection")(function* (
    threadId: ThreadId,
  ) {
    return yield* threadManagement.getThreadProjection(threadId).pipe(
      Effect.catch((cause) =>
        Effect.logDebug("Could not read a bot group item thread projection.", {
          threadId,
          cause,
        }).pipe(Effect.as(null)),
      ),
    );
  });

  const readThreadProjectionForReply = Effect.fn("BotGroupService.readThreadProjectionForReply")(
    function* (threadId: ThreadId) {
      return yield* threadManagement.getThreadProjection(threadId).pipe(
        Effect.map((projection) => ({ _tag: "loaded" as const, projection })),
        Effect.catchCause((cause) =>
          Effect.logDebug("Could not read a bot group item thread projection for a reply.", {
            threadId,
            cause,
          }).pipe(Effect.as({ _tag: "failed" as const, cause: Cause.squash(cause) })),
        ),
      );
    },
  );

  const isWaitingGroupItem = (item: Pick<BotGroupItem, "status">) =>
    item.status === "waiting" || item.status === "needs_you";

  type GroupThreadProjectionRead = Pick<
    OrchestrationV2ThreadProjection,
    "runtimeRequests" | "turnItems"
  >;

  const runtimeRequestMetadata = (
    pending: PendingItemRuntimeRequest,
  ): {
    readonly metadata: BotStore.BotItemRuntimeRequestMetadataInput;
  } => {
    const extracted = extractPendingRuntimeRequestMetadata(pending);
    return {
      metadata: {
        requestKind: extracted.requestKind,
        requestState: "pending",
        requestPrompt: extracted.requestPrompt,
        approvalOptions: extracted.approvalOptions,
        approvalSupportsFeedback: extracted.approvalSupportsFeedback,
        userInputQuestions: extracted.userInputQuestions,
      },
    };
  };

  const sameRequestMetadata = (
    item: BotGroupItem,
    metadata: BotStore.BotItemRuntimeRequestMetadataInput,
  ): boolean =>
    item.requestKind === metadata.requestKind &&
    item.requestState === metadata.requestState &&
    item.requestPrompt === metadata.requestPrompt &&
    item.approvalSupportsFeedback === metadata.approvalSupportsFeedback &&
    Equal.equals(item.approvalOptions, metadata.approvalOptions) &&
    Equal.equals(item.userInputQuestions, metadata.userInputQuestions);

  /** Only a thread recorded as a bot thread of this group may have its requests claimed by a group item. */
  const isGroupBotThread = Effect.fn("BotGroupService.isGroupBotThread")(function* (
    threadId: ThreadId,
    groupId: BotGroupItem["groupId"],
  ) {
    const association = yield* bots.findThreadAssociation(threadId);
    return association !== null && association.groupId === groupId;
  });

  /**
   * Only an active group bot run on this thread owns unassociated runtime requests for the group.
   * Manual waiting items on a thread without an active group run must never claim unrelated requests.
   */
  const activeGroupRunOnThread = Effect.fn("BotGroupService.activeGroupRunOnThread")(function* (
    threadId: ThreadId,
    groupId: BotGroupItem["groupId"],
  ) {
    const owner = yield* bots.latestRunOwnerForThread(threadId);
    if (
      owner === null ||
      owner.groupId !== groupId ||
      owner.status === null ||
      !activeStatuses.has(owner.status)
    ) {
      return null;
    }
    return { orchestrationRunId: owner.orchestrationRunId };
  });

  /**
   * A request is inferred onto an item only when that item is the sole waiting item raised from
   * the thread. With several, the earliest must not win by accident: they need an explicit
   * runtimeRequestId/runtimeRequestThreadId binding.
   */
  const isSoleWaitingItemForThread = Effect.fn("BotGroupService.isSoleWaitingItemForThread")(
    function* (item: BotGroupItem) {
      if (item.sourceThreadId === undefined) return false;
      return (
        (yield* groups.countWaitingItemsForSourceThread({
          groupId: item.groupId,
          threadId: item.sourceThreadId,
        })) === 1
      );
    },
  );

  const reconcileBoundGroupRequest = Effect.fn("BotGroupService.reconcileBoundGroupRequest")(
    function* (item: BotGroupItem, projection: GroupThreadProjectionRead | null) {
      const requestId = item.runtimeRequestId;
      const requestThreadId = item.runtimeRequestThreadId;
      if (
        requestId === undefined ||
        requestThreadId === undefined ||
        !isWaitingGroupItem(item) ||
        (item.requestState !== undefined && item.requestState !== "pending")
      ) {
        return item;
      }
      const lookup =
        projection === null
          ? ({ status: "missing" } as const)
          : findExplicitPendingRuntimeRequest(projection, requestId);
      if (lookup.status === "pending" && lookup.pending !== null) {
        const next = runtimeRequestMetadata(lookup.pending);
        if (!sameRequestMetadata(item, next.metadata)) {
          yield* groups
            .setItemRequestAssociation({
              itemId: item.id,
              association: { threadId: requestThreadId, requestId, metadata: next.metadata },
            })
            .pipe(Effect.ignore);
          return (yield* groups.findItem(item.id)) ?? item;
        }
        return item;
      }
      if (lookup.status === "resolved") {
        const updated = yield* groups.reconcileItemRuntimeRequest({
          itemId: item.id,
          requestId,
          status: "in_progress",
        });
        if (updated !== null) {
          yield* bots
            .updateActiveRunStatusForThread({ threadId: requestThreadId, status: "running" })
            .pipe(Effect.ignore);
        }
        return updated ?? item;
      }
      const updated = yield* groups.markItemRuntimeRequestStale({
        itemId: item.id,
        requestId,
        requestState: lookup.status === "cancelled" ? "cancelled" : "stale",
      });
      return updated ?? item;
    },
  );

  const syncGroupItemRequestAssociation = Effect.fn(
    "BotGroupService.syncGroupItemRequestAssociation",
  )(function* (item: BotGroupItem) {
    yield* itemReplyLocks.withLock(
      item.id,
      Effect.gen(function* () {
        const current = yield* groups.findItem(item.id);
        if (
          current === null ||
          !isWaitingGroupItem(current) ||
          current.sourceThreadId === undefined
        ) {
          return;
        }
        const existingAssociation = yield* groups.findItemRequest(current.id);
        if (existingAssociation !== null) {
          if (existingAssociation.threadId === current.sourceThreadId) {
            const projection = yield* readThreadProjection(existingAssociation.threadId);
            yield* reconcileBoundGroupRequest(current, projection);
            return;
          }
          yield* groups
            .setItemRequestAssociation({ itemId: current.id, association: null })
            .pipe(Effect.ignore);
        }
        if (current.requestState !== undefined) return;
        if (!(yield* isGroupBotThread(current.sourceThreadId, current.groupId))) return;
        const activeRun = yield* activeGroupRunOnThread(current.sourceThreadId, current.groupId);
        if (activeRun === null) return;
        if (!(yield* isSoleWaitingItemForThread(current))) return;
        const projection = yield* readThreadProjection(current.sourceThreadId);
        if (projection === null) return;
        const claims = yield* groups.listRuntimeRequestClaims();
        const claimed = new Set(
          claims
            .filter(
              (claim) =>
                claim.threadId === current.sourceThreadId &&
                !(claim.ownerKind === "group" && claim.ownerId === current.id),
            )
            .map((claim) => claim.requestId as string),
        );
        const pending = unownedAnswerablePendingRuntimeRequest(
          projection,
          claimed,
          activeRun.orchestrationRunId,
        );
        if (pending === null) return;
        const next = runtimeRequestMetadata(pending);
        yield* groups
          .setItemRequestAssociation({
            itemId: current.id,
            association: {
              threadId: current.sourceThreadId,
              requestId: pending.request.id,
              metadata: next.metadata,
            },
          })
          .pipe(Effect.ignore);
      }),
    );
  });

  const reconcileGroupItemRequestAssociations = Effect.fn(
    "BotGroupService.reconcileGroupItemRequestAssociations",
  )(function* (options?: { readonly onlyPending?: boolean }) {
    yield* itemRequestReconcileLocks.withLock(
      "item-request-associations",
      Effect.gen(function* () {
        const projections = new Map<
          ThreadId,
          {
            readonly loaded: boolean;
            readonly projection: Pick<
              OrchestrationV2ThreadProjection,
              "runtimeRequests" | "turnItems"
            > | null;
          }
        >();
        const loadProjection = (threadId: ThreadId) => {
          const cached = projections.get(threadId);
          if (cached !== undefined) return Effect.succeed(cached);
          return threadManagement.getThreadProjection(threadId).pipe(
            Effect.map((projection) => ({
              loaded: true as const,
              projection:
                projection === null || projection === undefined
                  ? null
                  : {
                      runtimeRequests: projection.runtimeRequests,
                      turnItems: projection.turnItems,
                    },
            })),
            Effect.catch((cause) =>
              Effect.logDebug("Could not read a bot group item thread projection.", {
                threadId,
                cause,
              }).pipe(Effect.as({ loaded: false as const, projection: null })),
            ),
            Effect.tap((entry) =>
              Effect.sync(() => {
                projections.set(threadId, entry);
              }),
            ),
          );
        };
        const associations = yield* groups.listItemRequestAssociations();
        const claims = yield* groups.listRuntimeRequestClaims();
        const claimOwners = new Map<
          string,
          { readonly ownerKind: "bot" | "group"; readonly ownerId: string }
        >(
          claims.map(
            (claim) =>
              [
                `${claim.threadId}\u0000${claim.requestId}`,
                { ownerKind: claim.ownerKind, ownerId: claim.ownerId },
              ] as const,
          ),
        );
        // Repair stale and duplicate associations before resolving requests so one response
        // cannot advance more than one item.
        for (const association of associations) {
          const key = `${association.threadId}\u0000${association.requestId}`;
          const owner = claimOwners.get(key);
          const valid =
            association.item.sourceThreadId === association.threadId &&
            owner?.ownerKind === "group" &&
            owner.ownerId === association.item.id;
          if (valid) continue;
          yield* itemReplyLocks
            .withLock(
              association.item.id,
              Effect.gen(function* () {
                const currentItem = yield* groups.findItem(association.item.id);
                if (currentItem === null || !isWaitingGroupItem(currentItem)) return;
                const currentAssociation = yield* groups.findItemRequest(association.item.id);
                if (
                  currentAssociation === null ||
                  currentAssociation.threadId !== association.threadId ||
                  currentAssociation.requestId !== association.requestId
                ) {
                  return;
                }
                yield* groups
                  .setItemRequestAssociation({ itemId: currentItem.id, association: null })
                  .pipe(Effect.ignore);
              }),
            )
            .pipe(Effect.ignore);
        }
        const freshAssociations = yield* groups.listItemRequestAssociations();
        for (const association of freshAssociations) {
          if (options?.onlyPending === true && association.item.requestState !== "pending") {
            continue;
          }
          yield* itemReplyLocks
            .withLock(
              association.item.id,
              Effect.gen(function* () {
                const currentItem = yield* groups.findItem(association.item.id);
                if (currentItem === null || !isWaitingGroupItem(currentItem)) return;
                const currentAssociation = yield* groups.findItemRequest(association.item.id);
                if (
                  currentAssociation === null ||
                  currentAssociation.threadId !== association.threadId ||
                  currentAssociation.requestId !== association.requestId
                ) {
                  return;
                }
                const loaded = yield* loadProjection(association.threadId);
                if (!loaded.loaded) return;
                yield* reconcileBoundGroupRequest(currentItem, loaded.projection);
              }),
            )
            .pipe(Effect.ignore);
        }
        if (options?.onlyPending === true) return;
        const freshClaims = yield* groups.listRuntimeRequestClaims();
        const claimedKeys = new Set(
          freshClaims.map((claim) => `${claim.threadId}\u0000${claim.requestId}`),
        );
        const items = (yield* groups.listItems({})).items;
        for (const item of items) {
          if (!isWaitingGroupItem(item)) continue;
          yield* itemReplyLocks
            .withLock(
              item.id,
              Effect.gen(function* () {
                const current = yield* groups.findItem(item.id);
                if (
                  current === null ||
                  !isWaitingGroupItem(current) ||
                  current.sourceThreadId === undefined ||
                  current.requestState !== undefined
                ) {
                  return;
                }
                if ((yield* groups.findItemRequest(current.id)) !== null) return;
                if (!(yield* isGroupBotThread(current.sourceThreadId, current.groupId))) return;
                const activeRun = yield* activeGroupRunOnThread(
                  current.sourceThreadId,
                  current.groupId,
                );
                if (activeRun === null) return;
                if (!(yield* isSoleWaitingItemForThread(current))) return;
                const loaded = yield* loadProjection(current.sourceThreadId);
                if (!loaded.loaded || loaded.projection === null) return;
                const claimedForThread = new Set(
                  [...claimedKeys]
                    .filter((entry) => entry.startsWith(`${current.sourceThreadId}\u0000`))
                    .map((entry) => entry.slice(current.sourceThreadId!.length + 1)),
                );
                const pending = unownedAnswerablePendingRuntimeRequest(
                  loaded.projection,
                  claimedForThread,
                  activeRun.orchestrationRunId,
                );
                if (pending === null) return;
                claimedKeys.add(`${current.sourceThreadId}\u0000${pending.request.id}`);
                const next = runtimeRequestMetadata(pending);
                yield* groups
                  .setItemRequestAssociation({
                    itemId: current.id,
                    association: {
                      threadId: current.sourceThreadId,
                      requestId: pending.request.id,
                      metadata: next.metadata,
                    },
                  })
                  .pipe(Effect.ignore);
              }),
            )
            .pipe(Effect.ignore);
        }
      }),
    );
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

  const cancelRemovedThreadWork = Effect.fn("BotGroupService.cancelRemovedThreadWork")(function* (
    interrupted: ReadonlyArray<{
      readonly botId: BotId;
      readonly projectId: BotGroupUpsertServiceInput["homeProjectId"];
      readonly threadId: string;
      readonly sourceMessageIds: ReadonlyArray<string>;
    }>,
  ) {
    const failures: Array<RemovedThreadFailure> = [];
    yield* Effect.forEach(
      interrupted,
      (entry) =>
        Effect.gen(function* () {
          const threadId = entry.threadId as ThreadId;
          const sourceMessageIds = new Set(entry.sourceMessageIds);
          if (sourceMessageIds.size === 0) return;
          const records = yield* threadManagement
            .getProjectThreadRecords({ projectId: entry.projectId, threadId }, ["runs"])
            .pipe(
              Effect.map((projection) => projection.runs),
              Effect.catchCause((cause) => {
                if (isMissingThreadError(Cause.squash(cause))) return Effect.succeed([]);
                failures.push({
                  botId: entry.botId,
                  threadId: entry.threadId,
                  operation: "queued-run.cancel",
                  cause,
                });
                return Effect.logWarning(
                  "Could not read work for a removed bot group member thread.",
                  { botId: entry.botId, threadId: entry.threadId, cause },
                ).pipe(Effect.as([]));
              }),
            );
          const ownedRuns = records.filter((run) => sourceMessageIds.has(run.userMessageId));
          yield* Effect.gen(function* () {
            for (const run of ownedRuns) {
              if (run.status !== "queued") continue;
              yield* threadManagement.dispatch({
                type: "queued-run.cancel",
                commandId: CommandId.make(`bot-group-removed:${yield* random.uuidV4()}:${run.id}`),
                threadId,
                runId: run.id,
              });
            }
          }).pipe(
            Effect.catchCause((cause) => {
              if (isMissingThreadError(Cause.squash(cause))) return Effect.void;
              failures.push({
                botId: entry.botId,
                threadId: entry.threadId,
                operation: "queued-run.cancel",
                cause,
              });
              return Effect.logWarning(
                "Could not cancel queued work for removed bot group member thread.",
                { botId: entry.botId, threadId: entry.threadId, cause },
              );
            }),
          );
          const latestActive = records
            .filter((run) => ThreadManagementService.isActiveRun(run))
            .toSorted((left, right) => right.ordinal - left.ordinal)[0];
          if (latestActive === undefined || !ownedRuns.some((run) => run.id === latestActive.id)) {
            return;
          }
          yield* random.uuidV4().pipe(
            Effect.flatMap((uuid) =>
              threadManagement.interruptThread({
                projectId: entry.projectId,
                commandId: CommandId.make(`bot-group-removed:${uuid}`),
                threadId,
                runId: latestActive.id,
                reason: "Bot was removed from the group.",
              }),
            ),
            Effect.catchCause((cause) => {
              if (isMissingThreadError(Cause.squash(cause))) return Effect.void;
              failures.push({
                botId: entry.botId,
                threadId: entry.threadId,
                operation: "interrupt",
                cause,
              });
              return Effect.logWarning("Could not interrupt removed bot group member thread.", {
                botId: entry.botId,
                threadId: entry.threadId,
                cause,
              });
            }),
          );
        }),
      { discard: true },
    );
    return failures;
  });

  const applyRemovalEffects = Effect.fn("BotGroupService.applyRemovalEffects")(function* (
    groupId: BotGroupId,
    effects: BotGroupStore.BotGroupRemovalEffects,
  ) {
    const failures = yield* cancelRemovedThreadWork(effects.interrupted);
    const scheduled = Option.getOrUndefined(scheduledTasks);
    if (scheduled !== undefined) {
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
    }
    return failures;
  });

  const failOnRemovalFailures = Effect.fn("BotGroupService.failOnRemovalFailures")(function* (
    groupId: BotGroupId,
    failures: ReadonlyArray<RemovedThreadFailure>,
  ) {
    if (failures.length === 0) return;
    const detail = failures
      .map((failure) => {
        const error = Cause.squash(failure.cause);
        const message = error instanceof Error ? error.message : String(error);
        return `${failure.operation} ${failure.threadId} (${failure.botId}): ${message}`;
      })
      .join("; ");
    yield* Effect.logWarning("Bot group removal could not stop all removed member work.", {
      groupId,
      failures: detail,
    });
    return yield* new BotError({
      reason: "storage",
      cause: new Error(`Could not stop removed bot group member work: ${detail}`),
    });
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
            : input.settings.followUpPolicy === null
              ? {}
              : { followUpPolicy: input.settings.followUpPolicy }),
        };
        const memberBotIds = input.memberBotIds ?? existing?.memberBotIds ?? [];
        const result = yield* groups.upsertGroup({
          ...input,
          id: groupId,
          memberBotIds,
          settings,
        });
        const failures = yield* applyRemovalEffects(groupId, result.effects);
        yield* failOnRemovalFailures(groupId, failures);
        yield* bots.notifyChanged;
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
        const failures = yield* applyRemovalEffects(input.groupId, result.effects);
        yield* bots.notifyChanged;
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
        yield* failOnRemovalFailures(input.groupId, failures);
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
        const failures = yield* applyRemovalEffects(input.groupId, result.effects);
        yield* failOnRemovalFailures(input.groupId, failures);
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
        const failures = yield* applyRemovalEffects(room.groupId, result.effects);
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
        yield* failOnRemovalFailures(room.groupId, failures);
        return { roomId: result.roomId } satisfies BotGroupRoomDeleteResult;
      }),
    );
  });

  interface RoomViewGroupData {
    readonly memberBotIds: ReadonlyArray<BotId>;
    readonly items: ReadonlyArray<BotGroupItem>;
    readonly handoffs: ReadonlyArray<BotGroupRoomView["handoffs"][number]>;
    readonly tasks: ReadonlyArray<ScheduledTask>;
  }

  const loadRoomViewGroupData = Effect.fn("BotGroupService.loadRoomViewGroupData")(function* (
    groupId: BotGroupId,
  ) {
    const group = yield* groups.findGroup(groupId);
    const { items, handoffs } = yield* groups.listItems({ groupId });
    const scheduled = Option.getOrUndefined(scheduledTasks);
    const tasks =
      scheduled === undefined
        ? []
        : (yield* scheduled
            .list({
              groupId,
              capabilities: ["cron", "rrule", "precheck"],
            })
            .pipe(Effect.mapError((cause) => new BotError({ reason: "storage", cause })))).tasks;
    return {
      memberBotIds: group?.memberBotIds ?? [],
      items,
      handoffs,
      tasks,
    } satisfies RoomViewGroupData;
  });

  const buildRoomView = Effect.fn("BotGroupService.buildRoomView")(function* (
    room: BotGroupRoom,
    groupData: RoomViewGroupData,
  ) {
    const runs = (yield* bots.listRuns({ groupId: room.groupId, roomId: room.id, limit: 200 }))
      .runs;
    const memberStates = groupData.memberBotIds.map((botId) => {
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
    const items = groupData.items.filter(
      (item) => item.roomId === undefined || item.roomId === room.id,
    );
    const itemIds = new Set(items.map((item) => item.id));
    const handoffs = groupData.handoffs.filter((handoff) => itemIds.has(handoff.itemId));
    const automations = groupData.tasks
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
    const groupData = new Map<BotGroupId, RoomViewGroupData>();
    for (const room of rooms) {
      if (!groupData.has(room.groupId)) {
        groupData.set(room.groupId, yield* loadRoomViewGroupData(room.groupId));
      }
    }
    const views: Array<BotGroupRoomView> = [];
    for (const room of rooms) {
      const data = groupData.get(room.groupId);
      if (data !== undefined) views.push(yield* buildRoomView(room, data));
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
                  Stream.changesWith((left: ScheduledTaskListResult, right) =>
                    Equal.equals(left, right),
                  ),
                  Stream.drop(1),
                  Stream.map(() => undefined),
                  Stream.mapError((cause) => new BotError({ reason: "storage", cause })),
                );
        return Stream.concat(
          Stream.fromEffect(roomViews(input)),
          Stream.merge(Stream.merge(roomChanges, runChanges), taskChanges).pipe(
            Stream.mapEffect(() => roomViews(input)),
          ),
        ).pipe(
          Stream.changesWith((left: BotGroupRoomListResult, right) => Equal.equals(left, right)),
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
          ...(run.error === undefined ? {} : { error: run.error }),
        },
      ];
    });
    const hydrated =
      deliveries.length === 0 ? message : ({ ...message, deliveries } satisfies BotGroupMessage);
    return { message: hydrated, deliveries } satisfies BotGroupMessageSendResult;
  });

  const extractRunFinalAnswer = (
    projection: OrchestrationV2ThreadProjection,
    sourceMessageId: MessageId | undefined,
  ): { readonly text: string; readonly sourceRunId?: RunId } | null => {
    const runs = projection.runs ?? [];
    const messages = projection.messages ?? [];
    const turnItems = projection.turnItems ?? [];
    const sourceMessage =
      sourceMessageId === undefined
        ? undefined
        : messages.find((candidate) => candidate.id === sourceMessageId);
    const matchedRun =
      sourceMessageId === undefined
        ? runs.toSorted((left, right) => right.ordinal - left.ordinal)[0]
        : (runs.findLast((candidate) => candidate.userMessageId === sourceMessageId) ??
          (sourceMessage?.runId == null
            ? undefined
            : runs.find((candidate) => candidate.id === sourceMessage.runId)));
    const sourceRunId = matchedRun?.id;
    let rawText: string | undefined;
    for (let index = turnItems.length - 1; index >= 0; index -= 1) {
      const item = turnItems[index];
      if (item === undefined || item.type !== "assistant_message") continue;
      if (sourceRunId !== undefined && item.runId !== sourceRunId) continue;
      const trimmed = item.text?.trim();
      if (trimmed !== undefined && trimmed.length > 0) {
        rawText = trimmed;
        break;
      }
    }
    if (rawText === undefined) {
      for (let index = messages.length - 1; index >= 0; index -= 1) {
        const message = messages[index];
        if (message === undefined || message.role !== "assistant") continue;
        if (sourceRunId !== undefined && message.runId !== sourceRunId) continue;
        const trimmed = message.text.trim();
        if (trimmed.length > 0) {
          rawText = trimmed;
          break;
        }
      }
    }
    if (rawText === undefined) return null;
    const text =
      rawText.length > BOT_GROUP_MESSAGE_MAX_CHARS
        ? rawText.slice(0, BOT_GROUP_MESSAGE_MAX_CHARS)
        : rawText;
    return { text, ...(sourceRunId === undefined ? {} : { sourceRunId }) };
  };

  const botSenderLabel = Effect.fn("BotGroupService.botSenderLabel")(function* (botId: BotId) {
    const bot = yield* bots.find(botId);
    return `bot ${bot?.name ?? botId}`;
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

  const reconcileGroupRunReplies = Effect.fn("BotGroupService.reconcileGroupRunReplies")(function* (
    roomId?: BotGroupRoomId,
  ) {
    yield* replyBackfillLocks.withLock(
      "all",
      Effect.gen(function* () {
        const candidates = yield* groups.listRunsMissingReplyBackfill(roomId);
        for (const candidate of candidates) {
          if (emptyReplyRunIds.has(candidate.id)) continue;
          const projection = yield* readThreadProjection(candidate.threadId);
          if (projection === null) continue;
          const answer = extractRunFinalAnswer(projection, candidate.sourceMessageId);
          if (answer === null) {
            if (emptyReplyRunIds.size >= 500) {
              const oldest = emptyReplyRunIds.values().next().value;
              if (oldest !== undefined) emptyReplyRunIds.delete(oldest);
            }
            emptyReplyRunIds.add(candidate.id);
            continue;
          }
          const parent =
            candidate.groupMessageId === undefined
              ? null
              : yield* groups
                  .findMessage(candidate.groupMessageId)
                  .pipe(Effect.orElseSucceed(() => null));
          const replyToMessageId = parent?.id ?? candidate.groupMessageId;
          const clientRequestId = `${BotGroupStore.BOT_RUN_REPLY_CLIENT_REQUEST_PREFIX}${candidate.id}`;
          const messageId = BotGroupMessageId.make(
            `bot-group-reply-${(yield* hashKey(clientRequestId)).slice(0, 32)}`,
          );
          const rootMessageId =
            parent?.rootMessageId ?? parent?.id ?? candidate.groupMessageId ?? messageId;
          const chainDepth = parent === null ? 0 : parent.chainDepth;

          const group = yield* groups
            .findGroup(candidate.groupId)
            .pipe(Effect.orElseSucceed(() => null));
          const room = yield* groups
            .findRoom(candidate.roomId)
            .pipe(Effect.orElseSucceed(() => null));
          const members =
            group === null
              ? []
              : yield* groups
                  .getGroupMembers(group.id)
                  .pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<BotGroupMember>));

          let autoChainTargets: ReadonlyArray<BotId> = [];
          const nextChainDepth = chainDepth + 1;
          if (
            group !== null &&
            room !== null &&
            members.length > 0 &&
            nextChainDepth <= BOT_GROUP_MAX_CHAIN_DEPTH
          ) {
            const parsedPeers = parseBotGroupMentions(answer.text, members).filter(
              (botId) => botId !== candidate.botId,
            );
            if (parsedPeers.length > 0) {
              const enabled = yield* botsEnabled();
              const stillMember = enabled
                ? yield* groups
                    .isMember(group.id, candidate.botId)
                    .pipe(Effect.orElseSucceed(() => false))
                : false;
              if (stillMember) {
                const chainSenders = yield* groups
                  .chainSenderBotIds(rootMessageId)
                  .pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<BotId>));
                const botMessagesInChain = yield* groups
                  .countBotMessagesInChain(rootMessageId)
                  .pipe(Effect.orElseSucceed(() => BOT_GROUP_MAX_BOT_MESSAGES_PER_CHAIN));
                if (
                  !chainSenders.includes(candidate.botId) &&
                  botMessagesInChain < BOT_GROUP_MAX_BOT_MESSAGES_PER_CHAIN
                ) {
                  autoChainTargets = parsedPeers
                    .filter(
                      (target) => target !== candidate.botId && !chainSenders.includes(target),
                    )
                    .slice(0, BOT_GROUP_MAX_MENTION_TARGETS);
                }
              }
            }
          }

          const inserted = yield* groups
            .insertMessage({
              id: messageId,
              groupId: candidate.groupId,
              roomId: candidate.roomId,
              senderKind: "bot",
              senderBotId: candidate.botId,
              text: answer.text,
              mentionBotIds: autoChainTargets,
              targetBotIds: autoChainTargets,
              clientRequestId,
              ...(replyToMessageId === undefined ? {} : { replyToMessageId }),
              rootMessageId,
              chainDepth: autoChainTargets.length > 0 ? nextChainDepth : chainDepth,
              sourceThreadId: candidate.threadId,
              ...(answer.sourceRunId === undefined ? {} : { sourceRunId: answer.sourceRunId }),
            })
            .pipe(
              Effect.catchCause((cause) =>
                Effect.logDebug("Could not backfill a bot group reply message.", {
                  botRunId: candidate.id,
                  roomId: candidate.roomId,
                  cause,
                }).pipe(Effect.as(null)),
              ),
            );

          if (
            inserted !== null &&
            !inserted.replayed &&
            autoChainTargets.length > 0 &&
            group !== null &&
            room !== null
          ) {
            const senderLabel = yield* botSenderLabel(candidate.botId);
            yield* dispatchTargets({
              group,
              room,
              members,
              message: inserted.message,
              targets: autoChainTargets,
              senderLabel,
              sourceKind: "mention",
              sourceThreadId: candidate.threadId,
              clientRequestId,
            }).pipe(
              Effect.catchCause((cause) =>
                Effect.logDebug("Could not dispatch auto-chained bot group mention targets.", {
                  botRunId: candidate.id,
                  roomId: candidate.roomId,
                  targets: autoChainTargets,
                  cause,
                }),
              ),
            );
          }
        }
      }),
    );
  });

  const messagesList = Effect.fn("BotGroupService.messagesList")(function* (
    input: BotGroupMessageListInput,
  ) {
    yield* reconcileGroupRunReplies(input.roomId).pipe(
      Effect.catchCause((cause) =>
        Effect.logDebug("Could not reconcile completed bot group replies.", {
          roomId: input.roomId,
          cause,
        }),
      ),
    );
    return yield* groups.listMessages(input);
  });

  const messagesSubscribe = (
    input: BotGroupMessageListInput,
  ): Stream.Stream<BotGroupMessageListResult, BotError> =>
    Stream.unwrap(
      Effect.gen(function* () {
        const room = yield* groups.findRoom(input.roomId);
        const messageChanges = groups.subscribeMessages(input).pipe(
          Stream.drop(1),
          Stream.map(() => undefined),
        );
        const runChanges = bots
          .subscribeRuns({
            ...(room === null ? {} : { groupId: room.groupId }),
            limit: 1,
          })
          .pipe(
            Stream.drop(1),
            Stream.map(() => undefined),
          );
        return Stream.concat(
          Stream.fromEffect(messagesList(input)),
          Stream.merge(messageChanges, runChanges).pipe(
            Stream.mapEffect(() => messagesList(input)),
          ),
        ).pipe(
          Stream.changesWith((left: BotGroupMessageListResult, right) => Equal.equals(left, right)),
        );
      }),
    );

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
    options?: BotService.BotSendOptions,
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
            return yield* replayWithDispatch(
              {
                group,
                room,
                members,
                message: existing,
                senderLabel: "user",
                sourceKind: options?.sourceKind ?? "mention",
              },
              options,
            );
          }
        }
        const memberIds = new Set(members.map((member) => member.botId));
        for (const botId of input.mentionBotIds ?? []) {
          if (!memberIds.has(botId)) {
            return yield* new BotError({ reason: "not_group_member", botId });
          }
        }
        const parsedMentions = parseBotGroupMentions(input.text, members);
        const mentionsAll = parseBotGroupAllMention(input.text);
        const mentionSet = new Set<BotId>(parsedMentions);
        for (const botId of input.mentionBotIds ?? []) mentionSet.add(botId);
        const mentionBotIds = members
          .map((member) => member.botId)
          .filter((botId) => mentionSet.has(botId));
        const targets = mentionsAll
          ? members.slice(0, BOT_GROUP_MAX_FANOUT).map((member) => member.botId)
          : mentionBotIds.length > 0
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
          return yield* replayWithDispatch(
            {
              group,
              room,
              members,
              message: inserted.message,
              senderLabel: "user",
              sourceKind: options?.sourceKind ?? "mention",
            },
            options,
          );
        }
        const deliveries = yield* dispatchTargets(
          {
            group,
            room,
            members,
            message: inserted.message,
            targets,
            senderLabel: "user",
            sourceKind: options?.sourceKind ?? "mention",
            ...(input.clientRequestId === undefined
              ? {}
              : { clientRequestId: input.clientRequestId }),
          },
          {
            ...(options?.modeCeiling === undefined ? {} : { modeCeiling: options.modeCeiling }),
            createdBy: options?.createdBy ?? "user",
            creationSource: options?.creationSource ?? "web",
          },
        );
        const message: BotGroupMessage =
          deliveries.length === 0 ? inserted.message : { ...inserted.message, deliveries };
        return { message, deliveries } satisfies BotGroupMessageSendResult;
      }),
    );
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
    if (input.status === "in_progress" || input.status === "open") {
      const existing = yield* groups.findItem(itemId);
      if (
        existing !== null &&
        existing.runtimeRequestId !== undefined &&
        existing.requestState === "pending" &&
        isWaitingGroupItem(existing)
      ) {
        // A live native request must be answered (or go stale); a status flip cannot skip it.
        return yield* new BotError({ reason: "invalid_group_item" });
      }
    }
    const result = yield* groups.upsertItem({
      ...input,
      id: itemId,
      createdBy: input.createdBy ?? "user",
      creationSource: input.creationSource ?? "web",
    });
    yield* syncGroupItemRequestAssociation(result.item).pipe(Effect.ignore);
    const refreshed = yield* groups.findItem(result.item.id);
    return { item: refreshed ?? result.item } satisfies BotGroupItemUpsertResult;
  });

  const itemHandoffPrompt = (item: BotGroupItem, note: string | undefined): string =>
    [
      "# Bot group item handoff",
      "",
      `Item: ${item.title} (${item.id})`,
      ...(item.body.trim().length === 0 ? [] : ["", item.body.trim()]),
      ...(item.waitingReason === undefined ? [] : [`Waiting reason: ${item.waitingReason}`]),
      ...(note === undefined ? [] : [`Handoff note: ${note}`]),
      "",
      "Continue working on this item and update its status with the bot item tools.",
    ].join("\n");

  const itemHandoff = Effect.fn("BotGroupService.itemHandoff")(function* (
    input: BotGroupItemHandoffInput,
    options?: BotService.BotSendOptions,
  ) {
    const initial = yield* groups.findItem(input.itemId);
    if (initial === null) return yield* new BotError({ reason: "group_item_not_found" });
    return yield* itemHandoffLocks.withLock(
      input.itemId,
      Effect.gen(function* () {
        yield* requireBotsEnabled();
        const item = yield* groups.findItem(input.itemId);
        if (item === null) return yield* new BotError({ reason: "group_item_not_found" });
        if (input.clientRequestId !== undefined) {
          const existing = yield* groups.findItemHandoff({
            itemId: input.itemId,
            clientRequestId: input.clientRequestId,
          });
          if (existing !== null) {
            const replay = yield* groups.handoffItem(input);
            yield* syncGroupItemRequestAssociation(replay.item).pipe(Effect.ignore);
            return replay;
          }
        }
        if (input.to.kind === "bot") {
          const terminal = item.status === "done" || item.status === "closed";
          if (terminal || botGroupItemAssigneeEquals(item.assignee, input.to)) {
            return yield* new BotError({ reason: "invalid_group_handoff" });
          }
          const rooms = (yield* groups.listRooms({ groupId: item.groupId })).rooms;
          const room =
            item.roomId === undefined
              ? rooms[0]
              : rooms.find((candidate) => candidate.id === item.roomId);
          if (room === undefined) {
            return yield* new BotError({ reason: "invalid_group_handoff" });
          }
          const trimmedNote = input.note?.trim();
          const note =
            trimmedNote === undefined || trimmedNote.length === 0 ? undefined : trimmedNote;
          const requestKey =
            input.clientRequestId === undefined
              ? yield* random.uuidV4()
              : `item:${item.id}:${input.clientRequestId}`;
          yield* sendMessage(
            {
              roomId: room.id,
              text: itemHandoffPrompt(item, note),
              mentionBotIds: [input.to.botId],
              clientRequestId: `bot-group-item-handoff:${requestKey}`,
            },
            {
              ...options,
              sourceKind: "handoff",
              createdBy: options?.createdBy ?? "user",
              creationSource: options?.creationSource ?? "web",
            },
          );
        }
        const result = yield* groups.handoffItem(input);
        yield* syncGroupItemRequestAssociation(result.item).pipe(Effect.ignore);
        return result;
      }),
    );
  });

  const itemReply = Effect.fn("BotGroupService.itemReply")(function* (
    input: BotGroupItemReplyInput,
  ) {
    const initial = yield* groups.findItem(input.itemId);
    if (initial === null) return yield* new BotError({ reason: "group_item_not_found" });
    return yield* itemReplyLocks.withLock(
      input.itemId,
      Effect.gen(function* () {
        yield* requireBotsEnabled();
        const item = yield* groups.findItem(input.itemId);
        if (item === null) return yield* new BotError({ reason: "group_item_not_found" });
        if (input.clientRequestId !== undefined) {
          const existing = yield* groups.findItemReply({
            itemId: item.id,
            clientRequestId: input.clientRequestId,
          });
          if (existing !== null) return existing;
        }
        if (item.status === "done" || item.status === "closed") {
          return yield* new BotError({ reason: "invalid_group_item" });
        }
        const text = input.text?.trim() ?? "";
        const structured = input.decision !== undefined || input.answers !== undefined;
        const claims = yield* groups.listRuntimeRequestClaims();
        const storedAssociation = yield* groups.findItemRequest(item.id);
        const association =
          storedAssociation !== null &&
          storedAssociation.threadId === item.sourceThreadId &&
          (item.requestState === undefined || item.requestState === "pending") &&
          !claims.some(
            (claim) =>
              claim.threadId === storedAssociation.threadId &&
              claim.requestId === storedAssociation.requestId &&
              !(claim.ownerKind === "group" && claim.ownerId === item.id),
          )
            ? storedAssociation
            : null;
        let pending: PendingItemRuntimeRequest | null = null;
        let requestThreadId: ThreadId | undefined;
        let resumeAfterResolved = false;
        if (association !== null) {
          const read = yield* readThreadProjectionForReply(association.threadId);
          if (read._tag === "failed") {
            return yield* new BotError({ reason: "reply_failed", cause: read.cause });
          }
          const lookup =
            read.projection === null || read.projection === undefined
              ? ({ status: "missing" } as const)
              : findExplicitPendingRuntimeRequest(read.projection, association.requestId);
          if (lookup.status === "pending" && lookup.pending !== null) {
            pending = lookup.pending;
            requestThreadId = association.threadId;
          } else if (lookup.status === "resolved") {
            const reconciled = yield* groups.reconcileItemRuntimeRequest({
              itemId: item.id,
              requestId: association.requestId,
              status: "in_progress",
            });
            yield* bots
              .updateActiveRunStatusForThread({ threadId: association.threadId, status: "running" })
              .pipe(Effect.ignore);
            if (structured && text.length === 0) {
              return { item: reconciled ?? item } satisfies BotGroupItemReplyResult;
            }
            if (structured) return yield* new BotError({ reason: "invalid_reply" });
            resumeAfterResolved = true;
          } else {
            yield* groups.markItemRuntimeRequestStale({
              itemId: item.id,
              requestId: association.requestId,
              requestState: lookup.status === "cancelled" ? "cancelled" : "stale",
            });
          }
        } else if (
          isWaitingGroupItem(item) &&
          item.requestState === undefined &&
          item.sourceThreadId !== undefined &&
          (yield* isGroupBotThread(item.sourceThreadId, item.groupId)) &&
          (yield* isSoleWaitingItemForThread(item))
        ) {
          const activeRun = yield* activeGroupRunOnThread(item.sourceThreadId, item.groupId);
          if (activeRun !== null) {
            const read = yield* readThreadProjectionForReply(item.sourceThreadId);
            if (read._tag === "failed") {
              return yield* new BotError({ reason: "reply_failed", cause: read.cause });
            }
            const projection = read.projection;
            if (projection !== null) {
              const claimed = new Set(
                claims
                  .filter(
                    (claim) =>
                      claim.threadId === item.sourceThreadId &&
                      !(claim.ownerKind === "group" && claim.ownerId === item.id),
                  )
                  .map((claim) => claim.requestId as string),
              );
              pending = unownedAnswerablePendingRuntimeRequest(
                projection,
                claimed,
                activeRun.orchestrationRunId,
              );
              if (pending !== null) requestThreadId = item.sourceThreadId;
            }
          }
        }
        if (pending !== null && requestThreadId !== undefined) {
          // A live request is bound: resume or ambiguous text must never skip or answer it.
          if (input.resume === true) return yield* new BotError({ reason: "invalid_reply" });
          const mapped = mapItemReplyToRuntimeResponse(pending, {
            text: text.length === 0 ? undefined : text,
            decision: input.decision,
            answers: input.answers,
          });
          if (mapped === null) return yield* new BotError({ reason: "invalid_reply" });
          const stableKey =
            input.clientRequestId === undefined
              ? null
              : yield* hashKey(`bot-group-item-reply:${item.id}:${input.clientRequestId}`);
          const commandId = CommandId.make(
            stableKey === null
              ? `bot-group-item-reply:${yield* random.uuidV4()}`
              : `bot-group-item-reply:${stableKey.slice(0, 32)}`,
          );
          yield* threadManagement
            .dispatch({
              type: "runtime-request.respond",
              commandId,
              threadId: requestThreadId,
              requestId: pending.request.id,
              ...(mapped.kind === "approval"
                ? {
                    decision: mapped.decision,
                    ...(mapped.feedback === undefined ? {} : { feedback: mapped.feedback }),
                  }
                : { answers: mapped.answers }),
            })
            .pipe(
              Effect.mapError((cause) =>
                isBotError(cause) ? cause : new BotError({ reason: "reply_failed", cause }),
              ),
            );
          let nextAssignee: BotGroupItem["assignee"] | undefined;
          if (item.assignee.kind === "user") {
            const threadAssociation = yield* bots.findThreadAssociation(requestThreadId);
            if (
              threadAssociation !== null &&
              (yield* groups.isMember(item.groupId, threadAssociation.botId))
            ) {
              nextAssignee = { kind: "bot", botId: threadAssociation.botId };
            }
          }
          const completed = yield* groups.completeItemReply({
            itemId: item.id,
            ...(input.clientRequestId === undefined
              ? {}
              : { clientRequestId: input.clientRequestId }),
            text: text.length === 0 ? (input.decision ?? "answer") : text,
            payload: {
              ...(nextAssignee === undefined ? {} : { assignee: nextAssignee }),
              resolvedRuntimeRequestId: pending.request.id,
            },
          });
          yield* bots
            .updateActiveRunStatusForThread({ threadId: requestThreadId, status: "running" })
            .pipe(Effect.ignore);
          return completed;
        }
        if (item.roomId === undefined || structured) {
          return yield* new BotError({ reason: "invalid_reply" });
        }
        if (text.length === 0 && input.resume !== true) {
          return yield* new BotError({ reason: "invalid_reply" });
        }
        const messageText =
          text.length === 0 ? `Please resume "${item.title}" (${item.id}).` : text;
        let mentionBotIds: ReadonlyArray<BotId> | undefined;
        let nextAssigneeAfterMessage: BotGroupItem["assignee"] | undefined;
        if (item.assignee.kind === "bot") {
          mentionBotIds = [item.assignee.botId];
        } else {
          const group = yield* groups.findGroup(item.groupId);
          if (group !== null && group.settings.mentionOnly) {
            const members = yield* groups.getGroupMembers(item.groupId);
            const explicitMentions = parseBotGroupMentions(messageText, members);
            if (explicitMentions.length === 0) {
              const memberIds = new Set(members.map((member) => member.botId));
              let resumeBotId: BotId | undefined;
              const { handoffs } = yield* groups.listItems({ groupId: item.groupId });
              const itemHandoffs = handoffs.filter((handoff) => handoff.itemId === item.id);
              for (let index = itemHandoffs.length - 1; index >= 0; index -= 1) {
                const handoff = itemHandoffs[index]!;
                if (handoff.from.kind === "bot" && memberIds.has(handoff.from.botId)) {
                  resumeBotId = handoff.from.botId;
                  break;
                }
                if (handoff.to.kind === "bot" && memberIds.has(handoff.to.botId)) {
                  resumeBotId = handoff.to.botId;
                  break;
                }
              }
              if (resumeBotId === undefined && members.length === 1) {
                resumeBotId = members[0]?.botId;
              }
              if (resumeBotId === undefined) {
                return yield* new BotError({ reason: "invalid_reply" });
              }
              mentionBotIds = [resumeBotId];
              nextAssigneeAfterMessage = { kind: "bot", botId: resumeBotId };
            }
          }
        }
        const sent = yield* sendMessage({
          roomId: item.roomId,
          text: messageText,
          ...(mentionBotIds === undefined ? {} : { mentionBotIds }),
          ...(input.clientRequestId === undefined
            ? {}
            : { clientRequestId: input.clientRequestId }),
        });
        return yield* groups.completeItemReply({
          itemId: item.id,
          ...(input.clientRequestId === undefined
            ? {}
            : { clientRequestId: input.clientRequestId }),
          text: text.length === 0 ? "Resume" : text,
          allowOpen: item.status === "open",
          allowInProgress: item.status === "in_progress" || resumeAfterResolved,
          payload: {
            ...(nextAssigneeAfterMessage === undefined
              ? {}
              : { assignee: nextAssigneeAfterMessage }),
            message: sent,
          },
        });
      }),
    );
  });

  const itemsList = Effect.fn("BotGroupService.itemsList")(function* (
    input: BotGroupItemListInput,
  ) {
    yield* reconcileGroupItemRequestAssociations({ onlyPending: true }).pipe(
      Effect.catchCause((cause) =>
        Effect.logDebug("Could not reconcile waiting bot group item requests.", { cause }),
      ),
    );
    return yield* groups.listItems(input);
  });

  yield* reconcileGroupItemRequestAssociations().pipe(
    Effect.catchCause((cause) =>
      Effect.logDebug("Could not reconcile waiting bot group item requests on startup.", {
        cause,
      }),
    ),
    Effect.asVoid,
  );
  yield* Effect.forkIn(
    threadManagement.streamDomainEvents.pipe(
      Stream.filter((event) => event.type === "runtime-request.updated"),
      Stream.runForEach(() =>
        reconcileGroupItemRequestAssociations().pipe(
          Effect.catchCause((cause) =>
            Effect.logDebug("Could not reconcile waiting bot group item requests.", { cause }),
          ),
        ),
      ),
      Effect.catchCause((cause) =>
        Effect.logDebug("Bot group item request reconciliation stream stopped.", { cause }),
      ),
    ),
    serviceScope,
  );

  yield* reconcileGroupRunReplies().pipe(
    Effect.catchCause((cause) =>
      Effect.logDebug("Could not reconcile completed bot group replies on startup.", { cause }),
    ),
    Effect.asVoid,
  );
  yield* Effect.forkIn(
    bots.subscribeRuns({ limit: 1 }).pipe(
      Stream.drop(1),
      Stream.runForEach(() =>
        reconcileGroupRunReplies().pipe(
          Effect.catchCause((cause) =>
            Effect.logDebug("Could not reconcile completed bot group replies.", { cause }),
          ),
        ),
      ),
      Effect.catchCause((cause) =>
        Effect.logDebug("Bot group reply backfill stream stopped.", { cause }),
      ),
    ),
    serviceScope,
  );
  yield* Effect.forkIn(
    bots.subscribe().pipe(
      Stream.drop(1),
      Stream.runForEach(() => groups.notifyItemsChanged),
      Effect.catchCause((cause) =>
        Effect.logDebug("Bot group item bot-change stream stopped.", { cause }),
      ),
    ),
    serviceScope,
    { startImmediately: true },
  );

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
    messagesSubscribe,
    messagesList,
    sendMessage,
    mentionFromBot,
    itemsList,
    itemFind: groups.findItem,
    itemsSubscribe: groups.subscribeItems,
    itemUpsert,
    itemDelete: Effect.fn("BotGroupService.itemDelete")(function* (input) {
      yield* requireBotsEnabled();
      return yield* groups.deleteItem(input);
    }),
    itemHandoff,
    itemReply,
  });
});

export const layer = Layer.effect(BotGroupService, make);
