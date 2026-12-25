import {
  BOT_GROUP_MAX_MEMBERS,
  BOT_GROUP_NAME_MAX_CHARS,
  BOT_ITEM_BODY_MAX_CHARS,
  BOT_ITEM_SUGGESTED_REPLY_MAX_CHARS,
  BOT_ITEM_TITLE_MAX_CHARS,
  BOT_ITEM_WAITING_REASON_MAX_CHARS,
  BotGroupId,
  BotGroupItemHandoffId,
  BotGroupItemId,
  BotGroupRoomId,
  BotId,
  ProjectId,
  ProviderInstanceId,
  ScheduledTaskId,
  type BotGroup,
  type BotGroupItem,
  type BotGroupItemHandoff,
  type BotGroupRoom,
  type ScheduledTask,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  WHOLE_GROUP_ROOM_VALUE,
  botGroupAutomationDraftIssue,
  botGroupAutomationDraftIssues,
  botGroupAutomationDraftToUpsertInput,
  botGroupAutomationToDraft,
  botGroupDraftIssues,
  botGroupDraftToUpsertInput,
  botGroupFollowUpPolicyOptions,
  botGroupHandoffsByItem,
  botGroupItemDraftIssues,
  botGroupItemDraftToUpsertInput,
  botGroupItemHandoffTargets,
  botGroupItemStatusChangeInput,
  botGroupItemToDraft,
  botGroupMessageMentionIds,
  botGroupRoomDraftIssues,
  botGroupRoomDraftToUpsertInput,
  botGroupRoomToDraft,
  botGroupToDraft,
  emptyBotGroupAutomationDraft,
  emptyBotGroupDraft,
  emptyBotGroupItemDraft,
  emptyBotGroupRoomDraft,
  groupBotGroupItems,
  parsedBotGroupSuggestedReplies,
  summarizeBotGroupMemberExecutionStates,
} from "./botGroups.logic";

const botId = (id: string) => BotId.make(id);
const groupId = BotGroupId.make("group-1");
const projectId = ProjectId.make("project-1");
const roomId = BotGroupRoomId.make("room-1");

const bots = [
  { id: botId("ada"), name: "Ada" },
  { id: botId("grace"), name: "Grace" },
  { id: botId("lin"), name: "Lin" },
];
const members = [
  { botId: botId("grace"), name: "Grace", addedAt: "2026-01-01T00:00:00.000Z" },
  { botId: botId("ada"), name: "Ada", addedAt: "2026-01-01T00:00:00.000Z" },
  { botId: botId("lin"), name: "Lin", addedAt: "2026-01-01T00:00:00.000Z" },
];
const group: BotGroup = {
  id: groupId,
  name: "Launch",
  homeProjectId: projectId,
  memberBotIds: [botId("ada"), botId("grace")],
  settings: { mentionOnly: true, quietByDefault: false, followUpPolicy: "queue" },
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};
const room: BotGroupRoom = {
  id: roomId,
  groupId,
  name: "Launch room",
  settings: { followUpPolicy: "steer" },
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};
const item = (overrides: Partial<BotGroupItem> = {}): BotGroupItem => ({
  id: BotGroupItemId.make("item-1"),
  groupId,
  roomId,
  title: "Ship release",
  body: "Cut the release candidate",
  status: "waiting",
  waitingReason: "Need approval",
  suggestedReplies: ["Approve", "Hold"],
  assignee: { kind: "bot", botId: botId("ada") },
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});
const task: ScheduledTask = {
  id: ScheduledTaskId.make("task-1"),
  title: "Daily stand-up",
  prompt: "Summarize the room.",
  enabled: true,
  schedule: { type: "cron", expression: "0 9 * * 1-5", timeZone: "UTC" },
  projectId,
  botId: botId("ada"),
  groupId,
  roomId,
  threadId: null,
  sendMode: "queue",
  workspaceStrategy: { type: "root" },
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
  runtimeMode: "full-access",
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
};

