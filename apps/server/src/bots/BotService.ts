import {
  BOT_DEFAULT_TOOL_POLICY,
  BOT_ITEM_BODY_MAX_CHARS,
  BOT_ITEM_TITLE_MAX_CHARS,
  BotError,
  BotId,
  BotItemId,
  BotLookAroundConfig,
  BotSuggestionId,
  BotUpkeepConfig,
  CommandId,
  MessageId,
  ScheduledTaskId,
  botItemValidationMessage,
  botModelSelectionEquals,
  isBotError,
  type BotDeleteInput,
  type BotDeleteResult,
  type Bot,
  type BotClientRequestId,
  type BotAgentSwitchResult,
  type BotAgentSwitchServiceInput,
  type BotAutomationRunStatus,
  type BotFollowUpPolicy,
  type BotGetResult,
  type BotGroupDelivery,
  type BotGroupId,
  type BotGroupMessageId,
  type BotGroupRoomId,
  type BotHomeFile,
  type BotHomeFileReadInput,
  type BotHomeFileRevisionsInput,
  type BotHomeFileRevisionsResult,
  type BotHomeFileWriteInput,
  type BotImportApplyInput,
  type BotImportApplyResult,
  type BotImportInspectInput,
  type BotImportPlan,
  type BotItem,
  type BotItemDeleteInput,
  type BotItemDeleteResult,
  type BotItemHandoffInput,
  type BotItemHandoffResult,
  type BotItemListInput,
  type BotItemListResult,
  type BotItemReplyInput,
  type BotItemReplyResult,
  type BotItemUpsertResult,
  type BotItemUpsertServiceInput,
  type BotListResult,
  type BotLookAroundGetInput,
  type BotLookAroundReadOnly,
  type BotLookAroundRunInput,
  type BotLookAroundRunResult,
  type BotLookAroundSetInput,
  type BotLookAroundView,
  type BotMemoryAppendInput,
  type BotMemoryAppendResult,
  type BotMentionResult,
  type BotMentionServiceInput,
  type BotMutationResult,
  type BotRun,
  type BotRunId,
  type BotRunListInput,
  type BotRunListResult,
  type BotRunStatus,
  type BotSendResult,
  type BotSendServiceInput,
  type BotSkillDeleteInput,
  type BotSkillDeleteResult,
  type BotSkillListInput,
  type BotSkillListResult,
  type BotSkillReadInput,
  type BotSkillReadResult,
  type BotSkillWriteInput,
  type BotSkillWriteResult,
  type BotSuggestionConvertInput,
  type BotSuggestionConvertResult,
  type BotSuggestion,
  type BotSuggestionCreateInput,
  type BotSuggestionCreateResult,
  type BotSuggestionDismissInput,
  type BotSuggestionDismissResult,
  type BotSuggestionEvidence,
  type BotSuggestionListInput,
  type BotSuggestionListResult,
  type BotSuggestionUpdateInput,
  type BotSuggestionUpdateResult,
  type BotTemplateCreateInput,
  type BotTemplateCreateResult,
  type BotTemplateListInput,
  type BotTemplateListResult,
  type BotTemplatePreviewInput,
  type BotTemplatePreviewResult,
  type BotTemplateTaskSchedule,
  type BotToolCapability,
  type BotToolPolicy,
  type BotToolPolicyEnforcement,
  type BotToolPolicyGetInput,
  type BotToolPolicyResult,
  type BotToolPolicySetInput,
  type BotUpkeepApplyInput,
  type BotUpkeepGetInput,
  type BotUpkeepRunInput,
  type BotUpkeepRunResult,
  type BotUpkeepSetInput,
  type BotUpkeepUndoInput,
  type BotUpkeepUndoResult,
  type BotUpkeepView,
  type BotUpsertServiceInput,
  type OrchestrationV2Actor,
  type OrchestrationV2CreationSource,
  type OrchestrationV2RunStatus,
  type OrchestrationV2ServerCommand,
  type OrchestrationV2ThreadProjection,
  type ProviderInteractionMode,
  type ProjectId,
  type RunId,
  type RuntimeMode,
  type ThreadId,
} from "@t3tools/contracts";
import { latestRootProviderFailure } from "@t3tools/shared/orchestrationV2ThreadError";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import {
  DispatchModeLimit,
  type DispatchModeRefusal,
} from "../orchestration-v2/DispatchModeLimit.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as ServerSettings from "../serverSettings.ts";
import {
  botToolDeniedReason,
  botToolPolicyValidationMessage,
  defaultLookAroundConfig,
  defaultUpkeepConfig,
  lookAroundDue,
  memoryProposalValidationMessage,
  nextLookAroundRunAt,
  nextUpkeepRunAt,
  resolveEffectiveToolPolicy,
  upkeepDue,
  type BotAutomationSweepOutcome,
  type BotAutomationSweepResult,
} from "./automation.ts";
import * as BotStore from "./BotStore.ts";
import { formatBotContextWithinLimit } from "./context.ts";
import { inspectBotImport } from "./import.ts";
import {
  answerablePendingRuntimeRequest,
  mapItemReplyToRuntimeResponse,
  unownedAnswerablePendingRuntimeRequest,
} from "./itemReplyRuntime.ts";
import { isValidBotSkillName } from "./skills.ts";
import { findBotTemplate, templatePreview, templateSummary, BOT_TEMPLATES } from "./templates.ts";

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
const BOT_RUN_OUTCOME_WAIT_MS = 24 * 60 * 60 * 1_000;

const mapRunStatus = (status: OrchestrationV2RunStatus): BotRunStatus => {
  switch (status) {
    case "completed":
      return "succeeded";
    case "failed":
      return "failed";
    case "cancelled":
    case "interrupted":
    case "rolled_back":
      return "cancelled";
    case "waiting":
      return "waiting";
    case "queued":
      return "queued";
    case "preparing":
    case "starting":
    case "running":
      return "running";
  }
};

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

export interface BotSendOptions {
  readonly modeCeiling?: {
    readonly runtimeMode: RuntimeMode;
    readonly interactionMode: ProviderInteractionMode;
  };
  readonly createdBy?: OrchestrationV2Actor;
  readonly creationSource?: OrchestrationV2CreationSource;
  readonly sourceKind?: BotStore.BotRunRecordInput["sourceKind"];
}

