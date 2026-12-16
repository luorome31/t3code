import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";

import {
  BOT_ITEM_SUGGESTED_REPLIES_MAX,
  BOT_ITEM_SUGGESTED_REPLY_MAX_CHARS,
  BOT_MEMORY_APPEND_MAX_CHARS,
  BOT_SOUL_MAX_CHARS,
  Bot,
  BotAgentSwitchInput,
  BotAgentSwitchServiceInput,
  BotError,
  BotGroup,
  BotGroupItem,
  BotGroupItemUpsertInput,
  BotGroupMentionInput,
  BotGroupMessageSendInput,
  BotGroupRoom,
  BotGroupRoomUpsertInput,
  BotGroupUpsertInput,
  BotHomeFileWriteInput,
  BotItem,
  BotItemUpsertInput,
  BotMemoryAppendInput,
  BotMentionInput,
  BotRun,
  BotRunListInput,
  BotSendInput,
  BotThreadAssociation,
  BotUpsertInput,
  botModelSelectionEquals,
} from "./bot.ts";
import { ProviderInstanceId } from "./providerInstance.ts";
import {
  BotGroupId,
  BotGroupItemId,
  BotGroupMessageId,
  BotGroupRoomId,
  BotId,
  BotItemId,
} from "./baseSchemas.ts";
import { ScheduledTask, ScheduledTaskUpsertInput } from "./scheduledTask.ts";

const decodeBotId = Schema.decodeUnknownSync(BotId);
const decodeBotSendInput = Schema.decodeSync(BotSendInput);
const decodeBotSendInputUnknown = Schema.decodeUnknownSync(BotSendInput);
const decodeBotUpsertInputUnknown = Schema.decodeUnknownSync(BotUpsertInput);
const decodeBotHomeFileWriteInput = Schema.decodeSync(BotHomeFileWriteInput);
const decodeBotMemoryAppendInput = Schema.decodeSync(BotMemoryAppendInput);
const decodeBotUpsertInput = Schema.decodeSync(BotUpsertInput);
const decodeScheduledTask = Schema.decodeSync(ScheduledTask);
const decodeScheduledTaskUpsertInput = Schema.decodeSync(ScheduledTaskUpsertInput);
const decodeBotItem = Schema.decodeSync(BotItem);
const decodeBotItemUpsertInput = Schema.decodeSync(BotItemUpsertInput);
const decodeBotItemUpsertInputUnknown = Schema.decodeUnknownSync(BotItemUpsertInput);
const decodeBotMentionInputUnknown = Schema.decodeUnknownSync(BotMentionInput);
const decodeBotAgentSwitchInputUnknown = Schema.decodeUnknownSync(BotAgentSwitchInput);
const decodeBotAgentSwitchServiceInput = Schema.decodeUnknownSync(BotAgentSwitchServiceInput);
const decodeBot = Schema.decodeUnknownSync(Bot);
const decodeBotThreadAssociation = Schema.decodeUnknownSync(BotThreadAssociation);
const decodeBotGroupUnknown = Schema.decodeUnknownSync(BotGroup);
const decodeBotGroupUpsertInputUnknown = Schema.decodeUnknownSync(BotGroupUpsertInput);
const decodeBotGroupRoomUnknown = Schema.decodeUnknownSync(BotGroupRoom);
const decodeBotGroupRoomUpsertInputUnknown = Schema.decodeUnknownSync(BotGroupRoomUpsertInput);
const decodeBotGroupItemUnknown = Schema.decodeUnknownSync(BotGroupItem);
const decodeBotGroupItemUpsertInputUnknown = Schema.decodeUnknownSync(BotGroupItemUpsertInput);
const decodeBotGroupMentionInputUnknown = Schema.decodeUnknownSync(BotGroupMentionInput);
const decodeBotGroupMessageSendInputUnknown = Schema.decodeUnknownSync(BotGroupMessageSendInput);
const decodeBotRunUnknown = Schema.decodeUnknownSync(BotRun);
const decodeBotRunListInputUnknown = Schema.decodeUnknownSync(BotRunListInput);