function handoff(
  id: string,
  itemId: string,
  createdAt: string,
  toBotId: string,
): BotGroupItemHandoff {
  return {
    id: BotGroupItemHandoffId.make(id),
    itemId: BotGroupItemId.make(itemId),
    groupId,
    from: { kind: "user" },
    to: { kind: "bot", botId: botId(toBotId) },
    createdAt,
  };
}

describe("bot group drafts", () => {
  it("round-trips a group into a draft and sends server-shaped upsert input", () => {
    const draft = botGroupToDraft(group);
    expect(draft).toMatchObject({
      editingId: "group-1",
      name: "Launch",
      homeProjectId: "project-1",
      memberBotIds: ["ada", "grace"],
      mentionOnly: true,
      quietByDefault: false,
      followUpPolicy: "queue",
      savedFollowUpPolicy: "queue",
    });
    expect(botGroupDraftIssues(draft, bots)).toEqual([]);
    expect(botGroupDraftToUpsertInput(draft)).toEqual({
      id: groupId,
      name: "Launch",
      homeProjectId: projectId,
      memberBotIds: [botId("ada"), botId("grace")],
      settings: { mentionOnly: true, quietByDefault: false, followUpPolicy: "queue" },
    });

    const fresh = {
      ...emptyBotGroupDraft("project-1"),
      name: "  Ops  ",
      memberBotIds: [botId("ada")],
      mentionOnly: false,
      quietByDefault: true,
      followUpPolicy: "steer" as const,
    };
    expect(botGroupDraftToUpsertInput(fresh, "request-1")).toEqual({
      clientRequestId: "request-1",
      name: "Ops",
      homeProjectId: projectId,
      memberBotIds: [botId("ada")],
      settings: { mentionOnly: false, quietByDefault: true, followUpPolicy: "steer" },
    });
    expect(botGroupDraftToUpsertInput({ ...draft, followUpPolicy: "inherit" })).toEqual({
      id: groupId,
      name: "Launch",
      homeProjectId: projectId,
      memberBotIds: [botId("ada"), botId("grace")],
      settings: { mentionOnly: true, quietByDefault: false, followUpPolicy: null },
    });
  });

  it("validates required fields, limits, duplicates, and member name collisions", () => {
    const base = emptyBotGroupDraft("");
    expect(botGroupDraftIssues(base, bots)).toEqual(["name_required", "project_required"]);
    expect(
      botGroupDraftIssues(
        { ...base, name: "x".repeat(BOT_GROUP_NAME_MAX_CHARS + 1), homeProjectId: "project-1" },
        bots,
      ),
    ).toEqual(["name_too_long"]);
    expect(
      botGroupDraftIssues(
        {
          ...base,
          name: "Ops",
          homeProjectId: "project-1",
          memberBotIds: [botId("ada"), botId("ada")],
        },
        bots,
      ),
    ).toEqual(["duplicate_members"]);
    expect(
      botGroupDraftIssues(
        {
          ...base,
          name: "Ops",
          homeProjectId: "project-1",
          memberBotIds: [botId("ada"), botId("missing")],
        },
        bots,
      ),
    ).toEqual(["unknown_member"]);
    expect(
      botGroupDraftIssues(
        {
          ...base,
          name: "Ops",
          homeProjectId: "project-1",
          memberBotIds: [botId("a"), botId("b")],
        },
        [
          { id: botId("a"), name: "Ada" },
          { id: botId("b"), name: " ada " },
        ],
      ),
    ).toEqual(["duplicate_member_names"]);

    const manyBots = Array.from({ length: BOT_GROUP_MAX_MEMBERS + 1 }, (_, index) => ({
      id: botId(`bot-${index}`),
      name: `Bot ${index}`,
    }));
    expect(
      botGroupDraftIssues(
        {
          ...base,
          name: "Ops",
          homeProjectId: "project-1",
          memberBotIds: manyBots.map((bot) => bot.id),
        },
        manyBots,
      ),
    ).toEqual(["too_many_members"]);

    expect(
      botGroupDraftIssues({ ...botGroupToDraft(group), followUpPolicy: "inherit" }, bots),
    ).toEqual([]);
    expect(botGroupFollowUpPolicyOptions({ savedFollowUpPolicy: "queue" })).toEqual([
      "inherit",
      "steer",
      "queue",
    ]);
    expect(botGroupFollowUpPolicyOptions({ savedFollowUpPolicy: undefined })).toEqual([
      "inherit",
      "steer",
      "queue",
    ]);
    expect(botGroupDraftToUpsertInput(base)).toBeNull();
    expect(botGroupDraftToUpsertInput({ ...base, name: "Ops" })).toBeNull();
  });
});

