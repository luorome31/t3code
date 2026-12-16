import {
  BotError,
  BotId,
  BotItemId,
  CommandId,
  MessageId,
  botItemValidationMessage,
  isBotError,
  type BotDeleteInput,
  type BotDeleteResult,
  type Bot,
  type BotGetResult,
  type BotHomeFile,
  type BotHomeFileReadInput,
  type BotHomeFileRevisionsInput,
  type BotHomeFileRevisionsResult,
  type BotHomeFileWriteInput,
  type BotItemDeleteInput,
  type BotItemDeleteResult,
  type BotItemHandoffInput,
  type BotItemHandoffResult,
  type BotItemListInput,
  type BotItemListResult,
  type BotItemUpsertResult,
  type BotItemUpsertServiceInput,
  type BotListResult,
  type BotMemoryAppendInput,
  type BotMemoryAppendResult,
  type BotMentionResult,
  type BotMentionServiceInput,
  type BotMutationResult,
  type BotSendResult,
  type BotSendServiceInput,
  type BotUpsertServiceInput,
  type ProviderInteractionMode,
  type RuntimeMode,
  type ThreadId,
} from "@t3tools/contracts";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";

import {
  DispatchModeLimit,
  type DispatchModeRefusal,
} from "../orchestration-v2/DispatchModeLimit.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as BotStore from "./BotStore.ts";
import { formatBotContextWithinLimit } from "./context.ts";

const runtimeRank = (mode: RuntimeMode): number => {
  switch (mode) {
    case "approval-required":
      return 0;
    case "auto-accept-edits":
      return 1;
    case "auto":
      return 2;
    case "full-access":
      return 3;
  }
};

const interactionRank = (mode: ProviderInteractionMode): number => (mode === "plan" ? 0 : 1);

export interface BotSendOptions {
  readonly modeCeiling?: {
    readonly runtimeMode: RuntimeMode;
    readonly interactionMode: ProviderInteractionMode;
  };
}

export class BotService extends Context.Service<
  BotService,
  {
    readonly list: () => Effect.Effect<BotListResult, BotError>;
    readonly get: (botId: BotId) => Effect.Effect<BotGetResult, BotError>;
    readonly find: (botId: BotId) => Effect.Effect<Bot | null, BotError>;
    readonly subscribe: () => Stream.Stream<BotListResult, BotError>;
    readonly upsert: (input: BotUpsertServiceInput) => Effect.Effect<BotMutationResult, BotError>;
    readonly delete: (input: BotDeleteInput) => Effect.Effect<BotDeleteResult, BotError>;
    readonly readHomeFile: (input: BotHomeFileReadInput) => Effect.Effect<BotHomeFile, BotError>;
    readonly writeHomeFile: (input: BotHomeFileWriteInput) => Effect.Effect<BotHomeFile, BotError>;
    readonly homeFileRevisions: (
      input: BotHomeFileRevisionsInput,
    ) => Effect.Effect<BotHomeFileRevisionsResult, BotError>;
    readonly send: (
      input: BotSendServiceInput,
      options?: BotSendOptions,
    ) => Effect.Effect<BotSendResult, BotError>;
    readonly appendMemoryForThread: (
      input: BotMemoryAppendInput & { readonly threadId: ThreadId },
    ) => Effect.Effect<BotMemoryAppendResult, BotError>;
    readonly listItems: (input: BotItemListInput) => Effect.Effect<BotItemListResult, BotError>;
    readonly subscribeItems: (
      input: BotItemListInput,
    ) => Stream.Stream<BotItemListResult, BotError>;
    readonly upsertItem: (
      input: BotItemUpsertServiceInput,
    ) => Effect.Effect<BotItemUpsertResult, BotError>;
    readonly deleteItem: (
      input: BotItemDeleteInput,
    ) => Effect.Effect<BotItemDeleteResult, BotError>;
    readonly handoffItem: (
      input: BotItemHandoffInput,
    ) => Effect.Effect<BotItemHandoffResult, BotError>;
    readonly mention: (
      input: BotMentionServiceInput,
      options?: BotSendOptions,
    ) => Effect.Effect<BotMentionResult, BotError>;
    /** Best-effort worker association for a thread spawned from a bot-associated thread. */
    readonly recordWorkerThreadFromParent: (input: {
      readonly parentThreadId: ThreadId;
      readonly threadId: ThreadId;
    }) => Effect.Effect<void, never>;
  }
