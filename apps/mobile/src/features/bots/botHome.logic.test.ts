import {
  BotId,
  BotItemId,
  BotRunId,
  BotSuggestionId,
  CommandId,
  ProjectId,
  ProviderInstanceId,
  ScheduledTaskId,
  ThreadId,
  type Bot,
  type BotItem,
  type BotRun,
  type BotSuggestion,
  type ScheduledTask,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { buildBotFirstChatPrompts, deriveBotHomeWorkSummary } from "./botHome.logic";

const botId = BotId.make("bot-home");
const projectId = ProjectId.make("proj-1");
const selection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" };

const bot: Bot = {
  id: botId,
  name: "Triage",
  purpose: "Monitor CI and PRs",
  homeProjectId: projectId,
  modelSelection: selection,
  runtimeMode: "auto",
  interactionMode: "default",
  workspaceStrategy: { type: "root" },
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("botHome.logic", () => {
  it("computes priority work counts for Needs you, Working, Waiting, Suggestions, and Automations", () => {
    const items: BotItem[] = [
      {
        id: BotItemId.make("i1"),
        botId,
        title: "Approve release",
        body: "",
        status: "needs_you",
        waitingReason: "Confirm tag",
        suggestedReplies: ["Approve"],
        assignee: "bot",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      {
        id: BotItemId.make("i2"),
        botId,
        title: "Wait for build",
        body: "",
        status: "waiting",
        waitingReason: "CI running",
        suggestedReplies: [],
        assignee: "bot",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ];
    const runs: BotRun[] = [
      {
        id: BotRunId.make("r1"),
        botId,
        sourceKind: "manual",
        commandId: CommandId.make("c1"),
        modelSelection: selection,
        status: "running",
        startedAt: "2026-01-02T00:00:00.000Z",
      },
    ];
    const suggestions: BotSuggestion[] = [
      {
        id: BotSuggestionId.make("s1"),
        botId,
        title: "Flaky test",
        summary: "Test failed twice",
        evidence: [],
        suggestedAction: "Investigate",
        suggestedActionKind: "create_item",
        status: "new",
        source: "look_around",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      {
        id: BotSuggestionId.make("s2"),
        botId,
        title: "Old",
        summary: "Dismissed",
        evidence: [],
        suggestedAction: "None",
        suggestedActionKind: "create_item",
        status: "dismissed",
        source: "look_around",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ];
    const tasks: ScheduledTask[] = [
      {
        id: ScheduledTaskId.make("t1"),
        title: "Morning digest",
        prompt: "Digest",
        enabled: true,
        schedule: { type: "interval", everyMs: 3_600_000 },
        projectId,
        botId,
        threadId: null,
        sendMode: "queue",
        workspaceStrategy: { type: "root" },
        modelSelection: selection,
        runtimeMode: "auto",
        interactionMode: "default",
        createdBy: "user",
        creationSource: "mobile",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        nextRunAt: null,
        lastRunAt: null,
        lastRunStatus: "never",
        lastRunError: null,
        runCount: 0,
      },
    ];

    const summary = deriveBotHomeWorkSummary({
      bot,
      associations: [
        {
          botId,
          threadId: ThreadId.make("home-1"),
          kind: "home",
          updatedAt: "2026-01-02T00:00:00.000Z",
        },
        {
          botId,
          threadId: ThreadId.make("worker-1"),
          kind: "worker",
          updatedAt: "2026-01-02T00:00:00.000Z",
        },
      ],
      items,
      runs,
      suggestions,
      tasks,
    });

    expect(summary).toEqual({
      needsYou: 1,
      working: 1,
      waiting: 1,
      suggestions: 1,
      automations: 1,
      activeAutomations: 1,
      workerThreads: 1,
      homeThreadId: ThreadId.make("home-1"),
    });
  });

  it("generates contextual first-chat onboarding prompts", () => {
    const prompts = buildBotFirstChatPrompts(bot, "T3 Code");
    expect(prompts).toHaveLength(3);
    expect(prompts[0]).toContain("Monitor CI and PRs");
    expect(prompts[1]).toContain("T3 Code");
  });
});