describe("bot group room drafts", () => {
  it("round-trips rooms, clears overrides with empty settings, and validates names", () => {
    const draft = botGroupRoomToDraft(room);
    expect(draft).toEqual({
      editingId: "room-1",
      name: "Launch room",
      followUpPolicy: "steer",
    });
    expect(botGroupRoomDraftIssues(draft)).toEqual([]);
    expect(botGroupRoomDraftToUpsertInput(draft, groupId)).toEqual({
      id: roomId,
      groupId,
      name: "Launch room",
      settings: { followUpPolicy: "steer" },
    });
    expect(
      botGroupRoomDraftToUpsertInput({ ...draft, followUpPolicy: "inherit" }, groupId),
    ).toEqual({
      id: roomId,
      groupId,
      name: "Launch room",
      settings: { followUpPolicy: null },
    });
    expect(
      botGroupRoomDraftToUpsertInput(
        { ...emptyBotGroupRoomDraft(), name: "  Triage  ", followUpPolicy: "queue" },
        groupId,
        "request-2",
      ),
    ).toEqual({
      clientRequestId: "request-2",
      groupId,
      name: "Triage",
      settings: { followUpPolicy: "queue" },
    });
    expect(botGroupRoomDraftIssues(emptyBotGroupRoomDraft())).toEqual(["name_required"]);
    expect(
      botGroupRoomDraftIssues({ ...draft, name: "x".repeat(BOT_GROUP_NAME_MAX_CHARS + 1) }),
    ).toEqual(["name_too_long"]);
    expect(botGroupRoomDraftToUpsertInput(emptyBotGroupRoomDraft(), groupId)).toBeNull();
    expect(WHOLE_GROUP_ROOM_VALUE.trim()).toBe("whole-group");
  });
});

describe("bot group messages", () => {
  it("merges parsed and explicit mentions in member order", () => {
    expect(botGroupMessageMentionIds("Hi @Ada, check with @Grace and @Lin!", members, [])).toEqual([
      botId("grace"),
      botId("ada"),
      botId("lin"),
    ]);
    expect(botGroupMessageMentionIds("Hi @Ada", members, [botId("lin"), botId("ada")])).toEqual([
      botId("ada"),
      botId("lin"),
    ]);
    expect(botGroupMessageMentionIds("@Ada2 no match", members, [])).toEqual([]);
    expect(botGroupMessageMentionIds("@Ada @ADA", members, [])).toEqual([botId("ada")]);
    expect(botGroupMessageMentionIds("@Unknown", members, [botId("missing")])).toEqual([]);
  });
});

describe("bot group member execution summary", () => {
  it("fills idle members and uses the newest state per bot", () => {
    const summary = summarizeBotGroupMemberExecutionStates(
      [botId("a"), botId("b"), botId("c"), botId("d"), botId("e")],
      [
        { botId: botId("a"), status: "queued", updatedAt: "2026-01-01T00:00:01.000Z" },
        { botId: botId("a"), status: "running", updatedAt: "2026-01-01T00:00:02.000Z" },
        { botId: botId("b"), status: "waiting", updatedAt: "2026-01-01T00:00:01.000Z" },
        { botId: botId("c"), status: "needs_you", updatedAt: "2026-01-01T00:00:01.000Z" },
        { botId: botId("d"), status: "queued", updatedAt: "2026-01-01T00:00:01.000Z" },
        { botId: botId("missing"), status: "running" },
      ],
    );
    expect(summary).toEqual({
      total: 5,
      idle: 1,
      queued: 1,
      running: 1,
      needsYou: 1,
      waiting: 1,
      busy: 4,
    });
  });
});