>()("t3/bots/BotService") {}

const make = Effect.gen(function* () {
  const store = yield* BotStore.BotStore;
  const projects = yield* ProjectService.ProjectService;
  const managedFolders = yield* ManagedProjectFolders.ManagedProjectFolders;
  const threadLaunch = yield* ThreadLaunchService.ThreadLaunchService;
  const threadManagement = yield* ThreadManagementService.ThreadManagementService;
  const digest = yield* Digest.Digest;
  const random = yield* SecureRandom.SecureRandom;
  const sendLocks = yield* KeyedLock.make<BotId>();

  const hashKey = (value: string) =>
    digest
      .digestHex(Digest.sha256, new TextEncoder().encode(value))
      .pipe(Effect.mapError((cause) => new BotError({ reason: "storage", cause })));

  const requireProject = Effect.fn("BotService.requireProject")(function* (
    botId: BotId,
    projectId: BotUpsertServiceInput["homeProjectId"],
  ) {
    const project = yield* projects
      .getById(projectId)
      .pipe(Effect.mapError((cause) => new BotError({ reason: "storage", botId, cause })));
    if (Option.isNone(project) || project.value.deletedAt !== null) {
      return yield* new BotError({ reason: "project_not_found", botId });
    }
    return project.value;
  });

  const validateHomeProject = (botId: BotId, projectId: BotUpsertServiceInput["homeProjectId"]) =>
    requireProject(botId, projectId).pipe(Effect.asVoid);

  const resolveModes = (bot: Bot, options?: BotSendOptions) => {
    const ceiling = options?.modeCeiling;
    return {
      runtimeMode:
        ceiling !== undefined && runtimeRank(ceiling.runtimeMode) < runtimeRank(bot.runtimeMode)
          ? ceiling.runtimeMode
          : bot.runtimeMode,
      interactionMode:
        ceiling !== undefined &&
        interactionRank(ceiling.interactionMode) < interactionRank(bot.interactionMode)
          ? ceiling.interactionMode
          : bot.interactionMode,
    };
  };

  const assertWorktreeAvailable = Effect.fn("BotService.assertWorktreeAvailable")(function* (
    bot: Bot,
  ) {
    if (bot.workspaceStrategy.type !== "worktree") return;
    const unavailable =
      (yield* managedFolders.isScratchProject(bot.homeProjectId)) ||
      (yield* threadLaunch.isNonGitProject(bot.homeProjectId));
    if (unavailable) {
      return yield* new BotError({ reason: "worktree_unavailable", botId: bot.id });
    }
  });

  const upsert = Effect.fn("BotService.upsert")(function* (input: BotUpsertServiceInput) {
    let botId = input.id;
    if (botId === undefined) {
      const key =
        input.commandId !== undefined
          ? input.commandId
          : input.clientRequestId !== undefined
            ? `bot-client:${input.clientRequestId}`
            : null;
      botId =
        key === null
          ? BotId.make(`bot-${yield* random.uuidV4()}`)
          : BotId.make(`bot-${(yield* hashKey(key)).slice(0, 32)}`);
    }
    yield* validateHomeProject(botId, input.homeProjectId);
    return yield* store.upsert({
      ...input,
      createdBy: input.createdBy ?? "user",
      creationSource: input.creationSource ?? "web",
      id: botId,
    });
  });

  const send = Effect.fn("BotService.send")(function* (
    input: BotSendServiceInput,
    options?: BotSendOptions,
  ) {
    return yield* sendLocks.withLock(
      input.botId,
      Effect.gen(function* () {
        const bot = yield* store.find(input.botId);
        if (bot === null) {
          return yield* new BotError({ reason: "not_found", botId: input.botId });
        }
        const ceiling = options?.modeCeiling;
        const { runtimeMode, interactionMode } = resolveModes(bot, options);
        const snapshot = yield* store.contextSnapshot(bot.id);
        const createdBy = input.createdBy ?? "user";
        const creationSource = input.creationSource ?? "web";
        const stableKey =
          input.clientRequestId === undefined
            ? null
            : yield* hashKey(`bot-send:${bot.id}:${input.clientRequestId}`);
        const newMessageId = Effect.fnUntraced(function* () {
          return (
            input.messageId ??
            MessageId.make(
              stableKey === null
                ? `bot-message:${yield* random.uuidV4()}`
                : `bot-message:${stableKey.slice(0, 32)}`,
            )
          );
        });
        const newCommandId = Effect.fnUntraced(function* () {
          return (
            input.commandId ??
            CommandId.make(
              stableKey === null
                ? `bot-send:${yield* random.uuidV4()}`
                : `bot-send:${stableKey.slice(0, 32)}`,
            )
          );
        });

        const existingHomeThreadId = bot.homeThreadId ?? null;
        if (existingHomeThreadId !== null) {
          const shell = yield* threadManagement
            .getThreadShell(existingHomeThreadId)
            .pipe(Effect.orElseSucceed(() => null));
          const existingAssociation = yield* store.findThreadAssociation(existingHomeThreadId);
          const ownedByOtherBot =
            existingAssociation !== null && existingAssociation.botId !== bot.id;
          if (
            shell !== null &&
            shell.deletedAt === null &&
            shell.archivedAt === null &&
            shell.projectId === bot.homeProjectId &&
            !ownedByOtherBot
          ) {
            const shellRuntimeMode = shell.runtimeMode ?? "approval-required";
            const shellInteractionMode = shell.interactionMode ?? "plan";
            if (
              ceiling !== undefined &&
              (runtimeRank(ceiling.runtimeMode) < runtimeRank(shellRuntimeMode) ||
                interactionRank(ceiling.interactionMode) < interactionRank(shellInteractionMode))
            ) {
              return yield* new BotError({ reason: "mode_ceiling", botId: bot.id });
            }
            const association = existingAssociation;
            const storedHash =
              association !== null && association.botId === bot.id
                ? (association.contextHash ?? null)
                : null;
            const inject = storedHash !== snapshot.hash;
            const text = inject
              ? (() => {
                  const formatted = formatBotContextWithinLimit(snapshot, input.text);
                  return formatted === null ? null : formatted.text;
                })()
              : input.text;
            if (text === null) {
              return yield* new BotError({ reason: "context_too_large", botId: bot.id });
            }
            const messageId = yield* newMessageId();
            const commandId = yield* newCommandId();
            const requestedMode = input.mode ?? "auto";
            const effectiveMode =
              (input.mode === undefined || input.mode === "auto") &&
              (bot.followUpPolicy ?? "queue") === "queue"
                ? "queue"
                : requestedMode;
            const refused = yield* Ref.make<DispatchModeRefusal | undefined>(undefined);
            const sent = yield* threadManagement
              .sendToThread({
                projectId: bot.homeProjectId,
                commandId,
                threadId: existingHomeThreadId,
                messageId,
                text,
                attachments: [],
                mode: effectiveMode,
                createdBy,
                creationSource,
              })
              .pipe(
                ceiling === undefined
                  ? (effect) => effect
                  : Effect.provideService(DispatchModeLimit, {
                      runtimeMode: ceiling.runtimeMode,
                      interactionMode: ceiling.interactionMode,
                      refused,
                    }),
                Effect.mapError((cause) =>
                  isBotError(cause)
                    ? cause
                    : new BotError({ reason: "send_failed", botId: bot.id, cause }),
                ),
                ceiling === undefined
                  ? (effect) => effect
                  : Effect.catch((cause) =>
                      Ref.get(refused).pipe(
                        Effect.flatMap((refusal) =>
                          refusal === undefined
                            ? Effect.fail(cause)
                            : Effect.fail(new BotError({ reason: "mode_ceiling", botId: bot.id })),
                        ),
                      ),
                    ),
              );
            if (inject || association === null || association.botId !== bot.id) {
              yield* store.recordThreadAssociation({
                threadId: existingHomeThreadId,
                botId: bot.id,
                kind: "home",
                contextHash: snapshot.hash,
              });
            }
            return {
              botId: bot.id,
              threadId: existingHomeThreadId,
              messageId,
              runId: sent.run.id,
              status: sent.run.status,
              delivery: sent.delivery,
            } satisfies BotSendResult;
          }
          if (!ownedByOtherBot) {
            yield* store.removeThreadAssociation(existingHomeThreadId).pipe(Effect.ignore);
          }
          yield* store.setHomeThread({ botId: bot.id, threadId: null }).pipe(Effect.ignore);
        }

        const formatted = formatBotContextWithinLimit(snapshot, input.text);
        if (formatted === null) {
          return yield* new BotError({ reason: "context_too_large", botId: bot.id });
        }
        yield* assertWorktreeAvailable(bot);
        const messageId = yield* newMessageId();
        const commandId = yield* newCommandId();
        const launched = yield* threadLaunch
          .launch({
            commandId,
            projectId: bot.homeProjectId,
            title: bot.name.slice(0, 80),
            modelSelection: bot.modelSelection,
            runtimeMode,
            interactionMode,
            workspaceStrategy: bot.workspaceStrategy,
            initialMessage: {
              messageId,
              text: formatted.text,
              attachments: [],
            },
            createdBy,
            creationSource,
          })
          .pipe(
            Effect.mapError((cause) =>
              isBotError(cause)
                ? cause
                : new BotError({ reason: "send_failed", botId: bot.id, cause }),
            ),
          );
        yield* store.setHomeThread({
          botId: bot.id,
          threadId: launched.threadId,
          contextHash: snapshot.hash,
        });
        const run = launched.projection.runs.toSorted(
          (left, right) => right.ordinal - left.ordinal,
        )[0];
        return {
          botId: bot.id,
          threadId: launched.threadId,
          messageId,
          runId: run?.id ?? null,
          status: run?.status ?? "queued",
          delivery: "started",
        } satisfies BotSendResult;
      }),
    );
  });

  const appendMemoryForThread = Effect.fn("BotService.appendMemoryForThread")(function* (
    input: BotMemoryAppendInput & { readonly threadId: ThreadId },
  ) {
    const association = yield* store.findThreadAssociation(input.threadId);
    if (association === null) {
      return yield* new BotError({ reason: "not_bot_thread" });
    }
    const memory = yield* store.appendMemory({
      botId: association.botId,
      text: input.text,
      threadId: input.threadId,
    });
    return { botId: association.botId, memory } satisfies BotMemoryAppendResult;
  });

  const listItems = Effect.fn("BotService.listItems")(function* (input: BotItemListInput) {
    return yield* store.listItems(input);
  });

  const upsertItem = Effect.fn("BotService.upsertItem")(function* (
    input: BotItemUpsertServiceInput,
  ) {
    if (botItemValidationMessage(input) !== null) {
      return yield* new BotError({ reason: "invalid_item", botId: input.botId });
    }
    let itemId = input.id;
    if (itemId === undefined) {
      const key =
        input.commandId !== undefined
          ? input.commandId
          : input.clientRequestId !== undefined
            ? `bot-item:${input.botId}:${input.clientRequestId}`
            : null;
      itemId =
        key === null
          ? BotItemId.make(`bot-item-${yield* random.uuidV4()}`)
          : BotItemId.make(`bot-item-${(yield* hashKey(key)).slice(0, 32)}`);
    }
    return yield* store.upsertItem({
      ...input,
      createdBy: input.createdBy ?? "user",
      creationSource: input.creationSource ?? "web",
      id: itemId,
    });
  });

  const mention = Effect.fn("BotService.mention")(function* (
    input: BotMentionServiceInput,
    options?: BotSendOptions,
  ) {
    const bot = yield* store.find(input.targetBotId);
    if (bot === null) {
      return yield* new BotError({ reason: "not_found", botId: input.targetBotId });
    }
    const sourceShell = yield* threadManagement
      .getThreadShell(input.sourceThreadId)
      .pipe(Effect.orElseSucceed(() => null));
    if (sourceShell === null || sourceShell.deletedAt !== null) {
      return yield* new BotError({ reason: "source_thread_not_found", botId: bot.id });
    }
    yield* assertWorktreeAvailable(bot);
    const snapshot = yield* store.contextSnapshot(bot.id);
    const formatted = formatBotContextWithinLimit(snapshot, input.text);
    if (formatted === null) {
      return yield* new BotError({ reason: "context_too_large", botId: bot.id });
    }
    const { runtimeMode, interactionMode } = resolveModes(bot, options);
    const createdBy = input.createdBy ?? "user";
    const creationSource = input.creationSource ?? "web";
    const stableKey =
      input.clientRequestId === undefined
        ? null
        : yield* hashKey(`bot-mention:${bot.id}:${input.sourceThreadId}:${input.clientRequestId}`);
    const messageId =
      input.messageId ??
      MessageId.make(
        stableKey === null
          ? `bot-message:${yield* random.uuidV4()}`
          : `bot-message:${stableKey.slice(0, 32)}`,
      );
    const commandId =
      input.commandId ??
      CommandId.make(
        stableKey === null
          ? `bot-mention:${yield* random.uuidV4()}`
          : `bot-mention:${stableKey.slice(0, 32)}`,
      );
    const launched = yield* threadLaunch
      .launch({
        commandId,
        projectId: bot.homeProjectId,
        title: bot.name.slice(0, 80),
        modelSelection: bot.modelSelection,
        runtimeMode,
        interactionMode,
        workspaceStrategy: bot.workspaceStrategy,
        initialMessage: {
          messageId,
          senderThreadId: input.sourceThreadId,
          text: formatted.text,
          attachments: [],
        },
        createdBy,
        creationSource,
      })
      .pipe(
        Effect.mapError((cause) =>
          isBotError(cause) ? cause : new BotError({ reason: "send_failed", botId: bot.id, cause }),
        ),
      );
    yield* store.recordThreadAssociation({
      threadId: launched.threadId,
      botId: bot.id,
      kind: "worker",
      contextHash: snapshot.hash,
      sourceThreadId: input.sourceThreadId,
    });
    const run = launched.projection.runs.toSorted((left, right) => right.ordinal - left.ordinal)[0];
    return {
      botId: bot.id,
      threadId: launched.threadId,
      messageId,
      runId: run?.id ?? null,
      status: run?.status ?? "queued",
      delivery: "started",
      sourceThreadId: input.sourceThreadId,
    } satisfies BotMentionResult;
  });

  const recordWorkerThreadFromParent = Effect.fn("BotService.recordWorkerThreadFromParent")(
    function* (input: { readonly parentThreadId: ThreadId; readonly threadId: ThreadId }) {
      if (input.parentThreadId === input.threadId) return;
      const association = yield* store
        .findThreadAssociation(input.parentThreadId)
        .pipe(Effect.orElseSucceed(() => null));
      if (association === null) return;
      yield* store
        .recordThreadAssociation({
          threadId: input.threadId,
          botId: association.botId,
          kind: "worker",
          contextHash: null,
        })
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Could not associate a worker thread with its bot.", {
              botId: association.botId,
              threadId: input.threadId,
              cause,
            }),
          ),
        );
    },
  );

  return BotService.of({
    list: store.list,
    get: store.get,
    find: store.find,
    subscribe: store.subscribe,
    upsert,
    delete: store.delete,
    readHomeFile: store.readHomeFile,
    writeHomeFile: store.writeHomeFile,
    homeFileRevisions: store.listRevisions,
    send,
    appendMemoryForThread,
    listItems,
    subscribeItems: store.subscribeItems,
    upsertItem,
    deleteItem: store.deleteItem,
    handoffItem: store.handoffItem,
    mention,
    recordWorkerThreadFromParent,
  });
});

export const layer = Layer.effect(BotService, make);