describe("BotId", () => {
  it("accepts safe identifiers and rejects path-like values", () => {
    for (const id of ["bot-1", "bot.with_underscore", "A0"]) {
      expect(decodeBotId(id)).toBe(id);
    }
    for (const id of ["../escape", "bot/child", " bot", ".hidden", "bot\n"]) {
      expect(() => decodeBotId(id)).toThrow();
    }
  });
});

describe("bot contracts", () => {
  it("decodes send inputs with a trimmed message and optional mode", () => {
    expect(
      decodeBotSendInput({
        botId: BotId.make("bot-1"),
        text: "  hello  ",
        mode: "steer",
      }),
    ).toEqual({ botId: "bot-1", text: "hello", mode: "steer" });
  });

  it("does not accept spoofed provenance or ids from public bot inputs", () => {
    const sendRaw: unknown = {
      botId: "bot-1",
      text: "hello",
      commandId: "forged-command",
      messageId: "forged-message",
      createdBy: "agent",
      creationSource: "mcp",
    };
    expect(decodeBotSendInputUnknown(sendRaw)).toEqual({
      botId: "bot-1",
      text: "hello",
    });
    const upsertRaw: unknown = {
      name: "Reviewer",
      purpose: "Review changes",
      homeProjectId: "project-1",
      modelSelection: { instanceId: "codex", model: "gpt-5" },
      runtimeMode: "auto",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
      commandId: "forged-command",
      createdBy: "agent",
      creationSource: "mcp",
    };
    const decoded = decodeBotUpsertInputUnknown(upsertRaw);
    expect(decoded).not.toHaveProperty("commandId");
    expect(decoded).not.toHaveProperty("createdBy");
    expect(decoded).not.toHaveProperty("creationSource");
    const switchRaw: unknown = {
      botId: "bot-1",
      modelSelection: { instanceId: "codex", model: "gpt-5" },
      runtimeMode: "auto",
      clientRequestId: "retry-switch",
      commandId: "forged-command",
      createdBy: "agent",
      creationSource: "mcp",
    };
    expect(decodeBotAgentSwitchInputUnknown(switchRaw)).toEqual({
      botId: "bot-1",
      modelSelection: { instanceId: "codex", model: "gpt-5" },
      runtimeMode: "auto",
      clientRequestId: "retry-switch",
    });
    expect(decodeBotAgentSwitchServiceInput(switchRaw)).toMatchObject({
      commandId: "forged-command",
      createdBy: "agent",
      creationSource: "mcp",
    });
  });

  it("lets a person rewrite both home files within their size limits", () => {
    expect(
      decodeBotHomeFileWriteInput({
        botId: BotId.make("bot-1"),
        kind: "soul",
        content: "Be direct.",
      }),
    ).toEqual({ botId: "bot-1", kind: "soul", content: "Be direct." });
    expect(
      decodeBotHomeFileWriteInput({
        botId: BotId.make("bot-1"),
        kind: "memory",
        content: "Reset memory.",
        expectedRevision: 2,
      }),
    ).toEqual({
      botId: "bot-1",
      kind: "memory",
      content: "Reset memory.",
      expectedRevision: 2,
    });
    expect(() =>
      decodeBotHomeFileWriteInput({
        botId: BotId.make("bot-1"),
        kind: "soul",
        content: "x".repeat(BOT_SOUL_MAX_CHARS + 1),
      }),
    ).toThrow();
    expect(
      decodeBotHomeFileWriteInput({
        botId: BotId.make("bot-1"),
        kind: "soul",
        content: "😀".repeat(BOT_SOUL_MAX_CHARS),
      }).content,
    ).toHaveLength(BOT_SOUL_MAX_CHARS * 2);
    expect(() =>
      decodeBotMemoryAppendInput({
        text: "x".repeat(BOT_MEMORY_APPEND_MAX_CHARS + 1),
      }),
    ).toThrow();
    expect(() => decodeBotMemoryAppendInput({ text: "   " })).toThrow();
  });

  it("accepts bot settings as arbitrary JSON and keeps them optional on upsert", () => {
    const input = decodeBotUpsertInput({
      name: "Reviewer",
      purpose: "Review changes",
      homeProjectId: "project-1",
      modelSelection: { instanceId: "codex", model: "gpt-5" },
      runtimeMode: "auto",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
      settings: { futureFlag: true, nested: { channel: "local" } },
    });
    expect(input.settings).toEqual({ futureFlag: true, nested: { channel: "local" } });
  });

  it("carries an optional botId on scheduled tasks while old rows decode without one", () => {
    const base = {
      id: "task-1",
      title: "Check",
      prompt: "Check it",
      enabled: true,
      schedule: { type: "interval" as const, everyMs: 60_000 },
      projectId: "project-1",
      threadId: null,
      workspaceStrategy: { type: "root" as const },
      modelSelection: { instanceId: "codex", model: "gpt-5" },
      runtimeMode: "auto" as const,
      interactionMode: "default" as const,
      createdBy: "user" as const,
      creationSource: "web" as const,
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
      nextRunAt: null,
      lastRunAt: null,
      lastRunStatus: "never" as const,
      lastRunError: null,
      runCount: 0,
    };
    expect(decodeScheduledTask(base).botId).toBeUndefined();
    expect(decodeScheduledTask({ ...base, botId: BotId.make("bot-1") }).botId).toBe("bot-1");
    expect(
      decodeScheduledTaskUpsertInput({
        title: "Check",
        prompt: "Check it",
        enabled: true,
        schedule: { type: "interval", everyMs: 60_000 },
        botId: BotId.make("bot-1"),
      }).botId,
    ).toBe("bot-1");
  });

  it("validates bot item waiting fields and suggested replies", () => {
    const base = {
      botId: BotId.make("bot-1"),
      title: "  Review the release  ",
      status: "open" as const,
    };
    expect(decodeBotItemUpsertInput(base).title).toBe("Review the release");
    expect(() => decodeBotItemUpsertInput({ ...base, status: "waiting" })).toThrow();
    expect(() =>
      decodeBotItemUpsertInput({
        ...base,
        status: "needs_you",
        waitingReason: "   ",
      }),
    ).toThrow();
    expect(() =>
      decodeBotItemUpsertInput({
        ...base,
        status: "open",
        waitingReason: "Not waiting",
      }),
    ).toThrow();
    expect(() =>
      decodeBotItemUpsertInput({
        ...base,
        status: "open",
        suggestedReplies: ["Yes"],
      }),
    ).toThrow();
    const waiting = decodeBotItemUpsertInput({
      ...base,
      status: "needs_you",
      waitingReason: "  Which branch?  ",
      suggestedReplies: ["main", "release"],
    });
    expect(waiting.waitingReason).toBe("Which branch?");
    expect(waiting.suggestedReplies).toEqual(["main", "release"]);
    expect(() =>
      decodeBotItemUpsertInput({
        ...base,
        status: "waiting",
        waitingReason: "Reason",
        suggestedReplies: Array.from(
          { length: BOT_ITEM_SUGGESTED_REPLIES_MAX + 1 },
          (_, index) => `reply-${index}`,
        ),
      }),
    ).toThrow();
    expect(() =>
      decodeBotItemUpsertInput({
        ...base,
        status: "waiting",
        waitingReason: "Reason",
        suggestedReplies: ["x".repeat(BOT_ITEM_SUGGESTED_REPLY_MAX_CHARS + 1)],
      }),
    ).toThrow();
    expect(() =>
      decodeBotItem({
        id: BotItemId.make("item-1"),
        botId: BotId.make("bot-1"),
        title: "Item",
        body: "",
        status: "waiting",
        suggestedReplies: [],
        assignee: "bot",
        createdAt: "2026-11-01T00:00:00.000Z",
        updatedAt: "2026-11-01T00:00:00.000Z",
      }),
    ).toThrow();
  });

  it("keeps item upsert idempotency keys public and strips spoofed provenance", () => {
    const raw: unknown = {
      botId: "bot-1",
      title: "Item",
      status: "open",
      clientRequestId: "retry-1",
      commandId: "forged-command",
      createdBy: "agent",
      creationSource: "mcp",
    };
    const decoded = decodeBotItemUpsertInputUnknown(raw);
    expect(decoded).toEqual({
      botId: "bot-1",
      title: "Item",
      status: "open",
      clientRequestId: "retry-1",
    });
  });

  it("decodes mention input without a send mode and preserves follow-up policy", () => {
    expect(
      decodeBotMentionInputUnknown({
        targetBotId: BotId.make("bot-1"),
        sourceThreadId: "thread-1",
        text: "  Please look into this  ",
        mode: "steer",
      }),
    ).toEqual({
      targetBotId: "bot-1",
      sourceThreadId: "thread-1",
      text: "Please look into this",
    });
    const bot = decodeBot({
      id: "bot-1",
      name: "Reviewer",
      purpose: "Review changes",
      homeProjectId: "project-1",
      modelSelection: { instanceId: "codex", model: "gpt-5" },
      runtimeMode: "auto",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
    });
    expect(bot.followUpPolicy).toBeUndefined();
    expect(
      decodeBotUpsertInput({
        name: "Reviewer",
        purpose: "Review changes",
        homeProjectId: "project-1",
        modelSelection: { instanceId: "codex", model: "gpt-5" },
        runtimeMode: "auto",
        interactionMode: "default",
        workspaceStrategy: { type: "root" },
        followUpPolicy: "steer",
      }).followUpPolicy,
    ).toBe("steer");
    expect(
      decodeBotThreadAssociation({
        botId: "bot-1",
        threadId: "thread-2",
        kind: "worker",
        updatedAt: "2026-11-01T00:00:00.000Z",
      }).sourceThreadId,
    ).toBeUndefined();
    expect(
      decodeBotThreadAssociation({
        botId: "bot-1",
        threadId: "thread-2",
        kind: "worker",
        sourceThreadId: "thread-1",
        updatedAt: "2026-11-01T00:00:00.000Z",
      }).sourceThreadId,
    ).toBe("thread-1");
  });

  it("compares model selections independently of option order and empty options", () => {
    const instanceId = ProviderInstanceId.make("codex");
    expect(
      botModelSelectionEquals(
        {
          instanceId,
          model: "gpt-5",
          options: [
            { id: "effort", value: "high" },
            { id: "fast", value: true },
          ],
        },
        {
          instanceId,
          model: "gpt-5",
          options: [
            { id: "fast", value: true },
            { id: "effort", value: "high" },
          ],
        },
      ),
    ).toBe(true);
    expect(
      botModelSelectionEquals(
        { instanceId, model: "gpt-5", options: [] },
        { instanceId, model: "gpt-5" },
      ),
    ).toBe(true);
    expect(
      botModelSelectionEquals(
        { instanceId, model: "gpt-5", options: [{ id: "fast", value: true }] },
        { instanceId, model: "gpt-5", options: [{ id: "fast", value: false }] },
      ),
    ).toBe(false);
  });

  it("decodes group contracts with validation and strips spoofed provenance", () => {
    const now = "2026-11-01T00:00:00.000Z";
    const group = decodeBotGroupUnknown({
      id: BotGroupId.make("group-1"),
      name: "  Review crew  ",
      homeProjectId: "project-1",
      memberBotIds: [BotId.make("bot-1"), BotId.make("bot-2")],
      settings: { mentionOnly: true, quietByDefault: true },
      createdAt: now,
      updatedAt: now,
    });
    expect(group.name).toBe("Review crew");
    expect(group.settings.followUpPolicy).toBeUndefined();

    const upsert = decodeBotGroupUpsertInputUnknown({
      name: "Review crew",
      homeProjectId: "project-1",
      memberBotIds: ["bot-1"],
      settings: { mentionOnly: false, followUpPolicy: "steer" },
      commandId: "forged-command",
      createdBy: "agent",
      creationSource: "mcp",
    });
    expect(upsert.settings).toEqual({ mentionOnly: false, followUpPolicy: "steer" });
    expect(upsert).not.toHaveProperty("commandId");
    expect(upsert).not.toHaveProperty("createdBy");
    expect(upsert).not.toHaveProperty("creationSource");

    const room = decodeBotGroupRoomUnknown({
      id: BotGroupRoomId.make("room-1"),
      groupId: BotGroupId.make("group-1"),
      name: "Standup",
      settings: { followUpPolicy: "queue" },
      createdAt: now,
      updatedAt: now,
    });
    expect(room.settings.followUpPolicy).toBe("queue");
    expect(
      decodeBotGroupRoomUpsertInputUnknown({
        groupId: BotGroupId.make("group-1"),
        name: "Standup",
        settings: { followUpPolicy: "steer" },
        commandId: "forged",
      }),
    ).not.toHaveProperty("commandId");

    const item = decodeBotGroupItemUnknown({
      id: BotGroupItemId.make("item-1"),
      groupId: BotGroupId.make("group-1"),
      roomId: BotGroupRoomId.make("room-1"),
      title: "Review",
      body: "",
      status: "needs_you",
      waitingReason: "Which branch?",
      suggestedReplies: ["main"],
      assignee: { kind: "bot", botId: BotId.make("bot-1") },
      createdAt: now,
      updatedAt: now,
    });
    expect(item.assignee).toEqual({ kind: "bot", botId: "bot-1" });
    expect(() =>
      decodeBotGroupItemUnknown({
        ...item,
        status: "waiting",
        waitingReason: undefined,
      }),
    ).toThrow();
    expect(() =>
      decodeBotGroupItemUpsertInputUnknown({
        groupId: BotGroupId.make("group-1"),
        title: "Review",
        status: "open",
        suggestedReplies: ["yes"],
      }),
    ).toThrow();
    expect(
      decodeBotGroupItemUpsertInputUnknown({
        groupId: BotGroupId.make("group-1"),
        title: "Review",
        status: "waiting",
        waitingReason: "Need input",
        suggestedReplies: ["yes"],
        assignee: { kind: "user" },
        clientRequestId: "retry-1",
        commandId: "forged",
      }),
    ).toMatchObject({ clientRequestId: "retry-1", waitingReason: "Need input" });

    expect(
      decodeBotGroupMessageSendInputUnknown({
        roomId: BotGroupRoomId.make("room-1"),
        text: "  hello team  ",
        mentionBotIds: ["bot-1"],
      }),
    ).toEqual({ roomId: "room-1", text: "hello team", mentionBotIds: ["bot-1"] });
    expect(() =>
      decodeBotGroupMentionInputUnknown({
        text: "hey",
        mentionBotIds: [],
      }),
    ).toThrow();
    expect(() =>
      decodeBotGroupMentionInputUnknown({
        text: "hey",
        mentionBotIds: ["b1", "b2", "b3", "b4", "b5", "b6"],
      }),
    ).toThrow();
  });

  it("keeps group fields optional on runs and old persisted rows decode without them", () => {
    const now = "2026-11-01T00:00:00.000Z";
    const baseRun = {
      id: "run-1",
      botId: BotId.make("bot-1"),
      sourceKind: "manual" as const,
      commandId: "command-1",
      modelSelection: { instanceId: "codex", model: "gpt-5" },
      status: "succeeded" as const,
      startedAt: now,
    };
    const legacy = decodeBotRunUnknown(baseRun);
    expect(legacy.groupId).toBeUndefined();
    expect(legacy.roomId).toBeUndefined();
    expect(legacy.groupMessageId).toBeUndefined();
    const linked = decodeBotRunUnknown({
      ...baseRun,
      groupId: BotGroupId.make("group-1"),
      roomId: BotGroupRoomId.make("room-1"),
      groupMessageId: BotGroupMessageId.make("message-1"),
    });
    expect(linked.groupId).toBe("group-1");
    expect(linked.roomId).toBe("room-1");
    expect(linked.groupMessageId).toBe("message-1");
    expect(
      decodeBotRunListInputUnknown({
        botId: "bot-1",
        groupId: "group-1",
        roomId: "room-1",
        groupMessageId: "message-1",
        limit: 50,
      }),
    ).toMatchObject({ groupId: "group-1", roomId: "room-1", limit: 50 });
    expect(decodeBotRunListInputUnknown({})).toEqual({});
  });

  it("derives messages for new bot group error reasons", () => {
    expect(new BotError({ reason: "group_not_found" }).message).toContain("group");
    expect(new BotError({ reason: "room_not_found" }).message).toContain("room");
    expect(new BotError({ reason: "group_message_not_found" }).message).toContain("message");
    expect(new BotError({ reason: "group_item_not_found" }).message).toContain("item");
    expect(
      new BotError({ reason: "not_group_member", botId: BotId.make("bot-2") }).message,
    ).toContain("member");
    expect(
      new BotError({ reason: "member_removed", botId: BotId.make("bot-2") }).message,
    ).toContain("removed");
    expect(new BotError({ reason: "run_cancelled" }).message).toContain("cancel");
    expect(new BotError({ reason: "mention_budget_exceeded" }).message).toContain("budget");
    expect(new BotError({ reason: "bot_loop_detected" }).message).toContain("loop");
    expect(new BotError({ reason: "invalid_group_handoff" }).message).toContain("handoff");
  });

  it("decodes scheduled task group scope while keeping it optional", () => {
    expect(
      decodeScheduledTaskUpsertInput({
        title: "Check",
        prompt: "Check it",
        enabled: true,
        schedule: { type: "interval", everyMs: 60_000 },
        groupId: BotGroupId.make("group-1"),
        roomId: BotGroupRoomId.make("room-1"),
      }),
    ).toMatchObject({ groupId: "group-1", roomId: "room-1" });
    expect(
      decodeScheduledTaskUpsertInput({
        title: "Check",
        prompt: "Check it",
        enabled: true,
        schedule: { type: "interval", everyMs: 60_000 },
        groupId: null,
        roomId: null,
      }),
    ).toMatchObject({ groupId: null, roomId: null });
  });

  it("derives a user-facing message for each bot error reason", () => {
    expect(new BotError({ reason: "not_found", botId: BotId.make("bot-1") }).message).toContain(
      "bot-1",
    );
    expect(new BotError({ reason: "not_bot_thread" }).message).toContain("does not belong");
    expect(new BotError({ reason: "bot_thread_conflict" }).message).toContain("another bot");
    expect(new BotError({ reason: "worktree_unavailable" }).message).toContain("worktree");
    expect(new BotError({ reason: "mode_ceiling" }).message).toContain("above this caller");
    expect(new BotError({ reason: "context_too_large" }).message).toContain("input limit");
    expect(new BotError({ reason: "item_not_found" }).message).toContain("item");
    expect(new BotError({ reason: "invalid_item" }).message).toContain("waiting");
    expect(new BotError({ reason: "invalid_handoff" }).message).toContain("handoff");
    expect(new BotError({ reason: "source_thread_not_found" }).message).toContain("source thread");
    expect(new BotError({ reason: "bots_disabled" }).message).toContain("disabled");
  });
});
