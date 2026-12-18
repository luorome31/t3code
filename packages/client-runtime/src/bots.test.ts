import {
  BOT_MEMORY_MAX_CHARS,
  BotGroupId,
  BotGroupItemId,
  BotGroupRoomId,
  BotHandoffId,
  BotId,
  BotItemId,
  BotRunId,
  BotSuggestionId,
  CommandId,
  ProjectId,
  ProviderInstanceId,
  RuntimeRequestId,
  ThreadId,
  type Bot,
  type BotGroup,
  type BotGroupItem,
  type BotGroupMember,
  type BotGroupMemberExecutionState,
  type BotGroupRoom,
  type BotGroupRoomView,
  type BotItem,
  type BotLookAroundCadence,
  type BotRun,
  type BotRunStatus,
  type BotSuggestion,
  type BotThreadAssociation,
  type BotToolPolicy,
} from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import {
  BOT_GROUP_MEMBER_EXECUTION_STATUSES,
  BOT_TOOL_CAPABILITIES,
  allBotOwnedThreadIds,
  botAutomationLastRun,
  botCoversProject,
  botForThread,
  botItemCanReply,
  canHandoffBotItemBetween,
  buildBotDecisionTimeline,
  buildBotFolderEntries,
  buildBotItemActivityTimeline,
  findBotThreadOwnership,
  isBotFolderEntryId,
  botGroupItemsAssignedToBot,
  botGroupItemsForGroup,
  botGroupItemsForRoom,
  botGroupMemberExecutionStates,
  botGroupMemberNameMap,
  botGroupRoomViewsForGroup,
  botGroupRoomsForGroup,
  botGroupsForBot,
  botHomeFileCharCount,
  botHomeFileMaxChars,
  resolveBotGroupMainRoom,
  botItemCanResume,
  botItemHandoffBotTargets,
  botItemHandoffInput,
  botItemHandoffTargets,
  botItemHasLiveRuntimeRequest,
  botItemHasStaleRuntimeRequest,
  botItemReplyInput,
  botItemStatusChangeInput,
  botItemStatusTransitions,
  botItemSuggestedReplies,
  botItemTargetThreadId,
  botItemsForBot,
  botNeedsYouThreadIds,
  botLookAroundCadenceIssue,
  botLookAroundIsActive,
  botSuggestionCanConvert,
  botSuggestionCanDismiss,
  botSuggestionConvertedTarget,
  botSuggestionEvidenceLabel,
  botSuggestionIsActionable,
  botToolPolicyAllowsCapability,
  botUpdateInput,
  botUpkeepIsActive,
  countBotItems,
  filterBotSkills,
  filterBotSuggestions,
  formatBotHour,
  groupBotItems,
  groupBotSuggestions,
  indexBotGroupMemberExecutionStates,
  isActiveBotRunStatus,
  isBotGroupMemberBusyStatus,
  isBotHomeFileOverLimit,
  isQuietBotThread,
  isTerminalBotRunStatus,
  matchBotGroupMemberMentionCandidates,
  matchBotMentionCandidates,
  orderBotRuns,
  orderBotSuggestions,
  orderBotWeekdays,
  parseBotGroupMentions,
  quietBotThreadIds,
  resolveBotFollowUpPolicy,
  resolveBotGroupMemberName,
  resolveBotUpkeepWeekday,
  selectBotInboxNeedsYouItems,
  selectBotThreads,
  selectBotThreadsFromSource,
  summarizeBotLookAroundCadence,
  summarizeBotToolPolicy,
  summarizeBotUpkeepSchedule,
} from "./bots.ts";

const bot = BotId.make("bot-a");
const otherBot = BotId.make("bot-b");
const thread = (id: string) => ({ id: ThreadId.make(id), title: id });
const association = (
  botId: BotId,
  threadId: string,
  kind: BotThreadAssociation["kind"],
  updatedAt: string,
): BotThreadAssociation => ({
  botId,
  threadId: ThreadId.make(threadId),
  kind,
  updatedAt,
});

it("groups a bot's home and worker threads, newest first", () => {
  const associations = [
    association(bot, "home-old", "home", "2026-01-01T00:00:00.000Z"),
    association(otherBot, "other-home", "home", "2026-01-05T00:00:00.000Z"),
    association(bot, "home-new", "home", "2026-01-02T00:00:00.000Z"),
    association(bot, "worker-old", "worker", "2026-01-01T00:00:00.000Z"),
    association(bot, "scheduled", "scheduled", "2026-01-04T00:00:00.000Z"),
    association(bot, "worker-new", "worker", "2026-01-03T00:00:00.000Z"),
  ];
  const groups = selectBotThreads(bot, associations, [
    thread("home-new"),
    thread("worker-new"),
    thread("other-home"),
  ]);
  expect(groups.home.map((entry) => entry.association.threadId)).toEqual([
    ThreadId.make("home-new"),
    ThreadId.make("home-old"),
  ]);
  expect(groups.workers.map((entry) => entry.association.threadId)).toEqual([
    ThreadId.make("worker-new"),
    ThreadId.make("worker-old"),
    ThreadId.make("scheduled"),
  ]);
  expect(groups.home[0]?.thread?.title).toBe("home-new");
  expect(groups.home[1]?.thread).toBeNull();
});

it("finds the bot that owns a thread", () => {
  const associations = [
    association(otherBot, "shared", "home", "2026-01-01T00:00:00.000Z"),
    association(bot, "worker", "worker", "2026-01-02T00:00:00.000Z"),
  ];
  expect(botForThread(associations, ThreadId.make("shared"))).toBe(otherBot);
  expect(botForThread(associations, ThreadId.make("worker"))).toBe(bot);
  expect(botForThread(associations, ThreadId.make("unowned"))).toBeNull();
});

it("counts code points and enforces each home file limit", () => {
  expect(botHomeFileCharCount("a😀b")).toBe(3);
  expect(botHomeFileMaxChars("soul")).toBe(64_000);
  expect(botHomeFileMaxChars("memory")).toBe(BOT_MEMORY_MAX_CHARS);
  expect(isBotHomeFileOverLimit("soul", "a".repeat(64_000))).toBe(false);
  expect(isBotHomeFileOverLimit("soul", "a".repeat(64_001))).toBe(true);
  expect(isBotHomeFileOverLimit("memory", "a".repeat(128_000))).toBe(false);
  expect(isBotHomeFileOverLimit("memory", "a".repeat(128_001))).toBe(true);
});

