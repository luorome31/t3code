import {
  BotId,
  ProjectId,
  ProviderInstanceId,
  ScheduledTaskId,
  ThreadId,
  type Bot,
  type ScheduledTask,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  botAutomationImpactSummary,
  botEditorDraftFromBot,
  buildBotEditorUpsertInput,
  buildDetachedScheduledTaskUpsertInput,
  buildMigratedScheduledTaskUpsertInput,
  emptyBotEditorDraft,
  isBotProjectMigration,
} from "./botEditor.logic";

const projectA = ProjectId.make("project-a");
const projectB = ProjectId.make("project-b");
const botId = BotId.make("bot-1");
const selection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" };

function makeBot(overrides: Partial<Bot> = {}): Bot {
  return {
    id: botId,
    name: "Release Bot",
    purpose: "Monitor releases",
    homeProjectId: projectA,
    modelSelection: selection,
    runtimeMode: "auto",
    interactionMode: "default",
    workspaceStrategy: { type: "root" },
    settings: { avatar: "🚀", slug: "release-bot", existingKey: 1 },
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function makeTask(overrides: Partial<ScheduledTask> = {}): ScheduledTask {
  return {
    id: ScheduledTaskId.make("task-1"),
    title: "Nightly check",
    prompt: "Check builds",
    enabled: true,
    schedule: { type: "interval", everyMs: 3_600_000 },
    projectId: projectA,
    botId,
    threadId: ThreadId.make("thread-old"),
    threadMode: "continue",
    sendMode: "queue",
    workspaceStrategy: { type: "root" },
    modelSelection: selection,
    runtimeMode: "auto",
    interactionMode: "default",
    createdBy: "user",
    creationSource: "mobile",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    nextRunAt: "2026-01-02T00:00:00.000Z",
    lastRunAt: null,
    lastRunStatus: "never",
    lastRunError: null,
    runCount: 0,
    ...overrides,
  };
}

describe("botEditor.logic", () => {
  it("defaults new bot drafts to steer busy follow-up and supports optional avatar and slug", () => {
    const draft = {
      ...emptyBotEditorDraft(projectA),
      name: "Issue Triage",
      slug: " @Issue-Triage ",
      avatar: "🔍",
      purpose: "Triage bugs",
    };
    expect(draft.followUpPolicy).toBe("steer");

    const input = buildBotEditorUpsertInput({
      draft,
      modelSelection: selection,
      clientRequestId: "req-1",
    });
    expect(input).toMatchObject({
      name: "Issue Triage",
      homeProjectId: projectA,
      followUpPolicy: "steer",
      clientRequestId: "req-1",
      settings: { avatar: "🔍", slug: "issue-triage" },
    });
  });

  it("rejects invalid slugs and preserves unrelated bot settings when editing", () => {
    const draft = botEditorDraftFromBot(makeBot());
    expect(draft.avatar).toBe("🚀");
    expect(draft.slug).toBe("release-bot");
    expect(draft.followUpPolicy).toBe("steer");

    expect(
      buildBotEditorUpsertInput({
        draft: { ...draft, slug: "invalid slug!" },
        modelSelection: selection,
      }),
    ).toBeNull();

    const updated = buildBotEditorUpsertInput({
      draft: { ...draft, avatar: "⚡", slug: "rel-ops" },
      modelSelection: selection,
    });
    expect(updated?.id).toBe(botId);
    expect(updated?.requireExisting).toBe(true);
    expect(updated?.settings).toEqual({ existingKey: 1, avatar: "⚡", slug: "rel-ops" });
  });

  it("summarizes automation impact and detects project migration", () => {
    const tasks = [
      makeTask({ id: ScheduledTaskId.make("t1"), title: "Nightly", enabled: true }),
      makeTask({ id: ScheduledTaskId.make("t2"), title: "Weekly", enabled: false }),
      makeTask({ id: ScheduledTaskId.make("t3"), botId: BotId.make("other-bot"), enabled: true }),
    ];
    const impact = botAutomationImpactSummary(tasks, botId);
    expect(impact.total).toBe(2);
    expect(impact.active).toBe(1);
    expect(impact.paused).toBe(1);
    expect(impact.titles).toEqual(["Nightly", "Weekly"]);

    expect(isBotProjectMigration(makeBot(), projectB)).toBe(true);
    expect(isBotProjectMigration(makeBot(), projectA)).toBe(false);
    expect(isBotProjectMigration(null, projectB)).toBe(false);
  });

  it("builds detached and migrated scheduled task upsert payloads", () => {
    const task = makeTask();
    const detached = buildDetachedScheduledTaskUpsertInput(task, { pause: true });
    expect(detached.botId).toBeNull();
    expect(detached.groupId).toBeNull();
    expect(detached.roomId).toBeNull();
    expect(detached.enabled).toBe(false);
    expect(detached.projectId).toBe(projectA);

    const migrated = buildMigratedScheduledTaskUpsertInput(task, projectB);
    expect(migrated.botId).toBe(botId);
    expect(migrated.projectId).toBe(projectB);
    expect(migrated.enabled).toBe(false);
    expect(migrated.threadId).toBeNull();
    expect(migrated.threadMode).toBe("new_thread");
  });

  it("maps 3-mode project scope between Bot and BotUpsertInput", () => {
    const butlerDraft = botEditorDraftFromBot({ ...makeBot(), allProjects: true });
    expect(butlerDraft.projectScopeMode).toBe("all");
    const butlerInput = buildBotEditorUpsertInput({
      draft: butlerDraft,
      modelSelection: selection,
    });
    expect(butlerInput?.allProjects).toBe(true);
    expect(butlerInput?.managedProjectIds).toBeNull();

    const selectedDraft = botEditorDraftFromBot({
      ...makeBot(),
      managedProjectIds: [projectB],
    });
    expect(selectedDraft.projectScopeMode).toBe("selected");
    expect(selectedDraft.managedProjectIds).toEqual([projectB]);
    const selectedInput = buildBotEditorUpsertInput({
      draft: selectedDraft,
      modelSelection: selection,
    });
    expect(selectedInput?.allProjects).toBe(false);
    expect(selectedInput?.managedProjectIds).toEqual([projectB]);
  });
});
