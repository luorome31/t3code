import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  BOT_SKILL_FILE_MAX_CHARS,
  BotId,
  BotSuggestionId,
  ProjectId,
  ProviderInstanceId,
  isBotError,
  type BotListResult,
  type BotUpsertInput,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Cause from "effect/Cause";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as BotStore from "./BotStore.ts";

const platform = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);
const layerStore = BotStore.layer.pipe(
  Layer.provideMerge(SqlitePersistence.layerMemory),
  Layer.provideMerge(
    ServerConfig.layerTest(process.cwd(), { prefix: "t3-bots-intel-store-" }).pipe(
      Layer.provideMerge(platform),
    ),
  ),
);

const botId = BotId.make("bot-intel-store");
const botInput: BotUpsertInput = {
  name: "Intelligence",
  purpose: "Watch things",
  homeProjectId: ProjectId.make("project-1"),
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
  runtimeMode: "approval-required",
  interactionMode: "default",
  workspaceStrategy: { type: "root" },
};

const expectBotError = <A, E>(effect: Effect.Effect<A, E>, reason: string) =>
  Effect.gen(function* () {
    const exit = yield* Effect.exit(effect);
    assert.isTrue(Exit.isFailure(exit));
    if (Exit.isFailure(exit)) {
      const error = Cause.squash(exit.cause);
      assert.isTrue(isBotError(error));
      if (isBotError(error)) assert.equal(error.reason, reason);
    }
  });

const createBot = (store: BotStore.BotStore["Service"]) => store.upsert({ ...botInput, id: botId });

it.effect("stores suggestion transitions, dedupes active titles, and enforces retention", () =>
  Effect.gen(function* () {
    const store = yield* BotStore.BotStore;
    yield* createBot(store);
    const suggestion = yield* store.createSuggestion({
      id: BotSuggestionId.make("suggestion-1"),
      botId,
      title: "Review the deploy",
      summary: "First summary",
      evidence: [{ kind: "note", label: "note" }],
      suggestedAction: "Take a look",
      suggestedActionKind: "review",
      source: "look_around",
    });
    assert.equal(suggestion.status, "new");

    const deduped = yield* store.createSuggestion({
      id: BotSuggestionId.make("suggestion-2"),
      botId,
      title: "Review the deploy",
      summary: "Updated summary",
      evidence: [{ kind: "note", label: "new note" }],
      suggestedAction: "Take another look",
      source: "look_around",
    });
    assert.equal(deduped.id, suggestion.id);
    assert.equal(deduped.summary, "Updated summary");

    const updated = yield* store.updateSuggestion({
      suggestionId: suggestion.id,
      title: "Review the rollout",
    });
    assert.equal(updated.title, "Review the rollout");

    const dismissed = yield* store.dismissSuggestion({ suggestionId: suggestion.id });
    assert.equal(dismissed.status, "dismissed");
    assert.isDefined(dismissed.dismissedAt);
    assert.equal(
      (yield* store.dismissSuggestion({ suggestionId: suggestion.id })).id,
      suggestion.id,
    );
    yield* expectBotError(
      store.updateSuggestion({ suggestionId: suggestion.id, summary: "no" }),
      "invalid_suggestion",
    );

    const converted = yield* store.createSuggestion({
      id: BotSuggestionId.make("suggestion-convert"),
      botId,
      title: "Convert me",
      summary: "Ready",
      evidence: [],
      suggestedAction: "Convert",
    });
    const convertedResult = yield* store.markSuggestionConverted({
      suggestionId: converted.id,
      itemId: "item-1" as never,
    });
    assert.equal(convertedResult.status, "converted");
    assert.equal(convertedResult.convertedItemId, "item-1");
    yield* expectBotError(
      store.dismissSuggestion({ suggestionId: converted.id }),
      "invalid_suggestion",
    );

    for (let index = 0; index < 205; index += 1) {
      yield* store.createSuggestion({
        id: BotSuggestionId.make(`suggestion-bulk-${index}`),
        botId,
        title: `Suggestion ${index}`,
        summary: "Bulk",
        evidence: [],
        suggestedAction: "Act",
      });
    }
    const listed = yield* store.listSuggestions({ botId });
    assert.isAtMost(listed.suggestions.length, 200);
    assert.isAtLeast(listed.suggestions.length, 100);
  }).pipe(Effect.provide(layerStore)),
);