const item = (overrides: Partial<BotItem>): BotItem => ({
  id: BotItemId.make("item-a"),
  botId: bot,
  title: "Watch CI",
  body: "Details",
  status: "open",
  suggestedReplies: [],
  assignee: "bot",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

it("groups home items into sections ordered by recent activity and counts open work", () => {
  const items = [
    item({ id: BotItemId.make("planned"), status: "open", updatedAt: "2026-01-01T00:00:00Z" }),
    item({
      id: BotItemId.make("needs-old"),
      status: "needs_you",
      updatedAt: "2026-01-02T00:00:00Z",
      waitingReason: "Pick one",
    }),
    item({
      id: BotItemId.make("needs-new"),
      status: "needs_you",
      updatedAt: "2026-01-05T00:00:00Z",
      waitingReason: "Pick one",
    }),
    item({
      id: BotItemId.make("progress"),
      status: "in_progress",
      updatedAt: "2026-01-03T00:00:00Z",
    }),
    item({
      id: BotItemId.make("waiting"),
      status: "waiting",
      updatedAt: "2026-01-04T00:00:00Z",
      waitingReason: "CI",
    }),
    item({ id: BotItemId.make("done"), status: "done", updatedAt: "2026-01-06T00:00:00Z" }),
    item({ id: BotItemId.make("closed"), status: "closed", updatedAt: "2026-01-07T00:00:00Z" }),
  ];
  const sections = groupBotItems(items);
  expect(sections.needsYou.map((entry) => entry.id)).toEqual([
    BotItemId.make("needs-new"),
    BotItemId.make("needs-old"),
  ]);
  expect(sections.inProgress.map((entry) => entry.id)).toEqual([BotItemId.make("progress")]);
  expect(sections.waiting.map((entry) => entry.id)).toEqual([BotItemId.make("waiting")]);
  expect(sections.planned.map((entry) => entry.id)).toEqual([BotItemId.make("planned")]);
  expect(sections.closed.map((entry) => entry.id)).toEqual([
    BotItemId.make("closed"),
    BotItemId.make("done"),
  ]);
  expect(countBotItems(items)).toEqual({
    total: 7,
    open: 5,
    needsYou: 2,
    waiting: 1,
    inProgress: 1,
    closed: 2,
  });
  expect(botItemsForBot(items, otherBot)).toEqual([]);
});

it("builds status changes that clear waiting fields and keep item details", () => {
  const waiting = item({
    status: "needs_you",
    body: "Body",
    assignee: "user",
    waitingReason: "Choose an environment",
    suggestedReplies: ["staging", "prod"],
    sourceThreadId: ThreadId.make("source"),
  });
  expect(botItemSuggestedReplies(waiting)).toEqual(["staging", "prod"]);
  expect(botItemStatusChangeInput(waiting, "in_progress")).toEqual({
    botId: bot,
    id: BotItemId.make("item-a"),
    title: "Watch CI",
    body: "Body",
    status: "in_progress",
    sourceThreadId: ThreadId.make("source"),
  });
  expect(botItemStatusChangeInput(item({ status: "in_progress" }), "waiting")).toBeNull();
  expect(
    botItemStatusChangeInput(
      item({ status: "in_progress", suggestedReplies: ["stale"] }),
      "waiting",
      {
        waitingReason: " Review ",
        suggestedReplies: ["approve"],
      },
    ),
  ).toMatchObject({
    status: "waiting",
    waitingReason: "Review",
    suggestedReplies: ["approve"],
  });
  expect(
    botItemStatusChangeInput(
      item({ status: "waiting", waitingReason: "CI", suggestedReplies: ["old"] }),
      "waiting",
      { waitingReason: "CI", suggestedReplies: [] },
    ),
  ).toMatchObject({ status: "waiting", suggestedReplies: [] });
  expect(botItemSuggestedReplies(item({ status: "open", suggestedReplies: ["ignored"] }))).toEqual(
    [],
  );
  expect(botItemStatusTransitions("open")).toEqual(["in_progress"]);
  expect(botItemStatusTransitions("closed")).toEqual(["open", "in_progress"]);
});

it("builds trimmed item reply inputs with an optional idempotency key", () => {
  expect(botItemReplyInput(BotItemId.make("item-a"), "  staging  ", "req")).toEqual({
    itemId: BotItemId.make("item-a"),
    text: "staging",
    clientRequestId: "req",
  });
  expect(botItemReplyInput(BotItemId.make("item-a"), "staging")).toEqual({
    itemId: BotItemId.make("item-a"),
    text: "staging",
  });
});

it("lists handoff targets and trims empty handoff notes", () => {
  expect(botItemHandoffTargets(item({ assignee: "bot" }))).toEqual(["user"]);
  expect(botItemHandoffTargets(item({ assignee: "user" }))).toEqual(["bot"]);
  expect(botItemHandoffTargets(item({ status: "done" }))).toEqual([]);
  expect(botItemHandoffInput(BotItemId.make("item-a"), "user", "  ", "req")).toEqual({
    itemId: BotItemId.make("item-a"),
    to: "user",
    clientRequestId: "req",
  });
  expect(botItemHandoffInput(BotItemId.make("item-a"), "user", " Please check ")).toEqual({
    itemId: BotItemId.make("item-a"),
    to: "user",
    note: "Please check",
  });
});

it("orders bot runs newest first and separates active from terminal runs", () => {
  const run = (id: string, startedAt: string, status: BotRunStatus): BotRun => ({
    id: BotRunId.make(id),
    botId: bot,
    sourceKind: "automation",
    commandId: CommandId.make(`command-${id}`),
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt" },
    status,
    startedAt,
  });
  const runs = [
    run("older", "2026-01-01T00:00:00Z", "succeeded"),
    run("newer", "2026-01-03T00:00:00Z", "running"),
    run("middle", "2026-01-02T00:00:00Z", "failed"),
  ];
  expect(orderBotRuns(runs).map((entry) => entry.id)).toEqual([
    BotRunId.make("newer"),
    BotRunId.make("middle"),
    BotRunId.make("older"),
  ]);
  expect(isActiveBotRunStatus("running")).toBe(true);
  expect(isActiveBotRunStatus("needs_you")).toBe(true);
  expect(isTerminalBotRunStatus("failed")).toBe(true);
  expect(isTerminalBotRunStatus("queued")).toBe(false);
});

it("preserves follow-up policy and settings when updating a bot", () => {
  const existing = {
    id: bot,
    name: "Triage",
    purpose: "Watch issues",
    homeProjectId: ProjectId.make("project"),
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt" },
    runtimeMode: "full-access" as const,
    interactionMode: "default" as const,
    workspaceStrategy: { type: "root" as const },
    followUpPolicy: "steer" as const,
    settings: { tone: "brief" },
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-03T00:00:00.000Z",
  };
  expect(resolveBotFollowUpPolicy(existing)).toBe("steer");
  expect(resolveBotFollowUpPolicy({ ...existing, followUpPolicy: undefined })).toBe("steer");
  expect(botUpdateInput(existing, { followUpPolicy: "queue" })).toMatchObject({
    id: bot,
    requireExisting: true,
    followUpPolicy: "queue",
    settings: { tone: "brief" },
    name: "Triage",
  });
  expect(botUpdateInput(existing)).toMatchObject({
    followUpPolicy: "steer",
    settings: { tone: "brief" },
  });
});

it("ranks bot mention candidates and keeps quiet bot threads out of active state", () => {
  const bots = [
    { id: BotId.make("triage-2"), name: "Issue Triage" },
    { id: BotId.make("triage"), name: "Triage" },
    { id: BotId.make("builder"), name: "Builder" },
  ];
  expect(matchBotMentionCandidates(bots, "@tri").map((entry) => entry.id)).toEqual([
    BotId.make("triage"),
    BotId.make("triage-2"),
  ]);
  expect(matchBotMentionCandidates(bots, "").map((entry) => entry.name)).toEqual([
    "Builder",
    "Issue Triage",
    "Triage",
  ]);
  const source = ThreadId.make("source");
  const homeThread = ThreadId.make("home");
  const workerThread = ThreadId.make("worker");
  const scheduleThread = ThreadId.make("scheduled");
  const associations = [
    association(bot, "home", "home", "2026-01-01T00:00:00.000Z"),
    { ...association(bot, "worker", "worker", "2026-01-02T00:00:00.000Z"), sourceThreadId: source },
    {
      ...association(bot, "scheduled", "scheduled", "2026-01-03T00:00:00.000Z"),
      sourceThreadId: source,
    },
  ];
  const loudGroupThread = ThreadId.make("loud-group-worker");
  const quietGroupThread = ThreadId.make("quiet-group-worker");
  const withGroupPolicy = [
    ...associations,
    { ...association(bot, loudGroupThread, "worker", "2026-01-04T00:00:00.000Z"), quiet: false },
    { ...association(bot, quietGroupThread, "worker", "2026-01-05T00:00:00.000Z"), quiet: true },
  ];
  expect(isQuietBotThread(withGroupPolicy, homeThread)).toBe(false);
  expect(isQuietBotThread(withGroupPolicy, workerThread)).toBe(true);
  expect(isQuietBotThread(withGroupPolicy, loudGroupThread)).toBe(false);
  expect(isQuietBotThread(withGroupPolicy, quietGroupThread)).toBe(true);
  expect([...quietBotThreadIds(withGroupPolicy)]).toEqual([
    workerThread,
    scheduleThread,
    quietGroupThread,
  ]);
  expect(selectBotThreadsFromSource(associations, source).map((entry) => entry.threadId)).toEqual([
    scheduleThread,
    workerThread,
  ]);
});

const suggestion = (id: string, overrides: Partial<BotSuggestion> = {}): BotSuggestion => ({
  id: BotSuggestionId.make(id),
  botId: bot,
  title: `Suggestion ${id}`,
  summary: "Details",
  evidence: [],
  suggestedAction: "Review it",
  status: "new",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

it("orders, groups, and filters suggestions by status and actionability", () => {
  const suggestions = [
    suggestion("old", { updatedAt: "2026-01-01T00:00:00.000Z" }),
    suggestion("b", { updatedAt: "2026-01-02T00:00:00.000Z" }),
    suggestion("a", { updatedAt: "2026-01-02T00:00:00.000Z", botId: otherBot }),
    suggestion("dismissed", { status: "dismissed", updatedAt: "2026-01-03T00:00:00.000Z" }),
    suggestion("converted", {
      status: "converted",
      updatedAt: "2026-01-04T00:00:00.000Z",
      convertedItemId: BotItemId.make("item-converted"),
    }),
  ];
  expect(orderBotSuggestions(suggestions).map((entry) => entry.id)).toEqual([
    BotSuggestionId.make("converted"),
    BotSuggestionId.make("dismissed"),
    BotSuggestionId.make("a"),
    BotSuggestionId.make("b"),
    BotSuggestionId.make("old"),
  ]);
  const groups = groupBotSuggestions(suggestions);
  expect(groups.new.map((entry) => entry.id)).toEqual([
    BotSuggestionId.make("a"),
    BotSuggestionId.make("b"),
    BotSuggestionId.make("old"),
  ]);
  expect(groups.dismissed.map((entry) => entry.id)).toEqual([BotSuggestionId.make("dismissed")]);
  expect(groups.converted.map((entry) => entry.id)).toEqual([BotSuggestionId.make("converted")]);
  expect(filterBotSuggestions(suggestions, { botId: bot }).map((entry) => entry.id)).toEqual([
    BotSuggestionId.make("converted"),
    BotSuggestionId.make("dismissed"),
    BotSuggestionId.make("b"),
    BotSuggestionId.make("old"),
  ]);
  expect(filterBotSuggestions(suggestions, { status: "new", botId: otherBot })).toHaveLength(1);
  expect(botSuggestionIsActionable(suggestion("x"))).toBe(true);
  expect(botSuggestionIsActionable(suggestion("x", { status: "converted" }))).toBe(false);
  expect(botSuggestionCanConvert(suggestion("x"))).toBe(true);
  expect(botSuggestionCanConvert(suggestion("x", { status: "converted" }))).toBe(true);
  expect(botSuggestionCanConvert(suggestion("x", { status: "dismissed" }))).toBe(false);
  expect(botSuggestionCanDismiss(suggestion("x"))).toBe(true);
  expect(botSuggestionCanDismiss(suggestion("x", { status: "converted" }))).toBe(false);
  expect(botSuggestionEvidenceLabel({ kind: "item", label: " Item: CI " })).toBe("Item: CI");
  expect(botSuggestionEvidenceLabel({ kind: "note", label: "   " })).toBe("note");
  expect(
    botSuggestionConvertedTarget(suggestion("x", { convertedItemId: BotItemId.make("item") })),
  ).toEqual({ kind: "item", itemId: BotItemId.make("item") });
  expect(
    botSuggestionConvertedTarget(suggestion("x", { convertedThreadId: ThreadId.make("thread") })),
  ).toEqual({ kind: "thread", threadId: ThreadId.make("thread") });
  expect(botSuggestionConvertedTarget(suggestion("x"))).toBeNull();
});

it("summarizes look-around and upkeep schedules and last run status", () => {
  expect(orderBotWeekdays([5, 1, 5, 3, 7, -1, 2.5])).toEqual([1, 3, 5]);
  expect(formatBotHour(3)).toBe("03:00");
  expect(formatBotHour(20)).toBe("20:00");
  const cadence: BotLookAroundCadence = {
    weekdays: [1, 2, 3, 4, 5],
    startHour: 8,
    endHour: 17,
    intervalHours: 2,
  };
  expect(botLookAroundCadenceIssue(cadence)).toBeNull();
  expect(botLookAroundCadenceIssue({ ...cadence, endHour: 7 })).toBe("end_before_start");
  expect(botLookAroundCadenceIssue({ ...cadence, weekdays: [] })).toBe("no_weekdays");
  expect(summarizeBotLookAroundCadence(cadence)).toEqual({
    weekdays: [1, 2, 3, 4, 5],
    weekdayCount: 5,
    startTime: "08:00",
    endTime: "17:00",
    intervalHours: 2,
    allDays: false,
    workdays: true,
  });
  expect(
    summarizeBotLookAroundCadence({ ...cadence, weekdays: [0, 1, 2, 3, 4, 5, 6] }),
  ).toMatchObject({ allDays: true, workdays: false });
  expect(botLookAroundIsActive({ enabled: false })).toBe(false);
  expect(botLookAroundIsActive({ enabled: true })).toBe(true);
  expect(resolveBotUpkeepWeekday({})).toBe(1);
  expect(resolveBotUpkeepWeekday({ weekday: 6 })).toBe(6);
  expect(summarizeBotUpkeepSchedule({ enabled: true, frequency: "weekly", hour: 3 })).toEqual({
    frequency: "weekly",
    time: "03:00",
    weekday: 1,
  });
  expect(summarizeBotUpkeepSchedule({ enabled: false, frequency: "daily", hour: 14 })).toEqual({
    frequency: "daily",
    time: "14:00",
    weekday: null,
  });
  expect(botUpkeepIsActive({ enabled: true, frequency: "off" })).toBe(false);
  expect(botUpkeepIsActive({ enabled: false, frequency: "daily" })).toBe(false);
  expect(botUpkeepIsActive({ enabled: true, frequency: "weekly" })).toBe(true);
  expect(botAutomationLastRun({})).toEqual({ status: "never", at: null, reason: null });
  expect(
    botAutomationLastRun({
      lastStatus: "skipped",
      lastRunAt: "2026-01-02T00:00:00.000Z",
      lastReason: "busy",
    }),
  ).toEqual({
    status: "skipped",
    at: "2026-01-02T00:00:00.000Z",
    reason: "busy",
  });
});

it("filters skills and summarizes tool policy capabilities", () => {
  const skills = [
    { name: "review", description: "Review deployments" },
    { name: "deploy", description: "Ship services" },
    { name: "alpha" },
  ];
  expect(filterBotSkills(skills, "").map((skill) => skill.name)).toEqual([
    "alpha",
    "deploy",
    "review",
  ]);
  expect(filterBotSkills(skills, "deploy").map((skill) => skill.name)).toEqual([
    "deploy",
    "review",
  ]);
  expect(filterBotSkills(skills, "ship").map((skill) => skill.name)).toEqual(["deploy"]);
  expect(filterBotSkills(skills, "missing")).toEqual([]);

  const policy: BotToolPolicy = {
    mode: "override",
    readOnly: true,
    allowedCapabilities: ["items", "messaging", "skills"],
    deniedCapabilities: ["skills"],
    allowedTools: ["bot_send"],
  };
  expect(botToolPolicyAllowsCapability(policy, "items")).toBe(true);
  expect(botToolPolicyAllowsCapability(policy, "skills")).toBe(false);
  expect(botToolPolicyAllowsCapability(policy, "threads")).toBe(false);
  expect(botToolPolicyAllowsCapability({}, "threads")).toBe(true);
  expect(summarizeBotToolPolicy(policy)).toEqual({
    readOnly: true,
    allowedCapabilities: ["items", "messaging"],
    deniedCapabilities: ["skills"],
    allowsAllCapabilities: false,
    restrictsTools: true,
    restrictsMcpServers: false,
  });
  const defaultSummary = summarizeBotToolPolicy({ mode: "inherit", readOnly: false });
  expect(defaultSummary.allowedCapabilities).toEqual(BOT_TOOL_CAPABILITIES);
  expect(defaultSummary.allowsAllCapabilities).toBe(true);
  expect(defaultSummary.restrictsTools).toBe(false);
  expect(defaultSummary.restrictsMcpServers).toBe(false);
});

const groupId = BotGroupId.make("group-a");
const otherGroupId = BotGroupId.make("group-b");
const roomId = BotGroupRoomId.make("room-a");
const otherRoomId = BotGroupRoomId.make("room-b");
const thirdBot = BotId.make("bot-c");

const group = (id: BotGroupId, memberBotIds: ReadonlyArray<BotId>): BotGroup => ({
  id,
  name: "Triage group",
  homeProjectId: ProjectId.make("project"),
  memberBotIds,
  settings: { mentionOnly: true, quietByDefault: true },
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});

const groupRoom = (id: BotGroupRoomId, ownerGroupId: BotGroupId): BotGroupRoom => ({
  id,
  groupId: ownerGroupId,
  name: "Room",
  settings: {},
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});

const groupItem = (overrides: Partial<BotGroupItem> = {}): BotGroupItem => ({
  id: BotGroupItemId.make("group-item-a"),
  groupId,
  title: "Check CI",
  body: "",
  status: "open",
  suggestedReplies: [],
  assignee: { kind: "bot", botId: bot },
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

it("filters groups, rooms, and items by bot and room", () => {
  const groups = [group(groupId, [bot, otherBot]), group(otherGroupId, [otherBot])];
  expect(botGroupsForBot(groups, bot).map((entry) => entry.id)).toEqual([groupId]);
  expect(botGroupsForBot(groups, thirdBot)).toEqual([]);

  const rooms = [groupRoom(roomId, groupId), groupRoom(otherRoomId, otherGroupId)];
  expect(botGroupRoomsForGroup(rooms, groupId).map((entry) => entry.id)).toEqual([roomId]);
  const views: ReadonlyArray<BotGroupRoomView> = rooms.map((room) => ({
    room,
    memberStates: [],
    items: [],
    handoffs: [],
    automations: [],
  }));
  expect(botGroupRoomViewsForGroup(views, otherGroupId).map((entry) => entry.room.id)).toEqual([
    otherRoomId,
  ]);

  const items = [
    groupItem({ id: BotGroupItemId.make("group-wide") }),
    groupItem({
      id: BotGroupItemId.make("room-a-item"),
      roomId,
      assignee: { kind: "bot", botId: otherBot },
    }),
    groupItem({
      id: BotGroupItemId.make("room-b-item"),
      roomId: otherRoomId,
      assignee: { kind: "user" },
    }),
    groupItem({ id: BotGroupItemId.make("other-group"), groupId: otherGroupId }),
  ];
  expect(botGroupItemsForGroup(items, groupId).map((entry) => entry.id)).toEqual([
    BotGroupItemId.make("group-wide"),
    BotGroupItemId.make("room-a-item"),
    BotGroupItemId.make("room-b-item"),
  ]);
  expect(
    botGroupItemsForRoom(botGroupItemsForGroup(items, groupId), roomId).map((entry) => entry.id),
  ).toEqual([BotGroupItemId.make("group-wide"), BotGroupItemId.make("room-a-item")]);
  expect(botGroupItemsAssignedToBot(items, bot).map((entry) => entry.id)).toEqual([
    BotGroupItemId.make("group-wide"),
    BotGroupItemId.make("other-group"),
  ]);
});

it("resolves group member names, execution states, and @mentions", () => {
  const members: ReadonlyArray<BotGroupMember> = [
    { botId: bot, name: "Triage Bot", addedAt: "2026-01-01T00:00:00.000Z" },
    { botId: otherBot, name: "Triage", addedAt: "2026-01-01T00:00:00.000Z" },
  ];
  const names = botGroupMemberNameMap(members, [
    { id: bot, name: "Renamed bot" },
    { id: thirdBot, name: "Fallback" },
  ]);
  expect(names.get(bot)).toBe("Triage Bot");
  expect(names.get(thirdBot)).toBe("Fallback");
  expect(resolveBotGroupMemberName(otherBot, members)).toBe("Triage");
  expect(resolveBotGroupMemberName(thirdBot, members)).toBe(thirdBot);

  expect(BOT_GROUP_MEMBER_EXECUTION_STATUSES).toEqual([
    "idle",
    "queued",
    "running",
    "needs_you",
    "waiting",
  ]);
  expect(isBotGroupMemberBusyStatus("idle")).toBe(false);
  expect(isBotGroupMemberBusyStatus("running")).toBe(true);
  expect(isBotGroupMemberBusyStatus("needs_you")).toBe(true);
  const states: ReadonlyArray<BotGroupMemberExecutionState> = [
    { botId: bot, status: "running", updatedAt: "2026-01-01T00:00:00.000Z" },
    { botId: bot, status: "idle", updatedAt: "2026-01-02T00:00:00.000Z" },
    { botId: otherBot, status: "queued" },
  ];
  expect(indexBotGroupMemberExecutionStates(states).get(bot)?.status).toBe("idle");
  expect(
    botGroupMemberExecutionStates([bot, otherBot, thirdBot], states).map((state) => [
      state.botId,
      state.status,
    ]),
  ).toEqual([
    [bot, "idle"],
    [otherBot, "queued"],
    [thirdBot, "idle"],
  ]);

  expect(parseBotGroupMentions("@Triage Bot check this", members)).toEqual([bot]);
  expect(parseBotGroupMentions("@triage and @Triage Bot", members)).toEqual([bot, otherBot]);
  expect(parseBotGroupMentions("@TriageX", members)).toEqual([]);
  expect(
    matchBotGroupMemberMentionCandidates(members, "@triage").map((member) => member.botId),
  ).toEqual([otherBot, bot]);
  expect(matchBotGroupMemberMentionCandidates(members, "").map((member) => member.name)).toEqual([
    "Triage",
    "Triage Bot",
  ]);
});

it("projects and deduplicates personal and group needs_you items for the Inbox", () => {
  const homeThread = ThreadId.make("home-thread");
  const workerThread = ThreadId.make("worker-thread");
  const nativeThread = ThreadId.make("native-thread");
  const groupThread = ThreadId.make("group-thread");
  const liveRequest = RuntimeRequestId.make("req-live");
  const staleRequest = RuntimeRequestId.make("req-stale");
  const groupLiveRequest = RuntimeRequestId.make("req-group-live");
  const groupId = BotGroupId.make("group-1");

  const bots: ReadonlyArray<Bot> = [
    {
      id: bot,
      name: "Ops Bot",
      purpose: "Ops",
      homeProjectId: ProjectId.make("project-1"),
      homeThreadId: homeThread,
      modelSelection: {
        instanceId: ProviderInstanceId.make("codex"),
        model: "gpt-5.4",
      },
      runtimeMode: "approval-required",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  ];

  const groups: ReadonlyArray<BotGroup> = [
    {
      id: groupId,
      name: "Ops Group",
      homeProjectId: ProjectId.make("project-1"),
      memberBotIds: [bot],
      settings: { mentionOnly: false, quietByDefault: true },
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  ];

  const manualItem: BotItem = {
    id: BotItemId.make("item-manual"),
    botId: bot,
    title: "Manual check",
    body: "",
    status: "needs_you",
    waitingReason: "Confirm deploy",
    suggestedReplies: ["Deploy"],
    assignee: "user",
    workerThreadId: workerThread,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T10:00:00.000Z",
  };
  const liveNativeItem: BotItem = {
    id: BotItemId.make("item-live"),
    botId: bot,
    title: "Live approval",
    body: "",
    status: "needs_you",
    waitingReason: "Approve command",
    suggestedReplies: [],
    assignee: "user",
    runtimeRequestId: liveRequest,
    runtimeRequestThreadId: nativeThread,
    requestKind: "approval",
    requestState: "pending",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T12:00:00.000Z",
  };
  const staleNativeItem: BotItem = {
    id: BotItemId.make("item-stale"),
    botId: bot,
    title: "Stale approval",
    body: "",
    status: "needs_you",
    waitingReason: "Approval expired",
    suggestedReplies: [],
    assignee: "user",
    runtimeRequestId: staleRequest,
    runtimeRequestThreadId: nativeThread,
    requestKind: "approval",
    requestState: "stale",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T11:00:00.000Z",
  };
  const waitingItem: BotItem = {
    id: BotItemId.make("item-waiting"),
    botId: bot,
    title: "Waiting",
    body: "",
    status: "waiting",
    waitingReason: "CI",
    suggestedReplies: [],
    assignee: "bot",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T15:00:00.000Z",
  };

  const groupManualItem: BotGroupItem = {
    id: BotGroupItemId.make("group-item-manual"),
    groupId,
    title: "Group check",
    body: "",
    status: "needs_you",
    waitingReason: "Pick owner",
    suggestedReplies: [],
    assignee: { kind: "user" },
    sourceThreadId: groupThread,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T13:00:00.000Z",
  };
  const groupLiveItem: BotGroupItem = {
    id: BotGroupItemId.make("group-item-live"),
    groupId,
    title: "Group live approval",
    body: "",
    status: "needs_you",
    waitingReason: "Approve",
    suggestedReplies: [],
    assignee: { kind: "user" },
    runtimeRequestId: groupLiveRequest,
    runtimeRequestThreadId: groupThread,
    requestKind: "approval",
    requestState: "pending",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T14:00:00.000Z",
  };

  expect(botItemHasLiveRuntimeRequest(liveNativeItem)).toBe(true);
  expect(botItemHasLiveRuntimeRequest(staleNativeItem)).toBe(false);
  expect(botItemHasStaleRuntimeRequest(staleNativeItem)).toBe(true);
  expect(botItemCanResume(liveNativeItem)).toBe(false);
  expect(botItemCanResume(staleNativeItem)).toBe(true);
  expect(botItemCanResume(manualItem)).toBe(true);
  expect(botItemTargetThreadId(manualItem, bots[0])).toBe(workerThread);
  expect(botItemTargetThreadId(waitingItem, bots[0])).toBe(homeThread);

  const selected = selectBotInboxNeedsYouItems({
    bots,
    items: [manualItem, liveNativeItem, staleNativeItem, waitingItem],
    groups,
    groupItems: [groupManualItem, groupLiveItem],
    nativePendingRequestIds: new Set([liveRequest]),
    nativePendingThreadIds: new Set([groupThread]),
  });

  expect(selected.map((entry) => entry.dedupeKey)).toEqual([
    "bot-group-item:group-item-manual",
    "bot-item:item-stale",
    "bot-item:item-manual",
  ]);
  expect(selected[0]).toMatchObject({
    scope: "group",
    group: groups[0],
    bot: null,
    threadId: groupThread,
    hasLiveRuntimeRequest: false,
    isStale: false,
  });
  expect(selected[1]).toMatchObject({
    scope: "personal",
    bot: bots[0],
    group: null,
    threadId: nativeThread,
    hasLiveRuntimeRequest: false,
    isStale: true,
  });

  // Live native items without a matching nativePending* entry still surface if the thread is absent.
  const withoutNativeSets = selectBotInboxNeedsYouItems({
    bots,
    items: [liveNativeItem],
  });
  expect(withoutNativeSets).toHaveLength(1);
  expect(withoutNativeSets[0]?.hasLiveRuntimeRequest).toBe(true);

  // Quiet-thread un-suppression includes manual and stale needs_you threads, not live native ones.
  const unquietThreads = botNeedsYouThreadIds(
    [
      manualItem,
      liveNativeItem,
      staleNativeItem,
      waitingItem,
      {
        botId: bot,
        status: "needs_you",
        runtimeRequestId: undefined,
        requestState: undefined,
        runtimeRequestThreadId: undefined,
        workerThreadId: undefined,
        sourceThreadId: undefined,
      },
    ],
    bots,
  );
  expect([...unquietThreads].toSorted()).toEqual([homeThread, nativeThread, workerThread]);

  const liveOnlyThreads = botNeedsYouThreadIds([liveNativeItem], bots);
  expect(liveOnlyThreads.size).toBe(0);
});

it("returns every bot-owned thread id, supports multi-project bot targets, and builds a newest-first decision ledger", () => {
  const homeId = ThreadId.make("thread-home");
  const workerId = ThreadId.make("thread-worker");
  const scheduledId = ThreadId.make("thread-scheduled");
  const owned = allBotOwnedThreadIds([
    { threadId: homeId },
    { threadId: workerId },
    { threadId: scheduledId },
  ]);
  expect([...owned].sort()).toEqual([homeId, scheduledId, workerId]);

  const p1 = ProjectId.make("project-1");
  const p2 = ProjectId.make("project-2");
  const baseBot: Bot = {
    id: bot,
    name: "Butler",
    purpose: "Helps everywhere",
    homeProjectId: p1,
    managedProjectIds: [p2],
    allProjects: true,
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
    runtimeMode: "approval-required",
    interactionMode: "default",
    workspaceStrategy: { type: "root" },
    homeThreadId: homeId,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
  expect(botCoversProject(baseBot, p2)).toBe(true);
  expect(botUpdateInput(baseBot)).toMatchObject({
    managedProjectIds: [p2],
    allProjects: true,
  });
  expect(botUpdateInput(baseBot, { managedProjectIds: null, allProjects: false })).toMatchObject({
    managedProjectIds: null,
    allProjects: false,
  });

  const p3 = ProjectId.make("project-3");
  const specialistP2: Bot = {
    ...baseBot,
    id: otherBot,
    name: "P2 Specialist",
    homeProjectId: p2,
    managedProjectIds: undefined,
    allProjects: undefined,
  };
  const specialistP3: Bot = {
    ...baseBot,
    id: BotId.make("bot-c"),
    name: "P3 Specialist",
    homeProjectId: p3,
    managedProjectIds: undefined,
    allProjects: undefined,
  };
  const handoffItem = item({
    id: BotItemId.make("item-ledger"),
    botId: bot,
    title: "Deploy release",
    status: "in_progress",
    workerThreadId: workerId,
  });
  // With allProjects on baseBot, both P2 and P3 specialists are eligible when no effectiveProjectId is specified.
  expect(
    botItemHandoffBotTargets(handoffItem, [baseBot, specialistP2, specialistP3]).map((b) => b.id),
  ).toEqual([otherBot, BotId.make("bot-c")]);
  expect(
    botItemHandoffBotTargets(handoffItem, [baseBot, specialistP2, specialistP3], p2).map(
      (b) => b.id,
    ),
  ).toEqual([otherBot]);

  const timeline = buildBotDecisionTimeline({
    items: [handoffItem],
    replies: [
      {
        id: "reply-1",
        itemId: handoffItem.id,
        botId: bot,
        text: "Proceed with canary",
        resolvedRuntimeRequestId: RuntimeRequestId.make("req-42"),
        createdAt: "2026-01-02T03:00:00.000Z",
      },
    ],
    memoryRevisions: [
      {
        revision: 2,
        content: "Remember canary first",
        source: "agent",
        threadId: homeId,
        createdAt: "2026-01-02T04:00:00.000Z",
      },
    ],
    soulRevisions: [
      {
        revision: 1,
        content: "Be concise",
        source: "user",
        createdAt: "2026-01-02T01:00:00.000Z",
      },
    ],
    handoffs: [
      {
        id: BotHandoffId.make("handoff-1"),
        itemId: handoffItem.id,
        botId: bot,
        fromBotId: bot,
        targetBotId: otherBot,
        from: "bot",
        to: "bot",
        status: "delivered",
        note: "Please verify P2",
        targetThreadId: workerId,
        createdAt: "2026-01-02T02:00:00.000Z",
      },
    ],
    botNamesById: new Map([
      [bot, "Butler"],
      [otherBot, "P2 Specialist"],
    ]),
  });

  expect(timeline.map((entry) => entry.kind)).toEqual(["memory", "decision", "handoff", "soul"]);
  expect(timeline[0]).toMatchObject({
    kind: "memory",
    revision: 2,
    source: "agent",
    bytes: 21,
  });
  expect(timeline[1]).toMatchObject({
    kind: "decision",
    itemTitle: "Deploy release",
    replyText: "Proceed with canary",
    answeredRuntimeRequest: true,
    threadId: workerId,
  });
  expect(timeline[2]).toMatchObject({
    kind: "handoff",
    fromLabel: "Butler",
    toLabel: "P2 Specialist",
    note: "Please verify P2",
    status: "delivered",
  });
});

it("builds a chronological oldest-first per-item activity & decisions timeline", () => {
  const workerThread = ThreadId.make("thread-worker-1");
  const sourceThread = ThreadId.make("thread-source-1");
  const otherItemId = BotItemId.make("item-other");
  const targetItem = item({
    id: BotItemId.make("item-timeline"),
    botId: bot,
    title: "Investigate flaky CI",
    status: "needs_you",
    waitingReason: "Approve retry",
    requestKind: "approval",
    requestPrompt: "Run retry script?",
    sourceThreadId: sourceThread,
    workerThreadId: workerThread,
    createdAt: "2026-01-02T09:02:00.000Z",
    updatedAt: "2026-01-02T09:10:00.000Z",
  });

  const makeRun = (overrides: Partial<Omit<BotRun, "id">> & { id: string }): BotRun => ({
    botId: bot,
    sourceKind: "manual",
    commandId: CommandId.make(`cmd-${overrides.id}`),
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
    status: "succeeded",
    startedAt: "2026-01-02T09:03:00.000Z",
    ...overrides,
    id: BotRunId.make(overrides.id),
  });

  const timeline = buildBotItemActivityTimeline({
    item: targetItem,
    botName: "Scout",
    botNamesById: new Map([
      [bot, "Scout"],
      [otherBot, "Reviewer"],
    ]),
    runs: [
      makeRun({
        id: "run-direct",
        itemId: targetItem.id,
        threadId: workerThread,
        status: "succeeded",
        startedAt: "2026-01-02T09:03:00.000Z",
        finishedAt: "2026-01-02T09:06:00.000Z",
      }),
      // Fallback match by workerThreadId when run.itemId is undefined.
      makeRun({
        id: "run-thread-fallback",
        threadId: workerThread,
        status: "failed",
        startedAt: "2026-01-02T09:07:00.000Z",
        finishedAt: "2026-01-02T09:08:00.000Z",
        error: "Exit code 1",
      }),
      // Unrelated run for another item should be filtered out.
      makeRun({
        id: "run-other",
        itemId: otherItemId,
        threadId: workerThread,
        startedAt: "2026-01-02T09:04:00.000Z",
      }),
    ],
    handoffs: [
      {
        id: BotHandoffId.make("handoff-1"),
        itemId: targetItem.id,
        botId: bot,
        fromBotId: bot,
        targetBotId: otherBot,
        from: "bot",
        to: "bot",
        note: "Check test logs",
        createdAt: "2026-01-02T09:05:00.000Z",
      },
      {
        id: BotHandoffId.make("handoff-other"),
        itemId: otherItemId,
        botId: bot,
        from: "bot",
        to: "user",
        createdAt: "2026-01-02T09:05:30.000Z",
      },
    ],
    replies: [
      {
        id: "reply-1",
        itemId: targetItem.id,
        botId: bot,
        text: "Approved, go ahead",
        resolvedRuntimeRequestId: RuntimeRequestId.make("req-1"),
        createdAt: "2026-01-02T09:09:00.000Z",
      },
      {
        id: "reply-other",
        itemId: otherItemId,
        botId: bot,
        text: "Ignored",
        createdAt: "2026-01-02T09:09:30.000Z",
      },
    ],
  });

  expect(timeline.map((entry) => entry.kind)).toEqual([
    "created",
    "worker_started",
    "handoff",
    "worker_completed",
    "worker_started",
    "worker_failed",
    "decision",
    "request_waiting",
  ]);
  expect(timeline[0]).toMatchObject({
    kind: "created",
    actorLabel: "Scout",
    summary: "Created item",
    threadId: sourceThread,
  });
  expect(timeline[2]).toMatchObject({
    kind: "handoff",
    actorLabel: "Scout",
    summary: "Handed off to Reviewer",
    detail: "Check test logs",
  });
  expect(timeline[5]).toMatchObject({
    kind: "worker_failed",
    summary: "Worker failed",
    detail: "Exit code 1",
    runId: BotRunId.make("run-thread-fallback"),
  });
  expect(timeline[6]).toMatchObject({
    kind: "decision",
    actorLabel: "You",
    summary: "Approved / Answered",
    detail: "Approved, go ahead",
  });
  expect(timeline[7]).toMatchObject({
    kind: "request_waiting",
    actorLabel: "Scout",
    summary: "Waiting for approval",
    detail: "Run retry script?",
    threadId: workerThread,
  });
});

it("builds the ordered virtual bot folder entries with sorted skills", () => {
  const entries = buildBotFolderEntries({
    soul: { content: "Be direct 🚀", revision: 3 },
    memory: { content: "Notes", revision: 7 },
    skills: [
      { name: "z-deploy", sizeBytes: 420 },
      { name: "a-triage", sizeBytes: 128 },
    ],
    decisionCount: 5,
  });

  expect(entries.map((entry) => [entry.id, entry.path, entry.kind])).toEqual([
    ["soul", "SOUL.md", "soul"],
    ["memory", "MEMORY.md", "memory"],
    ["skill:a-triage", "skills/a-triage/SKILL.md", "skill"],
    ["skill:z-deploy", "skills/z-deploy/SKILL.md", "skill"],
    ["decisions", "decisions-log", "decisions"],
    ["config", "bot-config", "config"],
  ]);
  expect(entries[0]).toMatchObject({ revision: 3, byteLength: 14 });
  expect(entries[1]).toMatchObject({ revision: 7, byteLength: 5 });
  expect(entries[2]).toMatchObject({ skillName: "a-triage", byteLength: 128 });
  expect(entries[4]).toMatchObject({ count: 5 });

  expect(isBotFolderEntryId("soul")).toBe(true);
  expect(isBotFolderEntryId("skill:triage")).toBe(true);
  expect(isBotFolderEntryId("skill:")).toBe(false);
  expect(isBotFolderEntryId("unknown")).toBe(false);
});

it("resolves worker-to-bot ownership and linked item for a thread", () => {
  const homeThread = ThreadId.make("thread-home-own");
  const workerThread = ThreadId.make("thread-worker-own");
  const requestThread = ThreadId.make("thread-request-own");
  const unownedThread = ThreadId.make("thread-unowned");

  const ownerBot: Bot = {
    id: bot,
    name: "Scout",
    purpose: "Watch repo",
    homeProjectId: ProjectId.make("project-1"),
    homeThreadId: homeThread,
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
    runtimeMode: "approval-required",
    interactionMode: "default",
    workspaceStrategy: { type: "root" },
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };

  const associations: ReadonlyArray<BotThreadAssociation> = [
    association(bot, homeThread, "home", "2026-01-01T00:00:00.000Z"),
    association(bot, workerThread, "worker", "2026-01-02T00:00:00.000Z"),
    association(bot, requestThread, "worker", "2026-01-03T00:00:00.000Z"),
  ];

  const doneWorkerItem = item({
    id: BotItemId.make("item-done"),
    botId: bot,
    status: "done",
    workerThreadId: workerThread,
    updatedAt: "2026-01-04T00:00:00.000Z",
  });
  const activeWorkerItem = item({
    id: BotItemId.make("item-active"),
    botId: bot,
    status: "in_progress",
    workerThreadId: workerThread,
    updatedAt: "2026-01-03T00:00:00.000Z",
  });
  const requestItem = item({
    id: BotItemId.make("item-request"),
    botId: bot,
    status: "needs_you",
    waitingReason: "Confirm",
    runtimeRequestThreadId: requestThread,
  });

  // Prefers active (non-terminal) item when multiple items share a worker thread.
  expect(
    findBotThreadOwnership({
      threadId: workerThread,
      bots: [ownerBot],
      associations,
      items: [doneWorkerItem, activeWorkerItem],
    }),
  ).toEqual({
    bot: ownerBot,
    association: associations[1],
    item: activeWorkerItem,
  });

  // Matches runtimeRequestThreadId as well.
  expect(
    findBotThreadOwnership({
      threadId: requestThread,
      bots: [ownerBot],
      associations,
      items: [requestItem],
    })?.item?.id,
  ).toBe(requestItem.id);

  // Home thread has no linked item.
  expect(
    findBotThreadOwnership({
      threadId: homeThread,
      bots: [ownerBot],
      associations,
      items: [activeWorkerItem],
    }),
  ).toEqual({
    bot: ownerBot,
    association: associations[0],
    item: null,
  });

  expect(
    findBotThreadOwnership({
      threadId: unownedThread,
      bots: [ownerBot],
      associations,
      items: [activeWorkerItem],
    }),
  ).toBeNull();
});

it("computes cross-bot handoff compatibility symmetrically and allows replying to open/in_progress items", () => {
  const projectA = ProjectId.make("project-a");
  const projectB = ProjectId.make("project-b");
  const baseFields: Omit<Bot, "id" | "name" | "homeProjectId" | "managedProjectIds"> = {
    purpose: "Helper",
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
    runtimeMode: "full-access",
    interactionMode: "default",
    workspaceStrategy: { type: "root" },
    homeThreadId: null,
    settings: {},
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
  const butler: Bot = {
    ...baseFields,
    id: BotId.make("bot-butler"),
    name: "Butler",
    homeProjectId: projectA,
    managedProjectIds: [projectB],
  };
  const specialistB: Bot = {
    ...baseFields,
    id: BotId.make("bot-b"),
    name: "Specialist B",
    homeProjectId: projectB,
  };

  // Without an effectiveProjectId, Butler (covers projectB) can hand off to Specialist B (home projectB).
  expect(canHandoffBotItemBetween(butler, specialistB)).toBe(true);
  expect(
    botItemHandoffBotTargets({ botId: butler.id, status: "in_progress" }, [
      butler,
      specialistB,
    ]).map((entry) => entry.id),
  ).toEqual([specialistB.id]);

  // With effectiveProjectId=projectA, Specialist B does not cover projectA.
  expect(canHandoffBotItemBetween(butler, specialistB, projectA)).toBe(false);
  expect(
    botItemHandoffBotTargets(
      { botId: butler.id, status: "in_progress" },
      [butler, specialistB],
      projectA,
    ),
  ).toEqual([]);

  expect(botItemCanReply({ status: "open" })).toBe(true);
  expect(botItemCanReply({ status: "in_progress" })).toBe(true);
  expect(botItemCanReply({ status: "waiting" })).toBe(true);
  expect(botItemCanReply({ status: "needs_you" })).toBe(true);
  expect(botItemCanReply({ status: "done" })).toBe(false);
  expect(botItemCanReply({ status: "closed" })).toBe(false);
});

it("resolves a group's main room with fallback to the first available room", () => {
  const room1 = { id: BotGroupRoomId.make("room-1"), name: "General" };
  const room2 = { id: BotGroupRoomId.make("room-2"), name: "Triage" };

  expect(resolveBotGroupMainRoom({ mainRoomId: room2.id }, [room1, room2])).toBe(room2);
  expect(
    resolveBotGroupMainRoom({ mainRoomId: BotGroupRoomId.make("room-deleted") }, [room1, room2]),
  ).toBe(room1);
  expect(resolveBotGroupMainRoom({}, [room1, room2])).toBe(room1);
  expect(resolveBotGroupMainRoom(null, [room1, room2])).toBe(room1);
  expect(resolveBotGroupMainRoom({ mainRoomId: room1.id }, [])).toBeNull();
});
