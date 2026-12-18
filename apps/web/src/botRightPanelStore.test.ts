import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  BotGroupId,
  BotGroupItemId,
  BotGroupRoomId,
  BotId,
  BotItemId,
  EnvironmentId,
  ThreadId,
} from "@t3tools/contracts";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  BOT_RIGHT_PANEL_DEFAULT_WIDTH_PX,
  BOT_RIGHT_PANEL_MAX_BOT_ENTRIES,
  BOT_RIGHT_PANEL_MAX_WIDTH_PX,
  BOT_RIGHT_PANEL_MIN_WIDTH_PX,
  BOT_RIGHT_PANEL_STORAGE_KEY,
  BOT_RIGHT_PANEL_STORAGE_VERSION,
  DEFAULT_BOT_GROUP_RIGHT_PANEL_STATE,
  DEFAULT_BOT_RIGHT_PANEL_STATE,
  migratePersistedBotRightPanelState,
  scopedBotGroupKey,
  scopedBotKey,
  selectBotGroupRightPanelState,
  selectBotRightPanelState,
  useBotRightPanelStore,
} from "./botRightPanelStore";
import {
  botGroupHomeSearchFromUrl,
  botHomeSearchFromUrl,
  isBotGroupHomeRoutePathname,
  resolveBotPanelRouteIntent,
} from "./botRoutes";
import { selectActiveRightPanel, useRightPanelStore } from "./rightPanelStore";

const envId = EnvironmentId.make("env-1");
const botAKey = scopedBotKey(envId, BotId.make("bot-a"));
const botBKey = scopedBotKey(envId, BotId.make("bot-b"));
const groupAKey = scopedBotGroupKey(envId, BotGroupId.make("group-a"));
const groupBKey = scopedBotGroupKey(envId, BotGroupId.make("group-b"));

beforeEach(() => {
  useBotRightPanelStore.setState({
    open: true,
    widthPx: BOT_RIGHT_PANEL_DEFAULT_WIDTH_PX,
    byBotKey: {},
    byGroupKey: {},
  });
  useRightPanelStore.setState({
    byThreadKey: {},
    threadPanelVisibilityByThreadKey: {},
    userActionRevisionByThreadKey: {},
    closeRevisionByThreadKey: {},
  });
});

