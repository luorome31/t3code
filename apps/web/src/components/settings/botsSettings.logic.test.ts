import {
  BotId,
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  type Bot,
  type ServerConfig,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type {
  SidebarProjectGroupMember,
  SidebarProjectSnapshot,
} from "../../sidebarProjectGrouping";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { resolveSettingsScope, type SettingsScopeSearch } from "./settingsScope";
import {
  botAdditionalManagedProjectCount,
  botAutomationImpact,
  botDefaultModel,
  botDraftToUpsertInput,
  botHomeProjectChanged,
  botModelKey,
  botToDraft,
  botWorkspaceStrategy,
  defaultBotProjectId,
  emptyBotDraft,
  matchesBotScope,
  parseBotModelKey,
} from "./botsSettings.logic";

const laptopId = EnvironmentId.make("laptop");
const serverId = EnvironmentId.make("server");
const environments = [
  { environmentId: laptopId, label: "Laptop" },
  { environmentId: serverId, label: "Server" },
];

function member(id: string, environmentId: EnvironmentId): SidebarProjectGroupMember {
  return {
    id: ProjectId.make(id),
    environmentId,
    title: "T3 Code",
    workspaceRoot: `/repos/${id}`,
    physicalProjectKey: `${environmentId}:/repos/${id}`,
    environmentLabel:
      environments.find((environment) => environment.environmentId === environmentId)?.label ??
      null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-09-07T00:00:00.000Z",
    updatedAt: "2026-09-07T00:00:00.000Z",
  };
}

function group(
  projectKey: string,
  members: readonly SidebarProjectGroupMember[],
): SidebarProjectSnapshot {
  return {
    ...members[0]!,
    projectKey,
    displayName: projectKey,
    memberProjects: members,
    memberProjectRefs: members.map((project) => ({
      environmentId: project.environmentId,
      projectId: project.id,
    })),
    groupedProjectCount: members.length,
    environmentPresence: "mixed",
    allRemoteMembersAreDesktopLocal: false,
    allRemoteMembersAreWsl: false,
    remoteEnvironmentLabels: [],
    pinned: false,
    archived: false,
  };
}

const first = member("first", laptopId);
const second = member("second", laptopId);
const third = member("third", serverId);
const other = member("other", serverId);
const groups = [group("t3code", [first, second, third]), group("other", [other])];

const bot: Bot = {
  id: BotId.make("bot-triage"),
  name: "Triage",
  purpose: "Watch issues",
  homeProjectId: first.id,
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
  runtimeMode: "auto",
  interactionMode: "plan",
  workspaceStrategy: { type: "worktree", baseRef: "release", startFromOrigin: true },
  createdAt: "2026-09-17T00:00:00.000Z",
  updatedAt: "2026-09-17T00:00:00.000Z",
};

describe("bot settings scope", () => {
  it.each<{ search: SettingsScopeSearch; expected: string[] }>([
    { search: {}, expected: ["first", "second", "third", "other"] },
    { search: { machine: laptopId }, expected: ["first", "second"] },
    { search: { project: "t3code" }, expected: ["first", "second", "third"] },
    { search: { project: "t3code", machine: serverId }, expected: ["third"] },
    { search: { project: "t3code", checkout: second.physicalProjectKey }, expected: ["second"] },
    { search: { project: "missing" }, expected: [] },
    { search: { machine: "removed" }, expected: [] },
  ])("lists only matching bots for $search", ({ search, expected }) => {
    const scope = resolveSettingsScope(search, groups, environments);
    expect(
      [first, second, third, other]
        .filter((project) => matchesBotScope(scope, project.environmentId, project.id))
        .map((project) => String(project.id)),
    ).toEqual(expected);
  });

  it("defaults a new bot to a pinned open project, and to an archived one only when scoped to it", () => {
    const at = "2026-01-01T00:00:00.000Z";
    const project = (id: string, pinnedAt: string | null, archivedAt: string | null) => ({
      id: ProjectId.make(id),
      pinnedAt,
      archivedAt,
    });
    const all = resolveSettingsScope({}, groups, environments);
    const scoped = resolveSettingsScope({ project: "t3code" }, groups, environments);
    expect(defaultBotProjectId([project("a", null, null), project("b", at, null)], all)).toBe("b");
    expect(defaultBotProjectId([project("x", null, at)], all)).toBe("");
    expect(defaultBotProjectId([project("x", null, at)], scoped)).toBe("x");
  });

  it("matches multi-project and all-projects Butler bots across covered projects", () => {
    const selectedBot: Bot = {
      ...bot,
      homeProjectId: first.id,
      managedProjectIds: [second.id],
    };
    const butlerBot: Bot = {
      ...bot,
      homeProjectId: first.id,
      allProjects: true,
    };
    const secondCheckoutScope = resolveSettingsScope(
      { project: "t3code", checkout: second.physicalProjectKey },
      groups,
      environments,
    );
    expect(matchesBotScope(secondCheckoutScope, laptopId, bot)).toBe(false);
    expect(matchesBotScope(secondCheckoutScope, laptopId, selectedBot)).toBe(true);
    expect(matchesBotScope(secondCheckoutScope, laptopId, butlerBot)).toBe(true);
    expect(botAdditionalManagedProjectCount(bot)).toBe(0);
    expect(botAdditionalManagedProjectCount(selectedBot)).toBe(1);
    expect(botAdditionalManagedProjectCount(butlerBot)).toBe(0);
  });
});

describe("bot editor drafts", () => {
  it("round-trips a bot's workspace strategy and selection", () => {
    const draft = botToDraft(bot);
    expect(draft).toMatchObject({
      editingId: bot.id,
      name: "Triage",
      workspaceMode: "worktree",
      baseRef: "release",
      startFromOrigin: true,
      modelKey: "codex:gpt-5.4",
      baseModelSelection: bot.modelSelection,
    });
    expect(botDraftToUpsertInput(draft, bot.modelSelection, "release")).toEqual({
      id: bot.id,
      requireExisting: true,
      name: "Triage",
      purpose: "Watch issues",
      homeProjectId: first.id,
      modelSelection: bot.modelSelection,
      runtimeMode: "auto",
      interactionMode: "plan",
      workspaceStrategy: { type: "worktree", baseRef: "release", startFromOrigin: true },
      followUpPolicy: "steer",
    });
  });

  it("creates without an id, defaults follow-up to steer, and validates required fields", () => {
    const draft = {
      ...emptyBotDraft(first.id),
      name: "  Reviewer  ",
      slug: " @PR Reviewer ",
      avatar: " 🔍 ",
      purpose: "  Review PRs  ",
    };
    const selection = bot.modelSelection;
    expect(botDraftToUpsertInput(draft, selection, "", "create-attempt-1")).toEqual({
      clientRequestId: "create-attempt-1",
      name: "Reviewer",
      slug: "pr-reviewer",
      avatar: "🔍",
      purpose: "Review PRs",
      homeProjectId: first.id,
      modelSelection: selection,
      runtimeMode: "full-access",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
      followUpPolicy: "steer",
    });
    expect(botDraftToUpsertInput(draft, selection, "")).not.toHaveProperty("clientRequestId");
    expect(botDraftToUpsertInput({ ...draft, name: " " }, selection, "")).toBeNull();
    expect(botDraftToUpsertInput({ ...draft, projectId: "" }, selection, "")).toBeNull();
    const checkout = { ...draft, workspaceMode: "existing_worktree" as const };
    expect(botDraftToUpsertInput(checkout, selection, "")).toBeNull();
    expect(
      botDraftToUpsertInput({ ...checkout, existingWorktreePath: " /tmp/wt " }, selection, "")
        ?.workspaceStrategy,
    ).toEqual({ type: "existing_worktree", worktreePath: "/tmp/wt" });
  });

  it("summarizes automation impact and detects home project migration", () => {
    const impact = botAutomationImpact(bot.id, [
      { botId: bot.id, enabled: true, title: "Morning triage" },
      { botId: bot.id, enabled: false, title: "Weekly recap" },
      { botId: BotId.make("other"), enabled: true, title: "Other bot task" },
    ]);
    expect(impact).toEqual({
      totalCount: 2,
      enabledCount: 1,
      pausedCount: 1,
      sampleTitles: ["Morning triage", "Weekly recap"],
    });
    expect(botHomeProjectChanged(bot, second.id)).toBe(true);
    expect(botHomeProjectChanged(bot, bot.homeProjectId)).toBe(false);
    expect(botHomeProjectChanged(null, second.id)).toBe(false);
  });

  it("defaults an empty worktree base to main", () => {
    const draft = { ...emptyBotDraft(first.id), workspaceMode: "worktree" as const };
    expect(botWorkspaceStrategy(draft, " ")).toEqual({
      type: "worktree",
      baseRef: "main",
      startFromOrigin: true,
    });
  });

  it("keeps an existing follow-up policy and settings when editing", () => {
    const configured: Bot = {
      ...bot,
      followUpPolicy: "steer",
      settings: { tone: "brief" },
    };
    const draft = botToDraft(configured);
    expect(draft).toMatchObject({ followUpPolicy: "steer", settings: { tone: "brief" } });
    expect(botDraftToUpsertInput(draft, configured.modelSelection, "release")).toMatchObject({
      followUpPolicy: "steer",
      settings: { tone: "brief" },
    });
  });

  it("parses model keys at the first colon", () => {
    expect(parseBotModelKey("codex:gpt-5.4")).toEqual(bot.modelSelection);
    expect(parseBotModelKey("acp:agent:plan")).toEqual({
      instanceId: ProviderInstanceId.make("acp"),
      model: "agent:plan",
    });
    expect(parseBotModelKey("missing")).toBeNull();
    expect(parseBotModelKey(":model")).toBeNull();
    expect(botModelKey(bot.modelSelection)).toBe("codex:gpt-5.4");
  });

  it("round-trips selected multi-project and all-projects Butler scope", () => {
    const selectedDraft = {
      ...emptyBotDraft(first.id),
      name: "Cross-repo",
      projectScopeMode: "selected" as const,
      managedProjectIds: [first.id, second.id, second.id],
    };
    expect(botDraftToUpsertInput(selectedDraft, bot.modelSelection, "")).toMatchObject({
      homeProjectId: first.id,
      managedProjectIds: [second.id],
    });

    const butlerDraft = {
      ...emptyBotDraft(first.id),
      name: "Butler",
      projectScopeMode: "all" as const,
    };
    expect(botDraftToUpsertInput(butlerDraft, bot.modelSelection, "")).toMatchObject({
      homeProjectId: first.id,
      allProjects: true,
    });

    const existingButler: Bot = { ...bot, allProjects: true };
    const editedButler = botToDraft(existingButler);
    expect(editedButler.projectScopeMode).toBe("all");
    expect(
      botDraftToUpsertInput(
        { ...editedButler, projectScopeMode: "single" },
        bot.modelSelection,
        "release",
      ),
    ).toMatchObject({
      allProjects: false,
      managedProjectIds: null,
    });
  });
});

describe("bot model defaults", () => {
  const instanceId = ProviderInstanceId.make("codex");
  const projectId = ProjectId.make("project");
  const environmentSelection = { instanceId, model: "environment-model" };
  const config = {
    settings: { ...DEFAULT_SERVER_SETTINGS, defaultModelSelection: environmentSelection },
    providers: [
      {
        instanceId,
        driver: "codex",
        displayName: "Codex",
        enabled: true,
        installed: true,
        status: "ready",
        auth: { status: "authenticated" },
        models: [
          { slug: "first-model", name: "First", isCustom: false, capabilities: null },
          {
            slug: "catalog-default",
            name: "Default",
            isDefault: true,
            isCustom: false,
            capabilities: null,
          },
          { slug: "environment-model", name: "Environment", isCustom: false, capabilities: null },
        ],
      },
    ],
  } as unknown as ServerConfig;
  const resolve = (
    value: ServerConfig,
    project: {
      id: typeof projectId;
      defaultModelSelection?: { instanceId: ProviderInstanceId; model: string };
    } | null,
  ) => botDefaultModel(value.settings, project, deriveProviderInstanceEntries(value.providers));

  it("uses the advertised default when no default is configured", () => {
    expect(
      resolve({ ...config, settings: { ...config.settings, defaultModelSelection: null } }, null),
    ).toEqual({ instanceId, model: "catalog-default" });
  });

  it("falls back to the environment default when the project provider is unavailable", () => {
    expect(
      resolve(config, {
        id: projectId,
        defaultModelSelection: { instanceId: ProviderInstanceId.make("missing"), model: "x" },
      }),
    ).toEqual(environmentSelection);
  });
});
