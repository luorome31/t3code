import {
  BOT_MEMORY_MAX_CHARS,
  BOT_SOUL_MAX_CHARS,
  BotError,
  BotId,
  EnvironmentId,
  ProjectId,
  ThreadId,
  type BotThreadAssociation,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  INITIAL_BOT_SEND_ATTEMPT,
  beginBotSendAttempt,
  botHomeFileSaveState,
  botProjectIdsForGroup,
  filterBotsByProject,
  isBotRevisionConflict,
  resetBotSendAttempt,
  selectBotThreadGroupsForEnvironment,
} from "./botsSettings.logic";

const laptop = EnvironmentId.make("laptop");
const server = EnvironmentId.make("server");
const projectA = ProjectId.make("a");
const projectB = ProjectId.make("b");
const projectC = ProjectId.make("c");

const group = {
  members: [
    { project: { environmentId: laptop, id: projectA } },
    { project: { environmentId: server, id: projectC } },
    { project: { environmentId: laptop, id: projectB } },
  ],
};

describe("bot project filter", () => {
  it("treats no project filter as unbounded and an unavailable project as empty", () => {
    expect(botProjectIdsForGroup(null, laptop)).toBeNull();
    expect(botProjectIdsForGroup(undefined, laptop)).toEqual([]);
  });

  it("keeps only the selected project's bots on each environment", () => {
    const projectIds = botProjectIdsForGroup(group, laptop);
    expect(projectIds).toEqual([projectA, projectB]);
    const bots = [{ homeProjectId: projectA }, { homeProjectId: projectC }];
    expect(filterBotsByProject(bots, projectIds)).toEqual([{ homeProjectId: projectA }]);
    expect(filterBotsByProject(bots, null)).toBe(bots);
  });
});

describe("bot send attempt", () => {
  it("reuses the request id when retrying the same message", () => {
    const createRequestId = vi.fn(() => "request-1");
    const first = beginBotSendAttempt(INITIAL_BOT_SEND_ATTEMPT, createRequestId);
    const retry = beginBotSendAttempt(first.attempt, createRequestId);
    expect(first.requestId).toBe("request-1");
    expect(retry.requestId).toBe("request-1");
    expect(createRequestId).toHaveBeenCalledTimes(1);
  });

  it("starts a new request id after the previous attempt was reset", () => {
    let calls = 0;
    const createRequestId = () => `request-${++calls}`;
    const first = beginBotSendAttempt(INITIAL_BOT_SEND_ATTEMPT, createRequestId);
    const next = beginBotSendAttempt(resetBotSendAttempt(), createRequestId);
    expect(next.requestId).toBe("request-2");
    expect(next.requestId).not.toBe(first.requestId);
  });
});

describe("bot home file save state", () => {
  it("counts code points and only saves changed, editable, in-limit drafts", () => {
    expect(botHomeFileSaveState("soul", "hello", "hello", { busy: false, canWrite: true })).toEqual(
      {
        count: 5,
        limit: BOT_SOUL_MAX_CHARS,
        overLimit: false,
        dirty: false,
        canSave: false,
      },
    );
    const emoji = "😀";
    expect(
      botHomeFileSaveState("memory", "", emoji, { busy: false, canWrite: true }),
    ).toMatchObject({
      count: 1,
      limit: BOT_MEMORY_MAX_CHARS,
      overLimit: false,
      dirty: true,
      canSave: true,
    });
    expect(botHomeFileSaveState("memory", "", emoji, { busy: true, canWrite: true }).canSave).toBe(
      false,
    );
    expect(
      botHomeFileSaveState("memory", "", emoji, { busy: false, canWrite: false }).canSave,
    ).toBe(false);
  });

  it("blocks saving a draft over the kind's limit", () => {
    const over = "x".repeat(BOT_SOUL_MAX_CHARS + 1);
    expect(botHomeFileSaveState("soul", "", over, { busy: false, canWrite: true })).toMatchObject({
      overLimit: true,
      dirty: true,
      canSave: false,
    });
  });

  it("detects the revision conflict bot error only", () => {
    expect(isBotRevisionConflict(new BotError({ reason: "revision_conflict" }))).toBe(true);
    expect(isBotRevisionConflict(new BotError({ reason: "not_found" }))).toBe(false);
    expect(isBotRevisionConflict(new Error("revision_conflict"))).toBe(false);
  });
});

describe("bot thread grouping per environment", () => {
  const bot = BotId.make("bot-a");
  const association = (
    threadId: string,
    kind: BotThreadAssociation["kind"],
    updatedAt: string,
  ): BotThreadAssociation => ({
    botId: bot,
    threadId: ThreadId.make(threadId),
    kind,
    updatedAt,
  });
  const thread = (environmentId: EnvironmentId, id: string) => ({
    environmentId,
    id: ThreadId.make(id),
    title: id,
  });

  it("groups by kind and drops threads from other environments", () => {
    const associations = [
      association("home", "home", "2026-01-02T00:00:00.000Z"),
      association("worker", "worker", "2026-01-03T00:00:00.000Z"),
      association("scheduled", "scheduled", "2026-01-04T00:00:00.000Z"),
    ];
    const groups = selectBotThreadGroupsForEnvironment(bot, laptop, associations, [
      thread(laptop, "home"),
      thread(laptop, "worker"),
      thread(laptop, "scheduled"),
      thread(server, "home"),
    ]);
    expect(groups.home.map((entry) => [entry.association.threadId, entry.thread?.title])).toEqual([
      [ThreadId.make("home"), "home"],
    ]);
    expect(groups.workers.map((entry) => entry.association.threadId)).toEqual([
      ThreadId.make("worker"),
      ThreadId.make("scheduled"),
    ]);
  });
});