it.effect("tracks skill revisions, context snapshots, and rejects unsafe skill paths", () =>
  Effect.gen(function* () {
    const store = yield* BotStore.BotStore;
    yield* createBot(store);
    const initial = yield* store.contextSnapshot(botId);
    assert.deepEqual(initial.skills?.entries, []);

    const skill = yield* store.writeSkill({
      botId,
      name: "review-checklist",
      content: "---\nname: review-checklist\ndescription: Checklist\n---\n# Checklist\n",
    });
    assert.equal(skill.skill.name, "review-checklist");
    assert.equal(skill.skill.description, "Checklist");
    assert.isAbove(skill.revision, initial.skills?.revision ?? 0);

    const snapshot = yield* store.contextSnapshot(botId);
    assert.notEqual(snapshot.hash, initial.hash);
    assert.equal(snapshot.skills?.entries.length, 1);
    assert.equal(snapshot.skills?.entries[0]?.name, "review-checklist");

    const listed = yield* store.listSkills(botId);
    assert.equal(listed.skills.length, 1);
    const read = yield* store.readSkill({ botId, name: "review-checklist" });
    assert.include(read.content, "# Checklist");

    yield* expectBotError(
      store.writeSkill({ botId, name: "../escape", content: "bad" }),
      "invalid_skill",
    );
    yield* expectBotError(
      store.writeSkill({
        botId,
        name: "huge",
        content: "x".repeat(BOT_SKILL_FILE_MAX_CHARS + 1),
      }),
      "invalid_skill",
    );
    yield* expectBotError(store.readSkill({ botId, name: "missing-skill" }), "skill_not_found");

    const deleted = yield* store.deleteSkill({ botId, name: "review-checklist" });
    assert.isAbove(deleted.revision, skill.revision);
    const afterDelete = yield* store.listSkills(botId);
    assert.lengthOf(afterDelete.skills, 0);
    const afterSnapshot = yield* store.contextSnapshot(botId);
    assert.lengthOf(afterSnapshot.skills?.entries ?? [], 0);
  }).pipe(Effect.provide(layerStore)),
);