export interface BotGroupMemberRunInput {
  readonly botId: BotId;
  readonly groupId: BotGroupId;
  readonly roomId: BotGroupRoomId;
  readonly groupMessageId?: BotGroupMessageId;
  readonly prompt: string;
  readonly followUpPolicy: BotFollowUpPolicy;
  readonly sourceKind: BotStore.BotRunRecordInput["sourceKind"];
  readonly sourceTaskId?: ScheduledTaskId;
  readonly sourceThreadId?: ThreadId;
  readonly clientRequestId?: BotClientRequestId;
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
    readonly switchAgent: (
      input: BotAgentSwitchServiceInput,
      options?: BotSendOptions,
    ) => Effect.Effect<BotAgentSwitchResult, BotError>;
    readonly listRuns: (input: BotRunListInput) => Effect.Effect<BotRunListResult, BotError>;
    readonly subscribeRuns: (input: BotRunListInput) => Stream.Stream<BotRunListResult, BotError>;
    readonly appendMemoryForThread: (
      input: BotMemoryAppendInput & { readonly threadId: ThreadId },
    ) => Effect.Effect<BotMemoryAppendResult, BotError>;
    readonly listItems: (input: BotItemListInput) => Effect.Effect<BotItemListResult, BotError>;
    readonly findItem: (itemId: BotItem["id"]) => Effect.Effect<BotItem | null, BotError>;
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
      options?: BotSendOptions,
    ) => Effect.Effect<BotItemHandoffResult, BotError>;
    readonly replyItem: (input: BotItemReplyInput) => Effect.Effect<BotItemReplyResult, BotError>;
    readonly mention: (
      input: BotMentionServiceInput,
      options?: BotSendOptions,
    ) => Effect.Effect<BotMentionResult, BotError>;
    readonly runGroupMember: (
      input: BotGroupMemberRunInput,
      options?: BotSendOptions,
    ) => Effect.Effect<BotGroupDelivery, BotError>;
    readonly getLookAround: (
      input: BotLookAroundGetInput,
    ) => Effect.Effect<BotLookAroundView, BotError>;
    readonly setLookAround: (
      input: BotLookAroundSetInput,
    ) => Effect.Effect<BotLookAroundView, BotError>;
    readonly runLookAround: (
      input: BotLookAroundRunInput,
    ) => Effect.Effect<BotLookAroundRunResult, BotError>;
    readonly listSuggestions: (
      input: BotSuggestionListInput,
    ) => Effect.Effect<BotSuggestionListResult, BotError>;
    readonly subscribeSuggestions: (
      input: BotSuggestionListInput,
    ) => Stream.Stream<BotSuggestionListResult, BotError>;
    readonly createSuggestion: (
      input: BotSuggestionCreateInput,
    ) => Effect.Effect<BotSuggestionCreateResult, BotError>;
    readonly updateSuggestion: (
      input: BotSuggestionUpdateInput,
    ) => Effect.Effect<BotSuggestionUpdateResult, BotError>;
    readonly dismissSuggestion: (
      input: BotSuggestionDismissInput,
    ) => Effect.Effect<BotSuggestionDismissResult, BotError>;
    readonly findSuggestion: (
      suggestionId: BotSuggestionId,
    ) => Effect.Effect<BotSuggestion | null, BotError>;
    readonly convertSuggestion: (
      input: BotSuggestionConvertInput,
      options?: BotSendOptions,
    ) => Effect.Effect<BotSuggestionConvertResult, BotError>;
    readonly getUpkeep: (input: BotUpkeepGetInput) => Effect.Effect<BotUpkeepView, BotError>;
    readonly setUpkeep: (input: BotUpkeepSetInput) => Effect.Effect<BotUpkeepView, BotError>;
    readonly runUpkeep: (input: BotUpkeepRunInput) => Effect.Effect<BotUpkeepRunResult, BotError>;
    /** Runs due look-around and memory upkeep for all bots; registered on the scheduler. */
    readonly runDueBotAutomations: () => Effect.Effect<BotAutomationSweepResult, BotError>;
    readonly applyUpkeepProposal: (
      input: BotUpkeepApplyInput,
    ) => Effect.Effect<BotUpkeepRunResult, BotError>;
    readonly undoUpkeep: (
      input: BotUpkeepUndoInput,
    ) => Effect.Effect<BotUpkeepUndoResult, BotError>;
    readonly listTemplates: (
      input: BotTemplateListInput,
    ) => Effect.Effect<BotTemplateListResult, BotError>;
    readonly previewTemplate: (
      input: BotTemplatePreviewInput,
    ) => Effect.Effect<BotTemplatePreviewResult, BotError>;
    readonly createFromTemplate: (
      input: BotTemplateCreateInput,
    ) => Effect.Effect<BotTemplateCreateResult, BotError>;
    readonly inspectImport: (
      input: BotImportInspectInput,
    ) => Effect.Effect<BotImportPlan, BotError>;
    readonly applyImport: (
      input: BotImportApplyInput,
    ) => Effect.Effect<BotImportApplyResult, BotError>;
    readonly listSkills: (input: BotSkillListInput) => Effect.Effect<BotSkillListResult, BotError>;
    readonly readSkill: (input: BotSkillReadInput) => Effect.Effect<BotSkillReadResult, BotError>;
    readonly writeSkill: (
      input: BotSkillWriteInput,
    ) => Effect.Effect<BotSkillWriteResult, BotError>;
    readonly deleteSkill: (
      input: BotSkillDeleteInput,
    ) => Effect.Effect<BotSkillDeleteResult, BotError>;
    readonly getToolPolicy: (
      input: BotToolPolicyGetInput,
    ) => Effect.Effect<BotToolPolicyResult, BotError>;
    readonly setToolPolicy: (
      input: BotToolPolicySetInput,
    ) => Effect.Effect<BotToolPolicyResult, BotError>;
    readonly assertToolAllowed: (input: {
      readonly botId?: BotId;
      readonly threadId?: ThreadId;
      readonly toolName?: string;
      readonly capability: BotToolCapability;
      readonly write: boolean;
    }) => Effect.Effect<void, BotError>;
    readonly threadBotId: (threadId: ThreadId) => Effect.Effect<BotId | null, BotError>;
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
  const textGeneration = yield* TextGeneration.TextGeneration;
  const digest = yield* Digest.Digest;
  const random = yield* SecureRandom.SecureRandom;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const serviceScope = yield* Effect.scope;
  const scheduler = yield* Scheduler.Scheduler;
  const sendLocks = yield* KeyedLock.make<BotId>();
  const itemReplyLocks = yield* KeyedLock.make<BotItemId>();
  const itemRequestReconcileLocks = yield* KeyedLock.make<"item-request-associations">();
  const activeRunStatuses = new Set<BotRunStatus>(["queued", "running", "waiting", "needs_you"]);
  const sweepRunning = yield* Ref.make(false);
  const scheduledTasks = yield* ScheduledTaskService.ScheduledTaskService;
  const encodeLookAroundConfig = Schema.encodeEffect(Schema.fromJsonString(BotLookAroundConfig));
  const decodeLookAroundConfig = Schema.decodeUnknownEffect(
    Schema.fromJsonString(BotLookAroundConfig),
  );
  const validateLookAroundConfig = Schema.decodeUnknownEffect(BotLookAroundConfig);
  const encodeUpkeepConfig = Schema.encodeEffect(Schema.fromJsonString(BotUpkeepConfig));
  const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
  const decodeUpkeepConfig = Schema.decodeUnknownEffect(Schema.fromJsonString(BotUpkeepConfig));
  const validateUpkeepConfig = Schema.decodeUnknownEffect(BotUpkeepConfig);
  const nowLocal = DateTime.withCurrentZoneLocal(DateTime.nowInCurrentZone);

  const lookAroundReadOnly = {
    mode: "server-read-only",
    enforcedBy:
      "BotService collects local bot data with store reads only; no provider turn or tools are started.",
    constraints: [
      "Reads local bot items, runs, suggestions, and project thread metadata only.",
      "Does not read credentials or call external services.",
      "Model-authored suggestions arrive through separate structured tool calls.",
    ],
  } as const satisfies BotLookAroundReadOnly;

  const toolPolicyEnforcement = {
    enforced: [
      "Bot MCP toolkit handlers check readOnly, allowedTools, and allowedCapabilities before acting.",
      "Look-around runs a server-side read-only pipeline without provider tools.",
      "Memory upkeep applies validated proposals only to memory.md through the bot store.",
    ],
    sandboxDependent: [
      "Provider-native shell, file, and network tools are not filtered by this policy; rely on the provider runtime mode and sandbox.",
      "T3 built-in thread tools (t3_thread_*) are not filtered by per-bot policy; rely on MCP access scopes and grants.",
      "Per-bot external MCP server filtering is not available in this environment.",
    ],
  } as const satisfies BotToolPolicyEnforcement;

  const botsEnabled = Effect.fn("BotService.botsEnabled")(function* () {
    const settings = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
    if (Option.isNone(settings)) return true;
    return yield* settings.value.getSettings.pipe(
      Effect.map((current) => current.botsEnabled),
      Effect.orElseSucceed(() => false),
    );
  });

  const hashKey = (value: string) =>
    digest
      .digestHex(Digest.sha256, new TextEncoder().encode(value))
      .pipe(Effect.mapError((cause) => new BotError({ reason: "storage", cause })));

  const iso = (value: DateTime.DateTime) => DateTime.formatIso(DateTime.toUtc(value));
  const nowIso = DateTime.now.pipe(Effect.map(iso));

  const recordRunBestEffort = Effect.fnUntraced(function* (input: BotStore.BotRunRecordInput) {
    yield* store
      .recordRun(input)
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not record a bot run.", { botId: input.botId, cause }),
        ),
      );
  });

  const trackRunOutcome = Effect.fn("BotService.trackRunOutcome")(function* (input: {
    readonly botId: BotId;
    readonly commandId: CommandId;
    readonly projectId: ProjectId;
    readonly threadId: ThreadId;
    readonly messageId: MessageId;
    readonly runId: RunId;
  }) {
    const finishRun = Effect.fn("BotService.finishRun")(function* (
      status: BotRunStatus,
      options?: { readonly error?: string; readonly finishedAt?: string },
    ) {
      const finishedAt = options?.finishedAt ?? (yield* nowIso);
      yield* store
        .finishRun({
          botId: input.botId,
          commandId: input.commandId,
          status,
          finishedAt,
          ...(options?.error === undefined ? {} : { error: options.error }),
        })
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Could not finish a bot run.", {
              botId: input.botId,
              cause,
            }),
          ),
        );
    });
    const outcome = yield* Effect.exit(
      Effect.gen(function* () {
        const waited = yield* threadManagement.waitForThread({
          projectId: input.projectId,
          threadId: input.threadId,
          runId: input.runId,
          timeoutMs: BOT_RUN_OUTCOME_WAIT_MS,
        });
        if (
          waited.timedOut ||
          waited.run === null ||
          !ThreadManagementService.isTerminalRunStatus(waited.run.status)
        ) {
          return yield* Effect.fail("Timed out waiting for the bot run to finish.");
        }
        return waited.run;
      }),
    );
    if (Exit.isFailure(outcome)) {
      const failure = Cause.squash(outcome.cause);
      yield* Effect.logWarning("Could not track a bot run outcome.", {
        botId: input.botId,
        threadId: input.threadId,
        cause: outcome.cause,
      });
      yield* finishRun("failed", {
        error: typeof failure === "string" ? failure : "Could not track the bot run.",
      });
      return;
    }
    const run = outcome.value;
    let error: string | undefined;
    if (run.status === "failed") {
      const details = yield* Effect.exit(
        threadManagement.getProjectThreadRecords(
          { projectId: input.projectId, threadId: input.threadId },
          ["turnItems"],
          {
            messageIds: [input.messageId],
            turnItemRunId: run.id,
            turnItemTypes: ["error"],
            turnItemStatuses: ["failed"],
          },
        ),
      );
      error = Exit.isSuccess(details)
        ? (latestRootProviderFailure(run, details.value.turnItems)?.message ?? "The run failed.")
        : "The run failed.";
    }
    yield* finishRun(mapRunStatus(run.status), error === undefined ? undefined : { error });
  });

  const trackRunOutcomeBestEffort = (input: {
    readonly botId: BotId;
    readonly commandId: CommandId;
    readonly projectId: ProjectId;
    readonly threadId: ThreadId;
    readonly messageId: MessageId;
    readonly runId: RunId;
  }) =>
    trackRunOutcome(input).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not track a bot run outcome.", {
          botId: input.botId,
          cause,
        }),
      ),
      Effect.forkIn(serviceScope),
      Effect.asVoid,
    );

  const finishMissingRun = Effect.fn("BotService.finishMissingRun")(function* (input: {
    readonly botId: BotId;
    readonly commandId: CommandId;
  }) {
    yield* store
      .finishRun({
        botId: input.botId,
        commandId: input.commandId,
        status: "failed",
        finishedAt: yield* nowIso,
        error: "The bot run was not found.",
      })
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not finish a missing bot run.", {
            botId: input.botId,
            cause,
          }),
        ),
      );
  });

  const failInterruptedRun = Effect.fn("BotService.failInterruptedRun")(function* (run: BotRun) {
    yield* store
      .finishRun({
        botId: run.botId,
        commandId: run.commandId,
        status: "failed",
        finishedAt: yield* nowIso,
        error: "Run was interrupted by a server restart.",
      })
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not mark an unrecoverable bot run failed.", {
            botId: run.botId,
            commandId: run.commandId,
            cause,
          }),
        ),
      );
  });

  const readThreadProjection = Effect.fn("BotService.readThreadProjection")(function* (
    threadId: ThreadId,
  ) {
    return yield* threadManagement
      .getThreadProjection(threadId)
      .pipe(
        Effect.catch((cause) =>
          Effect.logDebug("Could not read a bot thread projection.", { threadId, cause }).pipe(
            Effect.as(null),
          ),
        ),
      );
  });

  const readThreadProjectionForReply = Effect.fn("BotService.readThreadProjectionForReply")(
    function* (threadId: ThreadId) {
      return yield* threadManagement.getThreadProjection(threadId).pipe(
        Effect.map((projection) => ({ _tag: "loaded" as const, projection })),
        Effect.catchCause((cause) =>
          Effect.logDebug("Could not read a bot thread projection for a reply.", {
            threadId,
            cause,
          }).pipe(Effect.as({ _tag: "failed" as const, cause: Cause.squash(cause) })),
        ),
      );
    },
  );

  const isWaitingItem = (item: Pick<BotItem, "status">) =>
    item.status === "waiting" || item.status === "needs_you";

  const syncItemRequestAssociation = Effect.fn("BotService.syncItemRequestAssociation")(function* (
    item: BotItem,
  ) {
    yield* itemReplyLocks.withLock(
      item.id,
      Effect.gen(function* () {
        const current = yield* store.findItem(item.id);
        if (current === null || !isWaitingItem(current) || current.sourceThreadId === undefined) {
          return;
        }
        const existingAssociation = yield* store.findItemRequest(current.id);
        if (existingAssociation !== null) {
          if (existingAssociation.threadId === current.sourceThreadId) return;
          yield* store
            .setItemRequestAssociation({ itemId: current.id, association: null })
            .pipe(Effect.ignore);
        }
        const projection = yield* readThreadProjection(current.sourceThreadId);
        if (projection === null) return;
        const claims = yield* store.listRuntimeRequestClaims();
        const claimed = new Set(
          claims
            .filter((claim) => !(claim.ownerKind === "bot" && claim.ownerId === current.id))
            .map((claim) => claim.requestId),
        );
        const pending = unownedAnswerablePendingRuntimeRequest(projection, claimed);
        if (pending === null) return;
        yield* store
          .setItemRequestAssociation({
            itemId: current.id,
            association: {
              threadId: current.sourceThreadId,
              requestId: pending.request.id,
            },
          })
          .pipe(Effect.ignore);
      }),
    );
  });

  const reconcileItemRequestAssociations = Effect.fn("BotService.reconcileItemRequestAssociations")(
    function* (botId?: BotId) {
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
                Effect.logDebug("Could not read a bot thread projection.", {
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
          const associations = yield* store.listItemRequestAssociations();
          const claims = yield* store.listRuntimeRequestClaims();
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
            if (botId !== undefined && association.item.botId !== botId) continue;
            const key = `${association.threadId}\u0000${association.requestId}`;
            const owner = claimOwners.get(key);
            const valid =
              association.item.sourceThreadId === association.threadId &&
              owner?.ownerKind === "bot" &&
              owner.ownerId === association.item.id;
            if (valid) continue;
            yield* itemReplyLocks
              .withLock(
                association.item.id,
                Effect.gen(function* () {
                  const currentItem = yield* store.findItem(association.item.id);
                  if (currentItem === null || !isWaitingItem(currentItem)) return;
                  const currentAssociation = yield* store.findItemRequest(association.item.id);
                  if (
                    currentAssociation === null ||
                    currentAssociation.threadId !== association.threadId ||
                    currentAssociation.requestId !== association.requestId
                  ) {
                    return;
                  }
                  yield* store
                    .setItemRequestAssociation({ itemId: currentItem.id, association: null })
                    .pipe(Effect.ignore);
                }),
              )
              .pipe(Effect.ignore);
          }
          const freshAssociations = yield* store.listItemRequestAssociations();
          for (const association of freshAssociations) {
            if (botId !== undefined && association.item.botId !== botId) continue;
            yield* itemReplyLocks
              .withLock(
                association.item.id,
                Effect.gen(function* () {
                  const currentItem = yield* store.findItem(association.item.id);
                  if (currentItem === null || !isWaitingItem(currentItem)) return;
                  const currentAssociation = yield* store.findItemRequest(association.item.id);
                  if (
                    currentAssociation === null ||
                    currentAssociation.threadId !== association.threadId ||
                    currentAssociation.requestId !== association.requestId
                  ) {
                    return;
                  }
                  const loaded = yield* loadProjection(association.threadId);
                  if (!loaded.loaded || loaded.projection === null) return;
                  const request = loaded.projection.runtimeRequests.find(
                    (candidate) => candidate.id === association.requestId,
                  );
                  if (request === undefined || request.status === "pending") return;
                  yield* store
                    .reconcileItemRuntimeRequest({
                      itemId: currentItem.id,
                      requestId: association.requestId,
                      status: request.status === "resolved" ? "in_progress" : "open",
                    })
                    .pipe(Effect.ignore);
                }),
              )
              .pipe(Effect.ignore);
          }
          const freshClaims = yield* store.listRuntimeRequestClaims();
          const claimed = new Set(freshClaims.map((claim) => claim.requestId));
          const items = (yield* store.listItems(botId === undefined ? {} : { botId })).items;
          for (const item of items) {
            if (!isWaitingItem(item)) continue;
            yield* itemReplyLocks
              .withLock(
                item.id,
                Effect.gen(function* () {
                  const current = yield* store.findItem(item.id);
                  if (
                    current === null ||
                    !isWaitingItem(current) ||
                    current.sourceThreadId === undefined
                  ) {
                    return;
                  }
                  if ((yield* store.findItemRequest(current.id)) !== null) return;
                  const loaded = yield* loadProjection(current.sourceThreadId);
                  if (!loaded.loaded || loaded.projection === null) return;
                  const pending = unownedAnswerablePendingRuntimeRequest(
                    loaded.projection,
                    claimed,
                  );
                  if (pending === null) return;
                  claimed.add(pending.request.id);
                  yield* store
                    .setItemRequestAssociation({
                      itemId: current.id,
                      association: {
                        threadId: current.sourceThreadId,
                        requestId: pending.request.id,
                      },
                    })
                    .pipe(Effect.ignore);
                }),
              )
              .pipe(Effect.ignore);
          }
        }),
      );
    },
  );

  const reconcileRunsOnStartup = Effect.fn("BotService.reconcileRunsOnStartup")(function* () {
    const activeRuns = yield* store.listActiveRuns();
    for (const run of activeRuns) {
      if (run.threadId === undefined) {
        yield* failInterruptedRun(run);
        continue;
      }
      const records = yield* threadManagement
        .getThreadRecords(run.threadId, ["runs", "messages"], {
          messageRoles: ["user"],
          messageIds: run.sourceMessageId === undefined ? [] : [run.sourceMessageId],
        })
        .pipe(
          Effect.map((projection) => ({ _tag: "loaded" as const, projection })),
          Effect.catchCause((cause) => {
            const error = Cause.squash(cause);
            if (isMissingThreadError(error)) {
              return Effect.succeed({ _tag: "failed" as const, unreadable: false as boolean });
            }
            return Effect.logWarning("Could not read a bot thread during startup recovery.", {
              botId: run.botId,
              threadId: run.threadId,
              cause,
            }).pipe(Effect.as({ _tag: "failed" as const, unreadable: true as boolean }));
          }),
        );
      if (records._tag === "failed") {
        if (!records.unreadable) {
          yield* failInterruptedRun(run);
        }
        continue;
      }
      const sourceMessage =
        run.sourceMessageId === undefined
          ? undefined
          : (records.projection.messages ?? []).find(
              (candidate) => candidate.id === run.sourceMessageId,
            );
      const orchestrationRun =
        run.sourceMessageId === undefined
          ? records.projection.runs.toSorted((left, right) => right.ordinal - left.ordinal)[0]
          : (records.projection.runs.findLast(
              (candidate) => candidate.userMessageId === run.sourceMessageId,
            ) ??
            (sourceMessage?.runId == null
              ? undefined
              : records.projection.runs.find((candidate) => candidate.id === sourceMessage.runId)));
      if (orchestrationRun === undefined) {
        yield* failInterruptedRun(run);
        continue;
      }
      if (ThreadManagementService.isTerminalRunStatus(orchestrationRun.status)) {
        const finishedAt =
          orchestrationRun.completedAt === null ? yield* nowIso : iso(orchestrationRun.completedAt);
        yield* store
          .finishRun({
            botId: run.botId,
            commandId: run.commandId,
            status: mapRunStatus(orchestrationRun.status),
            finishedAt,
            error: orchestrationRun.status === "failed" ? "The run failed." : null,
          })
          .pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Could not reconcile a terminal bot run on startup.", {
                botId: run.botId,
                commandId: run.commandId,
                cause,
              }),
            ),
          );
        continue;
      }
      yield* trackRunOutcomeBestEffort({
        botId: run.botId,
        commandId: run.commandId,
        projectId: records.projection.thread.projectId,
        threadId: run.threadId,
        messageId: run.sourceMessageId ?? orchestrationRun.userMessageId,
        runId: orchestrationRun.id,
      });
    }
  });

  yield* reconcileRunsOnStartup().pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("Could not reconcile active bot runs on startup.", { cause }),
    ),
  );
  yield* reconcileItemRequestAssociations().pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("Could not reconcile waiting bot item requests on startup.", { cause }),
    ),
  );
  yield* Effect.forkIn(
    threadManagement.streamDomainEvents.pipe(
      Stream.filter((event) => event.type === "runtime-request.updated"),
      Stream.runForEach(() =>
        reconcileItemRequestAssociations().pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Could not reconcile waiting bot item requests.", { cause }),
          ),
        ),
      ),
      Effect.catchCause((cause) =>
        Effect.logWarning("Bot item request reconciliation stream stopped.", { cause }),
      ),
    ),
    serviceScope,
  );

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

  const syncHomeThreadModes = Effect.fn("BotService.syncHomeThreadModes")(function* (input: {
    readonly botId: BotId;
    readonly threadId: ThreadId;
    readonly shellRuntimeMode: RuntimeMode | null;
    readonly shellInteractionMode: ProviderInteractionMode | null;
    readonly runtimeMode: RuntimeMode;
    readonly interactionMode: ProviderInteractionMode;
    readonly commandIdFor: (
      suffix: "runtime-mode" | "interaction-mode",
    ) => Effect.Effect<CommandId>;
    readonly failureReason: "agent_switch_failed" | "send_failed";
  }) {
    const dispatch = (command: OrchestrationV2ServerCommand) =>
      threadManagement
        .dispatch(command)
        .pipe(
          Effect.mapError((cause) =>
            isBotError(cause)
              ? cause
              : new BotError({ reason: input.failureReason, botId: input.botId, cause }),
          ),
        );
    if ((input.shellRuntimeMode ?? "approval-required") !== input.runtimeMode) {
      yield* dispatch({
        type: "thread.runtime-mode.set",
        commandId: yield* input.commandIdFor("runtime-mode"),
        threadId: input.threadId,
        runtimeMode: input.runtimeMode,
      });
    }
    if ((input.shellInteractionMode ?? "plan") !== input.interactionMode) {
      yield* dispatch({
        type: "thread.interaction-mode.set",
        commandId: yield* input.commandIdFor("interaction-mode"),
        threadId: input.threadId,
        interactionMode: input.interactionMode,
      });
    }
  });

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

  const deleteBot = Effect.fn("BotService.delete")(function* (input: BotDeleteInput) {
    const bot = yield* store.find(input.botId);
    if (bot === null) return yield* store.delete(input);
    const activeRuns = (yield* store.listRuns({ botId: input.botId, limit: 200 })).runs.filter(
      (run) => activeRunStatuses.has(run.status) && run.threadId !== undefined,
    );
    const runsByThread = new Map<ThreadId, Set<string>>();
    for (const run of activeRuns) {
      if (run.threadId === undefined || run.sourceMessageId === undefined) continue;
      const threadId = run.threadId as ThreadId;
      const sourceMessageIds = runsByThread.get(threadId) ?? new Set<string>();
      sourceMessageIds.add(run.sourceMessageId);
      runsByThread.set(threadId, sourceMessageIds);
    }
    for (const [threadId, sourceMessageIds] of runsByThread) {
      const records = yield* threadManagement
        .getProjectThreadRecords({ projectId: bot.homeProjectId, threadId }, ["runs"])
        .pipe(
          Effect.map((projection) => projection.runs),
          Effect.catchCause((cause) =>
            Effect.logWarning("Could not read work for a deleted bot's thread.", {
              botId: input.botId,
              threadId,
              cause,
            }).pipe(Effect.as(null)),
          ),
        );
      if (records === null) continue;
      const ownedRuns = records.filter((run) => sourceMessageIds.has(run.userMessageId));
      for (const run of ownedRuns) {
        if (run.status !== "queued") continue;
        yield* threadManagement
          .dispatch({
            type: "queued-run.cancel",
            commandId: CommandId.make(`bot-deleted:${yield* random.uuidV4()}:${run.id}`),
            threadId,
            runId: run.id,
          })
          .pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Could not cancel queued work for a deleted bot.", {
                botId: input.botId,
                threadId,
                runId: run.id,
                cause,
              }),
            ),
          );
      }
      const latestActive = records
        .filter((run) => ThreadManagementService.isActiveRun(run))
        .toSorted((left, right) => right.ordinal - left.ordinal)[0];
      if (latestActive === undefined || !ownedRuns.some((run) => run.id === latestActive.id)) {
        continue;
      }
      yield* threadManagement
        .interruptThread({
          projectId: bot.homeProjectId,
          commandId: CommandId.make(`bot-deleted:${yield* random.uuidV4()}`),
          threadId,
          runId: latestActive.id,
          reason: "Bot was deleted.",
        })
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Could not interrupt a deleted bot's active thread.", {
              botId: input.botId,
              threadId,
              cause,
            }),
          ),
        );
    }
    const deleted = yield* store.delete(input);
    yield* scheduledTasks.clearBotTasks({ botId: input.botId }).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not clean up a deleted bot's automations.", {
          botId: input.botId,
          cause,
        }),
      ),
    );
    return deleted;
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
    return yield* sendLocks.withLock(
      botId,
      Effect.gen(function* () {
        const existing = yield* store.find(botId);
        const modesChanged =
          existing !== null &&
          (existing.runtimeMode !== input.runtimeMode ||
            existing.interactionMode !== input.interactionMode);
        if (
          existing !== null &&
          modesChanged &&
          existing.homeProjectId === input.homeProjectId &&
          typeof existing.homeThreadId === "string"
        ) {
          const homeThreadId = existing.homeThreadId;
          const shell = yield* threadManagement
            .getThreadShell(homeThreadId)
            .pipe(Effect.orElseSucceed(() => null));
          const association = yield* store.findThreadAssociation(homeThreadId);
          const ownedByOtherBot = association !== null && association.botId !== existing.id;
          if (
            shell !== null &&
            shell.deletedAt === null &&
            shell.archivedAt === null &&
            shell.projectId === existing.homeProjectId &&
            !ownedByOtherBot
          ) {
            yield* syncHomeThreadModes({
              botId: existing.id,
              threadId: homeThreadId,
              shellRuntimeMode: shell.runtimeMode ?? null,
              shellInteractionMode: shell.interactionMode ?? null,
              runtimeMode: input.runtimeMode,
              interactionMode: input.interactionMode,
              commandIdFor: (suffix) =>
                input.commandId === undefined
                  ? random
                      .uuidV4()
                      .pipe(Effect.map((uuid) => CommandId.make(`bot-home-mode:${uuid}:${suffix}`)))
                  : Effect.succeed(CommandId.make(`${input.commandId}:${suffix}`)),
              failureReason: "agent_switch_failed",
            });
          }
        }
        return yield* store.upsert({
          ...input,
          createdBy: input.createdBy ?? "user",
          creationSource: input.creationSource ?? "web",
          id: botId,
        });
      }),
    );
  });

  const sendUnlocked = Effect.fn("BotService.send")(function* (
    input: BotSendServiceInput,
    options?: BotSendOptions,
    runContext?: {
      readonly sourceKind: BotStore.BotRunRecordInput["sourceKind"];
      readonly itemId?: BotItem["id"];
    },
  ) {
    const bot = yield* store.find(input.botId);
    if (bot === null) {
      return yield* new BotError({ reason: "not_found", botId: input.botId });
    }
    if (!(yield* botsEnabled())) {
      return yield* new BotError({ reason: "bots_disabled", botId: bot.id });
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
      const ownedByOtherBot = existingAssociation !== null && existingAssociation.botId !== bot.id;
      if (
        shell !== null &&
        shell.deletedAt === null &&
        shell.archivedAt === null &&
        shell.projectId === bot.homeProjectId &&
        !ownedByOtherBot
      ) {
        if (
          ceiling !== undefined &&
          (runtimeRank(ceiling.runtimeMode) < runtimeRank(bot.runtimeMode) ||
            interactionRank(ceiling.interactionMode) < interactionRank(bot.interactionMode))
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
        yield* syncHomeThreadModes({
          botId: bot.id,
          threadId: existingHomeThreadId,
          shellRuntimeMode: shell.runtimeMode ?? null,
          shellInteractionMode: shell.interactionMode ?? null,
          runtimeMode,
          interactionMode,
          commandIdFor: (suffix) => Effect.succeed(CommandId.make(`${commandId}:${suffix}`)),
          failureReason: "send_failed",
        });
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
        yield* recordRunBestEffort({
          botId: bot.id,
          sourceKind: runContext?.sourceKind ?? "manual",
          ...(runContext?.itemId === undefined ? {} : { itemId: runContext.itemId }),
          sourceMessageId: messageId,
          commandId,
          threadId: existingHomeThreadId,
          modelSelection: bot.modelSelection,
          contextHash: snapshot.hash,
          status: mapRunStatus(sent.run.status),
          startedAt: yield* nowIso,
        });
        yield* trackRunOutcomeBestEffort({
          botId: bot.id,
          commandId,
          projectId: bot.homeProjectId,
          threadId: existingHomeThreadId,
          messageId,
          runId: sent.run.id,
        });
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
          isBotError(cause) ? cause : new BotError({ reason: "send_failed", botId: bot.id, cause }),
        ),
      );
    yield* store.setHomeThread({
      botId: bot.id,
      threadId: launched.threadId,
      contextHash: snapshot.hash,
    });
    const run = launched.projection.runs.toSorted((left, right) => right.ordinal - left.ordinal)[0];
    yield* recordRunBestEffort({
      botId: bot.id,
      sourceKind: runContext?.sourceKind ?? "manual",
      ...(runContext?.itemId === undefined ? {} : { itemId: runContext.itemId }),
      sourceMessageId: messageId,
      commandId,
      threadId: launched.threadId,
      modelSelection: bot.modelSelection,
      contextHash: snapshot.hash,
      status: mapRunStatus(run?.status ?? "queued"),
      startedAt: yield* nowIso,
    });
    if (run === undefined) {
      yield* finishMissingRun({ botId: bot.id, commandId });
    } else {
      yield* trackRunOutcomeBestEffort({
        botId: bot.id,
        commandId,
        projectId: bot.homeProjectId,
        threadId: launched.threadId,
        messageId,
        runId: run.id,
      });
    }
    return {
      botId: bot.id,
      threadId: launched.threadId,
      messageId,
      runId: run?.id ?? null,
      status: run?.status ?? "queued",
      delivery: "started",
    } satisfies BotSendResult;
  });

  const send = (input: BotSendServiceInput, options?: BotSendOptions) =>
    sendLocks.withLock(input.botId, sendUnlocked(input, options));

  const switchAgent = Effect.fn("BotService.switchAgent")(function* (
    input: BotAgentSwitchServiceInput,
    options?: BotSendOptions,
  ) {
    return yield* sendLocks.withLock(
      input.botId,
      Effect.gen(function* () {
        const bot = yield* store.find(input.botId);
        if (bot === null) {
          return yield* new BotError({ reason: "not_found", botId: input.botId });
        }
        if (!(yield* botsEnabled())) {
          return yield* new BotError({ reason: "bots_disabled", botId: bot.id });
        }
        const ceiling = options?.modeCeiling;
        const rejectCeiling = () => new BotError({ reason: "mode_ceiling", botId: input.botId });
        if (
          ceiling !== undefined &&
          ((input.runtimeMode !== undefined &&
            runtimeRank(ceiling.runtimeMode) < runtimeRank(input.runtimeMode)) ||
            (input.interactionMode !== undefined &&
              interactionRank(ceiling.interactionMode) < interactionRank(input.interactionMode)))
        ) {
          return yield* rejectCeiling();
        }
        const modelSelection = input.modelSelection;
        const runtimeMode = input.runtimeMode ?? bot.runtimeMode;
        const interactionMode = input.interactionMode ?? bot.interactionMode;

        let activeHomeThreadId: ThreadId | null = null;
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
            activeHomeThreadId = existingHomeThreadId;
            const shellRuntimeMode = shell.runtimeMode ?? "approval-required";
            const shellInteractionMode = shell.interactionMode ?? "plan";
            if (
              ceiling !== undefined &&
              (runtimeRank(ceiling.runtimeMode) < runtimeRank(shellRuntimeMode) ||
                interactionRank(ceiling.interactionMode) < interactionRank(shellInteractionMode))
            ) {
              return yield* rejectCeiling();
            }
            const stableKey =
              input.clientRequestId === undefined
                ? null
                : yield* hashKey(`bot-switch:${bot.id}:${input.clientRequestId}`);
            const dispatch = (command: OrchestrationV2ServerCommand) =>
              threadManagement
                .dispatch(command)
                .pipe(
                  Effect.mapError((cause) =>
                    isBotError(cause)
                      ? cause
                      : new BotError({ reason: "agent_switch_failed", botId: bot.id, cause }),
                  ),
                );
            const commandIdFor = Effect.fn("BotService.switchAgentCommandId")(function* (
              suffix: string,
            ) {
              if (stableKey !== null) {
                return CommandId.make(`bot-switch:${stableKey.slice(0, 32)}:${suffix}`);
              }
              if (input.commandId !== undefined) {
                return CommandId.make(`${input.commandId}:${suffix}`);
              }
              return CommandId.make(`bot-switch:${suffix}:${yield* random.uuidV4()}`);
            });
            if (!botModelSelectionEquals(shell.modelSelection, modelSelection)) {
              yield* dispatch({
                type: "thread.model-selection.set",
                commandId: yield* commandIdFor("model"),
                threadId: existingHomeThreadId,
                modelSelection,
              });
            }
            if (input.runtimeMode !== undefined && shellRuntimeMode !== runtimeMode) {
              yield* dispatch({
                type: "thread.runtime-mode.set",
                commandId: yield* commandIdFor("runtime"),
                threadId: existingHomeThreadId,
                runtimeMode,
              });
            }
            if (input.interactionMode !== undefined && shellInteractionMode !== interactionMode) {
              yield* dispatch({
                type: "thread.interaction-mode.set",
                commandId: yield* commandIdFor("interaction"),
                threadId: existingHomeThreadId,
                interactionMode,
              });
            }
          }
        }
        const updated = yield* store.updateDefaults({
          botId: bot.id,
          modelSelection,
          ...(input.runtimeMode === undefined ? {} : { runtimeMode }),
          ...(input.interactionMode === undefined ? {} : { interactionMode }),
        });
        return {
          bot: updated.bot,
          threadId: activeHomeThreadId,
          appliedToThread: activeHomeThreadId !== null,
        } satisfies BotAgentSwitchResult;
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
    yield* reconcileItemRequestAssociations(input.botId).pipe(
      Effect.catchCause((cause) =>
        Effect.logDebug("Could not reconcile waiting bot item requests.", {
          botId: input.botId,
          cause,
        }),
      ),
    );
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
    const result = yield* store.upsertItem({
      ...input,
      createdBy: input.createdBy ?? "user",
      creationSource: input.creationSource ?? "web",
      id: itemId,
    });
    yield* syncItemRequestAssociation(result.item).pipe(Effect.ignore);
    return result;
  });

  const handoffPrompt = (item: BotItem, note: string | undefined): string =>
    [
      "# Bot item handoff",
      "",
      `Item: ${item.title} (${item.id})`,
      ...(item.body.trim().length === 0 ? [] : ["", item.body.trim()]),
      ...(item.waitingReason === undefined ? [] : [`Waiting reason: ${item.waitingReason}`]),
      ...(note === undefined ? [] : [`Handoff note: ${note}`]),
      "",
      "Continue working on this item in the bot home chat, and update its status with the bot item tools.",
    ].join("\n");

  const handoffItem = Effect.fn("BotService.handoffItem")(function* (
    input: BotItemHandoffInput,
    options?: BotSendOptions,
  ) {
    const initial = yield* store.findItem(input.itemId);
    if (initial === null) return yield* new BotError({ reason: "item_not_found" });
    return yield* sendLocks.withLock(
      initial.botId,
      Effect.gen(function* () {
        const current = yield* store.findItem(input.itemId);
        if (current === null) return yield* new BotError({ reason: "item_not_found" });
        if (input.clientRequestId !== undefined) {
          const existing = yield* store.findHandoff({
            itemId: input.itemId,
            clientRequestId: input.clientRequestId,
          });
          if (existing !== null) {
            const replay = yield* store.handoffItem(input);
            yield* syncItemRequestAssociation(replay.item).pipe(Effect.ignore);
            return replay;
          }
        }
        if (input.to === "bot") {
          const terminal = current.status === "done" || current.status === "closed";
          if (terminal || current.assignee === "bot") {
            return yield* new BotError({ reason: "invalid_handoff", botId: current.botId });
          }
          const trimmedNote = input.note?.trim();
          const note =
            trimmedNote === undefined || trimmedNote.length === 0 ? undefined : trimmedNote;
          const requestKey =
            input.clientRequestId === undefined
              ? yield* random.uuidV4()
              : `item:${input.itemId}:${input.clientRequestId}`;
          yield* sendUnlocked(
            {
              botId: current.botId,
              text: handoffPrompt(current, note),
              clientRequestId: `bot-item-handoff:${requestKey}`,
              createdBy: "user",
              creationSource: "web",
            },
            options,
            { sourceKind: "handoff", itemId: current.id },
          );
        }
        const result = yield* store.handoffItem(input);
        yield* syncItemRequestAssociation(result.item).pipe(Effect.ignore);
        return result;
      }),
    );
  });

  const replyItem = Effect.fn("BotService.replyItem")(function* (input: BotItemReplyInput) {
    const initial = yield* store.findItem(input.itemId);
    if (initial === null) return yield* new BotError({ reason: "item_not_found" });
    return yield* sendLocks.withLock(
      initial.botId,
      itemReplyLocks.withLock(
        initial.id,
        Effect.gen(function* () {
          if (!(yield* botsEnabled())) {
            return yield* new BotError({ reason: "bots_disabled", botId: initial.botId });
          }
          const item = yield* store.findItem(input.itemId);
          if (item === null) return yield* new BotError({ reason: "item_not_found" });
          if (input.clientRequestId !== undefined) {
            const existing = yield* store.findItemReply({
              itemId: item.id,
              clientRequestId: input.clientRequestId,
            });
            if (existing !== null) return existing;
          }
          if (item.status !== "waiting" && item.status !== "needs_you") {
            return yield* new BotError({ reason: "invalid_item", botId: item.botId });
          }
          const text = input.text.trim();
          const claims = yield* store.listRuntimeRequestClaims();
          const storedAssociation = yield* store.findItemRequest(item.id);
          const association =
            storedAssociation !== null &&
            storedAssociation.threadId === item.sourceThreadId &&
            !claims.some(
              (claim) =>
                claim.threadId === storedAssociation.threadId &&
                claim.requestId === storedAssociation.requestId &&
                !(claim.ownerKind === "bot" && claim.ownerId === item.id),
            )
              ? storedAssociation
              : null;
          let pending = null as ReturnType<typeof answerablePendingRuntimeRequest>;
          let requestThreadId: ThreadId | undefined;
          let associatedStatus: string | null = null;
          if (association !== null) {
            const read = yield* readThreadProjectionForReply(association.threadId);
            if (read._tag === "failed") {
              return yield* new BotError({
                reason: "reply_failed",
                botId: item.botId,
                cause: read.cause,
              });
            }
            const projection = read.projection;
            const request = projection?.runtimeRequests.find(
              (candidate) => candidate.id === association.requestId,
            );
            if (request === undefined) {
              associatedStatus = "missing";
            } else if (request.status === "pending") {
              associatedStatus = "pending";
              pending = answerablePendingRuntimeRequest({
                runtimeRequests: [request],
                turnItems: projection?.turnItems ?? [],
              });
              if (pending !== null) requestThreadId = association.threadId;
            } else {
              associatedStatus = request.status;
            }
          } else if (item.sourceThreadId !== undefined) {
            const read = yield* readThreadProjectionForReply(item.sourceThreadId);
            if (read._tag === "failed") {
              return yield* new BotError({
                reason: "reply_failed",
                botId: item.botId,
                cause: read.cause,
              });
            }
            const projection = read.projection;
            if (projection !== null) {
              const claimed = new Set(
                claims
                  .filter((claim) => !(claim.ownerKind === "bot" && claim.ownerId === item.id))
                  .map((claim) => claim.requestId),
              );
              pending = unownedAnswerablePendingRuntimeRequest(projection, claimed);
              if (pending !== null) requestThreadId = item.sourceThreadId;
            }
          }
          if (association !== null && pending === null && associatedStatus === "pending") {
            return yield* new BotError({ reason: "invalid_reply", botId: item.botId });
          }
          if (pending !== null && requestThreadId !== undefined) {
            const mapped = mapItemReplyToRuntimeResponse(pending, text);
            if (mapped === null) {
              return yield* new BotError({ reason: "invalid_reply", botId: item.botId });
            }
            const stableKey =
              input.clientRequestId === undefined
                ? null
                : yield* hashKey(`bot-item-reply:${item.id}:${input.clientRequestId}`);
            const commandId = CommandId.make(
              stableKey === null
                ? `bot-item-reply:${yield* random.uuidV4()}`
                : `bot-item-reply:${stableKey.slice(0, 32)}`,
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
                  isBotError(cause)
                    ? cause
                    : new BotError({ reason: "reply_failed", botId: item.botId, cause }),
                ),
              );
            return yield* store.completeItemReply({
              itemId: item.id,
              ...(input.clientRequestId === undefined
                ? {}
                : { clientRequestId: input.clientRequestId }),
              text,
              payload: { resolvedRuntimeRequestId: pending.request.id },
            });
          }
          const sent = yield* sendUnlocked({
            botId: item.botId,
            text,
            ...(input.clientRequestId === undefined
              ? {}
              : { clientRequestId: input.clientRequestId }),
          });
          return yield* store.completeItemReply({
            itemId: item.id,
            ...(input.clientRequestId === undefined
              ? {}
              : { clientRequestId: input.clientRequestId }),
            text,
            payload: { send: sent },
          });
        }),
      ),
    );
  });

  const mention = Effect.fn("BotService.mention")(function* (
    input: BotMentionServiceInput,
    options?: BotSendOptions,
  ) {
    const bot = yield* store.find(input.targetBotId);
    if (bot === null) {
      return yield* new BotError({ reason: "not_found", botId: input.targetBotId });
    }
    if (!(yield* botsEnabled())) {
      return yield* new BotError({ reason: "bots_disabled", botId: bot.id });
    }
    const sourceShell = yield* threadManagement
      .getThreadShell(input.sourceThreadId)
      .pipe(Effect.orElseSucceed(() => null));
    if (sourceShell === null || sourceShell.deletedAt !== null) {
      return yield* new BotError({ reason: "source_thread_not_found", botId: bot.id });
    }
    if (sourceShell.projectId !== bot.homeProjectId) {
      return yield* new BotError({ reason: "project_mismatch", botId: bot.id });
    }
    yield* assertWorktreeAvailable(bot);
    const snapshot = yield* store.contextSnapshot(bot.id);
    const formatted = formatBotContextWithinLimit(snapshot, input.text);
    if (formatted === null) {
      return yield* new BotError({ reason: "context_too_large", botId: bot.id });
    }
    const { runtimeMode, interactionMode } = resolveModes(bot, options);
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
    const createdBy = input.createdBy ?? "user";
    const creationSource = input.creationSource ?? "web";
    const itemId = BotItemId.make(
      `bot-item-${
        stableKey === null
          ? yield* random.uuidV4()
          : (yield* hashKey(`bot-mention-item:${stableKey}`)).slice(0, 32)
      }`,
    );
    const existingItem = yield* store.findItem(itemId);
    if (existingItem === null) {
      const titleLine =
        input.text
          .split(/\r?\n/)
          .map((line) => line.trim())
          .find((line) => line.length > 0) ?? input.text.trim();
      const title = Array.from(titleLine.replace(/\s+/g, " ")).slice(0, BOT_ITEM_TITLE_MAX_CHARS);
      yield* upsertItem({
        ...(input.clientRequestId === undefined ? {} : { clientRequestId: input.clientRequestId }),
        id: itemId,
        botId: bot.id,
        title: title.join(""),
        body: Array.from(input.text).slice(0, BOT_ITEM_BODY_MAX_CHARS).join(""),
        status: "in_progress",
        sourceThreadId: input.sourceThreadId,
        createdBy,
        creationSource,
      });
    }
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
    yield* recordRunBestEffort({
      botId: bot.id,
      itemId,
      sourceKind: "mention",
      sourceMessageId: messageId,
      sourceThreadId: input.sourceThreadId,
      commandId,
      threadId: launched.threadId,
      modelSelection: bot.modelSelection,
      contextHash: snapshot.hash,
      status: mapRunStatus(run?.status ?? "queued"),
      startedAt: yield* nowIso,
    });
    if (run === undefined) {
      yield* finishMissingRun({ botId: bot.id, commandId });
    } else {
      yield* trackRunOutcomeBestEffort({
        botId: bot.id,
        commandId,
        projectId: bot.homeProjectId,
        threadId: launched.threadId,
        messageId,
        runId: run.id,
      });
    }
    return {
      botId: bot.id,
      threadId: launched.threadId,
      messageId,
      runId: run?.id ?? null,
      status: run?.status ?? "queued",
      delivery: "started",
      sourceThreadId: input.sourceThreadId,
      itemId,
    } satisfies BotMentionResult;
  });

  const recordGroupRunBestEffort = Effect.fnUntraced(function* (input: BotStore.BotRunRecordInput) {
    return yield* store.recordRun(input).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not record a bot run.", {
          botId: input.botId,
          cause,
        }).pipe(Effect.as(null)),
      ),
    );
  });

  const runGroupMember = Effect.fn("BotService.runGroupMember")(function* (
    input: BotGroupMemberRunInput,
    options?: BotSendOptions,
  ) {
    return yield* sendLocks.withLock(
      input.botId,
      Effect.gen(function* () {
        const bot = yield* store.find(input.botId);
        if (bot === null) {
          return yield* new BotError({ reason: "not_found", botId: input.botId });
        }
        if (!(yield* botsEnabled())) {
          return yield* new BotError({ reason: "bots_disabled", botId: bot.id });
        }
        const ceiling = options?.modeCeiling;
        const { runtimeMode, interactionMode } = resolveModes(bot, options);
        const snapshot = yield* store.contextSnapshot(bot.id);
        const createdBy = options?.createdBy ?? "user";
        const creationSource = options?.creationSource ?? "web";
        const stableKey =
          input.clientRequestId === undefined
            ? null
            : yield* hashKey(
                `bot-group-run:${input.groupId}:${input.roomId}:${bot.id}:${input.clientRequestId}`,
              );
        const messageId = MessageId.make(
          stableKey === null
            ? `bot-group-message:${yield* random.uuidV4()}`
            : `bot-group-message:${stableKey.slice(0, 32)}`,
        );
        const commandId = CommandId.make(
          stableKey === null
            ? `bot-group-run:${yield* random.uuidV4()}`
            : `bot-group-run:${stableKey.slice(0, 32)}`,
        );
        const formatted = formatBotContextWithinLimit(snapshot, input.prompt);
        if (formatted === null) {
          return yield* new BotError({ reason: "context_too_large", botId: bot.id });
        }
        const startedAt = yield* nowIso;
        const groupRuns = (yield* store.listRuns({
          botId: bot.id,
          groupId: input.groupId,
          roomId: input.roomId,
          limit: 50,
        })).runs;
        const active = groupRuns.find(
          (run) => activeRunStatuses.has(run.status) && run.threadId !== undefined,
        );
        if (active !== undefined && active.threadId !== undefined) {
          const existingThreadId = active.threadId;
          const shell = yield* threadManagement
            .getThreadShell(existingThreadId)
            .pipe(Effect.orElseSucceed(() => null));
          const association = yield* store.findThreadAssociation(existingThreadId);
          const ownedByOtherBot = association !== null && association.botId !== bot.id;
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
            const storedHash =
              association !== null && association.botId === bot.id
                ? (association.contextHash ?? null)
                : null;
            const inject = storedHash !== snapshot.hash;
            const text = inject ? formatted.text : input.prompt;
            const mode = input.followUpPolicy === "steer" ? "steer" : "queue";
            const refused = yield* Ref.make<DispatchModeRefusal | undefined>(undefined);
            const sent = yield* threadManagement
              .sendToThread({
                projectId: bot.homeProjectId,
                commandId,
                threadId: existingThreadId,
                messageId,
                text,
                attachments: [],
                mode,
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
                threadId: existingThreadId,
                botId: bot.id,
                kind: "worker",
                contextHash: snapshot.hash,
                groupId: input.groupId,
                roomId: input.roomId,
              });
            }
            const recorded = yield* recordGroupRunBestEffort({
              botId: bot.id,
              sourceKind: input.sourceKind,
              ...(input.sourceTaskId === undefined ? {} : { sourceTaskId: input.sourceTaskId }),
              sourceMessageId: messageId,
              ...(input.sourceThreadId === undefined
                ? {}
                : { sourceThreadId: input.sourceThreadId }),
              groupId: input.groupId,
              roomId: input.roomId,
              ...(input.groupMessageId === undefined
                ? {}
                : { groupMessageId: input.groupMessageId }),
              commandId,
              threadId: existingThreadId,
              modelSelection: bot.modelSelection,
              contextHash: snapshot.hash,
              status: mapRunStatus(sent.run.status),
              startedAt,
            });
            yield* trackRunOutcomeBestEffort({
              botId: bot.id,
              commandId,
              projectId: bot.homeProjectId,
              threadId: existingThreadId,
              messageId,
              runId: sent.run.id,
            });
            return {
              botId: bot.id,
              threadId: existingThreadId,
              ...(recorded === null ? {} : { botRunId: recorded.id }),
              runId: sent.run.id,
              status: mapRunStatus(sent.run.status),
              delivery: sent.delivery,
            } satisfies BotGroupDelivery;
          }
        }
        yield* assertWorktreeAvailable(bot);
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
              ...(input.sourceThreadId === undefined
                ? {}
                : { senderThreadId: input.sourceThreadId }),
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
        yield* store.recordThreadAssociation({
          threadId: launched.threadId,
          botId: bot.id,
          kind: "worker",
          contextHash: snapshot.hash,
          sourceThreadId: input.sourceThreadId ?? null,
          groupId: input.groupId,
          roomId: input.roomId,
        });
        const run = launched.projection.runs.toSorted(
          (left, right) => right.ordinal - left.ordinal,
        )[0];
        const status = mapRunStatus(run?.status ?? "queued");
        const recorded = yield* recordGroupRunBestEffort({
          botId: bot.id,
          sourceKind: input.sourceKind,
          ...(input.sourceTaskId === undefined ? {} : { sourceTaskId: input.sourceTaskId }),
          sourceMessageId: messageId,
          ...(input.sourceThreadId === undefined ? {} : { sourceThreadId: input.sourceThreadId }),
          groupId: input.groupId,
          roomId: input.roomId,
          ...(input.groupMessageId === undefined ? {} : { groupMessageId: input.groupMessageId }),
          commandId,
          threadId: launched.threadId,
          modelSelection: bot.modelSelection,
          contextHash: snapshot.hash,
          status,
          startedAt,
        });
        if (run === undefined) {
          yield* finishMissingRun({ botId: bot.id, commandId });
        } else {
          yield* trackRunOutcomeBestEffort({
            botId: bot.id,
            commandId,
            projectId: bot.homeProjectId,
            threadId: launched.threadId,
            messageId,
            runId: run.id,
          });
        }
        return {
          botId: bot.id,
          threadId: launched.threadId,
          ...(recorded === null ? {} : { botRunId: recorded.id }),
          runId: run?.id ?? null,
          status,
          delivery: "started",
        } satisfies BotGroupDelivery;
      }),
    );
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

  const truncateChars = (text: string, max: number) => Array.from(text).slice(0, max).join("");

  const mapConfigError = (botId: BotId) => (cause: unknown) =>
    new BotError({ reason: "invalid_config", botId, cause });

  const recordAutomationRunRecord = Effect.fn("BotService.recordAutomationRunRecord")(
    function* (input: {
      readonly bot: Bot;
      readonly automationKind: "look_around" | "memory_upkeep";
      readonly status: BotRunStatus;
      readonly at: string;
      readonly commandId?: CommandId;
      readonly error?: string;
    }) {
      const commandId =
        input.commandId ?? CommandId.make(`bot-${input.automationKind}:${yield* random.uuidV4()}`);
      const run = yield* store.recordRun({
        botId: input.bot.id,
        sourceKind: "automation",
        automationKind: input.automationKind,
        commandId,
        modelSelection: input.bot.modelSelection,
        status: input.status,
        startedAt: input.at,
        finishedAt: input.at,
        ...(input.error === undefined ? {} : { error: input.error }),
      });
      return run.id;
    },
  );

  const emptyAutomationState = (
    botId: BotId,
    kind: "look_around" | "memory_upkeep",
  ): BotStore.BotAutomationState => ({
    botId,
    kind,
    configJson: "{}",
    lastRunAt: null,
    lastAttemptAt: null,
    lastStatus: null,
    lastReason: null,
    lastRunId: null,
    lastSuggestionCount: null,
    lastAppliedRevision: null,
    lastAppliedAt: null,
    updatedAt: "",
  });

  const lookAroundState = Effect.fn("BotService.lookAroundState")(function* (botId: BotId) {
    const stored = yield* store.getAutomationState({ botId, kind: "look_around" });
    if (stored === null) {
      const config = defaultLookAroundConfig();
      const configJson = yield* encodeLookAroundConfig(config).pipe(
        Effect.mapError(mapConfigError(botId)),
      );
      const saved = yield* store.saveAutomationConfig({
        botId,
        kind: "look_around",
        configJson,
      });
      return { config, state: saved };
    }
    const config = yield* decodeLookAroundConfig(stored.configJson).pipe(
      Effect.mapError(mapConfigError(botId)),
    );
    return { config, state: stored };
  });

  const readLookAroundState = Effect.fn("BotService.readLookAroundState")(function* (botId: BotId) {
    const stored = yield* store.getAutomationState({ botId, kind: "look_around" });
    if (stored === null) {
      return {
        config: defaultLookAroundConfig(),
        state: emptyAutomationState(botId, "look_around"),
      };
    }
    const config = yield* decodeLookAroundConfig(stored.configJson).pipe(
      Effect.mapError(mapConfigError(botId)),
    );
    return { config, state: stored };
  });

  const lookAroundView = Effect.fn("BotService.lookAroundView")(function* (
    botId: BotId,
    config: BotLookAroundConfig,
    state: BotStore.BotAutomationState,
  ) {
    const local = yield* nowLocal;
    const next = config.enabled ? nextLookAroundRunAt(config.cadence, local) : null;
    const lastStatus =
      state.lastStatus === null ? undefined : (state.lastStatus as BotAutomationRunStatus);
    return {
      botId,
      config,
      status: {
        ...(state.lastRunAt === null ? {} : { lastRunAt: state.lastRunAt }),
        ...(lastStatus === undefined ? {} : { lastStatus }),
        ...(state.lastReason === null ? {} : { lastReason: state.lastReason }),
        ...(state.lastSuggestionCount === null
          ? {}
          : { lastSuggestionCount: state.lastSuggestionCount }),
        ...(state.lastRunId === null ? {} : { lastRunId: state.lastRunId as BotRunId }),
        ...(state.lastAttemptAt === null ? {} : { lastAttemptAt: state.lastAttemptAt }),
        readOnly: lookAroundReadOnly,
      },
      nextRunAt: next === null ? null : iso(next),
    } satisfies BotLookAroundView;
  });

  const getLookAround = Effect.fn("BotService.getLookAround")(function* (
    input: BotLookAroundGetInput,
  ) {
    const { config, state } = yield* readLookAroundState(input.botId);
    return yield* lookAroundView(input.botId, config, state);
  });

  const setLookAround = Effect.fn("BotService.setLookAround")(function* (
    input: BotLookAroundSetInput,
  ) {
    const current = yield* lookAroundState(input.botId);
    const config = yield* validateLookAroundConfig({
      enabled: input.enabled ?? current.config.enabled,
      cadence: input.cadence ?? current.config.cadence,
    }).pipe(Effect.mapError(mapConfigError(input.botId)));
    const configJson = yield* encodeLookAroundConfig(config).pipe(
      Effect.mapError(mapConfigError(input.botId)),
    );
    const saved = yield* store.saveAutomationConfig({
      botId: input.botId,
      kind: "look_around",
      configJson,
    });
    return yield* lookAroundView(input.botId, config, saved);
  });

  const isBotBusy = Effect.fn("BotService.isBotBusy")(function* (botId: BotId) {
    const runs = yield* store.listRuns({ botId, limit: 50 });
    return runs.runs.some((run) => activeRunStatuses.has(run.status));
  });

  const effectiveToolPolicyForBot = Effect.fn("BotService.effectiveToolPolicyForBot")(function* (
    botId: BotId,
  ) {
    const policy = yield* store.getToolPolicy(botId);
    return resolveEffectiveToolPolicy(policy ?? BOT_DEFAULT_TOOL_POLICY);
  });

  const lookAroundSkip = Effect.fn("BotService.lookAroundSkip")(function* (
    bot: Bot,
    at: string,
    reason: string,
    trigger: "manual" | "scheduled" | "catch_up",
  ) {
    const runId = yield* recordAutomationRunRecord({
      bot,
      automationKind: "look_around",
      status: "skipped",
      at,
      error: reason,
    });
    yield* store.recordAutomationRun({
      botId: bot.id,
      kind: "look_around",
      status: "skipped",
      reason,
      runId,
      markAttempt: trigger !== "manual",
      at,
    });
    return {
      botId: bot.id,
      status: "skipped",
      reason,
      runId,
      suggestionIds: [],
      readOnly: lookAroundReadOnly,
    } satisfies BotLookAroundRunResult;
  });

  const runLookAround = Effect.fn("BotService.runLookAround")(function* (
    input: BotLookAroundRunInput,
  ) {
    const bot = yield* store.find(input.botId);
    if (bot === null) {
      return yield* new BotError({ reason: "not_found", botId: input.botId });
    }
    const trigger = input.trigger ?? "manual";
    const enabled = yield* botsEnabled();
    if (!enabled && trigger === "manual") {
      return yield* new BotError({ reason: "bots_disabled", botId: bot.id });
    }
    const { config, state } = yield* lookAroundState(bot.id);
    const local = yield* nowLocal;
    const at = iso(local);
    if (!enabled) return yield* lookAroundSkip(bot, at, "bots_disabled", trigger);
    if (!config.enabled) return yield* lookAroundSkip(bot, at, "disabled", trigger);
    if (trigger !== "manual") {
      const due = lookAroundDue(
        config.cadence,
        state.lastRunAt ?? undefined,
        state.lastAttemptAt ?? undefined,
        local,
      );
      if (!due.due) {
        return {
          botId: bot.id,
          status: "skipped",
          reason: "not_due",
          suggestionIds: [],
          readOnly: lookAroundReadOnly,
        } satisfies BotLookAroundRunResult;
      }
    }
    const policy = yield* effectiveToolPolicyForBot(bot.id);
    if (botToolDeniedReason(policy, { capability: "look_around", write: true }) !== null) {
      return yield* lookAroundSkip(bot, at, "tool_policy", trigger);
    }
    if (yield* isBotBusy(bot.id)) return yield* lookAroundSkip(bot, at, "busy", trigger);

    const baseline = state.lastRunAt ?? undefined;
    const recentRuns = (yield* store.listRuns({ botId: bot.id, limit: 50 })).runs;
    const commandId = CommandId.make(`bot-look-around:${yield* random.uuidV4()}`);
    const run = yield* store.recordRun({
      botId: bot.id,
      sourceKind: "automation",
      automationKind: "look_around",
      commandId,
      modelSelection: bot.modelSelection,
      status: "running",
      startedAt: at,
    });

    const outcome = yield* Effect.exit(
      Effect.gen(function* () {
        const suggestionIds: Array<BotSuggestionId> = [];
        const create = Effect.fnUntraced(function* (fields: {
          readonly title: string;
          readonly summary: string;
          readonly evidence: ReadonlyArray<BotSuggestionEvidence>;
          readonly suggestedAction: string;
          readonly suggestedActionKind: "create_item" | "start_thread" | "review" | "none";
        }) {
          const suggestion = yield* store.createSuggestion({
            id: BotSuggestionId.make(`bot-suggestion-${yield* random.uuidV4()}`),
            botId: bot.id,
            runId: run.id,
            source: "look_around",
            ...fields,
          });
          suggestionIds.push(suggestion.id);
        });

        const items = (yield* store.listItems({ botId: bot.id })).items;
        const attentionItems = items
          .filter(
            (item) =>
              item.status !== "done" &&
              item.status !== "closed" &&
              (item.status === "waiting" ||
                item.status === "needs_you" ||
                item.assignee === "user"),
          )
          .slice(0, 3);
        for (const item of attentionItems) {
          const detail =
            item.waitingReason?.trim() ||
            (item.body.trim().length > 0 ? item.body.trim() : "This item needs a decision.");
          yield* create({
            title: truncateChars(`Review item: ${item.title}`, 200),
            summary: truncateChars(detail, 8_000),
            evidence: [
              {
                kind: "item",
                label: truncateChars(`Item: ${item.title}`, 300),
                itemId: item.id,
                ...(item.sourceThreadId === undefined ? {} : { threadId: item.sourceThreadId }),
              },
            ],
            suggestedAction: "Open the item and respond to the bot.",
            suggestedActionKind: "review",
          });
        }

        const baselineMs = baseline === undefined ? null : Date.parse(baseline);
        const failedRuns = recentRuns
          .filter(
            (candidate) =>
              candidate.status === "failed" &&
              (baselineMs === null || Date.parse(candidate.startedAt) > baselineMs),
          )
          .slice(0, 3);
        if (failedRuns.length > 0) {
          yield* create({
            title: "Investigate recent failed runs",
            summary: truncateChars(
              failedRuns
                .map((failed) => `${failed.id}: ${failed.error ?? "The run failed."}`)
                .join("\n"),
              8_000,
            ),
            evidence: failedRuns.map((failed) => ({
              kind: failed.threadId === undefined ? ("note" as const) : ("thread" as const),
              label: truncateChars(`Failed run ${failed.id}`, 300),
              ...(failed.threadId === undefined ? {} : { threadId: failed.threadId }),
            })),
            suggestedAction: "Inspect the failed runs and retry or fix the cause.",
            suggestedActionKind: "start_thread",
          });
        }

        if (suggestionIds.length === 0) {
          const threads: ReadonlyArray<{
            readonly id: ThreadId;
            readonly title: string;
            readonly updatedAtMs: number;
          }> = yield* threadManagement
            .listProjectThreads({
              projectId: bot.homeProjectId,
              includeSubagents: false,
            })
            .pipe(
              Effect.map((list) =>
                list.map((thread) => ({
                  id: thread.id,
                  title: thread.title,
                  updatedAtMs: DateTime.isDateTime(thread.updatedAt)
                    ? DateTime.toEpochMillis(thread.updatedAt)
                    : Date.parse(String(thread.updatedAt)),
                })),
              ),
              Effect.catchCause(() =>
                Effect.succeed(
                  [] as ReadonlyArray<{
                    readonly id: ThreadId;
                    readonly title: string;
                    readonly updatedAtMs: number;
                  }>,
                ),
              ),
            );
          const recentThreads = threads
            .filter(
              (thread) =>
                Number.isFinite(thread.updatedAtMs) &&
                (baselineMs === null || thread.updatedAtMs > baselineMs),
            )
            .slice(0, 5);
          if (recentThreads.length > 0) {
            yield* create({
              title: "Catch up on recent threads",
              summary: truncateChars(
                recentThreads.map((thread) => `- ${thread.title || thread.id}`).join("\n"),
                8_000,
              ),
              evidence: recentThreads.map((thread) => ({
                kind: "thread" as const,
                label: truncateChars(thread.title || thread.id, 300),
                threadId: thread.id,
              })),
              suggestedAction: "Review recent threads and pick one to continue.",
              suggestedActionKind: "start_thread",
            });
          }
        }
        return suggestionIds;
      }),
    );

    if (Exit.isFailure(outcome)) {
      const cause = Cause.squash(outcome.cause);
      const reason = cause instanceof Error ? cause.message : "Look around failed.";
      yield* store.finishRun({
        botId: bot.id,
        commandId,
        status: "failed",
        finishedAt: at,
        error: reason,
      });
      yield* store.recordAutomationRun({
        botId: bot.id,
        kind: "look_around",
        status: "failed",
        reason,
        runId: run.id,
        at,
      });
      return {
        botId: bot.id,
        status: "failed",
        reason,
        runId: run.id,
        suggestionIds: [],
        readOnly: lookAroundReadOnly,
      } satisfies BotLookAroundRunResult;
    }
    const suggestionIds = outcome.value;
    yield* store.finishRun({
      botId: bot.id,
      commandId,
      status: "succeeded",
      finishedAt: at,
    });
    yield* store.recordAutomationRun({
      botId: bot.id,
      kind: "look_around",
      status: "succeeded",
      runId: run.id,
      suggestionCount: suggestionIds.length,
      at,
    });
    return {
      botId: bot.id,
      status: "succeeded",
      runId: run.id,
      suggestionIds,
      readOnly: lookAroundReadOnly,
    } satisfies BotLookAroundRunResult;
  });

  const listSuggestions = Effect.fn("BotService.listSuggestions")(function* (
    input: BotSuggestionListInput,
  ) {
    return yield* store.listSuggestions(input);
  });

  const findSuggestion = Effect.fn("BotService.findSuggestion")(function* (
    suggestionId: BotSuggestionId,
  ) {
    return yield* store.findSuggestion(suggestionId);
  });

  const createSuggestion = Effect.fn("BotService.createSuggestion")(function* (
    input: BotSuggestionCreateInput,
  ) {
    if (!(yield* botsEnabled())) {
      return yield* new BotError({ reason: "bots_disabled", botId: input.botId });
    }
    const bot = yield* store.find(input.botId);
    if (bot === null) return yield* new BotError({ reason: "not_found", botId: input.botId });
    const id =
      input.clientRequestId === undefined
        ? BotSuggestionId.make(`bot-suggestion-${yield* random.uuidV4()}`)
        : BotSuggestionId.make(
            `bot-suggestion-${(yield* hashKey(`bot-suggestion:${bot.id}:${input.clientRequestId}`)).slice(0, 32)}`,
          );
    if (input.clientRequestId !== undefined) {
      const existing = yield* store.findSuggestion(id);
      if (existing !== null) return { suggestion: existing };
    }
    const suggestion = yield* store.createSuggestion({
      id,
      botId: bot.id,
      title: input.title,
      summary: input.summary,
      evidence: input.evidence ?? [],
      suggestedAction: input.suggestedAction,
      ...(input.suggestedActionKind === undefined
        ? {}
        : { suggestedActionKind: input.suggestedActionKind }),
      source: input.source ?? "user",
    });
    return { suggestion };
  });

  const updateSuggestion = Effect.fn("BotService.updateSuggestion")(function* (
    input: BotSuggestionUpdateInput,
  ) {
    const existing = yield* store.findSuggestion(input.suggestionId);
    if (existing === null) return yield* new BotError({ reason: "suggestion_not_found" });
    if (!(yield* botsEnabled())) {
      return yield* new BotError({ reason: "bots_disabled", botId: existing.botId });
    }
    const suggestion = yield* store.updateSuggestion({
      suggestionId: input.suggestionId,
      ...(input.title === undefined ? {} : { title: input.title }),
      ...(input.summary === undefined ? {} : { summary: input.summary }),
      ...(input.evidence === undefined ? {} : { evidence: input.evidence }),
      ...(input.suggestedAction === undefined ? {} : { suggestedAction: input.suggestedAction }),
      ...(input.suggestedActionKind === undefined
        ? {}
        : { suggestedActionKind: input.suggestedActionKind }),
    });
    return { suggestion };
  });

  const dismissSuggestion = Effect.fn("BotService.dismissSuggestion")(function* (
    input: BotSuggestionDismissInput,
  ) {
    const existing = yield* store.findSuggestion(input.suggestionId);
    if (existing === null) return yield* new BotError({ reason: "suggestion_not_found" });
    if (!(yield* botsEnabled())) {
      return yield* new BotError({ reason: "bots_disabled", botId: existing.botId });
    }
    const suggestion = yield* store.dismissSuggestion(input);
    return { suggestion };
  });

  const convertSuggestion = Effect.fn("BotService.convertSuggestion")(function* (
    input: BotSuggestionConvertInput,
    options?: BotSendOptions,
  ) {
    if (!(yield* botsEnabled())) {
      return yield* new BotError({ reason: "bots_disabled" });
    }
    const createdBy = options?.createdBy ?? "user";
    const creationSource = options?.creationSource ?? "web";
    const suggestion = yield* store.findSuggestion(input.suggestionId);
    if (suggestion === null) return yield* new BotError({ reason: "suggestion_not_found" });
    if (suggestion.status === "dismissed") {
      return yield* new BotError({ reason: "invalid_suggestion", botId: suggestion.botId });
    }
    if (suggestion.status === "converted") {
      let convertedItem: BotItem | undefined;
      if (suggestion.convertedItemId !== undefined) {
        const items = yield* store.listItems({ botId: suggestion.botId });
        convertedItem = items.items.find((item) => item.id === suggestion.convertedItemId);
      }
      return {
        suggestion,
        ...(convertedItem === undefined ? {} : { item: convertedItem }),
        ...(suggestion.convertedThreadId === undefined
          ? {}
          : { threadId: suggestion.convertedThreadId }),
      } satisfies BotSuggestionConvertResult;
    }
    const bot = yield* store.find(suggestion.botId);
    if (bot === null) return yield* new BotError({ reason: "not_found", botId: suggestion.botId });
    if (input.target === "item") {
      const upserted = yield* upsertItem({
        botId: bot.id,
        title: input.title ?? suggestion.title,
        body: input.body ?? suggestion.summary,
        status: "open",
        ...(input.clientRequestId === undefined
          ? {}
          : { clientRequestId: `suggestion:${suggestion.id}:${input.clientRequestId}` }),
        createdBy,
        creationSource,
      });
      const updated = yield* store.markSuggestionConverted({
        suggestionId: suggestion.id,
        itemId: upserted.item.id,
      });
      return {
        suggestion: updated,
        item: upserted.item,
      } satisfies BotSuggestionConvertResult;
    }

    const promptText = `${suggestion.title}\n\n${suggestion.summary}\n\nSuggested action: ${suggestion.suggestedAction}`;
    const snapshot = yield* store.contextSnapshot(bot.id);
    const formatted = formatBotContextWithinLimit(snapshot, promptText);
    if (formatted === null) {
      return yield* new BotError({ reason: "context_too_large", botId: bot.id });
    }
    yield* assertWorktreeAvailable(bot);
    const stableKey =
      input.clientRequestId === undefined
        ? null
        : yield* hashKey(`bot-suggestion-thread:${suggestion.id}:${input.clientRequestId}`);
    const messageId = MessageId.make(
      stableKey === null
        ? `bot-message:${yield* random.uuidV4()}`
        : `bot-message:${stableKey.slice(0, 32)}`,
    );
    const commandId = CommandId.make(
      stableKey === null
        ? `bot-suggestion:${yield* random.uuidV4()}`
        : `bot-suggestion:${stableKey.slice(0, 32)}`,
    );
    const { runtimeMode, interactionMode } = resolveModes(bot, options);
    const launched = yield* threadLaunch
      .launch({
        commandId,
        projectId: bot.homeProjectId,
        title: suggestion.title.slice(0, 80),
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
          isBotError(cause) ? cause : new BotError({ reason: "send_failed", botId: bot.id, cause }),
        ),
      );
    yield* store.recordThreadAssociation({
      threadId: launched.threadId,
      botId: bot.id,
      kind: "worker",
      contextHash: snapshot.hash,
    });
    const run = launched.projection.runs.toSorted((left, right) => right.ordinal - left.ordinal)[0];
    yield* recordRunBestEffort({
      botId: bot.id,
      sourceKind: "manual",
      sourceMessageId: messageId,
      commandId,
      threadId: launched.threadId,
      modelSelection: bot.modelSelection,
      contextHash: snapshot.hash,
      status: mapRunStatus(run?.status ?? "queued"),
      startedAt: yield* nowIso,
    });
    if (run === undefined) {
      yield* finishMissingRun({ botId: bot.id, commandId });
    } else {
      yield* trackRunOutcomeBestEffort({
        botId: bot.id,
        commandId,
        projectId: bot.homeProjectId,
        threadId: launched.threadId,
        messageId,
        runId: run.id,
      });
    }
    const updated = yield* store.markSuggestionConverted({
      suggestionId: suggestion.id,
      threadId: launched.threadId,
    });
    return {
      suggestion: updated,
      threadId: launched.threadId,
      messageId,
      ...(run === undefined ? {} : { runId: run.id }),
    } satisfies BotSuggestionConvertResult;
  });

  const upkeepState = Effect.fn("BotService.upkeepState")(function* (botId: BotId) {
    const stored = yield* store.getAutomationState({ botId, kind: "memory_upkeep" });
    if (stored === null) {
      const config = defaultUpkeepConfig();
      const configJson = yield* encodeUpkeepConfig(config).pipe(
        Effect.mapError(mapConfigError(botId)),
      );
      const saved = yield* store.saveAutomationConfig({
        botId,
        kind: "memory_upkeep",
        configJson,
      });
      return { config, state: saved };
    }
    const config = yield* decodeUpkeepConfig(stored.configJson).pipe(
      Effect.mapError(mapConfigError(botId)),
    );
    return { config, state: stored };
  });

  const readUpkeepState = Effect.fn("BotService.readUpkeepState")(function* (botId: BotId) {
    const stored = yield* store.getAutomationState({ botId, kind: "memory_upkeep" });
    if (stored === null) {
      return {
        config: defaultUpkeepConfig(),
        state: emptyAutomationState(botId, "memory_upkeep"),
      };
    }
    const config = yield* decodeUpkeepConfig(stored.configJson).pipe(
      Effect.mapError(mapConfigError(botId)),
    );
    return { config, state: stored };
  });

  const upkeepView = Effect.fn("BotService.upkeepView")(function* (
    botId: BotId,
    config: BotUpkeepConfig,
    state: BotStore.BotAutomationState,
  ) {
    const local = yield* nowLocal;
    const next = nextUpkeepRunAt(config, local);
    const lastStatus =
      state.lastStatus === null ? undefined : (state.lastStatus as BotAutomationRunStatus);
    return {
      botId,
      config,
      status: {
        ...(state.lastRunAt === null ? {} : { lastRunAt: state.lastRunAt }),
        ...(lastStatus === undefined ? {} : { lastStatus }),
        ...(state.lastReason === null ? {} : { lastReason: state.lastReason }),
        ...(state.lastAppliedRevision === null
          ? {}
          : { lastAppliedRevision: state.lastAppliedRevision }),
        ...(state.lastAppliedAt === null ? {} : { lastAppliedAt: state.lastAppliedAt }),
        ...(state.lastRunId === null ? {} : { lastRunId: state.lastRunId as BotRunId }),
        ...(state.lastAttemptAt === null ? {} : { lastAttemptAt: state.lastAttemptAt }),
      },
      nextRunAt: next === null ? null : iso(next),
    } satisfies BotUpkeepView;
  });

  const getUpkeep = Effect.fn("BotService.getUpkeep")(function* (input: BotUpkeepGetInput) {
    const { config, state } = yield* readUpkeepState(input.botId);
    return yield* upkeepView(input.botId, config, state);
  });

  const setUpkeep = Effect.fn("BotService.setUpkeep")(function* (input: BotUpkeepSetInput) {
    const current = yield* upkeepState(input.botId);
    const config = yield* validateUpkeepConfig({
      enabled: input.enabled ?? current.config.enabled,
      frequency: input.frequency ?? current.config.frequency,
      hour: input.hour ?? current.config.hour,
      ...(input.weekday !== undefined
        ? { weekday: input.weekday }
        : current.config.weekday === undefined
          ? {}
          : { weekday: current.config.weekday }),
    }).pipe(Effect.mapError(mapConfigError(input.botId)));
    const configJson = yield* encodeUpkeepConfig(config).pipe(
      Effect.mapError(mapConfigError(input.botId)),
    );
    const saved = yield* store.saveAutomationConfig({
      botId: input.botId,
      kind: "memory_upkeep",
      configJson,
    });
    return yield* upkeepView(input.botId, config, saved);
  });

  const upkeepSkip = Effect.fn("BotService.upkeepSkip")(function* (
    bot: Bot,
    at: string,
    reason: string,
    trigger: "manual" | "scheduled" | "catch_up",
  ) {
    const runId = yield* recordAutomationRunRecord({
      bot,
      automationKind: "memory_upkeep",
      status: "skipped",
      at,
      error: reason,
    });
    yield* store.recordAutomationRun({
      botId: bot.id,
      kind: "memory_upkeep",
      status: "skipped",
      reason,
      runId,
      markAttempt: trigger !== "manual",
      at,
    });
    return {
      botId: bot.id,
      status: "skipped",
      reason,
      runId,
      applied: false,
    } satisfies BotUpkeepRunResult;
  });

  const applyUpkeepProposal = Effect.fn("BotService.applyUpkeepProposal")(function* (
    input: BotUpkeepApplyInput,
  ) {
    const bot = yield* store.find(input.botId);
    if (bot === null) return yield* new BotError({ reason: "not_found", botId: input.botId });
    const local = yield* nowLocal;
    const at = iso(local);
    const trigger = input.trigger ?? "manual";
    if (!(yield* botsEnabled())) return yield* upkeepSkip(bot, at, "bots_disabled", trigger);
    const { config } = yield* upkeepState(bot.id);
    if (!config.enabled || config.frequency === "off") {
      return yield* upkeepSkip(bot, at, "disabled", trigger);
    }
    const policy = yield* effectiveToolPolicyForBot(bot.id);
    if (botToolDeniedReason(policy, { capability: "memory_upkeep", write: true }) !== null) {
      return yield* upkeepSkip(bot, at, "tool_policy", trigger);
    }
    const validation = memoryProposalValidationMessage(input.content);
    if (validation !== null) {
      return yield* new BotError({ reason: "invalid_memory_proposal", botId: bot.id });
    }
    if (yield* isBotBusy(bot.id)) return yield* upkeepSkip(bot, at, "busy", trigger);
    const stableCommandId =
      input.clientRequestId === undefined
        ? undefined
        : CommandId.make(
            `bot-upkeep:${(yield* hashKey(`upkeep:${bot.id}:${input.clientRequestId}`)).slice(0, 32)}`,
          );
    const current = yield* store.readHomeFile({ botId: bot.id, kind: "memory" });
    if (input.expectedRevision !== undefined && current.revision !== input.expectedRevision) {
      return yield* new BotError({ reason: "revision_conflict", botId: bot.id });
    }
    const proposedHash = yield* hashKey(input.content);
    if (current.contentHash === proposedHash) {
      const runId = yield* recordAutomationRunRecord({
        bot,
        automationKind: "memory_upkeep",
        status: "succeeded",
        at,
        ...(stableCommandId === undefined ? {} : { commandId: stableCommandId }),
      });
      yield* store.recordAutomationRun({
        botId: bot.id,
        kind: "memory_upkeep",
        status: "succeeded",
        runId,
        appliedRevision: current.revision,
        appliedAt: at,
        at,
      });
      return {
        botId: bot.id,
        status: "succeeded",
        runId,
        applied: false,
        memory: current,
      } satisfies BotUpkeepRunResult;
    }
    const memory = yield* store.writeMemoryRevision({
      botId: bot.id,
      content: input.content,
      source: "agent",
      ...(input.expectedRevision === undefined ? {} : { expectedRevision: input.expectedRevision }),
    });
    const runId = yield* recordAutomationRunRecord({
      bot,
      automationKind: "memory_upkeep",
      status: "succeeded",
      at,
      ...(stableCommandId === undefined ? {} : { commandId: stableCommandId }),
    });
    yield* store.recordAutomationRun({
      botId: bot.id,
      kind: "memory_upkeep",
      status: "succeeded",
      runId,
      appliedRevision: memory.revision,
      appliedAt: at,
      at,
    });
    return {
      botId: bot.id,
      status: "succeeded",
      runId,
      applied: true,
      memory,
    } satisfies BotUpkeepRunResult;
  });

  const runUpkeep = Effect.fn("BotService.runUpkeep")(function* (input: BotUpkeepRunInput) {
    const bot = yield* store.find(input.botId);
    if (bot === null) return yield* new BotError({ reason: "not_found", botId: input.botId });
    const trigger = input.trigger ?? "manual";
    const local = yield* nowLocal;
    const at = iso(local);
    if (!(yield* botsEnabled())) {
      if (trigger === "manual") {
        return yield* new BotError({ reason: "bots_disabled", botId: bot.id });
      }
      return yield* upkeepSkip(bot, at, "bots_disabled", trigger);
    }
    const { config, state } = yield* upkeepState(bot.id);
    if (!config.enabled || config.frequency === "off") {
      return yield* upkeepSkip(bot, at, "disabled", trigger);
    }
    if (input.content !== undefined) {
      return yield* applyUpkeepProposal({
        botId: input.botId,
        content: input.content,
        ...(input.trigger === undefined ? {} : { trigger: input.trigger }),
        ...(input.clientRequestId === undefined ? {} : { clientRequestId: input.clientRequestId }),
      });
    }
    if (trigger !== "manual") {
      const due = upkeepDue(
        config,
        state.lastRunAt ?? undefined,
        state.lastAttemptAt ?? undefined,
        local,
      );
      if (!due.due) {
        return {
          botId: bot.id,
          status: "skipped",
          reason: "not_due",
          applied: false,
        } satisfies BotUpkeepRunResult;
      }
    }
    const policy = yield* effectiveToolPolicyForBot(bot.id);
    if (botToolDeniedReason(policy, { capability: "memory_upkeep", write: true }) !== null) {
      return yield* upkeepSkip(bot, at, "tool_policy", trigger);
    }
    if (yield* isBotBusy(bot.id)) return yield* upkeepSkip(bot, at, "busy", trigger);
    const baselineMs = state.lastRunAt === null ? null : Date.parse(state.lastRunAt);
    const runs = (yield* store.listRuns({ botId: bot.id, limit: 50 })).runs;
    const newConversations = runs.filter(
      (run) =>
        run.automationKind !== "memory_upkeep" &&
        run.automationKind !== "look_around" &&
        (baselineMs === null || Date.parse(run.startedAt) > baselineMs),
    );
    if (newConversations.length === 0) {
      return yield* upkeepSkip(bot, at, "no_new_conversations", trigger);
    }
    if (trigger === "manual") {
      return yield* upkeepSkip(bot, at, "proposal_required", trigger);
    }
    const currentMemory = yield* store.readHomeFile({ botId: bot.id, kind: "memory" });
    const recentConversations = newConversations
      .toSorted((left, right) => right.startedAt.localeCompare(left.startedAt))
      .slice(0, 10);
    const conversationInputs: Array<Record<string, unknown>> = [];
    for (const run of recentConversations) {
      let messages: Array<{ readonly role: string; readonly text: string }> = [];
      if (run.threadId !== undefined) {
        const projection = yield* readThreadProjection(run.threadId);
        messages = (projection?.messages ?? []).slice(-8).map((message) => ({
          role: message.role,
          text: message.text.slice(0, 4_000),
        }));
      }
      conversationInputs.push({
        runId: run.id,
        sourceKind: run.sourceKind,
        status: run.status,
        startedAt: run.startedAt,
        ...(run.error === undefined ? {} : { error: run.error }),
        ...(run.threadId === undefined ? {} : { threadId: run.threadId }),
        ...(messages.length === 0 ? {} : { messages }),
      });
    }
    const settingsOption = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
    const settings = Option.isSome(settingsOption)
      ? yield* settingsOption.value.getSettings.pipe(Effect.orElseSucceed(() => null))
      : null;
    const modelSelection = settings?.textGenerationModelSelection ?? bot.modelSelection;
    const generated = yield* Effect.scoped(
      Effect.gen(function* () {
        const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "t3-bot-upkeep-" });
        return yield* textGeneration.generateSmalltalk({
          cwd,
          sourceText: yield* encodeJson({
            memory: currentMemory.content,
            conversations: conversationInputs,
          }),
          question:
            "Update the bot's long-term memory file using only the recent conversations and the current memory.",
          instructions:
            "You maintain a bot's memory file. Keep durable facts, user preferences, decisions, and open follow-ups; drop stale or duplicate notes. Return only the complete updated memory markdown document, without code fences, JSON, or commentary.",
          modelSelection,
        });
      }),
    ).pipe(
      Effect.map((result) => ({ ok: true as const, text: result.explanation })),
      Effect.catch((cause) =>
        Effect.logWarning("Bot memory upkeep generation failed.", {
          botId: bot.id,
          cause,
        }).pipe(Effect.as({ ok: false as const })),
      ),
    );
    if (!generated.ok) {
      return yield* upkeepSkip(bot, at, "generation_failed", trigger);
    }
    const fenced = /^```(?:markdown|md)?\s*\n([\s\S]*?)\n```\s*$/i.exec(generated.text.trim());
    const proposal = (fenced?.[1] ?? generated.text).trim();
    if (memoryProposalValidationMessage(proposal) !== null) {
      return yield* upkeepSkip(bot, at, "invalid_memory_proposal", trigger);
    }
    return yield* applyUpkeepProposal({
      botId: bot.id,
      content: proposal,
      trigger,
      expectedRevision: currentMemory.revision,
      ...(input.clientRequestId === undefined ? {} : { clientRequestId: input.clientRequestId }),
    }).pipe(
      Effect.catchIf(
        (cause): cause is BotError => isBotError(cause) && cause.reason === "revision_conflict",
        () => upkeepSkip(bot, at, "revision_conflict", trigger),
      ),
    );
  });

  const sweepErrorReason = (cause: Cause.Cause<unknown>) => {
    const error = Cause.squash(cause);
    return error instanceof Error ? error.message : "Bot automation failed.";
  };

  const runDueBotAutomations = Effect.fn("BotService.runDueBotAutomations")(function* () {
    if (!(yield* botsEnabled())) {
      return { botsEnabled: false, outcomes: [] } satisfies BotAutomationSweepResult;
    }
    const acquired = yield* Ref.modify(sweepRunning, (running) =>
      running ? ([false, running] as const) : ([true, true] as const),
    );
    if (!acquired) {
      return { botsEnabled: true, outcomes: [] } satisfies BotAutomationSweepResult;
    }
    return yield* Effect.gen(function* () {
      const bots = (yield* store.list()).bots;
      const local = yield* nowLocal;
      const outcomes: Array<BotAutomationSweepOutcome> = [];
      for (const bot of bots) {
        const lookAround = yield* Effect.gen(function* () {
          const { config, state } = yield* readLookAroundState(bot.id);
          if (!config.enabled) return null;
          const due = lookAroundDue(
            config.cadence,
            state.lastRunAt ?? undefined,
            state.lastAttemptAt ?? undefined,
            local,
          );
          if (!due.due) return null;
          const trigger = due.missedSlots > 1 ? ("catch_up" as const) : ("scheduled" as const);
          const result = yield* runLookAround({ botId: bot.id, trigger });
          const reason = "reason" in result ? result.reason : undefined;
          const runId = "runId" in result ? result.runId : undefined;
          return {
            botId: bot.id,
            kind: "look_around" as const,
            status: result.status,
            trigger,
            ...(reason === undefined ? {} : { reason }),
            ...(runId === undefined ? {} : { runId }),
            suggestionIds: result.suggestionIds,
          } satisfies BotAutomationSweepOutcome;
        }).pipe(
          Effect.catchCauseIf(
            (cause) => !Cause.hasInterruptsOnly(cause),
            (cause) =>
              Effect.logWarning("Bot look-around sweep failed", { botId: bot.id, cause }).pipe(
                Effect.as({
                  botId: bot.id,
                  kind: "look_around" as const,
                  status: "failed" as const,
                  trigger: "scheduled" as const,
                  reason: sweepErrorReason(cause),
                } satisfies BotAutomationSweepOutcome),
              ),
          ),
        );
        if (lookAround !== null) outcomes.push(lookAround);

        const upkeep = yield* Effect.gen(function* () {
          const { config, state } = yield* readUpkeepState(bot.id);
          if (!config.enabled || config.frequency === "off") return null;
          const due = upkeepDue(
            config,
            state.lastRunAt ?? undefined,
            state.lastAttemptAt ?? undefined,
            local,
          );
          if (!due.due) return null;
          const result = yield* runUpkeep({ botId: bot.id, trigger: due.trigger });
          const reason = "reason" in result ? result.reason : undefined;
          const runId = "runId" in result ? result.runId : undefined;
          return {
            botId: bot.id,
            kind: "memory_upkeep" as const,
            status: result.status,
            trigger: due.trigger,
            ...(reason === undefined ? {} : { reason }),
            ...(runId === undefined ? {} : { runId }),
            applied: result.applied,
          } satisfies BotAutomationSweepOutcome;
        }).pipe(
          Effect.catchCauseIf(
            (cause) => !Cause.hasInterruptsOnly(cause),
            (cause) =>
              Effect.logWarning("Bot memory upkeep sweep failed", {
                botId: bot.id,
                cause,
              }).pipe(
                Effect.as({
                  botId: bot.id,
                  kind: "memory_upkeep" as const,
                  status: "failed" as const,
                  trigger: "scheduled" as const,
                  reason: sweepErrorReason(cause),
                } satisfies BotAutomationSweepOutcome),
              ),
          ),
        );
        if (upkeep !== null) outcomes.push(upkeep);
      }
      return { botsEnabled: true, outcomes } satisfies BotAutomationSweepResult;
    }).pipe(Effect.ensuring(Ref.set(sweepRunning, false)));
  });

  yield* scheduler.register("bot-automations", runDueBotAutomations().pipe(Effect.asVoid));

  const undoUpkeep = Effect.fn("BotService.undoUpkeep")(function* (input: BotUpkeepUndoInput) {
    const bot = yield* store.find(input.botId);
    if (bot === null) return yield* new BotError({ reason: "not_found", botId: input.botId });
    if (!(yield* botsEnabled())) {
      return yield* new BotError({ reason: "bots_disabled", botId: bot.id });
    }
    const revisions = (yield* store.listRevisions({ botId: bot.id, kind: "memory" })).revisions;
    const latest = revisions[0];
    if (latest === undefined) {
      return yield* new BotError({ reason: "upkeep_nothing_to_undo", botId: bot.id });
    }
    if (input.expectedRevision !== undefined && latest.revision !== input.expectedRevision) {
      return yield* new BotError({ reason: "revision_conflict", botId: bot.id });
    }
    if (latest.revision <= 1 || latest.source !== "agent") {
      return yield* new BotError({ reason: "upkeep_nothing_to_undo", botId: bot.id });
    }
    const previous = revisions.find((revision) => revision.revision === latest.revision - 1);
    if (previous === undefined) {
      return yield* new BotError({ reason: "upkeep_nothing_to_undo", botId: bot.id });
    }
    const memory = yield* store.writeMemoryRevision({
      botId: bot.id,
      content: previous.content,
      source: "user",
      expectedRevision: latest.revision,
    });
    const local = yield* nowLocal;
    const runId = yield* recordAutomationRunRecord({
      bot,
      automationKind: "memory_upkeep",
      status: "succeeded",
      at: iso(local),
    });
    return {
      botId: bot.id,
      memory,
      restoredFromRevision: latest.revision - 1,
      runId,
    } satisfies BotUpkeepUndoResult;
  });

  const listTemplates = Effect.fn("BotService.listTemplates")((_input: BotTemplateListInput) =>
    Effect.succeed({
      templates: BOT_TEMPLATES.map(templateSummary),
    } satisfies BotTemplateListResult),
  );

  const previewTemplate = Effect.fn("BotService.previewTemplate")(function* (
    input: BotTemplatePreviewInput,
  ) {
    const template = findBotTemplate(input.templateId);
    if (template === undefined) {
      return yield* new BotError({ reason: "template_not_found" });
    }
    return templatePreview(template, input.name);
  });

  const toScheduledTaskSchedule = (schedule: BotTemplateTaskSchedule) =>
    schedule.type === "interval"
      ? { type: "interval" as const, everyMs: schedule.everyMs }
      : {
          type: "fixed_time" as const,
          timeOfDay: schedule.timeOfDay,
          ...(schedule.weekdays === undefined ? {} : { weekdays: schedule.weekdays }),
        };

  const pausedTaskIds = Effect.fn("BotService.pausedTaskIds")(function* (input: {
    readonly botId: BotId;
    readonly tasks: ReadonlyArray<unknown>;
    readonly keyPrefix: string;
  }) {
    const taskIds: Array<ScheduledTaskId> = [];
    for (let index = 0; index < input.tasks.length; index += 1) {
      const taskId = ScheduledTaskId.make(
        `bot-task-${(yield* hashKey(`${input.keyPrefix}:${input.botId}:${index}`)).slice(0, 32)}`,
      );
      taskIds.push(taskId);
    }
    return taskIds;
  });

  const deletePausedTaskBestEffort = (botId: BotId, taskId: ScheduledTaskId) =>
    scheduledTasks.delete({ id: taskId }).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not roll back a partially created bot schedule task.", {
          botId,
          taskId,
          cause,
        }),
      ),
    );

  const deleteBotTasksBestEffort = Effect.fn("BotService.deleteBotTasksBestEffort")(function* (
    botId: BotId,
  ) {
    const listed = yield* scheduledTasks
      .list()
      .pipe(Effect.mapError((cause) => new BotError({ reason: "storage", botId, cause })));
    for (const task of listed.tasks) {
      if (task.botId !== botId) continue;
      yield* deletePausedTaskBestEffort(botId, task.id);
    }
  });

  const createPausedTasks = Effect.fn("BotService.createPausedTasks")(function* (input: {
    readonly bot: Bot;
    readonly tasks: ReadonlyArray<{
      readonly title: string;
      readonly prompt: string;
      readonly schedule: BotTemplateTaskSchedule;
    }>;
    readonly keyPrefix: string;
  }) {
    if (input.tasks.length === 0) return [] as Array<ScheduledTaskId>;
    const taskIds = yield* pausedTaskIds({
      botId: input.bot.id,
      tasks: input.tasks,
      keyPrefix: input.keyPrefix,
    });
    const existingTasks = yield* scheduledTasks
      .list()
      .pipe(
        Effect.mapError((cause) => new BotError({ reason: "storage", botId: input.bot.id, cause })),
      );
    const existingTaskIds = new Set(existingTasks.tasks.map((task) => task.id));
    const createdTaskIds: Array<ScheduledTaskId> = [];
    return yield* Effect.gen(function* () {
      for (const [index, task] of input.tasks.entries()) {
        const taskId = taskIds[index]!;
        if (existingTaskIds.has(taskId)) continue;
        yield* scheduledTasks
          .upsert({
            id: taskId,
            title: task.title,
            prompt: task.prompt,
            enabled: false,
            schedule: toScheduledTaskSchedule(task.schedule),
            botId: input.bot.id,
            projectId: input.bot.homeProjectId,
            createdBy: "user",
            creationSource: "web",
          })
          .pipe(
            Effect.mapError((cause) =>
              isBotError(cause)
                ? cause
                : new BotError({ reason: "storage", botId: input.bot.id, cause }),
            ),
          );
        createdTaskIds.push(taskId);
      }
      return taskIds;
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.gen(function* () {
          for (const taskId of createdTaskIds.toReversed()) {
            yield* deletePausedTaskBestEffort(input.bot.id, taskId);
          }
          return yield* Effect.failCause(cause);
        }),
      ),
    );
  });

  const createFromTemplate = Effect.fn("BotService.createFromTemplate")(function* (
    input: BotTemplateCreateInput,
  ) {
    const template = findBotTemplate(input.templateId);
    if (template === undefined) {
      return yield* new BotError({ reason: "template_not_found" });
    }
    const preview = templatePreview(template, input.name);
    const botId =
      input.id ??
      (input.clientRequestId === undefined
        ? BotId.make(`bot-${yield* random.uuidV4()}`)
        : BotId.make(
            `bot-${(yield* hashKey(`bot-client:${input.clientRequestId}`)).slice(0, 32)}`,
          ));
    const keyPrefix = `template-task:${template.id}:v${template.version}`;
    const existing = yield* store.find(botId);
    if (existing !== null) {
      if (
        input.id !== undefined ||
        existing.name !== preview.name ||
        existing.purpose !== preview.purpose
      ) {
        return yield* new BotError({ reason: "bot_exists", botId });
      }
      for (const file of preview.files) {
        if (file.path === "soul.md" || file.path === "memory.md") {
          const kind = file.path === "soul.md" ? "soul" : "memory";
          const current = yield* store.readHomeFile({ botId, kind });
          if (current.revision === 0) {
            yield* store.writeHomeFile({ botId, kind, content: file.content });
          }
          continue;
        }
        if (file.path.startsWith("skills/")) {
          const name = file.path.split("/")[1];
          if (name === undefined || !isValidBotSkillName(name)) continue;
          const existingSkills = yield* store.listSkills(botId);
          if (!existingSkills.skills.some((skill) => skill.name === name)) {
            yield* store.writeSkill({ botId, name, content: file.content });
          }
        }
      }
      const createdTaskIds = yield* createPausedTasks({
        bot: existing,
        tasks: preview.tasks,
        keyPrefix,
      });
      const soul = yield* store.readHomeFile({ botId, kind: "soul" });
      const memory = yield* store.readHomeFile({ botId, kind: "memory" });
      return {
        bot: existing,
        preview,
        soul,
        memory,
        createdTaskIds,
      } satisfies BotTemplateCreateResult;
    }
    const created = yield* upsert({
      id: botId,
      ...(input.clientRequestId === undefined ? {} : { clientRequestId: input.clientRequestId }),
      name: preview.name,
      purpose: preview.purpose,
      homeProjectId: input.homeProjectId,
      modelSelection: input.modelSelection,
      runtimeMode: input.runtimeMode ?? template.defaults.runtimeMode ?? "approval-required",
      interactionMode: input.interactionMode ?? template.defaults.interactionMode ?? "default",
      workspaceStrategy: input.workspaceStrategy ??
        template.defaults.workspaceStrategy ?? { type: "root" },
    });
    const bot = created.bot;
    return yield* Effect.gen(function* () {
      for (const file of preview.files) {
        if (file.path === "soul.md" || file.path === "memory.md") {
          const kind = file.path === "soul.md" ? "soul" : "memory";
          const current = yield* store.readHomeFile({ botId: bot.id, kind });
          if (current.content !== file.content) {
            yield* store.writeHomeFile({ botId: bot.id, kind, content: file.content });
          }
          continue;
        }
        if (file.path.startsWith("skills/")) {
          const segments = file.path.split("/");
          const name = segments[1];
          if (name === undefined || !isValidBotSkillName(name)) {
            return yield* new BotError({ reason: "invalid_skill", botId: bot.id });
          }
          yield* store.writeSkill({ botId: bot.id, name, content: file.content });
        }
      }
      const createdTaskIds = yield* createPausedTasks({
        bot,
        tasks: preview.tasks,
        keyPrefix,
      });
      const soul = yield* store.readHomeFile({ botId: bot.id, kind: "soul" });
      const memory = yield* store.readHomeFile({ botId: bot.id, kind: "memory" });
      return {
        bot,
        preview,
        soul,
        memory,
        createdTaskIds,
      } satisfies BotTemplateCreateResult;
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.gen(function* () {
          yield* deleteBotTasksBestEffort(bot.id).pipe(
            Effect.catchCause((cleanupCause) =>
              Effect.logWarning("Could not roll back a partially created bot's schedule tasks.", {
                botId: bot.id,
                cause: cleanupCause,
              }),
            ),
          );
          yield* store.delete({ botId: bot.id }).pipe(
            Effect.catchCause((cleanupCause) =>
              Effect.logWarning("Could not roll back a partially created bot.", {
                botId: bot.id,
                cause: cleanupCause,
              }),
            ),
          );
          return yield* Effect.failCause(cause);
        }),
      ),
    );
  });

  const inspectImport = Effect.fn("BotService.inspectImport")(function* (
    input: BotImportInspectInput,
  ) {
    return yield* inspectBotImport(input.path).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.provideService(Digest.Digest, digest),
    );
  });

  const applyImport = Effect.fn("BotService.applyImport")(function* (input: BotImportApplyInput) {
    const bot = yield* store.find(input.botId);
    if (bot === null) return yield* new BotError({ reason: "not_found", botId: input.botId });
    if (!input.confirmed) {
      return yield* new BotError({ reason: "import_confirmation_required", botId: bot.id });
    }
    const plan = yield* inspectImport({ path: input.path });
    if (input.expectedPlanHash === undefined || input.expectedPlanHash !== plan.planHash) {
      return yield* new BotError({ reason: "import_changed", botId: bot.id });
    }
    const appliedFiles: Array<string> = [];
    for (const file of plan.files) {
      if (file.kind === "soul" || file.kind === "memory") {
        const kind = file.kind;
        const current = yield* store.readHomeFile({ botId: bot.id, kind });
        if (current.content !== file.content) {
          yield* store.writeHomeFile({ botId: bot.id, kind, content: file.content });
        }
        appliedFiles.push(file.targetPath);
        continue;
      }
      const segments = file.targetPath.split("/");
      const name = segments[1];
      if (name === undefined || !isValidBotSkillName(name)) {
        return yield* new BotError({ reason: "invalid_skill", botId: bot.id });
      }
      yield* store.writeSkill({ botId: bot.id, name, content: file.content });
      appliedFiles.push(file.targetPath);
    }
    const createdTaskIds = yield* createPausedTasks({
      bot,
      tasks: plan.tasks,
      keyPrefix: `import-task:${plan.planHash}`,
    });
    const recorded = yield* store.recordImport({
      botId: bot.id,
      sourcePath: plan.sourcePath,
      layout: plan.layout,
      planHash: plan.planHash,
    });
    return {
      botId: bot.id,
      importId: recorded.importId,
      plan,
      appliedFiles,
      createdTaskIds,
    } satisfies BotImportApplyResult;
  });

  const listSkills = Effect.fn("BotService.listSkills")(function* (input: BotSkillListInput) {
    return yield* store.listSkills(input.botId);
  });

  const readSkill = Effect.fn("BotService.readSkill")(function* (input: BotSkillReadInput) {
    return yield* store.readSkill(input);
  });

  const writeSkill = Effect.fn("BotService.writeSkill")(function* (input: BotSkillWriteInput) {
    return yield* store.writeSkill(input);
  });

  const deleteSkill = Effect.fn("BotService.deleteSkill")(function* (input: BotSkillDeleteInput) {
    return yield* store.deleteSkill(input);
  });

  const toolPolicyResult = (botId: BotId, policy: BotToolPolicy): BotToolPolicyResult => ({
    botId,
    policy,
    effective: resolveEffectiveToolPolicy(policy),
    enforcement: toolPolicyEnforcement,
  });

  const getToolPolicy = Effect.fn("BotService.getToolPolicy")(function* (
    input: BotToolPolicyGetInput,
  ) {
    const bot = yield* store.find(input.botId);
    if (bot === null) return yield* new BotError({ reason: "not_found", botId: input.botId });
    const policy = yield* store.getToolPolicy(bot.id);
    return toolPolicyResult(bot.id, policy ?? BOT_DEFAULT_TOOL_POLICY);
  });

  const setToolPolicy = Effect.fn("BotService.setToolPolicy")(function* (
    input: BotToolPolicySetInput,
  ) {
    const bot = yield* store.find(input.botId);
    if (bot === null) return yield* new BotError({ reason: "not_found", botId: input.botId });
    const validation = botToolPolicyValidationMessage(input.policy);
    if (validation !== null) {
      return yield* new BotError({ reason: "invalid_tool_policy", botId: bot.id });
    }
    const saved = yield* store.setToolPolicy({ botId: bot.id, policy: input.policy });
    return toolPolicyResult(bot.id, saved);
  });

  const assertToolAllowed = Effect.fn("BotService.assertToolAllowed")(function* (input: {
    readonly botId?: BotId;
    readonly threadId?: ThreadId;
    readonly toolName?: string;
    readonly capability: BotToolCapability;
    readonly write: boolean;
  }) {
    let botId = input.botId;
    if (botId === undefined && input.threadId !== undefined) {
      const association = yield* store.findThreadAssociation(input.threadId);
      botId = association?.botId;
    }
    if (botId === undefined) return;
    const effective = yield* effectiveToolPolicyForBot(botId);
    const denied = botToolDeniedReason(effective, {
      ...(input.toolName === undefined ? {} : { toolName: input.toolName }),
      capability: input.capability,
      write: input.write,
    });
    if (denied !== null) {
      return yield* new BotError({ reason: "tool_denied", botId, cause: new Error(denied) });
    }
  });

  const threadBotId = Effect.fn("BotService.threadBotId")(function* (threadId: ThreadId) {
    const association = yield* store.findThreadAssociation(threadId);
    if (association !== null) return association.botId;
    return yield* store.findDeletedThreadBotId(threadId);
  });

  return BotService.of({
    list: store.list,
    get: store.get,
    find: store.find,
    subscribe: store.subscribe,
    upsert,
    delete: deleteBot,
    readHomeFile: store.readHomeFile,
    writeHomeFile: store.writeHomeFile,
    homeFileRevisions: store.listRevisions,
    send,
    switchAgent,
    listRuns: store.listRuns,
    subscribeRuns: store.subscribeRuns,
    appendMemoryForThread,
    listItems,
    findItem: store.findItem,
    subscribeItems: store.subscribeItems,
    upsertItem,
    deleteItem: store.deleteItem,
    handoffItem,
    replyItem,
    mention,
    runGroupMember,
    recordWorkerThreadFromParent,
    getLookAround,
    setLookAround,
    runLookAround,
    listSuggestions,
    subscribeSuggestions: store.subscribeSuggestions,
    findSuggestion,
    createSuggestion,
    updateSuggestion,
    dismissSuggestion,
    convertSuggestion,
    getUpkeep,
    setUpkeep,
    runUpkeep,
    runDueBotAutomations,
    applyUpkeepProposal,
    undoUpkeep,
    listTemplates,
    previewTemplate,
    createFromTemplate,
    inspectImport,
    applyImport,
    listSkills,
    readSkill,
    writeSkill,
    deleteSkill,
    getToolPolicy,
    setToolPolicy,
    assertToolAllowed,
    threadBotId,
  });
});

export const layer = Layer.effect(BotService, make);
