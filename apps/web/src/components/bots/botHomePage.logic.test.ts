import {
  BotId,
  BotItemId,
  BotSuggestionId,
  ProjectId,
  ThreadId,
  type BotItem,
  type BotSuggestion,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  buildBotStarterTasks,
  describeBotWorkspace,
  resolveBotHomeThreadState,
  summarizeBotHomeOverview,
} from "./botHomePage.logic";

const botId = BotId.make("bot-triage");
const projectId = ProjectId.make("proj-1");
const otherProjectId = ProjectId.make("proj-2");
const homeThreadId = ThreadId.make("thread-home");

function makeItem(id: string, status: BotItem["status"]): BotItem {
  const waiting = status === "waiting" || status === "needs_you";
  return {
    id: BotItemId.make(id),
    botId,
    title: id,
    body: "",
    status,
    ...(waiting ? { waitingReason: "Waiting on user" } : {}),
    suggestedReplies: [],
    assignee: "bot",
    createdAt: "2026-09-17T00:00:00.000Z",
    updatedAt: "2026-09-17T00:00:00.000Z",
  };
}

function makeSuggestion(id: string, status: BotSuggestion["status"]): BotSuggestion {
  return {
    id: BotSuggestionId.make(id),
    botId,
    title: id,
    summary: "Summary",
    evidence: [],
    suggestedAction: "Act",
    suggestedActionKind: "none",
    status,
    source: "look_around",
    createdAt: "2026-09-17T00:00:00.000Z",
    updatedAt: "2026-09-17T00:00:00.000Z",
  };
}

describe("bot home overview logic", () => {
  it("counts priority sections across items, suggestions, and automations", () => {
    const counts = summarizeBotHomeOverview({
      botId,
      items: [
        makeItem("i1", "needs_you"),
        makeItem("i2", "in_progress"),
        makeItem("i3", "waiting"),
        makeItem("i4", "open"),
        makeItem("i5", "done"),
      ],
      suggestions: [makeSuggestion("s1", "new"), makeSuggestion("s2", "dismissed")],
      tasks: [
        { botId, enabled: true },
        { botId, enabled: false },
        { botId: BotId.make("other"), enabled: true },
      ],
    });
    expect(counts).toEqual({
      needsYou: 1,
      working: 1,
      waiting: 1,
      planned: 1,
      closed: 1,
      newSuggestions: 1,
      activeAutomations: 1,
      totalAutomations: 2,
    });
  });

  it("resolves live home thread vs first-creation state", () => {
    expect(
      resolveBotHomeThreadState({ bot: { homeProjectId: projectId, homeThreadId: null } }),
    ).toEqual({ activeHomeThreadId: null, needsCreation: true });

    expect(
      resolveBotHomeThreadState({
        bot: { homeProjectId: projectId, homeThreadId },
        threadShell: {
          id: homeThreadId,
          projectId,
          deletedAt: null,
          archivedAt: null,
        },
      }),
    ).toEqual({ activeHomeThreadId: homeThreadId, needsCreation: false });

    // Project migration or archived/deleted shell requires creating a fresh Home thread.
    expect(
      resolveBotHomeThreadState({
        bot: { homeProjectId: otherProjectId, homeThreadId },
        threadShell: {
          id: homeThreadId,
          projectId,
          deletedAt: null,
          archivedAt: null,
        },
      }),
    ).toEqual({ activeHomeThreadId: null, needsCreation: true });

    expect(
      resolveBotHomeThreadState({
        bot: { homeProjectId: projectId, homeThreadId },
        threadShell: {
          id: homeThreadId,
          projectId,
          deletedAt: "2026-09-17T01:00:00.000Z",
          archivedAt: null,
        },
      }),
    ).toEqual({ activeHomeThreadId: null, needsCreation: true });
  });

  it("describes workspace strategies and builds starter prompts", () => {
    expect(
      describeBotWorkspace(
        { type: "worktree", baseRef: "release", startFromOrigin: true },
        { title: "T3 Code", workspaceRoot: "/repo" },
      ),
    ).toEqual({ mode: "worktree", projectTitle: "T3 Code", detail: "release" });

    expect(
      describeBotWorkspace(
        { type: "existing_worktree", worktreePath: "/wt/bot" },
        { title: "T3 Code" },
      ),
    ).toEqual({ mode: "existing_worktree", projectTitle: "T3 Code", detail: "/wt/bot" });

    const withPurpose = buildBotStarterTasks({
      botName: "Triage",
      purpose: "Watch CI failures",
      projectTitle: "T3 Code",
    });
    expect(withPurpose).toHaveLength(3);
    expect(withPurpose[0]).toContain("Watch CI failures");
    expect(withPurpose[0]).toContain("T3 Code");
  });
});