describe("bot group item drafts", () => {
  it("round-trips items and maps user and bot assignees", () => {
    expect(botGroupItemToDraft(item())).toEqual({
      editingId: "item-1",
      roomId: "room-1",
      title: "Ship release",
      body: "Cut the release candidate",
      status: "waiting",
      waitingReason: "Need approval",
      suggestedRepliesText: "Approve\nHold",
      assignee: "ada",
    });
    expect(
      botGroupItemToDraft(
        item({
          roomId: undefined,
          waitingReason: undefined,
          suggestedReplies: [],
          assignee: { kind: "user" },
        }),
      ),
    ).toMatchObject({
      roomId: "",
      waitingReason: "",
      suggestedRepliesText: "",
      assignee: "user",
    });
  });

  it("validates waiting fields only when the item is waiting", () => {
    const base = emptyBotGroupItemDraft("room-1");
    expect(botGroupItemDraftIssues(base)).toEqual(["title_required"]);
    expect(
      botGroupItemDraftIssues({ ...base, title: "x".repeat(BOT_ITEM_TITLE_MAX_CHARS + 1) }),
    ).toEqual(["title_too_long"]);
    expect(
      botGroupItemDraftIssues({
        ...base,
        title: "Item",
        body: "x".repeat(BOT_ITEM_BODY_MAX_CHARS + 1),
      }),
    ).toEqual(["body_too_long"]);
    expect(botGroupItemDraftIssues({ ...base, title: "Item", status: "waiting" })).toEqual([
      "waiting_reason_required",
    ]);
    expect(
      botGroupItemDraftIssues({
        ...base,
        title: "Item",
        status: "needs_you",
        waitingReason: "x".repeat(BOT_ITEM_WAITING_REASON_MAX_CHARS + 1),
      }),
    ).toEqual(["waiting_reason_too_long"]);
    const sixReplies = Array.from({ length: 6 }, (_, index) => `Reply ${index}`).join("\n");
    expect(
      botGroupItemDraftIssues({
        ...base,
        title: "Item",
        status: "waiting",
        waitingReason: "Need input",
        suggestedRepliesText: sixReplies,
      }),
    ).toEqual(["too_many_replies"]);
    expect(
      botGroupItemDraftIssues({
        ...base,
        title: "Item",
        status: "waiting",
        waitingReason: "Need input",
        suggestedRepliesText: "x".repeat(BOT_ITEM_SUGGESTED_REPLY_MAX_CHARS + 1),
      }),
    ).toEqual(["reply_too_long"]);
    expect(
      botGroupItemDraftIssues({
        ...base,
        title: "Item",
        status: "open",
        suggestedRepliesText: sixReplies,
      }),
    ).toEqual([]);
    expect(parsedBotGroupSuggestedReplies(" Yes \n\n No ")).toEqual(["Yes", "No"]);
  });

  it("builds waiting and non-waiting upsert input and request ids", () => {
    const draft = botGroupItemToDraft(item());
    expect(botGroupItemDraftToUpsertInput(draft, groupId)).toEqual({
      groupId,
      roomId,
      id: item().id,
      title: "Ship release",
      body: "Cut the release candidate",
      status: "waiting",
      waitingReason: "Need approval",
      suggestedReplies: ["Approve", "Hold"],
      assignee: { kind: "bot", botId: botId("ada") },
    });
    expect(
      botGroupItemDraftToUpsertInput(
        {
          ...emptyBotGroupItemDraft("", "user"),
          title: "  Triage  ",
          status: "open",
        },
        groupId,
        "request-3",
      ),
    ).toEqual({
      clientRequestId: "request-3",
      groupId,
      title: "Triage",
      body: "",
      status: "open",
      assignee: { kind: "user" },
    });
    expect(botGroupItemDraftToUpsertInput(emptyBotGroupItemDraft(), groupId)).toBeNull();
  });

  it("quick-changes status, lists handoff targets, groups items, and maps handoffs", () => {
    const waitingItem = item();
    const closedInput = botGroupItemStatusChangeInput(waitingItem, "closed");
    expect(closedInput).toMatchObject({ id: waitingItem.id, status: "closed" });
    expect(closedInput).not.toHaveProperty("waitingReason");
    expect(
      botGroupItemStatusChangeInput(
        item({ waitingReason: undefined, status: "in_progress" }),
        "waiting",
      ),
    ).toBeNull();
    expect(botGroupItemHandoffTargets(waitingItem, members)).toEqual([
      { kind: "user" },
      { kind: "bot", botId: botId("grace") },
      { kind: "bot", botId: botId("lin") },
    ]);
    expect(
      botGroupItemHandoffTargets(item({ status: "closed", assignee: { kind: "user" } }), members),
    ).toEqual([]);
    const older = item({
      id: BotGroupItemId.make("item-2"),
      status: "in_progress",
      updatedAt: "2025-12-31T00:00:00.000Z",
    });
    const closed = item({
      id: BotGroupItemId.make("item-3"),
      status: "done",
      updatedAt: "2026-01-02T00:00:00.000Z",
    });
    const sections = groupBotGroupItems([waitingItem, older, closed]);
    expect(sections.waiting.map((entry) => entry.id)).toEqual([waitingItem.id]);
    expect(sections.inProgress.map((entry) => entry.id)).toEqual([older.id]);
    expect(sections.closed.map((entry) => entry.id)).toEqual([closed.id]);

    const byItem = botGroupHandoffsByItem([
      handoff("handoff-2", "item-1", "2026-01-02T00:00:00.000Z", "lin"),
      handoff("handoff-1", "item-1", "2026-01-01T00:00:00.000Z", "grace"),
    ]);
    expect(byItem.get(item().id)?.map((entry) => entry.id)).toEqual([
      BotGroupItemHandoffId.make("handoff-1"),
      BotGroupItemHandoffId.make("handoff-2"),
    ]);
  });
});

