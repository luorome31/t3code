import {
  BotGroupId,
  BotId,
  BotItemId,
  BotRunId,
  CommandId,
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type Bot,
  type BotGroup,
  type BotItem,
  type BotRun,
  type BotThreadAssociation,
} from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { describe, expect, it } from "vite-plus/test";

import {
  buildWorkspaceBotEnvironmentSections,
  shouldHideQuietBotThreadInActive,
} from "./workspaceBots.logic";

const envA = EnvironmentId.make("env-a");
const envB = EnvironmentId.make("env-b");
const projectA = ProjectId.make("proj-a");
const projectB = ProjectId.make("proj-b");
const botA = BotId.make("bot-a");
const botB = BotId.make("bot-b");

function makeBot(id: BotId, name: string, homeProjectId: ProjectId): Bot {
  return {
    id,
    name,
    purpose: "Handle tasks",
    homeProjectId,
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "auto",
    interactionMode: "default",
    workspaceStrategy: { type: "root" },
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function makeThread(
  environmentId: EnvironmentId,
  id: ThreadId,
  projectId: ProjectId,
  overrides: Partial<EnvironmentThreadShell> = {},
): EnvironmentThreadShell {
  return {
    environmentId,
    id,
    projectId,
    title: `Thread ${id}`,
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "auto",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z",
    archivedAt: null,
    pinnedAt: null,
    snoozedUntil: null,
    settledOverride: null,
    unsettledAt: null,
    activeOrderKey: null,
    pinnedOrderKey: null,
    lastVisitedAt: "2026-01-01T00:00:00.000Z",
    latestUserMessageAt: null,
    latestRun: null,
    runtime: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingSubagentRequest: null,
    pendingGuestMessageCount: 0,
    blockedOnThreadWait: false,
    lineage: { kind: "root", rootThreadId: id, parentThreadId: null, depth: 0 },
    goal: null,
    pullRequests: [],
    providerInstanceHistory: [],
    activeProviderThreadId: null,
    pendingBackgroundTasks: [],
    titleRegeneration: null,
    delegatedFrom: null,
    linkOrigin: null,
    source: { kind: "local" },
    ...overrides,
  } as unknown as EnvironmentThreadShell;
}

describe("buildWorkspaceBotEnvironmentSections", () => {
  it("isolates bots, counts, groups, and workers per environment and respects botsEnabled", () => {
    const homeThread = ThreadId.make("home-a");
    const workerThread = ThreadId.make("worker-a");
    const scheduledThread = ThreadId.make("sched-a");
    const otherEnvWorker = ThreadId.make("worker-a"); // Same threadId on another env!

    const associations: BotThreadAssociation[] = [
      { botId: botA, threadId: homeThread, kind: "home", updatedAt: "2026-01-03T00:00:00.000Z" },
      {
        botId: botA,
        threadId: workerThread,
        kind: "worker",
        quiet: true,
        updatedAt: "2026-01-03T01:00:00.000Z",
      },
      {
        botId: botA,
        threadId: scheduledThread,
        kind: "scheduled",
        quiet: true,
        updatedAt: "2026-01-02T00:00:00.000Z",
      },
    ];
    const items: BotItem[] = [
      {
        id: BotItemId.make("item-1"),
        botId: botA,
        title: "Approve deploy",
        body: "",
        status: "needs_you",
        waitingReason: "Confirm production rollout",
        suggestedReplies: ["Approve"],
        assignee: "bot",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-03T00:00:00.000Z",
      },
      {
        id: BotItemId.make("item-2"),
        botId: botA,
        title: "Run checks",
        body: "",
        status: "in_progress",
        suggestedReplies: [],
        assignee: "bot",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-02T00:00:00.000Z",
      },
    ];
    const runs: BotRun[] = [
      {
        id: BotRunId.make("run-1"),
        botId: botA,
        sourceKind: "automation",
        commandId: CommandId.make("cmd-1"),
        threadId: workerThread,
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
        status: "running",
        startedAt: "2026-01-03T00:00:00.000Z",
      },
    ];
    const groupA: BotGroup = {
      id: BotGroupId.make("group-a"),
      name: "Release Crew",
      homeProjectId: projectA,
      memberBotIds: [botA],
      settings: { mentionOnly: false, quietByDefault: true },
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };

    const sections = buildWorkspaceBotEnvironmentSections({
      snapshots: [
        {
          environmentId: envA,
          environmentLabel: "MacBook",
          botsEnabled: true,
          bots: [makeBot(botA, "Triage", projectA)],
          associations,
          items,
          runs,
          groups: [groupA],
        },
        {
          environmentId: envB,
          environmentLabel: "Linux Box",
          botsEnabled: false,
          bots: [makeBot(botB, "Disabled Bot", projectB)],
          associations: [],
          items: [],
          runs: [],
          groups: [],
        },
      ],
      threads: [
        makeThread(envA, homeThread, projectA),
        makeThread(envA, workerThread, projectA),
        makeThread(envA, scheduledThread, projectA),
        makeThread(envB, otherEnvWorker, projectB, { title: "Wrong env thread" }),
      ],
      selectedEnvironmentId: null,
      projectRefs: null,
    });

    expect(sections).toHaveLength(1);
    expect(sections[0]!.environmentId).toBe(envA);
    expect(sections[0]!.totalNeedsYou).toBe(1);
    expect(sections[0]!.totalOpenItems).toBe(2);
    expect(sections[0]!.totalWorkers).toBe(2);
    expect(sections[0]!.groups).toHaveLength(1);
    expect(sections[0]!.groups[0]!.group.id).toBe(groupA.id);
    expect(sections[0]!.groups[0]!.members.map((member) => member.name)).toEqual(["Triage"]);
    expect(sections[0]!.bots[0]!.activeRunCount).toBe(1);
    expect(sections[0]!.bots[0]!.workers.map((entry) => entry.thread?.title)).toEqual([
      `Thread ${workerThread}`,
      `Thread ${scheduledThread}`,
    ]);
  });

  it("filters sections by selected project scope", () => {
    const sections = buildWorkspaceBotEnvironmentSections({
      snapshots: [
        {
          environmentId: envA,
          environmentLabel: "MacBook",
          botsEnabled: true,
          bots: [makeBot(botA, "Triage", projectA), makeBot(botB, "Docs", projectB)],
          associations: [],
          items: [],
          runs: [],
          groups: [],
        },
      ],
      threads: [],
      selectedEnvironmentId: envA,
      projectRefs: [{ environmentId: envA, projectId: projectB }],
    });
    expect(sections).toHaveLength(1);
    expect(sections[0]!.bots.map((row) => row.bot.id)).toEqual([botB]);
  });

  it("includes Butler (allProjects) and multi-project bots under every covered project", () => {
    const butlerBot: Bot = { ...makeBot(botA, "Butler", projectA), allProjects: true };
    const multiBot: Bot = {
      ...makeBot(botB, "Multi", projectA),
      managedProjectIds: [projectB],
    };
    const sections = buildWorkspaceBotEnvironmentSections({
      snapshots: [
        {
          environmentId: envA,
          environmentLabel: "MacBook",
          botsEnabled: true,
          bots: [butlerBot, multiBot],
          associations: [],
          items: [],
          runs: [],
          groups: [],
        },
      ],
      threads: [],
      selectedEnvironmentId: envA,
      projectRefs: [{ environmentId: envA, projectId: projectB }],
    });

    expect(sections).toHaveLength(1);
    expect(sections[0]!.bots.map((row) => row.bot.id)).toEqual([botA, botB]);
  });

  it("keeps live needs_you bot items in inboxNeedsYou even when the bot worker thread has pending approvals", () => {
    const workerId = ThreadId.make("bot-worker-pending");
    const sections = buildWorkspaceBotEnvironmentSections({
      snapshots: [
        {
          environmentId: envA,
          environmentLabel: "MacBook",
          botsEnabled: true,
          bots: [makeBot(botA, "Triage", projectA)],
          associations: [
            {
              botId: botA,
              threadId: workerId,
              kind: "worker",
              updatedAt: "2026-01-01T00:00:00.000Z",
            },
          ],
          items: [
            {
              id: BotItemId.make("item-pending"),
              botId: botA,
              title: "Approve migration",
              body: "Needs approval",
              status: "needs_you",
              assignee: "user",
              suggestedReplies: [],
              workerThreadId: workerId,
              createdAt: "2026-01-01T00:00:00.000Z",
              updatedAt: "2026-01-02T00:00:00.000Z",
            },
          ],
          runs: [],
          groups: [],
        },
      ],
      threads: [makeThread(envA, workerId, projectA, { hasPendingApprovals: true })],
      selectedEnvironmentId: envA,
      projectRefs: null,
    });

    expect(sections).toHaveLength(1);
    expect(sections[0]!.inboxNeedsYou.map((entry) => entry.item.id)).toEqual([
      BotItemId.make("item-pending"),
    ]);
  });
});

describe("shouldHideQuietBotThreadInActive", () => {
  const workerId = ThreadId.make("worker-1");
  const quietKeys = new Set([`${envA}:${workerId}`]);

  it("hides quiet automated bot threads unless they need user attention or are selected", () => {
    const quietWorker = makeThread(envA, workerId, projectA);
    expect(shouldHideQuietBotThreadInActive(quietWorker, { quietBotThreadKeys: quietKeys })).toBe(
      true,
    );
    expect(
      shouldHideQuietBotThreadInActive(quietWorker, {
        quietBotThreadKeys: quietKeys,
        selectedThreadKey: `${envA}:${workerId}`,
      }),
    ).toBe(false);
    expect(
      shouldHideQuietBotThreadInActive(
        makeThread(envA, workerId, projectA, { hasPendingApprovals: true }),
        { quietBotThreadKeys: quietKeys },
      ),
    ).toBe(false);
    expect(
      shouldHideQuietBotThreadInActive(
        makeThread(envA, workerId, projectA, { hasPendingUserInput: true }),
        { quietBotThreadKeys: quietKeys },
      ),
    ).toBe(false);
    expect(
      shouldHideQuietBotThreadInActive(
        makeThread(envA, workerId, projectA, {
          runtime: {
            status: "failed",
            activeRunId: null,
            providerInstanceId: ProviderInstanceId.make("codex"),
            lastErrorClass: null,
          } as unknown as EnvironmentThreadShell["runtime"],
          latestRun: {
            runId: "r1",
            status: "failed",
            completedAt: "2026-01-03T00:00:00.000Z",
          } as unknown as EnvironmentThreadShell["latestRun"],
          lastVisitedAt: "2026-01-01T00:00:00.000Z",
        }),
        { quietBotThreadKeys: quietKeys },
      ),
    ).toBe(false);
  });
});