describe("botRightPanelStore", () => {
  it("manages open state, clamped width, and isolated per-bot inspector selections", () => {
    const store = useBotRightPanelStore.getState();
    expect(store.open).toBe(true);
    expect(store.widthPx).toBe(BOT_RIGHT_PANEL_DEFAULT_WIDTH_PX);
    expect(selectBotRightPanelState(store.byBotKey, botAKey)).toEqual(
      DEFAULT_BOT_RIGHT_PANEL_STATE,
    );

    store.setWidthPx(200);
    expect(useBotRightPanelStore.getState().widthPx).toBe(BOT_RIGHT_PANEL_MIN_WIDTH_PX);
    store.setWidthPx(999);
    expect(useBotRightPanelStore.getState().widthPx).toBe(BOT_RIGHT_PANEL_MAX_WIDTH_PX);
    store.setWidthPx(Number.NaN);
    expect(useBotRightPanelStore.getState().widthPx).toBe(BOT_RIGHT_PANEL_DEFAULT_WIDTH_PX);

    store.setOpen(false);
    expect(useBotRightPanelStore.getState().open).toBe(false);
    store.toggleOpen();
    expect(useBotRightPanelStore.getState().open).toBe(true);

    // Opening an item re-opens the panel on the home tab with selectedItemId set.
    store.setOpen(false);
    store.openBotItem(botAKey, BotItemId.make("item-42"));
    expect(useBotRightPanelStore.getState().open).toBe(true);
    expect(selectBotRightPanelState(useBotRightPanelStore.getState().byBotKey, botAKey)).toEqual({
      tab: "home",
      selectedItemId: BotItemId.make("item-42"),
      selectedFileId: "soul",
    });

    // Bot B stays independent.
    store.setOpen(false);
    store.selectBotFile(botBKey, "skill:triage");
    expect(useBotRightPanelStore.getState().open).toBe(true);
    expect(selectBotRightPanelState(useBotRightPanelStore.getState().byBotKey, botBKey)).toEqual({
      tab: "files",
      selectedItemId: null,
      selectedFileId: "skill:triage",
    });

    // Closing the item clears selectedItemId without affecting bot B.
    store.closeBotItem(botAKey);
    expect(selectBotRightPanelState(useBotRightPanelStore.getState().byBotKey, botAKey)).toEqual(
      DEFAULT_BOT_RIGHT_PANEL_STATE,
    );
    expect(
      selectBotRightPanelState(useBotRightPanelStore.getState().byBotKey, botBKey).selectedFileId,
    ).toBe("skill:triage");

    store.removeBot(botBKey);
    expect(useBotRightPanelStore.getState().byBotKey[botBKey]).toBeUndefined();
  });

  it("bounds per-bot entries with LRU eviction at the configured cap", () => {
    const store = useBotRightPanelStore.getState();
    for (let index = 0; index < BOT_RIGHT_PANEL_MAX_BOT_ENTRIES + 5; index += 1) {
      store.setBotTab(scopedBotKey(envId, BotId.make(`bot-${index}`)), "chats");
    }
    const keys = Object.keys(useBotRightPanelStore.getState().byBotKey);
    expect(keys).toHaveLength(BOT_RIGHT_PANEL_MAX_BOT_ENTRIES);
    expect(keys).not.toContain(scopedBotKey(envId, BotId.make("bot-0")));
    expect(keys).toContain(scopedBotKey(envId, BotId.make("bot-54")));

    // Touching the oldest surviving entry promotes it so the next insertion evicts the next oldest.
    const promotedKey = scopedBotKey(envId, BotId.make("bot-5"));
    const nextEvictedKey = scopedBotKey(envId, BotId.make("bot-6"));
    store.setBotTab(promotedKey, "automations");
    store.setBotTab(scopedBotKey(envId, BotId.make("bot-new")), "files");

    const updatedKeys = Object.keys(useBotRightPanelStore.getState().byBotKey);
    expect(updatedKeys).toHaveLength(BOT_RIGHT_PANEL_MAX_BOT_ENTRIES);
    expect(updatedKeys).toContain(promotedKey);
    expect(updatedKeys).not.toContain(nextEvictedKey);
  });

  it("isolates storage and state from ordinary threads' rightPanelStore", () => {
    expect(useBotRightPanelStore.persist.getOptions().name).toBe(BOT_RIGHT_PANEL_STORAGE_KEY);
    expect(useBotRightPanelStore.persist.getOptions().version).toBe(
      BOT_RIGHT_PANEL_STORAGE_VERSION,
    );
    expect(useBotRightPanelStore.persist.getOptions().name).not.toBe(
      useRightPanelStore.persist.getOptions().name,
    );

    const threadRef = scopeThreadRef(envId, ThreadId.make("thread-1"));
    useRightPanelStore.getState().open(threadRef, "diff");

    useBotRightPanelStore.getState().selectBotFile(botAKey, "memory");
    useBotRightPanelStore.getState().setOpen(false);

    expect(selectActiveRightPanel(useRightPanelStore.getState().byThreadKey, threadRef)).toBe(
      "diff",
    );
  });

  it("sanitizes persisted state during migration", () => {
    const migrated = migratePersistedBotRightPanelState({
      open: false,
      widthPx: 1000,
      byBotKey: {
        [botAKey]: {
          tab: "invalid-tab",
          selectedItemId: "  item-1  ",
          selectedFileId: "skill:deploy",
        },
        [botBKey]: {
          tab: "files",
          selectedItemId: "",
          selectedFileId: "not-a-file",
        },
      },
    });
    expect(migrated).toEqual({
      open: false,
      widthPx: BOT_RIGHT_PANEL_MAX_WIDTH_PX,
      byBotKey: {
        [botAKey]: {
          tab: "home",
          selectedItemId: BotItemId.make("item-1"),
          selectedFileId: "skill:deploy",
        },
        [botBKey]: {
          tab: "files",
          selectedItemId: null,
          selectedFileId: "soul",
        },
      },
      byGroupKey: {},
    });
  });

  it("manages isolated per-group tabs and item selections sharing open and width", () => {
    const store = useBotRightPanelStore.getState();
    expect(selectBotGroupRightPanelState(store.byGroupKey, groupAKey)).toEqual(
      DEFAULT_BOT_GROUP_RIGHT_PANEL_STATE,
    );

    store.setOpen(false);
    store.openGroupItem(groupAKey, BotGroupItemId.make("gitem-1"));
    expect(useBotRightPanelStore.getState().open).toBe(true);
    expect(
      selectBotGroupRightPanelState(useBotRightPanelStore.getState().byGroupKey, groupAKey),
    ).toEqual({
      tab: "home",
      selectedItemId: BotGroupItemId.make("gitem-1"),
    });

    store.setGroupTab(groupBKey, "members");
    expect(
      selectBotGroupRightPanelState(useBotRightPanelStore.getState().byGroupKey, groupBKey),
    ).toEqual({
      tab: "members",
      selectedItemId: null,
    });

    store.closeGroupItem(groupAKey);
    expect(
      selectBotGroupRightPanelState(useBotRightPanelStore.getState().byGroupKey, groupAKey),
    ).toEqual(DEFAULT_BOT_GROUP_RIGHT_PANEL_STATE);

    store.removeGroup(groupBKey);
    expect(useBotRightPanelStore.getState().byGroupKey[groupBKey]).toBeUndefined();
  });
});

