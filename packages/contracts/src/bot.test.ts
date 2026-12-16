import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";

import {
  BOT_MEMORY_APPEND_MAX_CHARS,
  BOT_SOUL_MAX_CHARS,
  BotError,
  BotHomeFileWriteInput,
  BotMemoryAppendInput,
  BotSendInput,
  BotUpsertInput,
} from "./bot.ts";
import { BotId } from "./baseSchemas.ts";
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

  it("derives a user-facing message for each bot error reason", () => {
    expect(new BotError({ reason: "not_found", botId: BotId.make("bot-1") }).message).toContain(
      "bot-1",
    );
    expect(new BotError({ reason: "not_bot_thread" }).message).toContain("does not belong");
    expect(new BotError({ reason: "bot_thread_conflict" }).message).toContain("another bot");
    expect(new BotError({ reason: "worktree_unavailable" }).message).toContain("worktree");
    expect(new BotError({ reason: "mode_ceiling" }).message).toContain("above this caller");
    expect(new BotError({ reason: "context_too_large" }).message).toContain("input limit");
  });
});