describe("bot group automation drafts", () => {
  it("creates, round-trips, and converts drafts into group task upserts", () => {
    const empty = emptyBotGroupAutomationDraft("ada", "room-1");
    expect(empty).toMatchObject({
      task: null,
      title: "",
      prompt: "",
      enabled: true,
      memberBotId: "ada",
      roomId: "room-1",
      schedule: { mode: "interval", intervalMinutes: "60" },
    });
    const draft = botGroupAutomationToDraft(task);
    expect(draft).toMatchObject({
      task,
      title: "Daily stand-up",
      prompt: "Summarize the room.",
      enabled: true,
      memberBotId: "ada",
      roomId: "room-1",
      schedule: { mode: "cron", cronExpression: "0 9 * * 1-5", timeZone: "UTC" },
    });
    expect(botGroupAutomationDraftIssues(draft, members, [room])).toEqual([]);
    expect(botGroupAutomationDraftToUpsertInput(draft, groupId)).toEqual({
      id: task.id,
      requireExisting: true,
      title: "Daily stand-up",
      prompt: "Summarize the room.",
      enabled: true,
      schedule: { type: "cron", expression: "0 9 * * 1-5", timeZone: "UTC" },
      botId: botId("ada"),
      groupId,
      roomId,
      capabilities: ["cron", "rrule", "precheck"],
      creationSource: "mobile",
    });

    const fresh = {
      ...emptyBotGroupAutomationDraft("ada", ""),
      title: "  Check in  ",
      prompt: "  Say hello  ",
      enabled: false,
      schedule: { ...empty.schedule, mode: "fixed_time" as const, timeOfDay: "09:30" },
    };
    expect(botGroupAutomationDraftToUpsertInput(fresh, groupId)).toEqual({
      title: "Check in",
      prompt: "Say hello",
      enabled: false,
      schedule: { type: "fixed_time", timeOfDay: "09:30", weekdays: [1, 2, 3, 4, 5] },
      botId: botId("ada"),
      groupId,
      roomId: null,
      capabilities: ["cron", "rrule", "precheck"],
      creationSource: "mobile",
    });
  });

  it("validates required fields, membership, room, schedules, and precheck", () => {
    const base = emptyBotGroupAutomationDraft("", "");
    expect(botGroupAutomationDraftIssues(base, members, [room])).toEqual([
      "title_required",
      "prompt_required",
      "member_required",
    ]);
    const ready = {
      ...base,
      title: "Check in",
      prompt: "Say hello",
      memberBotId: "ada",
    };
    expect(
      botGroupAutomationDraftIssue({ ...ready, memberBotId: "missing" }, members, [room]),
    ).toBe("member_required");
    expect(botGroupAutomationDraftIssue({ ...ready, roomId: "missing" }, members, [room])).toBe(
      "room_unknown",
    );
    expect(
      botGroupAutomationDraftIssue(
        { ...ready, schedule: { ...ready.schedule, mode: "interval", intervalMinutes: "0" } },
        members,
        [room],
      ),
    ).toBe("interval_invalid");
    expect(
      botGroupAutomationDraftIssue(
        { ...ready, schedule: { ...ready.schedule, mode: "cron", cronExpression: "bad" } },
        members,
        [room],
      ),
    ).toBe("cron_invalid");
    expect(
      botGroupAutomationDraftIssue(
        {
          ...ready,
          schedule: {
            ...ready.schedule,
            mode: "cron",
            cronExpression: "0 9 * * *",
            timeZone: "Mars/Olympus",
          },
        },
        members,
        [room],
      ),
    ).toBe("time_zone_invalid");
    expect(
      botGroupAutomationDraftIssue(
        {
          ...ready,
          schedule: { ...ready.schedule, mode: "rrule", rruleExpression: "FREQ=WEEKLY" },
        },
        members,
        [room],
      ),
    ).toBe("rrule_invalid");
    expect(
      botGroupAutomationDraftIssue(
        { ...ready, schedule: { ...ready.schedule, mode: "once", runAt: "" } },
        members,
        [room],
      ),
    ).toBe("run_time_required");
    expect(
      botGroupAutomationDraftIssue(
        { ...ready, schedule: { ...ready.schedule, mode: "fixed_time", weekdays: [] } },
        members,
        [room],
      ),
    ).toBe("weekdays_required");
    expect(
      botGroupAutomationDraftIssue(
        {
          ...ready,
          schedule: { ...ready.schedule, precheckEnabled: true, precheckCommand: " " },
        },
        members,
        [room],
      ),
    ).toBe("precheck_command_required");
    expect(
      botGroupAutomationDraftIssue(
        {
          ...ready,
          schedule: {
            ...ready.schedule,
            precheckEnabled: true,
            precheckCommand: "test -f ready",
            precheckTimeoutMs: "10",
          },
        },
        members,
        [room],
      ),
    ).toBe("precheck_timeout_invalid");
    expect(
      botGroupAutomationDraftToUpsertInput(
        { ...ready, schedule: { ...ready.schedule, mode: "interval", intervalMinutes: "0" } },
        groupId,
      ),
    ).toBeNull();
  });

  it("sets and clears precheck values in the upsert patch", () => {
    const draft = botGroupAutomationToDraft({
      ...task,
      precheck: { command: "test -f ready", timeoutMs: 5_000, maxOutputBytes: 4_096 },
    });
    expect(
      botGroupAutomationDraftToUpsertInput(
        {
          ...draft,
          schedule: {
            ...draft.schedule,
            precheckEnabled: true,
            precheckCommand: "npm test",
            precheckTimeoutMs: "9000",
            precheckMaxOutputBytes: "",
          },
        },
        groupId,
      ),
    ).toMatchObject({
      precheck: { command: "npm test", timeoutMs: 9_000 },
    });
    expect(
      botGroupAutomationDraftToUpsertInput(
        { ...draft, schedule: { ...draft.schedule, precheckEnabled: false } },
        groupId,
      ),
    ).toMatchObject({ precheck: null });
  });
});
