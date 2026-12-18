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
  type BotGroup,
  type BotGroupItem,
  type BotGroupItemHandoff,
  type BotGroupRoom,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  WHOLE_GROUP_ROOM_VALUE,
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
          waitingReason: "stale",
          suggestedRepliesText: "stale reply",
          assignee: botId("grace"),
        },
        groupId,
        "request-3",
      ),
    ).toEqual({
      groupId,
      clientRequestId: "request-3",
      title: "Triage",
      body: "",
      status: "open",
      assignee: { kind: "bot", botId: botId("grace") },
    });
    expect(botGroupItemDraftToUpsertInput(emptyBotGroupItemDraft(), groupId)).toBeNull();
  });

  it("changes status while preserving fields and requiring a waiting reason", () => {
    const waiting = item();
    expect(botGroupItemStatusChangeInput(waiting, "in_progress")).toMatchObject({
      id: waiting.id,
      status: "in_progress",
      title: waiting.title,
      assignee: waiting.assignee,
    });
    expect(botGroupItemStatusChangeInput(waiting, "in_progress")).not.toHaveProperty(
      "waitingReason",
    );
    expect(botGroupItemStatusChangeInput(item({ waitingReason: undefined }), "waiting")).toBeNull();
    expect(botGroupItemStatusChangeInput(waiting, "needs_you")).toMatchObject({
      status: "needs_you",
      waitingReason: "Need approval",
    });
  });

  it("computes handoff targets for user and member bots", () => {
    expect(
      botGroupItemHandoffTargets({ status: "open", assignee: { kind: "user" } }, members),
    ).toEqual([
      { kind: "bot", botId: botId("grace") },
      { kind: "bot", botId: botId("ada") },
      { kind: "bot", botId: botId("lin") },
    ]);
    expect(
      botGroupItemHandoffTargets(
        { status: "in_progress", assignee: { kind: "bot", botId: botId("ada") } },
        members,
      ),
    ).toEqual([
      { kind: "user" },
      { kind: "bot", botId: botId("grace") },
      { kind: "bot", botId: botId("lin") },
    ]);
    expect(
      botGroupItemHandoffTargets({ status: "done", assignee: { kind: "user" } }, members),
    ).toEqual([]);
    expect(
      botGroupItemHandoffTargets({ status: "closed", assignee: { kind: "user" } }, members),
    ).toEqual([]);
  });

  it("groups items into sections and orders handoff history", () => {
    const sections = groupBotGroupItems([
      item({
        id: BotGroupItemId.make("open"),
        status: "open",
        updatedAt: "2026-01-01T00:00:01.000Z",
      }),
      item({
        id: BotGroupItemId.make("progress"),
        status: "in_progress",
        updatedAt: "2026-01-01T00:00:03.000Z",
      }),
      item({
        id: BotGroupItemId.make("waiting"),
        status: "waiting",
        updatedAt: "2026-01-01T00:00:02.000Z",
      }),
      item({
        id: BotGroupItemId.make("needs"),
        status: "needs_you",
        updatedAt: "2026-01-01T00:00:02.000Z",
      }),
      item({
        id: BotGroupItemId.make("done"),
        status: "done",
        updatedAt: "2026-01-01T00:00:04.000Z",
      }),
      item({
        id: BotGroupItemId.make("closed"),
        status: "closed",
        updatedAt: "2026-01-01T00:00:05.000Z",
      }),
    ]);
    expect(sections.needsYou.map((entry) => entry.id)).toEqual(["needs"]);
    expect(sections.inProgress.map((entry) => entry.id)).toEqual(["progress"]);
    expect(sections.waiting.map((entry) => entry.id)).toEqual(["waiting"]);
    expect(sections.planned.map((entry) => entry.id)).toEqual(["open"]);
    expect(sections.closed.map((entry) => entry.id)).toEqual(["closed", "done"]);

    const handoffs = botGroupHandoffsByItem([
      handoff("h2", "item-1", "2026-01-01T00:00:02.000Z", "grace"),
      handoff("h1", "item-1", "2026-01-01T00:00:02.000Z", "ada"),
      handoff("h3", "item-2", "2026-01-01T00:00:01.000Z", "lin"),
    ]);
    expect(handoffs.get(BotGroupItemId.make("item-1"))?.map((entry) => entry.id)).toEqual([
      "h1",
      "h2",
    ]);
    expect(handoffs.get(BotGroupItemId.make("item-2"))?.map((entry) => entry.id)).toEqual(["h3"]);
  });
});
