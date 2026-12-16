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
  BotHomeFileWriteInput,
  BotItem,
  BotItemUpsertInput,
  BotMemoryAppendInput,
  BotMentionInput,
  BotSendInput,
  BotThreadAssociation,
  BotUpsertInput,
  botModelSelectionEquals,
} from "./bot.ts";
import { ProviderInstanceId } from "./providerInstance.ts";
import { BotId, BotItemId } from "./baseSchemas.ts";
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