it.effect("stores automation state, memory revisions, tool policies, and import provenance", () =>
  Effect.gen(function* () {
    const store = yield* BotStore.BotStore;
    yield* createBot(store);

    assert.isNull(yield* store.getAutomationState({ botId, kind: "look_around" }));
    const saved = yield* store.saveAutomationConfig({
      botId,
      kind: "look_around",
      configJson: '{"enabled":true}',
    });
    assert.equal(saved.configJson, '{"enabled":true}');
    yield* store.recordAutomationRun({
      botId,
      kind: "look_around",
      status: "skipped",
      reason: "busy",
      at: "2026-11-02T09:00:00.000Z",
    });
    const skipped = yield* store.getAutomationState({ botId, kind: "look_around" });
    assert.equal(skipped?.lastStatus, "skipped");
    assert.isNull(skipped?.lastRunAt ?? null);
    assert.equal(skipped?.lastAttemptAt, "2026-11-02T09:00:00.000Z");
    yield* store.recordAutomationRun({
      botId,
      kind: "look_around",
      status: "succeeded",
      runId: "run-1" as never,
      suggestionCount: 2,
      at: "2026-11-02T10:00:00.000Z",
    });
    const succeeded = yield* store.getAutomationState({ botId, kind: "look_around" });
    assert.equal(succeeded?.lastRunAt, "2026-11-02T10:00:00.000Z");
    assert.equal(succeeded?.lastSuggestionCount, 2);
    yield* store.recordAutomationRun({
      botId,
      kind: "look_around",
      status: "skipped",
      reason: "busy",
      markAttempt: false,
      at: "2026-11-02T11:00:00.000Z",
    });
    const manualSkip = yield* store.getAutomationState({ botId, kind: "look_around" });
    assert.equal(manualSkip?.lastAttemptAt, "2026-11-02T10:00:00.000Z");
    assert.equal(manualSkip?.lastReason, "busy");

    const memory1 = yield* store.writeMemoryRevision({
      botId,
      content: "Memory one",
      source: "agent",
    });
    assert.equal(memory1.revision, 1);
    yield* expectBotError(
      store.writeMemoryRevision({
        botId,
        content: "Stale",
        source: "agent",
        expectedRevision: 0,
      }),
      "revision_conflict",
    );
    const memory2 = yield* store.writeMemoryRevision({
      botId,
      content: "Memory two",
      source: "agent",
      expectedRevision: 1,
    });
    assert.equal(memory2.revision, 2);
    yield* expectBotError(
      store.writeHomeFile({ botId, kind: "memory", content: "bad\u0000content" }),
      "invalid_content",
    );
    assert.equal((yield* store.get(botId)).soul.revision, 0);
    const revisions = yield* store.listRevisions({ botId, kind: "memory" });
    assert.deepEqual(
      revisions.revisions.map((revision) => revision.revision),
      [2, 1],
    );

    assert.isNull(yield* store.getToolPolicy(botId));
    const policy = yield* store.setToolPolicy({
      botId,
      policy: { mode: "override", readOnly: true, allowedCapabilities: ["items"] },
    });
    assert.isTrue(policy.readOnly ?? false);
    assert.deepEqual((yield* store.getToolPolicy(botId))?.allowedCapabilities, ["items"]);

    const imported = yield* store.recordImport({
      botId,
      sourcePath: "/tmp/external-bot",
      layout: "orca",
      planHash: "hash-1",
    });
    assert.include(imported.importId, "bot-import-");
    const importedAgain = yield* store.recordImport({
      botId,
      sourcePath: "/tmp/external-bot",
      layout: "orca",
      planHash: "hash-1",
    });
    assert.equal(importedAgain.importId, imported.importId);
  }).pipe(Effect.provide(layerStore)),
);

it.effect("republishes bot list changes when automation, skills, or tool policy change", () =>
  Effect.gen(function* () {
    const store = yield* BotStore.BotStore;
    const sql = yield* SqlClient.SqlClient;
    yield* createBot(store);
    const snapshots = yield* Queue.unbounded<BotListResult>();
    const subscriber = yield* store.subscribe().pipe(
      Stream.runForEach((snapshot) => Queue.offer(snapshots, snapshot).pipe(Effect.asVoid)),
      Effect.forkChild({ startImmediately: true }),
    );
    const initial = yield* Queue.take(snapshots);
    assert.lengthOf(initial.bots, 1);
    const old = "2000-01-01T00:00:00.000Z";
    const reset = sql`UPDATE bots SET updated_at = ${old} WHERE bot_id = ${botId}`;

    yield* reset;
    yield* store.saveAutomationConfig({
      botId,
      kind: "look_around",
      configJson: '{"enabled":true}',
    });
    assert.notEqual((yield* Queue.take(snapshots)).bots[0]?.updatedAt, old);

    yield* reset;
    yield* store.recordAutomationRun({
      botId,
      kind: "look_around",
      status: "succeeded",
      at: "2026-11-02T10:00:00.000Z",
    });
    assert.equal((yield* Queue.take(snapshots)).bots[0]?.updatedAt, "2026-11-02T10:00:00.000Z");

    yield* reset;
    yield* store.writeSkill({ botId, name: "checklist", content: "# Checklist" });
    assert.notEqual((yield* Queue.take(snapshots)).bots[0]?.updatedAt, old);

    yield* reset;
    yield* store.deleteSkill({ botId, name: "checklist" });
    assert.notEqual((yield* Queue.take(snapshots)).bots[0]?.updatedAt, old);

    yield* reset;
    yield* store.setToolPolicy({
      botId,
      policy: { mode: "override", readOnly: true, allowedCapabilities: ["items"] },
    });
    assert.notEqual((yield* Queue.take(snapshots)).bots[0]?.updatedAt, old);
    yield* Fiber.interrupt(subscriber);
  }).pipe(Effect.provide(layerStore)),
);
