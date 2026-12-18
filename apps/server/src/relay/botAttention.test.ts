import {
  BotGroupId,
  BotId,
  BotItemId,
  EnvironmentId,
  RuntimeRequestId,
  type BotItem,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  botAttentionKey,
  planBotAttentionPublish,
  projectBotAttention,
  recordBotAttentionPublished,
  type PublishedBotAttention,
} from "./botAttention.ts";

const environmentId = EnvironmentId.make("env-1");
const NOW = "2026-09-04T12:00:00.000Z";

function item(overrides: Partial<BotItem> = {}): BotItem {
  return {
    id: BotItemId.make("item-1"),
    botId: BotId.make("bot-1"),
    title: "Secret quarterly numbers",
    body: "private body",
    status: "needs_you",
    suggestedReplies: [],
    assignee: "user",
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  } as BotItem;
}

const project = (overrides: Partial<BotItem> = {}, botsEnabled = true) => {
  const next = item(overrides);
  return projectBotAttention({
    environmentId,
    scope: "personal",
    ownerId: next.botId,
    item: next,
    ownerTitle: "Ops Bot",
    botsEnabled,
  });
};

describe("projectBotAttention", () => {
  it("projects a threadless needs_you item without exposing its content", () => {
    const state = project();
    expect(state).toMatchObject({
      threadId: "bot-item:item-1",
      phase: "waiting_for_input",
      projectTitle: "Ops Bot",
      deepLink: "/settings/bots/env-1/bot-1?itemId=item-1",
      updatedAt: NOW,
    });
    expect(JSON.stringify(state)).not.toContain("Secret quarterly");
    expect(JSON.stringify(state)).not.toContain("private body");
  });

  it.each([
    ["not needs_you", { status: "waiting" as const }, true],
    ["bots disabled", {}, false],
    [
      "live native request",
      { runtimeRequestId: RuntimeRequestId.make("req-1"), requestState: "pending" as const },
      true,
    ],
  ])("stays silent when %s", (_name, overrides, botsEnabled) => {
    expect(project(overrides, botsEnabled)).toBeNull();
  });

  it.each(["stale", "cancelled"] as const)(
    "alerts for an item whose native request is %s",
    (requestState) => {
      expect(
        project({ runtimeRequestId: RuntimeRequestId.make("req-1"), requestState }),
      ).not.toBeNull();
    },
  );

  it("namespaces group items apart from personal ones and routes to group workspace", () => {
    expect(botAttentionKey("group", "x")).toBe("bot-group-item:x");
    const groupState = projectBotAttention({
      environmentId,
      scope: "group",
      ownerId: BotGroupId.make("group-1"),
      item: item({ id: BotItemId.make("g-item-1") }),
      ownerTitle: "Ops Group",
      botsEnabled: true,
    });
    expect(groupState).toMatchObject({
      threadId: "bot-group-item:g-item-1",
      deepLink: "/settings/bot-groups/env-1/group-1?itemId=g-item-1",
    });
  });
});

describe("planBotAttentionPublish", () => {
  const key = botAttentionKey("personal", "item-1");
  const desired = () => new Map([[key, project()!]]);

  it("publishes new state once, clears it on leave, and re-alerts on re-entry", () => {
    const published = new Map<typeof key, PublishedBotAttention>();
    const first = planBotAttentionPublish({ desired: desired(), published });
    expect(first.publish).toHaveLength(1);
    recordBotAttentionPublished(published, key, first.publish[0]!.state);

    // Replay with an unchanged item (or a later edit) does not push again.
    const edited = new Map([[key, project({ updatedAt: "2026-09-04T13:00:00.000Z" })!]]);
    expect(planBotAttentionPublish({ desired: edited, published }).publish).toHaveLength(0);

    const left = planBotAttentionPublish({ desired: new Map(), published });
    expect(left.clear).toEqual([key]);
    recordBotAttentionPublished(published, key, null);

    const later = new Map([[key, project({ updatedAt: "2026-09-04T14:00:00.000Z" })!]]);
    const again = planBotAttentionPublish({ desired: later, published });
    expect(again.publish[0]?.state.updatedAt).toBe("2026-09-04T14:00:00.000Z");
  });

  it("keeps the first alert time when a rename republishes the activity", () => {
    const published = new Map<typeof key, PublishedBotAttention>();
    recordBotAttentionPublished(published, key, project()!);
    const renamed = new Map([
      [
        key,
        projectBotAttention({
          environmentId,
          scope: "personal",
          ownerId: BotId.make("bot-1"),
          item: item({ updatedAt: "2026-09-04T15:00:00.000Z" }),
          ownerTitle: "Renamed Bot",
          botsEnabled: true,
        })!,
      ],
    ]);
    const plan = planBotAttentionPublish({ desired: renamed, published });
    expect(plan.publish[0]?.state).toMatchObject({ projectTitle: "Renamed Bot", updatedAt: NOW });
  });
});