describe("botRoutes search & panel intent mapping", () => {
  it("parses both legacy view and new tab/file search params", () => {
    expect(
      botHomeSearchFromUrl({
        view: "config",
        tab: "files",
        itemId: " item-9 ",
        file: " skill:triage ",
      }),
    ).toEqual({
      view: "config",
      tab: "files",
      itemId: BotItemId.make("item-9"),
      file: "skill:triage",
    });

    expect(botHomeSearchFromUrl({ view: "unknown", tab: "unknown", file: "   " })).toEqual({});
  });

  it("maps legacy views, itemId, and file params to right-panel intents", () => {
    expect(resolveBotPanelRouteIntent({})).toBeNull();
    expect(resolveBotPanelRouteIntent({ view: "files" })).toEqual({ tab: "files" });
    expect(resolveBotPanelRouteIntent({ view: "history" })).toEqual({ tab: "chats" });
    expect(resolveBotPanelRouteIntent({ view: "config" })).toEqual({
      tab: "files",
      selectedFileId: "config",
    });
    expect(resolveBotPanelRouteIntent({ itemId: BotItemId.make("item-7") })).toEqual({
      tab: "home",
      selectedItemId: BotItemId.make("item-7"),
    });
    expect(resolveBotPanelRouteIntent({ tab: "automations" })).toEqual({ tab: "automations" });
    expect(resolveBotPanelRouteIntent({ tab: "files", file: "skills/deploy/SKILL.md" })).toEqual({
      tab: "files",
      selectedFileId: "skill:deploy",
    });
    expect(resolveBotPanelRouteIntent({ file: "MEMORY.md" })).toEqual({
      tab: "files",
      selectedFileId: "memory",
    });
  });

  it("parses bot group home search params and matches bot group home pathnames", () => {
    expect(
      botGroupHomeSearchFromUrl({
        roomId: " room-1 ",
        tab: "members",
        itemId: " gitem-4 ",
      }),
    ).toEqual({
      roomId: BotGroupRoomId.make("room-1"),
      tab: "members",
      itemId: BotGroupItemId.make("gitem-4"),
    });
    expect(botGroupHomeSearchFromUrl({ tab: "invalid", roomId: "  " })).toEqual({});
    expect(
      isBotGroupHomeRoutePathname("/bots/groups/env-1/group-1", envId, BotGroupId.make("group-1")),
    ).toBe(true);
    expect(isBotGroupHomeRoutePathname("/bots/groups/env-1/group-1")).toBe(true);
    expect(isBotGroupHomeRoutePathname("/bots/groups")).toBe(false);
  });
});
