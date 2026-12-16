import {
  BOT_MEMORY_MAX_CHARS,
  BotId,
  ThreadId,
  type BotThreadAssociation,
} from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import {
  botForThread,
  botHomeFileCharCount,
  botHomeFileMaxChars,
  isBotHomeFileOverLimit,
  selectBotThreads,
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
