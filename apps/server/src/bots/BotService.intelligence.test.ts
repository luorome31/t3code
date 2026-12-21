import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  BotId,
  CommandId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  isBotError,
  type BotUpsertInput,
  type ScheduledTaskUpsertInput,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as BotService from "./BotService.ts";
import * as BotStore from "./BotStore.ts";

const platform = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);
const projectId = ProjectId.make("project-1");
const botId = BotId.make("bot-intelligence-test");
const convertedThreadId = ThreadId.make("thread:converted");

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
  readonly title: string;
  readonly initialText: string;
  readonly messageId: string | undefined;
  readonly createdBy: string | undefined;
  readonly creationSource: string | undefined;
}

const testLayer = (input?: {
  readonly launches?: Array<CapturedLaunch>;
  readonly upserts?: Array<ScheduledTaskUpsertInput>;
  readonly deletedTasks?: Array<string>;
  readonly failUpsertOnCall?: number;
  readonly taskState?: Map<string, ScheduledTaskUpsertInput>;
  readonly workspaceRoot?: string;
  readonly extraProjects?: ReadonlyMap<
    ProjectId,
    {
      readonly id: ProjectId;
      readonly title: string;
      readonly workspaceRoot: string;
      readonly defaultModelSelection: null;
      readonly deletedAt: null;
    }
  >;
  readonly gitStatusByCwd?: ReadonlyMap<string, GitVcsDriver.GitStatusDetails>;
  readonly worktreeListStdout?: string;
  readonly threadProjections?: ReadonlyMap<ThreadId, Record<string, unknown>>;
  readonly scheduledTasks?: ReadonlyArray<Record<string, unknown>>;
  readonly threads?: ReadonlyArray<{
    readonly id: ThreadId;
    readonly title: string;
    readonly updatedAt: DateTime.DateTime;
  }>;
}) => {
  const scheduledTaskState = input?.taskState ?? new Map<string, ScheduledTaskUpsertInput>();
  let upsertCalls = 0;
  const projects = Layer.mock(ProjectService.ProjectService)({
    getById: (id) =>
      id === projectId
        ? Effect.succeedSome({
            id: projectId,
            title: "Project One",
            workspaceRoot: input?.workspaceRoot ?? "/work/project",
            defaultModelSelection: null,
            deletedAt: null,
          } as never)
        : (input?.extraProjects?.get(id) ?? null) !== null
          ? Effect.succeedSome(input!.extraProjects!.get(id)! as never)
          : Effect.succeedNone,
    listShells: () =>
      Effect.succeed([
        { id: projectId, title: "Project One" },
        ...[...(input?.extraProjects?.values() ?? [])].map((entry) => ({
          id: entry.id,
          title: entry.title,
        })),
      ] as never),
  });
  const managedFolders = Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
    namedProjectsRoot: "",
    isScratchProject: () => Effect.succeed(false),
  });
  const launch = Layer.mock(ThreadLaunchService.ThreadLaunchService)({
    isNonGitProject: () => Effect.succeed(false),
    launch: (launched) =>
      Effect.sync(() => {
        input?.launches?.push({
          title: launched.title,
          initialText: launched.initialMessage?.text ?? "",
          messageId: launched.initialMessage?.messageId,
          createdBy: launched.createdBy,
          creationSource: launched.creationSource,
        });
        return {
          threadId: convertedThreadId,
          resumed: false,
          projection: {
            runs: [{ id: RunId.make("run:converted-1"), ordinal: 1, status: "queued" }],
          },
        } as never;
      }),
  });
  const management = Layer.mock(ThreadManagementService.ThreadManagementService)({
    streamDomainEvents: Stream.empty,
    listProjectThreads: () => Effect.succeed((input?.threads ?? []) as never),
    getThreadProjection: (threadId) =>
      Effect.succeed((input?.threadProjections?.get(threadId) ?? null) as never),
  });
  const scheduled = Layer.mock(ScheduledTaskService.ScheduledTaskService)({
    list: () =>
      Effect.succeed({
        tasks: [
          ...[...scheduledTaskState.values()].map((task) => ({
            id: task.id,
            title: task.title,
            prompt: task.prompt,
            enabled: task.enabled,
            schedule: task.schedule,
            projectId: task.projectId,
            botId: task.botId ?? undefined,
          })),
          ...(input?.scheduledTasks ?? []),
        ],
      } as never),
    upsert: (task) =>
      Effect.suspend(() => {
        upsertCalls += 1;
        input?.upserts?.push(task);
        if (input?.failUpsertOnCall === upsertCalls) {
          return Effect.fail(new Error("forced scheduled task failure") as never);
        }
        scheduledTaskState.set(task.id ?? "task-1", task);
        return Effect.succeed({ task: { id: task.id ?? "task-1" } } as never);
      }),
    delete: (task) =>
      Effect.sync(() => {
        scheduledTaskState.delete(task.id);
        input?.deletedTasks?.push(task.id);
        return { id: task.id } as never;
      }),
    clearBotTasks: () => Effect.void,
  });
  const store = BotStore.layer.pipe(
    Layer.provideMerge(SqlitePersistence.layerMemory),
    Layer.provideMerge(
      ServerConfig.layerTest(process.cwd(), { prefix: "t3-bots-intelligence-" }).pipe(
        Layer.provideMerge(platform),
      ),
    ),
  );
  return Layer.mergeAll(
    BotService.layer.pipe(
      Layer.provideMerge(store),
      Layer.provide(
        Layer.mergeAll(
          projects,
          managedFolders,
          launch,
          management,
          scheduled,
          ...(input?.gitStatusByCwd !== undefined || input?.worktreeListStdout !== undefined
            ? [
                Layer.mock(GitVcsDriver.GitVcsDriver)({
                  statusDetailsLocal: (cwd) => {
                    const details = input?.gitStatusByCwd?.get(cwd);
                    return details === undefined
                      ? Effect.fail(new Error(`No git status for ${cwd}`) as never)
                      : Effect.succeed(details);
                  },
                  execute: () =>
                    Effect.succeed({
                      exitCode: 0 as never,
                      stdout: input?.worktreeListStdout ?? "",
                      stderr: "",
                      stdoutTruncated: false,
                      stderrTruncated: false,
                    }),
                }),
              ]
            : []),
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
    ),
    scheduled,
  );
};

it.effect(
  "look-around records a read-only run, skips busy or disabled bots, and dedupes titles",
  () =>
    Effect.gen(function* () {
      const service = yield* BotService.BotService;
      const store = yield* BotStore.BotStore;
      yield* service.upsert(botInput);
      const item = yield* service.upsertItem({
        botId,
        title: "Waiting on design",
        body: "Pick a layout",
        status: "waiting",
        waitingReason: "Need a decision",
      });
      yield* store.recordRun({
        botId,
        sourceKind: "manual",
        commandId: CommandId.make("failed-run-1"),
        modelSelection: botInput.modelSelection,
        status: "failed",
        startedAt: "1969-12-31T00:00:00.000Z",
        finishedAt: "1969-12-31T00:01:00.000Z",
        error: "Provider crashed",
      });

      const first = yield* service.runLookAround({ botId, trigger: "manual" });
      assert.equal(first.status, "succeeded");
      assert.equal(first.readOnly.mode, "server-read-only");
      assert.lengthOf(first.suggestionIds, 2);
      const listed = yield* service.listSuggestions({ botId });
      assert.lengthOf(listed.suggestions, 2);
      const itemSuggestion = listed.suggestions.find((suggestion) =>
        suggestion.title.startsWith("Review item:"),
      );
      assert.isDefined(itemSuggestion);
      assert.equal(itemSuggestion?.source, "look_around");
      assert.equal(itemSuggestion?.evidence[0]?.itemId, item.item.id);
      const failedSuggestion = listed.suggestions.find(
        (suggestion) => suggestion.title === "Investigate recent failed runs",
      );
      assert.isDefined(failedSuggestion);
      assert.include(failedSuggestion?.summary ?? "", "Provider crashed");

      const runs = yield* store.listRuns({ botId });
      const lookAroundRun = runs.runs.find((run) => run.automationKind === "look_around");
      assert.equal(lookAroundRun?.status, "succeeded");
      assert.equal(lookAroundRun?.sourceKind, "automation");
      const state = yield* store.getAutomationState({ botId, kind: "look_around" });
      assert.equal(state?.lastStatus, "succeeded");
      assert.equal(state?.lastSuggestionCount, 2);

      const second = yield* service.runLookAround({ botId });
      assert.equal(second.status, "succeeded");
      assert.lengthOf(second.suggestionIds, 1);
      assert.equal(second.suggestionIds[0], itemSuggestion?.id);
      assert.lengthOf((yield* service.listSuggestions({ botId, status: "new" })).suggestions, 2);

      yield* store.recordRun({
        botId,
        sourceKind: "manual",
        commandId: CommandId.make("queued-run-1"),
        modelSelection: botInput.modelSelection,
        status: "queued",
        startedAt: "2026-01-02T00:00:00.000Z",
      });
      const busy = yield* service.runLookAround({ botId });
      assert.equal(busy.status, "skipped");
      assert.equal(busy.reason, "busy");
      assert.lengthOf(busy.suggestionIds, 0);
      const skippedRuns = yield* store.listRuns({ botId });
      assert.isDefined(
        skippedRuns.runs.find(
          (run) => run.automationKind === "look_around" && run.status === "skipped",
        ),
      );
      yield* store.finishRun({
        botId,
        commandId: CommandId.make("queued-run-1"),
        status: "succeeded",
        finishedAt: "2026-01-02T00:05:00.000Z",
      });

      yield* service.setLookAround({ botId, enabled: false });
      const disabled = yield* service.runLookAround({ botId });
      assert.equal(disabled.status, "skipped");
      assert.equal(disabled.reason, "disabled");
      const view = yield* service.getLookAround({ botId });
      assert.equal(view.config.enabled, false);
      assert.equal(view.config.cadence.intervalHours, 4);
      assert.equal(view.status.lastStatus, "skipped");
      assert.equal(view.status.lastReason, "disabled");

      const invalidConfig = yield* service
        .setLookAround({
          botId,
          cadence: { weekdays: [], startHour: 8, endHour: 20, intervalHours: 4 },
        })
        .pipe(Effect.flip);
      assert.isTrue(isBotError(invalidConfig));
      if (isBotError(invalidConfig)) assert.equal(invalidConfig.reason, "invalid_config");
    }).pipe(Effect.provide(testLayer())),
);

it.effect("look-around suggests recent project threads after a previous run", () =>
  Effect.gen(function* () {
    const service = yield* BotService.BotService;
    yield* service.upsert(botInput);
    const recentThreadId = ThreadId.make("thread-recent");
    const first = yield* service.runLookAround({ botId });
    assert.equal(first.status, "succeeded");
    const second = yield* service.runLookAround({ botId });
    assert.equal(second.status, "succeeded");
    assert.lengthOf(second.suggestionIds, 1);
    const listed = yield* service.listSuggestions({ botId });
    const threadSuggestion = listed.suggestions.find(
      (suggestion) => suggestion.title === "Catch up on recent threads",
    );
    assert.isDefined(threadSuggestion);
    assert.equal(threadSuggestion?.id, second.suggestionIds[0]);
    assert.equal(threadSuggestion?.evidence[0]?.threadId, recentThreadId);
  }).pipe(
    Effect.provide(
      testLayer({
        threads: [
          {
            id: ThreadId.make("thread-recent"),
            title: "Recent work",
            updatedAt: DateTime.makeUnsafe("2026-11-02T12:00:00.000Z"),
          },
        ],
      }),
    ),
  ),
);

it.effect(
  "creates suggestions idempotently, dismisses them, and converts them to items or threads",
  () => {
    const launches: Array<CapturedLaunch> = [];
    return Effect.gen(function* () {
      const service = yield* BotService.BotService;
      const store = yield* BotStore.BotStore;
      yield* service.upsert(botInput);

      const first = yield* service.createSuggestion({
        botId,
        title: "Triage inbox",
        summary: "Three unread requests",
        suggestedAction: "Open the inbox",
        suggestedActionKind: "review",
        source: "model",
        clientRequestId: "suggestion-req-1",
      });
      const replay = yield* service.createSuggestion({
        botId,
        title: "Ignored on replay",
        summary: "Ignored on replay",
        suggestedAction: "Ignored on replay",
        clientRequestId: "suggestion-req-1",
      });
      assert.equal(replay.suggestion.id, first.suggestion.id);
      assert.equal(first.suggestion.source, "model");

      const second = yield* service.createSuggestion({
        botId,
        title: "Start release notes",
        summary: "Draft notes for the next release",
        suggestedAction: "Start a thread",
        suggestedActionKind: "start_thread",
      });
      const updated = yield* service.updateSuggestion({
        suggestionId: second.suggestion.id,
        title: "Start release notes for v2",
        summary: "Updated summary",
      });
      assert.equal(updated.suggestion.title, "Start release notes for v2");

      const third = yield* service.createSuggestion({
        botId,
        title: "Dismiss me",
        summary: "Not useful",
        suggestedAction: "None",
      });
      const dismissed = yield* service.dismissSuggestion({ suggestionId: third.suggestion.id });
      assert.equal(dismissed.suggestion.status, "dismissed");
      const dismissedAgain = yield* service.dismissSuggestion({
        suggestionId: third.suggestion.id,
      });
      assert.equal(dismissedAgain.suggestion.status, "dismissed");
      const dismissConverted = yield* service
        .convertSuggestion({ suggestionId: third.suggestion.id, target: "item" })
        .pipe(Effect.flip);
      assert.isTrue(isBotError(dismissConverted));
      if (isBotError(dismissConverted)) assert.equal(dismissConverted.reason, "invalid_suggestion");

      const convertedItem = yield* service.convertSuggestion({
        suggestionId: first.suggestion.id,
        target: "item",
      });
      assert.equal(convertedItem.suggestion.status, "converted");
      assert.equal(convertedItem.suggestion.convertedItemId, convertedItem.item?.id);
      assert.equal(convertedItem.item?.title, "Triage inbox");
      const convertedItemAgain = yield* service.convertSuggestion({
        suggestionId: first.suggestion.id,
        target: "item",
      });
      assert.equal(convertedItemAgain.suggestion.status, "converted");

      const convertedThread = yield* service.convertSuggestion({
        suggestionId: second.suggestion.id,
        target: "thread",
      });
      assert.equal(convertedThread.suggestion.status, "converted");
      assert.equal(convertedThread.suggestion.convertedThreadId, convertedThreadId);
      assert.equal(convertedThread.threadId, convertedThreadId);
      assert.equal(convertedThread.runId, RunId.make("run:converted-1"));
      assert.lengthOf(launches, 1);
      assert.notInclude(launches[0]?.initialText ?? "", "# Bot Context");
      assert.include(launches[0]?.initialText ?? "", "Start release notes for v2");
      assert.include(launches[0]?.initialText ?? "", "Updated summary");
      assert.equal(launches[0]?.createdBy, "user");
      assert.equal(launches[0]?.creationSource, "web");
      const association = yield* store.findThreadAssociation(convertedThreadId);
      assert.equal(association?.botId, botId);
      assert.equal(association?.kind, "worker");
      assert.equal(association?.contextSurface, "worker");

      const missing = yield* service
        .dismissSuggestion({
          suggestionId: first.suggestion.id,
        })
        .pipe(Effect.flip);
      assert.isTrue(isBotError(missing));
      if (isBotError(missing)) assert.equal(missing.reason, "invalid_suggestion");
    }).pipe(Effect.provide(testLayer({ launches })));
  },
);

it.effect(
  "applies validated upkeep proposals atomically, skips busy or disabled bots, and undoes",
  () =>
    Effect.gen(function* () {
      const service = yield* BotService.BotService;
      const store = yield* BotStore.BotStore;
      yield* service.upsert(botInput);
      yield* service.writeHomeFile({ botId, kind: "soul", content: "Soul v1" });
      yield* service.writeHomeFile({ botId, kind: "memory", content: "Initial memory" });

      const view = yield* service.getUpkeep({ botId });
      assert.equal(view.config.enabled, true);
      assert.equal(view.config.frequency, "daily");
      assert.equal(view.config.hour, 3);

      const invalidProposal = yield* service
        .applyUpkeepProposal({ botId, content: "   " })
        .pipe(Effect.flip);
      assert.isTrue(isBotError(invalidProposal));
      if (isBotError(invalidProposal)) {
        assert.equal(invalidProposal.reason, "invalid_memory_proposal");
      }
      const invalidConfig = yield* service.setUpkeep({ botId, hour: 24 }).pipe(Effect.flip);
      assert.isTrue(isBotError(invalidConfig));
      if (isBotError(invalidConfig)) assert.equal(invalidConfig.reason, "invalid_config");

      const applied = yield* service.applyUpkeepProposal({
        botId,
        content: "Updated memory",
        clientRequestId: "upkeep-1",
      });
      assert.equal(applied.status, "succeeded");
      assert.equal(applied.applied, true);
      assert.equal(applied.memory?.revision, 2);
      assert.equal(applied.memory?.content, "Updated memory");
      const soul = yield* service.readHomeFile({ botId, kind: "soul" });
      assert.equal(soul.content, "Soul v1");
      assert.equal(soul.revision, 1);

      const same = yield* service.applyUpkeepProposal({ botId, content: "Updated memory" });
      assert.equal(same.status, "succeeded");
      assert.equal(same.applied, false);
      assert.equal(same.memory?.revision, 2);

      yield* store.recordRun({
        botId,
        sourceKind: "manual",
        commandId: CommandId.make("upkeep-busy-run"),
        modelSelection: botInput.modelSelection,
        status: "queued",
        startedAt: "2026-01-03T00:00:00.000Z",
      });
      const busy = yield* service.applyUpkeepProposal({
        botId,
        content: "Should not apply while busy",
      });
      assert.equal(busy.status, "skipped");
      assert.equal(busy.reason, "busy");
      assert.equal(busy.applied, false);
      assert.equal(
        (yield* service.readHomeFile({ botId, kind: "memory" })).content,
        "Updated memory",
      );
      yield* store.finishRun({
        botId,
        commandId: CommandId.make("upkeep-busy-run"),
        status: "succeeded",
        finishedAt: "2026-01-03T00:05:00.000Z",
      });

      const disabledConfig = yield* service.setUpkeep({ botId, enabled: false });
      assert.equal(disabledConfig.config.enabled, false);
      const disabled = yield* service.applyUpkeepProposal({ botId, content: "Nope" });
      assert.equal(disabled.status, "skipped");
      assert.equal(disabled.reason, "disabled");
      yield* service.setUpkeep({ botId, enabled: true });

      const undone = yield* service.undoUpkeep({ botId, expectedRevision: 2 });
      assert.equal(undone.memory.revision, 3);
      assert.equal(undone.memory.content, "Initial memory");
      assert.equal(undone.restoredFromRevision, 1);
      assert.equal((yield* service.readHomeFile({ botId, kind: "soul" })).content, "Soul v1");
      const conflict = yield* service.undoUpkeep({ botId, expectedRevision: 2 }).pipe(Effect.flip);
      assert.isTrue(isBotError(conflict));
      if (isBotError(conflict)) assert.equal(conflict.reason, "revision_conflict");
      const secondUndo = yield* service.undoUpkeep({ botId }).pipe(Effect.flip);
      assert.isTrue(isBotError(secondUndo));
      if (isBotError(secondUndo)) assert.equal(secondUndo.reason, "upkeep_nothing_to_undo");

      const emptyBotId = BotId.make("bot-upkeep-empty");
      yield* service.upsert({ ...botInput, id: emptyBotId });
      const nothing = yield* service.undoUpkeep({ botId: emptyBotId }).pipe(Effect.flip);
      assert.isTrue(isBotError(nothing));
      if (isBotError(nothing)) assert.equal(nothing.reason, "upkeep_nothing_to_undo");

      const singleRevisionBotId = BotId.make("bot-upkeep-single");
      yield* service.upsert({ ...botInput, id: singleRevisionBotId });
      yield* service.writeHomeFile({
        botId: singleRevisionBotId,
        kind: "memory",
        content: "Only revision",
      });
      const singleRevision = yield* service
        .undoUpkeep({ botId: singleRevisionBotId })
        .pipe(Effect.flip);
      assert.isTrue(isBotError(singleRevision));
      if (isBotError(singleRevision)) {
        assert.equal(singleRevision.reason, "upkeep_nothing_to_undo");
      }
      assert.equal(
        (yield* service.readHomeFile({ botId: singleRevisionBotId, kind: "memory" })).content,
        "Only revision",
      );

      // Ordinary appendMemory is never undone by undoUpkeep, and an append after upkeep blocks undo.
      const appendBotId = BotId.make("bot-upkeep-append-boundary");
      yield* service.upsert({ ...botInput, id: appendBotId });
      const appendThreadId = ThreadId.make("thread-append-boundary");
      yield* store.recordThreadAssociation({
        threadId: appendThreadId,
        botId: appendBotId,
        kind: "home",
        contextHash: "hash-append",
      });
      yield* service.writeHomeFile({
        botId: appendBotId,
        kind: "memory",
        content: "Base memory",
      });
      yield* service.appendMemoryForThread({
        threadId: appendThreadId,
        text: "Agent note 1",
      });
      const undoAppendOnly = yield* service.undoUpkeep({ botId: appendBotId }).pipe(Effect.flip);
      assert.isTrue(isBotError(undoAppendOnly));
      if (isBotError(undoAppendOnly)) {
        assert.equal(undoAppendOnly.reason, "upkeep_nothing_to_undo");
      }

      // No-op upkeep on top of appendMemory must not mark the append revision as undoable.
      const currentAfterAppend = yield* service.readHomeFile({
        botId: appendBotId,
        kind: "memory",
      });
      const noopUpkeep = yield* service.applyUpkeepProposal({
        botId: appendBotId,
        content: currentAfterAppend.content,
      });
      assert.equal(noopUpkeep.applied, false);
      const undoAfterNoop = yield* service.undoUpkeep({ botId: appendBotId }).pipe(Effect.flip);
      assert.isTrue(isBotError(undoAfterNoop));
      if (isBotError(undoAfterNoop)) {
        assert.equal(undoAfterNoop.reason, "upkeep_nothing_to_undo");
      }

      // An upkeep revision followed by appendMemory cannot be undone (would wipe newer append).
      const realUpkeep = yield* service.applyUpkeepProposal({
        botId: appendBotId,
        content: "Consolidated memory",
      });
      assert.equal(realUpkeep.applied, true);
      yield* service.appendMemoryForThread({
        threadId: appendThreadId,
        text: "Newer fact after upkeep",
      });
      const undoAfterNewerAppend = yield* service
        .undoUpkeep({ botId: appendBotId })
        .pipe(Effect.flip);
      assert.isTrue(isBotError(undoAfterNewerAppend));
      if (isBotError(undoAfterNewerAppend)) {
        assert.equal(undoAfterNewerAppend.reason, "upkeep_nothing_to_undo");
      }
      assert.include(
        (yield* service.readHomeFile({ botId: appendBotId, kind: "memory" })).content,
        "Newer fact after upkeep",
      );
    }).pipe(Effect.provide(testLayer())),
);

it.effect("gates upkeep runs on new conversations and applies submitted proposals", () =>
  Effect.gen(function* () {
    const service = yield* BotService.BotService;
    const store = yield* BotStore.BotStore;
    const gatingBotId = BotId.make("bot-upkeep-gating");
    yield* service.upsert({ ...botInput, id: gatingBotId });

    const noConversations = yield* service.runUpkeep({ botId: gatingBotId });
    assert.equal(noConversations.status, "skipped");
    assert.equal(noConversations.reason, "no_new_conversations");
    yield* store.recordRun({
      botId: gatingBotId,
      sourceKind: "manual",
      commandId: CommandId.make("gating-run-1"),
      modelSelection: botInput.modelSelection,
      status: "succeeded",
      startedAt: "2026-01-04T00:00:00.000Z",
      finishedAt: "2026-01-04T00:01:00.000Z",
    });
    const proposalRequired = yield* service.runUpkeep({ botId: gatingBotId });
    assert.equal(proposalRequired.status, "skipped");
    assert.equal(proposalRequired.reason, "proposal_required");

    const applied = yield* service.runUpkeep({
      botId: gatingBotId,
      content: "Memory from run upkeep",
      clientRequestId: "run-upkeep-1",
    });
    assert.equal(applied.status, "succeeded");
    assert.equal(applied.applied, true);
    assert.equal(applied.memory?.revision, 1);
    assert.equal(applied.memory?.content, "Memory from run upkeep");
  }).pipe(Effect.provide(testLayer())),
);

it.effect("generates and applies a memory proposal for scheduled upkeep", () =>
  Effect.gen(function* () {
    const service = yield* BotService.BotService;
    const store = yield* BotStore.BotStore;
    yield* service.upsert(botInput);
    yield* service.writeHomeFile({ botId, kind: "memory", content: "Initial memory" });
    yield* store.recordRun({
      botId,
      sourceKind: "manual",
      commandId: CommandId.make("scheduled-upkeep-conversation"),
      modelSelection: botInput.modelSelection,
      status: "succeeded",
      startedAt: "2026-01-04T00:00:00.000Z",
      finishedAt: "2026-01-04T00:01:00.000Z",
    });
    const result = yield* service.runUpkeep({ botId, trigger: "scheduled" });
    assert.equal(result.status, "succeeded");
    assert.equal(result.applied, true);
    assert.equal(result.memory?.content, "Updated memory from upkeep");
    assert.equal(result.memory?.revision, 2);
  }).pipe(Effect.provide(testLayer())),
);

it.effect(
  "previews templates and creates bots with paused tasks without mutating existing bots",
  () => {
    const upserts: Array<ScheduledTaskUpsertInput> = [];
    return Effect.gen(function* () {
      const service = yield* BotService.BotService;
      const templates = yield* service.listTemplates({});
      assert.isAbove(templates.templates.length, 0);
      const preview = yield* service.previewTemplate({
        templateId: "code-reviewer",
        name: "My Reviewer",
      });
      assert.equal(preview.name, "My Reviewer");
      assert.equal(preview.requiresHomeProjectId, true);
      assert.equal(preview.tasks[0]?.enabled, false);
      assert.isTrue(preview.files.some((file) => file.path === "skills/review-checklist/SKILL.md"));

      const created = yield* service.createFromTemplate({
        templateId: "code-reviewer",
        name: "My Reviewer",
        homeProjectId: projectId,
        modelSelection: botInput.modelSelection,
        clientRequestId: "template-create-1",
      });
      assert.equal(created.bot.name, "My Reviewer");
      assert.include(created.soul.content, "# Code Reviewer");
      assert.include(created.memory.content, "# Memory");
      assert.lengthOf(created.createdTaskIds, 1);
      assert.lengthOf(upserts, 1);
      assert.equal(upserts[0]?.enabled, false);
      assert.equal(upserts[0]?.botId, created.bot.id);
      assert.equal(upserts[0]?.projectId, projectId);
      assert.equal(upserts[0]?.schedule.type, "fixed_time");
      if (upserts[0]?.schedule.type === "fixed_time") {
        assert.equal(upserts[0].schedule.timeOfDay, "09:30");
        assert.deepEqual(upserts[0].schedule.weekdays, [1, 2, 3, 4, 5]);
      }
      const skills = yield* service.listSkills({ botId: created.bot.id });
      assert.deepEqual(
        skills.skills.map((skill) => skill.name),
        ["review-checklist"],
      );
      assert.include(skills.skills[0]?.description ?? "", "checklist");

      const repeat = yield* service.createFromTemplate({
        templateId: "code-reviewer",
        name: "My Reviewer",
        homeProjectId: projectId,
        modelSelection: botInput.modelSelection,
        clientRequestId: "template-create-1",
      });
      assert.equal(repeat.bot.id, created.bot.id);
      assert.deepEqual(repeat.createdTaskIds, created.createdTaskIds);
      assert.lengthOf((yield* service.list()).bots, 1);

      const existingIdConflict = yield* service
        .createFromTemplate({
          templateId: "release-manager",
          id: created.bot.id,
          name: "Overwrite",
          homeProjectId: projectId,
          modelSelection: botInput.modelSelection,
        })
        .pipe(Effect.flip);
      assert.isTrue(isBotError(existingIdConflict));
      if (isBotError(existingIdConflict)) assert.equal(existingIdConflict.reason, "bot_exists");
      const replayConflict = yield* service
        .createFromTemplate({
          templateId: "release-manager",
          name: "Release",
          homeProjectId: projectId,
          modelSelection: botInput.modelSelection,
          clientRequestId: "template-create-1",
        })
        .pipe(Effect.flip);
      assert.isTrue(isBotError(replayConflict));
      if (isBotError(replayConflict)) assert.equal(replayConflict.reason, "bot_exists");
      assert.equal(
        (yield* service.readHomeFile({ botId: created.bot.id, kind: "soul" })).content,
        created.soul.content,
      );

      const second = yield* service.createFromTemplate({
        templateId: "release-manager",
        name: "Release",
        homeProjectId: projectId,
        modelSelection: botInput.modelSelection,
      });
      assert.notEqual(second.bot.id, created.bot.id);
      const firstSoul = yield* service.readHomeFile({ botId: created.bot.id, kind: "soul" });
      assert.equal(firstSoul.content, created.soul.content);

      const missing = yield* service
        .previewTemplate({ templateId: "missing-template" })
        .pipe(Effect.flip);
      assert.isTrue(isBotError(missing));
      if (isBotError(missing)) assert.equal(missing.reason, "template_not_found");
    }).pipe(Effect.provide(testLayer({ upserts })));
  },
);

it.effect(
  "wires ScheduledTaskService as a sibling layer and rolls back template creation on schedule failure",
  () => {
    const upserts: Array<ScheduledTaskUpsertInput> = [];
    const deletedTasks: Array<string> = [];
    const taskState = new Map<string, ScheduledTaskUpsertInput>();
    return Effect.gen(function* () {
      const service = yield* BotService.BotService;
      const failed = yield* service
        .createFromTemplate({
          templateId: "code-reviewer",
          name: "My Reviewer",
          homeProjectId: projectId,
          modelSelection: botInput.modelSelection,
          clientRequestId: "template-rollback-1",
        })
        .pipe(Effect.flip);
      assert.isTrue(isBotError(failed));
      if (isBotError(failed)) assert.equal(failed.reason, "storage");
      assert.lengthOf(upserts, 1);
      assert.lengthOf((yield* service.list()).bots, 0);
      assert.equal(taskState.size, 0);
      assert.lengthOf(deletedTasks, 0);

      const created = yield* service.createFromTemplate({
        templateId: "code-reviewer",
        name: "My Reviewer",
        homeProjectId: projectId,
        modelSelection: botInput.modelSelection,
        clientRequestId: "template-rollback-1",
      });
      assert.lengthOf(created.createdTaskIds, 1);
      assert.lengthOf((yield* service.list()).bots, 1);
      assert.equal(taskState.size, 1);
      assert.include(created.soul.content, "# Code Reviewer");
    }).pipe(
      Effect.provide(
        testLayer({
          upserts,
          deletedTasks,
          taskState,
          failUpsertOnCall: 1,
        }),
      ),
    );
  },
);

it.effect("replaying template creation preserves edits to existing template tasks", () => {
  const upserts: Array<ScheduledTaskUpsertInput> = [];
  const deletedTasks: Array<string> = [];
  const taskState = new Map<string, ScheduledTaskUpsertInput>();
  return Effect.gen(function* () {
    const service = yield* BotService.BotService;
    const created = yield* service.createFromTemplate({
      templateId: "code-reviewer",
      name: "My Reviewer",
      homeProjectId: projectId,
      modelSelection: botInput.modelSelection,
      clientRequestId: "template-replay-edit-1",
    });
    const taskId = created.createdTaskIds[0]!;
    const edited = {
      ...taskState.get(taskId)!,
      title: "Edited automation",
      enabled: true,
      prompt: "User changed this",
    };
    taskState.set(taskId, edited);
    const repeated = yield* service.createFromTemplate({
      templateId: "code-reviewer",
      name: "My Reviewer",
      homeProjectId: projectId,
      modelSelection: botInput.modelSelection,
      clientRequestId: "template-replay-edit-1",
    });
    assert.lengthOf(upserts, 1);
    assert.lengthOf(deletedTasks, 0);
    assert.equal(taskState.get(taskId)?.enabled, true);
    assert.equal(taskState.get(taskId)?.title, "Edited automation");
    assert.equal(taskState.get(taskId)?.prompt, "User changed this");
    assert.deepEqual(repeated.createdTaskIds, created.createdTaskIds);
  }).pipe(Effect.provide(testLayer({ upserts, deletedTasks, taskState })));
});

it.effect("rolls back only the tasks created by a failed import schedule save", () => {
  const upserts: Array<ScheduledTaskUpsertInput> = [];
  const deletedTasks: Array<string> = [];
  const taskState = new Map<string, ScheduledTaskUpsertInput>();
  return Effect.gen(function* () {
    const service = yield* BotService.BotService;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* service.upsert(botInput);
    const dir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-bot-import-rollback-" });
    yield* fs.writeFileString(path.join(dir, "soul.md"), "Imported soul");
    yield* fs.writeFileString(
      path.join(dir, "schedules.json"),
      JSON.stringify([
        {
          title: "First imported task",
          prompt: "First prompt",
          schedule: { type: "interval", everyMs: 600_000 },
        },
        {
          title: "Second imported task",
          prompt: "Second prompt",
          schedule: { type: "interval", everyMs: 1_200_000 },
        },
      ]),
    );
    const plan = yield* service.inspectImport({ path: dir });
    const failed = yield* service
      .applyImport({
        botId,
        path: dir,
        confirmed: true,
        expectedPlanHash: plan.planHash,
      })
      .pipe(Effect.flip);
    assert.isTrue(isBotError(failed));
    if (isBotError(failed)) assert.equal(failed.reason, "storage");
    assert.lengthOf(upserts, 2);
    assert.lengthOf(deletedTasks, 1);
    assert.equal(taskState.size, 0);
    assert.isNotNull(yield* service.find(botId));
  }).pipe(
    Effect.provide(
      testLayer({
        upserts,
        deletedTasks,
        taskState,
        failUpsertOnCall: 2,
      }),
    ),
  );
});

it.effect("inspects and imports local folders safely only after confirmation", () => {
  const upserts: Array<ScheduledTaskUpsertInput> = [];
  return Effect.gen(function* () {
    const service = yield* BotService.BotService;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    const dir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-bot-import-" });
    yield* fs.writeFileString(path.join(dir, "soul.md"), "You are imported from Orca.");
    yield* fs.writeFileString(path.join(dir, "memory.md"), "# Memory\n\nImported notes.");
    yield* fs.makeDirectory(path.join(dir, "skills", "review"), { recursive: true });
    yield* fs.writeFileString(
      path.join(dir, "skills", "review", "SKILL.md"),
      "---\nname: review\ndescription: Imported review skill\n---\n\n# Review\n",
    );
    yield* fs.writeFileString(path.join(dir, "skills", "notes.md"), "Plain skill notes");
    yield* fs.writeFileString(
      path.join(dir, "schedules.json"),
      JSON.stringify([
        {
          title: "Imported check",
          prompt: "Review the imported tasks.",
          schedule: { type: "fixed_time", timeOfDay: "07:15", weekdays: [1, 3, 5] },
        },
      ]),
    );
    yield* fs.makeDirectory(path.join(dir, "secrets"), { recursive: true });
    const secretPath = path.join(dir, "secrets", "token.json");
    yield* fs.writeFileString(secretPath, '{"token":"super-secret"}');
    yield* fs.writeFileString(path.join(dir, "login.json"), '{"cookie":"secret-cookie"}');
    yield* fs.makeDirectory(path.join(dir, "browser-profile"), { recursive: true });
    yield* fs.writeFileString(path.join(dir, "browser-profile", "Cookies"), "cookie");
    yield* fs.symlink(secretPath, path.join(dir, "skills", "linked.md"));

    const plan = yield* service.inspectImport({ path: dir });
    assert.equal(plan.layout, "orca");
    assert.isTrue(plan.untrusted);
    assert.isTrue(plan.requiresConfirmation);
    assert.equal(plan.tasks.length, 1);
    assert.deepEqual(plan.tasks[0]?.schedule, {
      type: "fixed_time",
      timeOfDay: "07:15",
      weekdays: [1, 3, 5],
    });
    const targets = plan.files.map((file) => file.targetPath).toSorted();
    assert.deepEqual(targets, [
      "memory.md",
      "skills/notes/SKILL.md",
      "skills/review/SKILL.md",
      "soul.md",
    ]);
    assert.notInclude(plan.files.map((file) => file.content).join("\n"), "super-secret");
    assert.isTrue(
      plan.skipped.some(
        (entry) => entry.sourcePath === "skills/linked.md" && entry.reason === "symlink_skipped",
      ),
    );
    assert.isTrue(
      plan.skipped.some(
        (entry) => entry.sourcePath === "secrets" && entry.reason === "credential_file_skipped",
      ),
    );

    const hermesDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-bot-import-hermes-" });
    yield* fs.writeFileString(path.join(hermesDir, "persona.md"), "Hermes persona");
    yield* fs.makeDirectory(path.join(hermesDir, "memory"));
    yield* fs.writeFileString(path.join(hermesDir, "memory", "a.md"), "Note A");
    yield* fs.writeFileString(path.join(hermesDir, "memory", "b.md"), "Note B");
    const hermes = yield* service.inspectImport({ path: hermesDir });
    assert.equal(hermes.layout, "hermes");
    assert.include(hermes.files.find((file) => file.kind === "memory")?.content ?? "", "Note A");
    assert.include(hermes.files.find((file) => file.kind === "memory")?.content ?? "", "Note B");

    const openclawDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-bot-import-openclaw-" });
    yield* fs.writeFileString(path.join(openclawDir, "SOUL.md"), "OpenClaw soul");
    yield* fs.writeFileString(path.join(openclawDir, "MEMORY.md"), "OpenClaw memory");
    const openclaw = yield* service.inspectImport({ path: openclawDir });
    assert.equal(openclaw.layout, "openclaw");

    yield* service.upsert(botInput);
    const unconfirmed = yield* service
      .applyImport({ botId, path: dir, confirmed: false })
      .pipe(Effect.flip);
    assert.isTrue(isBotError(unconfirmed));
    if (isBotError(unconfirmed)) assert.equal(unconfirmed.reason, "import_confirmation_required");
    const missingHash = yield* service
      .applyImport({ botId, path: dir, confirmed: true })
      .pipe(Effect.flip);
    assert.isTrue(isBotError(missingHash));
    if (isBotError(missingHash)) assert.equal(missingHash.reason, "import_changed");

    const invalidDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-bot-import-invalid-" });
    yield* fs.writeFileString(path.join(invalidDir, "soul.md"), "bad\u0000soul");
    yield* fs.makeDirectory(path.join(invalidDir, "skills", "bad"), { recursive: true });
    yield* fs.writeFileString(
      path.join(invalidDir, "skills", "bad", "SKILL.md"),
      "---\n- not a mapping\n---\nBody",
    );
    yield* fs.writeFileString(
      path.join(invalidDir, "schedules.json"),
      JSON.stringify([
        {
          title: "Bad time",
          prompt: "Never runs",
          schedule: { type: "fixed_time", timeOfDay: "99:99" },
        },
      ]),
    );
    const invalidPlan = yield* service.inspectImport({ path: invalidDir });
    assert.lengthOf(invalidPlan.files, 0);
    assert.lengthOf(invalidPlan.tasks, 0);
    assert.isTrue(
      invalidPlan.skipped.some(
        (entry) => entry.sourcePath === "soul.md" && entry.reason === "invalid_content",
      ),
    );
    assert.isTrue(
      invalidPlan.skipped.some(
        (entry) => entry.sourcePath === "skills/bad/SKILL.md" && entry.reason === "invalid_skill",
      ),
    );

    yield* fs.writeFileString(path.join(dir, "soul.md"), "You are imported from Orca v2.");
    const changed = yield* service
      .applyImport({
        botId,
        path: dir,
        confirmed: true,
        expectedPlanHash: plan.planHash,
      })
      .pipe(Effect.flip);
    assert.isTrue(isBotError(changed));
    if (isBotError(changed)) assert.equal(changed.reason, "import_changed");
    const nextPlan = yield* service.inspectImport({ path: dir });
    assert.notEqual(nextPlan.planHash, plan.planHash);

    const applied = yield* service.applyImport({
      botId,
      path: dir,
      confirmed: true,
      expectedPlanHash: nextPlan.planHash,
    });
    assert.isAbove(applied.importId.length, 0);
    assert.deepEqual(applied.appliedFiles.toSorted(), targets);
    assert.lengthOf(applied.createdTaskIds, 1);
    assert.lengthOf(upserts, 1);
    assert.equal(upserts[0]?.enabled, false);
    assert.equal(upserts[0]?.title, "Imported check");
    assert.equal(upserts[0]?.botId, botId);
    assert.equal(
      (yield* service.readHomeFile({ botId, kind: "soul" })).content,
      "You are imported from Orca v2.",
    );
    assert.include(
      (yield* service.readHomeFile({ botId, kind: "memory" })).content,
      "Imported notes.",
    );
    const skills = yield* service.listSkills({ botId });
    assert.deepEqual(skills.skills.map((skill) => skill.name).toSorted(), ["notes", "review"]);
  }).pipe(Effect.provide(testLayer({ upserts })));
});

it.effect("manages bot skills and enforces tool policy across bot operations", () =>
  Effect.gen(function* () {
    const service = yield* BotService.BotService;
    const store = yield* BotStore.BotStore;
    yield* service.upsert(botInput);

    const defaultPolicy = yield* service.getToolPolicy({ botId });
    assert.equal(defaultPolicy.policy.mode, "inherit");
    assert.isAbove(defaultPolicy.enforcement.enforced.length, 0);
    assert.isAbove(defaultPolicy.enforcement.sandboxDependent.length, 0);

    const written = yield* service.writeSkill({
      botId,
      name: "review",
      content: "---\nname: review\ndescription: Review skill\n---\nBody",
    });
    assert.equal(written.revision, 1);
    assert.equal(written.skill.name, "review");
    const read = yield* service.readSkill({ botId, name: "review" });
    assert.equal(read.revision, 1);
    assert.include(read.content, "Body");
    const snapshot = yield* store.contextSnapshot(botId);
    assert.equal(snapshot.skills?.revision, 1);
    assert.equal(snapshot.skills?.entries[0]?.name, "review");
    assert.equal(snapshot.skills?.entries[0]?.description, "Review skill");
    const rewritten = yield* service.writeSkill({ botId, name: "review", content: "Updated body" });
    assert.equal(rewritten.revision, 2);
    const invalidSkill = yield* service
      .writeSkill({ botId, name: "../escape", content: "Nope" })
      .pipe(Effect.flip);
    assert.isTrue(isBotError(invalidSkill));
    if (isBotError(invalidSkill)) assert.equal(invalidSkill.reason, "invalid_skill");
    const deleted = yield* service.deleteSkill({ botId, name: "review" });
    assert.equal(deleted.revision, 3);
    const missingSkill = yield* service.readSkill({ botId, name: "review" }).pipe(Effect.flip);
    assert.isTrue(isBotError(missingSkill));
    if (isBotError(missingSkill)) assert.equal(missingSkill.reason, "skill_not_found");

    const invalidPolicy = yield* service
      .setToolPolicy({
        botId,
        policy: {
          mode: "override",
          allowedCapabilities: ["items"],
          deniedCapabilities: ["items"],
        },
      })
      .pipe(Effect.flip);
    assert.isTrue(isBotError(invalidPolicy));
    if (isBotError(invalidPolicy)) assert.equal(invalidPolicy.reason, "invalid_tool_policy");

    const deniedMessaging = yield* service.setToolPolicy({
      botId,
      policy: { mode: "override", deniedCapabilities: ["messaging"] },
    });
    assert.deepEqual(deniedMessaging.effective.deniedCapabilities, ["messaging"]);
    const messagingDenied = yield* service
      .assertToolAllowed({ botId, capability: "messaging", write: true })
      .pipe(Effect.flip);
    assert.isTrue(isBotError(messagingDenied));
    if (isBotError(messagingDenied)) assert.equal(messagingDenied.reason, "tool_denied");
    yield* service.assertToolAllowed({ botId, capability: "items", write: true });

    const associatedThread = ThreadId.make("thread:associated");
    yield* store.recordThreadAssociation({
      threadId: associatedThread,
      botId,
      kind: "worker",
      contextHash: "hash",
    });
    const threadDenied = yield* service
      .assertToolAllowed({ threadId: associatedThread, capability: "messaging", write: false })
      .pipe(Effect.flip);
    assert.isTrue(isBotError(threadDenied));
    if (isBotError(threadDenied)) assert.equal(threadDenied.reason, "tool_denied");

    yield* service.setToolPolicy({
      botId,
      policy: { mode: "override", readOnly: true, allowedCapabilities: ["items"] },
    });
    const readOnlyDenied = yield* service
      .assertToolAllowed({ botId, capability: "items", write: true })
      .pipe(Effect.flip);
    assert.isTrue(isBotError(readOnlyDenied));
    if (isBotError(readOnlyDenied)) assert.equal(readOnlyDenied.reason, "tool_denied");
    yield* service.assertToolAllowed({ botId, capability: "items", write: false });

    yield* service.setToolPolicy({
      botId,
      policy: { mode: "override", deniedCapabilities: ["look_around"] },
    });
    const lookAroundDenied = yield* service.runLookAround({ botId });
    assert.equal(lookAroundDenied.status, "skipped");
    assert.equal(lookAroundDenied.reason, "tool_policy");

    yield* service.setToolPolicy({
      botId,
      policy: { mode: "override", deniedCapabilities: ["memory_upkeep"] },
    });
    const upkeepDenied = yield* service.applyUpkeepProposal({
      botId,
      content: "Blocked memory",
    });
    assert.equal(upkeepDenied.status, "skipped");
    assert.equal(upkeepDenied.reason, "tool_policy");
  }).pipe(Effect.provide(testLayer())),
);

it.effect("blocks intelligence mutations when bots are disabled", () =>
  Effect.gen(function* () {
    const service = yield* BotService.BotService;
    yield* service.upsert(botInput);
    const manual = yield* service.runLookAround({ botId, trigger: "manual" }).pipe(Effect.flip);
    assert.isTrue(isBotError(manual));
    if (isBotError(manual)) assert.equal(manual.reason, "bots_disabled");
    const scheduled = yield* service.runLookAround({ botId, trigger: "scheduled" });
    assert.equal(scheduled.status, "skipped");
    assert.equal(scheduled.reason, "bots_disabled");
    const upkeep = yield* service.runUpkeep({ botId, trigger: "manual" }).pipe(Effect.flip);
    assert.isTrue(isBotError(upkeep));
    if (isBotError(upkeep)) assert.equal(upkeep.reason, "bots_disabled");
    const applied = yield* service.applyUpkeepProposal({ botId, content: "Memory" });
    assert.equal(applied.status, "skipped");
    assert.equal(applied.reason, "bots_disabled");
    const suggestion = yield* service
      .createSuggestion({
        botId,
        title: "Blocked",
        summary: "Blocked",
        suggestedAction: "None",
      })
      .pipe(Effect.flip);
    assert.isTrue(isBotError(suggestion));
    if (isBotError(suggestion)) assert.equal(suggestion.reason, "bots_disabled");
    const undo = yield* service.undoUpkeep({ botId }).pipe(Effect.flip);
    assert.isTrue(isBotError(undo));
    if (isBotError(undo)) assert.equal(undo.reason, "bots_disabled");
  }).pipe(
    Effect.provide(Layer.merge(testLayer(), ServerSettings.layerTest({ botsEnabled: false }))),
  ),
);

it.effect(
  "look-around collects local git, worktree, thread anomaly, and failing task evidence and deduplicates dismissed or converted findings",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const rootDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-look-around-root-" });
      const dirtyWorktreeDir = yield* fs.makeTempDirectoryScoped({
        prefix: "t3-look-around-wt-dirty-",
      });
      const missingWorktreeDir = path.join(rootDir, "missing-worktree");

      const gitStatusByCwd = new Map<string, GitVcsDriver.GitStatusDetails>([
        [
          rootDir,
          {
            isRepo: true,
            hasOriginRemote: true,
            isDefaultBranch: false,
            branch: "feature/local-bots",
            upstreamRef: "origin/feature/local-bots",
            hasWorkingTreeChanges: true,
            workingTree: {
              files: [{ path: "src/index.ts", insertions: 10, deletions: 2 }],
              insertions: 10,
              deletions: 2,
            },
            hasUpstream: true,
            aheadCount: 2,
            behindCount: 1,
            aheadOfDefaultCount: 2,
          },
        ],
        [
          dirtyWorktreeDir,
          {
            isRepo: true,
            hasOriginRemote: true,
            isDefaultBranch: false,
            branch: "feature/side-wt",
            upstreamRef: null,
            hasWorkingTreeChanges: true,
            workingTree: {
              files: [{ path: "README.md", insertions: 3, deletions: 0 }],
              insertions: 3,
              deletions: 0,
            },
            hasUpstream: false,
            aheadCount: 0,
            behindCount: 0,
            aheadOfDefaultCount: 0,
          },
        ],
      ]);
      const worktreeListStdout = [
        `worktree ${rootDir}`,
        "HEAD 1111111111111111111111111111111111111111",
        "branch refs/heads/feature/local-bots",
        "",
        `worktree ${dirtyWorktreeDir}`,
        "HEAD 2222222222222222222222222222222222222222",
        "branch refs/heads/feature/side-wt",
        "",
        `worktree ${missingWorktreeDir}`,
        "HEAD 3333333333333333333333333333333333333333",
        "branch refs/heads/stale-wt",
        "prunable gitdir file points to non-existent location",
        "",
      ].join("\n");

      const anomalyThreadId = ThreadId.make("thread-anomaly-1");
      const threadProjections = new Map<ThreadId, Record<string, unknown>>([
        [
          anomalyThreadId,
          {
            runtimeRequests: [{ id: "req-1", status: "pending" }],
            runs: [{ id: RunId.make("run-fail-1"), ordinal: 1, status: "failed" }],
          },
        ],
      ]);

      const layer = testLayer({
        workspaceRoot: rootDir,
        gitStatusByCwd,
        worktreeListStdout,
        threads: [
          {
            id: anomalyThreadId,
            title: "Stuck migration thread",
            updatedAt: DateTime.makeUnsafe("2026-06-17T00:00:00.000Z"),
          },
        ],
        threadProjections,
        scheduledTasks: [
          {
            id: "task-nightly-lint",
            title: "Nightly lint",
            projectId,
            threadId: null,
            lastRunStatus: "failed",
            lastRunError: "Precheck exited with code 2",
          },
        ],
      });

      return yield* Effect.gen(function* () {
        const service = yield* BotService.BotService;
        yield* service.upsert(botInput);

        const first = yield* service.runLookAround({ botId, trigger: "manual" });
        assert.equal(first.status, "succeeded");
        assert.lengthOf(first.suggestionIds, 4);

        const listed = yield* service.listSuggestions({ botId });
        const titles = new Set(listed.suggestions.map((s) => s.title));
        assert.isTrue(titles.has("Review local Git workspace status"));
        assert.isTrue(titles.has("Clean up or review local Git worktrees"));
        assert.isTrue(titles.has("Inspect project thread anomalies"));
        assert.isTrue(titles.has("Fix failing scheduled tasks"));

        // Dismiss git workspace suggestion and convert worktree suggestion.
        const gitSuggestion = listed.suggestions.find(
          (s) => s.title === "Review local Git workspace status",
        )!;
        const worktreeSuggestion = listed.suggestions.find(
          (s) => s.title === "Clean up or review local Git worktrees",
        )!;
        yield* service.dismissSuggestion({ suggestionId: gitSuggestion.id });
        yield* service.convertSuggestion({
          suggestionId: worktreeSuggestion.id,
          target: "item",
        });

        // Second sweep with unchanged evidence must NOT re-create dismissed or converted findings.
        const second = yield* service.runLookAround({ botId, trigger: "manual" });
        assert.equal(second.status, "succeeded");
        assert.lengthOf(second.suggestionIds, 2);
        const afterSecond = yield* service.listSuggestions({ botId, status: "new" });
        assert.deepEqual(afterSecond.suggestions.map((s) => s.title).toSorted(), [
          "Fix failing scheduled tasks",
          "Inspect project thread anomalies",
        ]);

        // Changing underlying Git workspace evidence must re-surface the finding.
        gitStatusByCwd.set(rootDir, {
          ...gitStatusByCwd.get(rootDir)!,
          branch: null,
          aheadCount: 3,
        });
        const third = yield* service.runLookAround({ botId, trigger: "manual" });
        assert.equal(third.status, "succeeded");
        const afterThird = yield* service.listSuggestions({ botId, status: "new" });
        assert.isTrue(
          afterThird.suggestions.some((s) => s.title === "Review local Git workspace status"),
        );
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.provide(platform)),
);

it.effect(
  "lists all 12 built-in templates with category, avatar, structured soul, clean memory, and valid skills",
  () => {
    const upserts: Array<ScheduledTaskUpsertInput> = [];
    return Effect.gen(function* () {
      const service = yield* BotService.BotService;
      const { templates } = yield* service.listTemplates({});
      const ids = templates.map((template) => template.id);
      assert.deepEqual(ids, [
        "code-reviewer",
        "release-manager",
        "inbox-triage",
        "local-dev-maintainer",
        "worktree-janitor",
        "test-regression-watcher",
        "env-doctor",
        "bug-investigator",
        "security-checker",
        "dependency-updater",
        "docs-upkeep",
        "daily-standup",
      ]);
      for (const template of templates) {
        assert.isDefined(template.category);
        assert.isDefined(template.avatar);
        const preview = yield* service.previewTemplate({ templateId: template.id });
        const soul = preview.files.find((file) => file.path === "soul.md");
        const memory = preview.files.find((file) => file.path === "memory.md");
        assert.isDefined(soul);
        assert.isDefined(memory);
        assert.include(soul?.content ?? "", "## How I work");
        assert.include(soul?.content ?? "", "## Voice");
        assert.include(soul?.content ?? "", "## Never");
        assert.include(memory?.content ?? "", "One line per fact");
        for (const file of preview.files) {
          if (file.path.startsWith("skills/")) {
            assert.match(file.content, /^---\nname: [^\n]+\ndescription: [^\n]+\n---/);
            assert.notInclude(file.content, "`orca ");
          }
        }
      }

      const defaultAvatar = yield* service.createFromTemplate({
        templateId: "worktree-janitor",
        slug: "wt-caretaker",
        homeProjectId: projectId,
        modelSelection: botInput.modelSelection,
      });
      assert.equal(defaultAvatar.bot.name, "Worktree & Branch Caretaker");
      assert.equal(defaultAvatar.bot.slug, "wt-caretaker");
      assert.equal(defaultAvatar.bot.avatar, "mascot:bee-worker:emerald:hardhat");
      assert.lengthOf(defaultAvatar.createdTaskIds, 1);
      assert.equal(upserts[0]?.enabled, false);

      const customAvatar = yield* service.createFromTemplate({
        templateId: "env-doctor",
        name: "My Env Doctor",
        slug: "my-env-doc",
        avatar: "🩻",
        homeProjectId: projectId,
        modelSelection: botInput.modelSelection,
      });
      assert.equal(customAvatar.bot.slug, "my-env-doc");
      assert.equal(customAvatar.bot.avatar, "🩻");
      assert.equal(upserts[1]?.enabled, false);
    }).pipe(Effect.provide(testLayer({ upserts })));
  },
);

it.effect(
  "incremental re-import detects updates, preserves user edits under keep_local, and supports selective or full overwrite",
  () => {
    const upserts: Array<ScheduledTaskUpsertInput> = [];
    const taskState = new Map<string, ScheduledTaskUpsertInput>();
    return Effect.gen(function* () {
      const service = yield* BotService.BotService;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;

      yield* service.upsert(botInput);
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-bot-import-incremental-" });
      yield* fs.writeFileString(path.join(dir, "soul.md"), "Soul v1");
      yield* fs.writeFileString(path.join(dir, "memory.md"), "Memory v1");
      yield* fs.makeDirectory(path.join(dir, "skills", "lint"), { recursive: true });
      yield* fs.writeFileString(
        path.join(dir, "skills", "lint", "SKILL.md"),
        "---\nname: lint\ndescription: Lint v1\n---\n\nCheck lint v1.\n",
      );
      yield* fs.writeFileString(
        path.join(dir, "schedules.json"),
        JSON.stringify([
          {
            title: "Daily lint",
            prompt: "Run lint v1",
            schedule: { type: "interval", everyMs: 600_000 },
          },
        ]),
      );

      // 1. Initial inspect & apply
      const initialPlan = yield* service.inspectImport({ path: dir, botId });
      assert.isDefined(initialPlan.incremental);
      assert.equal(initialPlan.incremental?.isReimport, false);
      assert.equal(initialPlan.incremental?.hasConflicts, false);
      assert.isTrue(initialPlan.incremental?.files.every((file) => file.action === "add"));
      assert.equal(initialPlan.incremental?.tasks[0]?.action, "add");

      const firstApply = yield* service.applyImport({
        botId,
        path: dir,
        confirmed: true,
        expectedPlanHash: initialPlan.planHash,
      });
      assert.lengthOf(firstApply.appliedFiles, 3);
      assert.lengthOf(firstApply.createdTaskIds, 1);
      const importedTaskId = firstApply.createdTaskIds[0]!;
      assert.equal(taskState.size, 1);

      // 2. Re-import with no changes -> unchanged, no revision churn
      const unchangedPlan = yield* service.inspectImport({ path: dir, botId });
      assert.equal(unchangedPlan.incremental?.isReimport, true);
      assert.equal(unchangedPlan.incremental?.hasConflicts, false);
      assert.isTrue(unchangedPlan.incremental?.files.every((file) => file.action === "unchanged"));
      assert.equal(unchangedPlan.incremental?.tasks[0]?.action, "unchanged");

      const soulRevBefore = (yield* service.readHomeFile({ botId, kind: "soul" })).revision;
      const noopApply = yield* service.applyImport({
        botId,
        path: dir,
        confirmed: true,
        expectedPlanHash: unchangedPlan.planHash,
      });
      assert.lengthOf(noopApply.appliedFiles, 0);
      assert.lengthOf(noopApply.unchangedFiles ?? [], 3);
      assert.deepEqual(noopApply.skippedTaskIds, [importedTaskId]);
      assert.equal((yield* service.readHomeFile({ botId, kind: "soul" })).revision, soulRevBefore);

      // 3. Source updates soul.md & task prompt, while user did not edit locally -> clean update in place
      yield* fs.writeFileString(path.join(dir, "soul.md"), "Soul v2");
      yield* fs.writeFileString(
        path.join(dir, "schedules.json"),
        JSON.stringify([
          {
            title: "Daily lint",
            prompt: "Run lint v2",
            schedule: { type: "interval", everyMs: 600_000 },
          },
        ]),
      );
      const updatePlan = yield* service.inspectImport({ path: dir, botId });
      assert.equal(updatePlan.incremental?.hasConflicts, false);
      assert.equal(
        updatePlan.incremental?.files.find((f) => f.targetPath === "soul.md")?.action,
        "update",
      );
      assert.equal(updatePlan.incremental?.tasks[0]?.action, "update");
      assert.equal(updatePlan.incremental?.tasks[0]?.existingTaskId, importedTaskId);

      const updateApply = yield* service.applyImport({
        botId,
        path: dir,
        confirmed: true,
        expectedPlanHash: updatePlan.planHash,
      });
      assert.deepEqual(updateApply.appliedFiles, ["soul.md"]);
      assert.deepEqual(updateApply.updatedTaskIds, [importedTaskId]);
      assert.lengthOf(updateApply.createdTaskIds, 0);
      assert.equal(taskState.size, 1);
      assert.equal(taskState.get(importedTaskId)?.prompt, "Run lint v2");
      assert.equal((yield* service.readHomeFile({ botId, kind: "soul" })).content, "Soul v2");

      // 4. User edits memory.md, skill, and enables/edits the task locally; source also changes all of them
      yield* service.writeHomeFile({ botId, kind: "memory", content: "User custom memory" });
      yield* service.writeSkill({
        botId,
        name: "lint",
        content: "---\nname: lint\ndescription: User custom lint\n---\n\nCustom rules.\n",
      });
      taskState.set(importedTaskId, {
        ...taskState.get(importedTaskId)!,
        enabled: true,
        prompt: "User custom lint prompt",
      });

      yield* fs.writeFileString(path.join(dir, "soul.md"), "Soul v3");
      yield* fs.writeFileString(path.join(dir, "memory.md"), "Memory v3 from source");
      yield* fs.writeFileString(
        path.join(dir, "skills", "lint", "SKILL.md"),
        "---\nname: lint\ndescription: Lint v3\n---\n\nCheck lint v3.\n",
      );
      yield* fs.writeFileString(
        path.join(dir, "schedules.json"),
        JSON.stringify([
          {
            title: "Daily lint",
            prompt: "Run lint v3",
            schedule: { type: "interval", everyMs: 600_000 },
          },
        ]),
      );

      const conflictPlan = yield* service.inspectImport({ path: dir, botId });
      assert.equal(conflictPlan.incremental?.hasConflicts, true);
      assert.equal(
        conflictPlan.incremental?.files.find((f) => f.targetPath === "soul.md")?.action,
        "update",
      );
      assert.equal(
        conflictPlan.incremental?.files.find((f) => f.targetPath === "memory.md")?.action,
        "conflict",
      );
      assert.equal(
        conflictPlan.incremental?.files.find((f) => f.targetPath === "memory.md")?.userModified,
        true,
      );
      assert.equal(
        conflictPlan.incremental?.files.find((f) => f.targetPath === "skills/lint/SKILL.md")
          ?.action,
        "conflict",
      );
      assert.equal(conflictPlan.incremental?.tasks[0]?.action, "conflict");
      assert.equal(conflictPlan.incremental?.tasks[0]?.userModified, true);

      // Default strategy (keep_local) updates soul.md and preserves memory.md, skill, and task
      const keepLocalApply = yield* service.applyImport({
        botId,
        path: dir,
        confirmed: true,
        expectedPlanHash: conflictPlan.planHash,
      });
      assert.deepEqual(keepLocalApply.appliedFiles, ["soul.md"]);
      assert.deepEqual(keepLocalApply.preservedFiles?.toSorted(), [
        "memory.md",
        "skills/lint/SKILL.md",
      ]);
      assert.deepEqual(keepLocalApply.preservedTaskIds, [importedTaskId]);
      assert.equal((yield* service.readHomeFile({ botId, kind: "soul" })).content, "Soul v3");
      assert.equal(
        (yield* service.readHomeFile({ botId, kind: "memory" })).content,
        "User custom memory",
      );
      assert.include((yield* service.readSkill({ botId, name: "lint" })).content, "Custom rules.");
      assert.equal(taskState.get(importedTaskId)?.prompt, "User custom lint prompt");
      assert.equal(taskState.get(importedTaskId)?.enabled, true);

      // 5. Selective overwrite via overwritePaths + overwriteTaskKeys
      const taskKey = conflictPlan.incremental!.tasks[0]!.taskKey;
      const selectiveApply = yield* service.applyImport({
        botId,
        path: dir,
        confirmed: true,
        expectedPlanHash: conflictPlan.planHash,
        overwritePaths: ["memory.md"],
        overwriteTaskKeys: [taskKey],
      });
      assert.deepEqual(selectiveApply.appliedFiles, ["memory.md"]);
      assert.deepEqual(selectiveApply.preservedFiles, ["skills/lint/SKILL.md"]);
      assert.deepEqual(selectiveApply.updatedTaskIds, [importedTaskId]);
      assert.equal(
        (yield* service.readHomeFile({ botId, kind: "memory" })).content,
        "Memory v3 from source",
      );
      assert.include((yield* service.readSkill({ botId, name: "lint" })).content, "Custom rules.");
      assert.equal(taskState.get(importedTaskId)?.prompt, "Run lint v3");
      assert.equal(taskState.get(importedTaskId)?.enabled, false);

      // 6. Full overwrite via conflictStrategy: "overwrite" overwrites remaining skill conflict
      const fullOverwrite = yield* service.applyImport({
        botId,
        path: dir,
        confirmed: true,
        expectedPlanHash: conflictPlan.planHash,
        conflictStrategy: "overwrite",
      });
      assert.deepEqual(fullOverwrite.appliedFiles, ["skills/lint/SKILL.md"]);
      assert.lengthOf(fullOverwrite.preservedFiles ?? [], 0);
      assert.include((yield* service.readSkill({ botId, name: "lint" })).content, "Check lint v3.");
    }).pipe(Effect.provide(testLayer({ upserts, taskState })));
  },
);

it.effect(
  "runLookAround inspects all covered projects for allProjects butler bots and prefixes multi-project findings",
  () => {
    const projectB = ProjectId.make("project-beta");
    const extraProjects = new Map([
      [
        projectB,
        {
          id: projectB,
          title: "Beta Repo",
          workspaceRoot: "/work/beta",
          defaultModelSelection: null,
          deletedAt: null,
        },
      ],
    ]);
    const gitStatusByCwd = new Map<string, GitVcsDriver.GitStatusDetails>([
      [
        "/work/project",
        {
          isRepo: true,
          branch: "main",
          hasWorkingTreeChanges: false,
          workingTree: { files: [], insertions: 0, deletions: 0 },
          hasUpstream: false,
          aheadCount: 0,
          behindCount: 0,
        } as unknown as GitVcsDriver.GitStatusDetails,
      ],
      [
        "/work/beta",
        {
          isRepo: true,
          branch: "feat/butler",
          hasWorkingTreeChanges: true,
          workingTree: { files: [{ path: "src/index.ts" }], insertions: 10, deletions: 2 },
          hasUpstream: false,
          aheadCount: 0,
          behindCount: 0,
        } as unknown as GitVcsDriver.GitStatusDetails,
      ],
    ]);

    return Effect.gen(function* () {
      const service = yield* BotService.BotService;
      yield* service.upsert({
        ...botInput,
        allProjects: true,
      });
      yield* service.setLookAround({ botId, enabled: true });

      const result = yield* service.runLookAround({ botId, trigger: "manual" });
      assert.equal(result.status, "succeeded");
      assert.isAbove(result.suggestionIds.length, 0);

      const listed = yield* service.listSuggestions({ botId });
      const betaFinding = listed.suggestions.find((suggestion) =>
        suggestion.title.includes("[Beta Repo] Review local Git workspace status"),
      );
      assert.isDefined(betaFinding);
      assert.include(betaFinding?.evidence[0]?.label ?? "", "[Beta Repo]");
    }).pipe(Effect.provide(testLayer({ extraProjects, gitStatusByCwd })));
  },
);

it.effect(
  "createFromScratch populates best-practice defaults, applies skills/policy/paused schedules, replays idempotently, and rejects bots_disabled",
  () => {
    const upserts: Array<ScheduledTaskUpsertInput> = [];
    return Effect.gen(function* () {
      const service = yield* BotService.BotService;

      // Default soul/memory and omitted avatar (inherits active client theme)
      const defaults = yield* service.createFromScratch({
        name: "Release Guard",
        purpose: "Check release readiness before tagging.",
        homeProjectId: projectId,
        modelSelection: botInput.modelSelection,
        runtimeMode: "approval-required",
        interactionMode: "default",
      });
      assert.equal(defaults.bot.name, "Release Guard");
      assert.isUndefined(defaults.bot.avatar);
      assert.include(defaults.soul.content, "## How I work");
      assert.include(defaults.soul.content, "## Voice");
      assert.include(defaults.soul.content, "## Never");
      assert.include(defaults.memory.content, "One line per fact");
      assert.equal(defaults.toolPolicy.policy.mode, "inherit");

      // Custom soul/memory/skills/toolPolicy/paused schedule + idempotent replay
      const customInput = {
        clientRequestId: "req-custom-bot-1" as never,
        name: "Perf Auditor",
        purpose: "Flag bundle and query regressions.",
        homeProjectId: projectId,
        modelSelection: botInput.modelSelection,
        runtimeMode: "approval-required" as const,
        interactionMode: "default" as const,
        soul: "# Perf Auditor\n\nKeep answers crisp.\n",
        memory: "# Memory\n\n- Track p95 latency.\n",
        skills: [
          {
            name: "perf-check",
            content: "---\nname: perf-check\ndescription: Check perf.\n---\n\nMeasure first.\n",
          },
        ],
        schedules: [
          {
            title: "Nightly perf check",
            prompt: "Run perf-check skill.",
            schedule: {
              type: "fixed_time" as const,
              timeOfDay: "02:00",
              weekdays: [1, 2, 3, 4, 5],
            },
          },
        ],
        toolPolicy: { mode: "override" as const, readOnly: true },
        createdBy: "agent" as const,
        creationSource: "mcp" as const,
      };
      const first = yield* service.createFromScratch(customInput);
      assert.equal(first.soul.content, customInput.soul);
      assert.equal(first.memory.content, customInput.memory);
      assert.deepEqual(
        first.skills.map((skill) => skill.name),
        ["perf-check"],
      );
      assert.equal(first.toolPolicy.effective.readOnly, true);
      assert.lengthOf(first.createdTaskIds, 1);
      assert.equal(upserts[0]?.enabled, false);

      const replay = yield* service.createFromScratch(customInput);
      assert.equal(replay.bot.id, first.bot.id);
      assert.lengthOf(upserts, 1);

      const disabledErr = yield* service
        .createFromScratch({
          name: "Blocked Bot",
          purpose: "Should fail when bots are disabled.",
          homeProjectId: projectId,
          modelSelection: botInput.modelSelection,
          runtimeMode: "approval-required",
          interactionMode: "default",
        })
        .pipe(Effect.provide(ServerSettings.layerTest({ botsEnabled: false })), Effect.flip);
      assert.isTrue(isBotError(disabledErr));
      if (isBotError(disabledErr)) {
        assert.equal(disabledErr.reason, "bots_disabled");
      }
    }).pipe(Effect.provide(testLayer({ upserts })));
  },
);
