import { isBotFolderEntryId, type BotFolderEntryId } from "@t3tools/client-runtime/bots";
import type {
  BotGroupId,
  BotGroupItemId,
  BotId,
  BotItemId,
  EnvironmentId,
} from "@t3tools/contracts";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "./lib/storage";

export const BOT_RIGHT_PANEL_TABS = ["home", "automations", "chats", "files"] as const;
export type BotRightPanelTab = (typeof BOT_RIGHT_PANEL_TABS)[number];

export const BOT_GROUP_RIGHT_PANEL_TABS = ["home", "members", "automations"] as const;
export type BotGroupRightPanelTab = (typeof BOT_GROUP_RIGHT_PANEL_TABS)[number];

export const BOT_RIGHT_PANEL_STORAGE_KEY = "t3code:bot-right-panel:v1";
export const BOT_RIGHT_PANEL_STORAGE_VERSION = 1;
export const BOT_RIGHT_PANEL_DEFAULT_WIDTH_PX = 380;
export const BOT_RIGHT_PANEL_MIN_WIDTH_PX = 300;
export const BOT_RIGHT_PANEL_MAX_WIDTH_PX = 560;
export const BOT_RIGHT_PANEL_MAX_BOT_ENTRIES = 50;

export function isBotRightPanelTab(value: string): value is BotRightPanelTab {
  return (BOT_RIGHT_PANEL_TABS as ReadonlyArray<string>).includes(value);
}

export function isBotGroupRightPanelTab(value: string): value is BotGroupRightPanelTab {
  return (BOT_GROUP_RIGHT_PANEL_TABS as ReadonlyArray<string>).includes(value);
}

export function scopedBotKey(environmentId: EnvironmentId, botId: BotId): string {
  return `${environmentId}:${botId}`;
}

export function scopedBotGroupKey(environmentId: EnvironmentId, groupId: BotGroupId): string {
  return `${environmentId}:${groupId}`;
}

export interface BotRightPanelPerBotState {
  readonly tab: BotRightPanelTab;
  readonly selectedItemId: BotItemId | null;
  readonly selectedFileId: BotFolderEntryId;
}

export interface BotGroupRightPanelPerGroupState {
  readonly tab: BotGroupRightPanelTab;
  readonly selectedItemId: BotGroupItemId | null;
}

export const DEFAULT_BOT_RIGHT_PANEL_STATE: BotRightPanelPerBotState = {
  tab: "home",
  selectedItemId: null,
  selectedFileId: "soul",
};

export const DEFAULT_BOT_GROUP_RIGHT_PANEL_STATE: BotGroupRightPanelPerGroupState = {
  tab: "home",
  selectedItemId: null,
};

interface PersistedBotRightPanelState {
  readonly open: boolean;
  readonly widthPx: number;
  readonly byBotKey: Record<string, BotRightPanelPerBotState>;
  readonly byGroupKey: Record<string, BotGroupRightPanelPerGroupState>;
}

interface BotRightPanelStoreState extends PersistedBotRightPanelState {
  setOpen: (open: boolean) => void;
  toggleOpen: () => void;
  setWidthPx: (widthPx: number) => void;
  setBotTab: (botKey: string, tab: BotRightPanelTab) => void;
  openBotItem: (botKey: string, itemId: BotItemId) => void;
  closeBotItem: (botKey: string) => void;
  selectBotFile: (botKey: string, fileId: BotFolderEntryId) => void;
  removeBot: (botKey: string) => void;
  setGroupTab: (groupKey: string, tab: BotGroupRightPanelTab) => void;
  openGroupItem: (groupKey: string, itemId: BotGroupItemId) => void;
  closeGroupItem: (groupKey: string) => void;
  removeGroup: (groupKey: string) => void;
}

function clampBotRightPanelWidth(widthPx: number): number {
  if (!Number.isFinite(widthPx)) return BOT_RIGHT_PANEL_DEFAULT_WIDTH_PX;
  return Math.min(
    BOT_RIGHT_PANEL_MAX_WIDTH_PX,
    Math.max(BOT_RIGHT_PANEL_MIN_WIDTH_PX, Math.round(widthPx)),
  );
}

function isDefaultPerBotState(state: BotRightPanelPerBotState): boolean {
  return (
    state.tab === DEFAULT_BOT_RIGHT_PANEL_STATE.tab &&
    state.selectedItemId === DEFAULT_BOT_RIGHT_PANEL_STATE.selectedItemId &&
    state.selectedFileId === DEFAULT_BOT_RIGHT_PANEL_STATE.selectedFileId
  );
}

function touchAndCapBotEntries(
  byBotKey: Record<string, BotRightPanelPerBotState>,
  botKey: string,
  next: BotRightPanelPerBotState,
): Record<string, BotRightPanelPerBotState> {
  const { [botKey]: _previous, ...rest } = byBotKey;
  if (isDefaultPerBotState(next)) {
    return botKey in byBotKey ? rest : byBotKey;
  }
  const updated: Record<string, BotRightPanelPerBotState> = {
    ...rest,
    [botKey]: next,
  };
  const keys = Object.keys(updated);
  if (keys.length <= BOT_RIGHT_PANEL_MAX_BOT_ENTRIES) {
    return updated;
  }
  const overflow = keys.length - BOT_RIGHT_PANEL_MAX_BOT_ENTRIES;
  const trimmed: Record<string, BotRightPanelPerBotState> = {};
  for (const key of keys.slice(overflow)) {
    trimmed[key] = updated[key]!;
  }
  return trimmed;
}

function updateBotState(
  byBotKey: Record<string, BotRightPanelPerBotState>,
  botKey: string,
  updater: (current: BotRightPanelPerBotState) => BotRightPanelPerBotState,
): Record<string, BotRightPanelPerBotState> {
  const current = byBotKey[botKey] ?? DEFAULT_BOT_RIGHT_PANEL_STATE;
  const next = updater(current);
  if (
    next.tab === current.tab &&
    next.selectedItemId === current.selectedItemId &&
    next.selectedFileId === current.selectedFileId
  ) {
    return byBotKey;
  }
  return touchAndCapBotEntries(byBotKey, botKey, next);
}

function isDefaultPerGroupState(state: BotGroupRightPanelPerGroupState): boolean {
  return (
    state.tab === DEFAULT_BOT_GROUP_RIGHT_PANEL_STATE.tab &&
    state.selectedItemId === DEFAULT_BOT_GROUP_RIGHT_PANEL_STATE.selectedItemId
  );
}

function touchAndCapGroupEntries(
  byGroupKey: Record<string, BotGroupRightPanelPerGroupState>,
  groupKey: string,
  next: BotGroupRightPanelPerGroupState,
): Record<string, BotGroupRightPanelPerGroupState> {
  const { [groupKey]: _previous, ...rest } = byGroupKey;
  if (isDefaultPerGroupState(next)) {
    return groupKey in byGroupKey ? rest : byGroupKey;
  }
  const updated: Record<string, BotGroupRightPanelPerGroupState> = {
    ...rest,
    [groupKey]: next,
  };
  const keys = Object.keys(updated);
  if (keys.length <= BOT_RIGHT_PANEL_MAX_BOT_ENTRIES) {
    return updated;
  }
  const overflow = keys.length - BOT_RIGHT_PANEL_MAX_BOT_ENTRIES;
  const trimmed: Record<string, BotGroupRightPanelPerGroupState> = {};
  for (const key of keys.slice(overflow)) {
    trimmed[key] = updated[key]!;
  }
  return trimmed;
}

function updateGroupState(
  byGroupKey: Record<string, BotGroupRightPanelPerGroupState>,
  groupKey: string,
  updater: (current: BotGroupRightPanelPerGroupState) => BotGroupRightPanelPerGroupState,
): Record<string, BotGroupRightPanelPerGroupState> {
  const current = byGroupKey[groupKey] ?? DEFAULT_BOT_GROUP_RIGHT_PANEL_STATE;
  const next = updater(current);
  if (next.tab === current.tab && next.selectedItemId === current.selectedItemId) {
    return byGroupKey;
  }
  return touchAndCapGroupEntries(byGroupKey, groupKey, next);
}

export function migratePersistedBotRightPanelState(
  persistedState: unknown,
): PersistedBotRightPanelState {
  if (!persistedState || typeof persistedState !== "object") {
    return {
      open: true,
      widthPx: BOT_RIGHT_PANEL_DEFAULT_WIDTH_PX,
      byBotKey: {},
      byGroupKey: {},
    };
  }

  const candidate = persistedState as Partial<Record<string, unknown>>;
  const open = typeof candidate.open === "boolean" ? candidate.open : true;
  const widthPx =
    typeof candidate.widthPx === "number"
      ? clampBotRightPanelWidth(candidate.widthPx)
      : BOT_RIGHT_PANEL_DEFAULT_WIDTH_PX;

  let byBotKey: Record<string, BotRightPanelPerBotState> = {};
  if (candidate.byBotKey && typeof candidate.byBotKey === "object") {
    for (const [botKey, rawEntry] of Object.entries(
      candidate.byBotKey as Record<string, unknown>,
    )) {
      if (botKey.trim().length === 0 || !rawEntry || typeof rawEntry !== "object") continue;
      const entry = rawEntry as Partial<Record<string, unknown>>;
      const tab =
        typeof entry.tab === "string" && isBotRightPanelTab(entry.tab)
          ? entry.tab
          : DEFAULT_BOT_RIGHT_PANEL_STATE.tab;
      const selectedItemId =
        typeof entry.selectedItemId === "string" && entry.selectedItemId.trim().length > 0
          ? (entry.selectedItemId.trim() as BotItemId)
          : null;
      const selectedFileId =
        typeof entry.selectedFileId === "string" && isBotFolderEntryId(entry.selectedFileId)
          ? entry.selectedFileId
          : DEFAULT_BOT_RIGHT_PANEL_STATE.selectedFileId;
      byBotKey = touchAndCapBotEntries(byBotKey, botKey, {
        tab,
        selectedItemId,
        selectedFileId,
      });
    }
  }

  let byGroupKey: Record<string, BotGroupRightPanelPerGroupState> = {};
  if (candidate.byGroupKey && typeof candidate.byGroupKey === "object") {
    for (const [groupKey, rawEntry] of Object.entries(
      candidate.byGroupKey as Record<string, unknown>,
    )) {
      if (groupKey.trim().length === 0 || !rawEntry || typeof rawEntry !== "object") continue;
      const entry = rawEntry as Partial<Record<string, unknown>>;
      const tab =
        typeof entry.tab === "string" && isBotGroupRightPanelTab(entry.tab)
          ? entry.tab
          : DEFAULT_BOT_GROUP_RIGHT_PANEL_STATE.tab;
      const selectedItemId =
        typeof entry.selectedItemId === "string" && entry.selectedItemId.trim().length > 0
          ? (entry.selectedItemId.trim() as BotGroupItemId)
          : null;
      byGroupKey = touchAndCapGroupEntries(byGroupKey, groupKey, {
        tab,
        selectedItemId,
      });
    }
  }

  return { open, widthPx, byBotKey, byGroupKey };
}

export const useBotRightPanelStore = create<BotRightPanelStoreState>()(
  persist(
    (set) => ({
      open: true,
      widthPx: BOT_RIGHT_PANEL_DEFAULT_WIDTH_PX,
      byBotKey: {},
      byGroupKey: {},
      setOpen: (open) => set((state) => (state.open === open ? state : { open })),
      toggleOpen: () => set((state) => ({ open: !state.open })),
      setWidthPx: (widthPx) =>
        set((state) => {
          const clamped = clampBotRightPanelWidth(widthPx);
          return state.widthPx === clamped ? state : { widthPx: clamped };
        }),
      setBotTab: (botKey, tab) =>
        set((state) => {
          const byBotKey = updateBotState(state.byBotKey, botKey, (current) => ({
            ...current,
            tab,
          }));
          return byBotKey === state.byBotKey ? state : { byBotKey };
        }),
      openBotItem: (botKey, itemId) =>
        set((state) => {
          const byBotKey = updateBotState(state.byBotKey, botKey, (current) => ({
            ...current,
            tab: "home",
            selectedItemId: itemId,
          }));
          if (state.open && byBotKey === state.byBotKey) return state;
          return { open: true, byBotKey };
        }),
      closeBotItem: (botKey) =>
        set((state) => {
          const byBotKey = updateBotState(state.byBotKey, botKey, (current) => ({
            ...current,
            selectedItemId: null,
          }));
          return byBotKey === state.byBotKey ? state : { byBotKey };
        }),
      selectBotFile: (botKey, fileId) =>
        set((state) => {
          const byBotKey = updateBotState(state.byBotKey, botKey, (current) => ({
            ...current,
            tab: "files",
            selectedFileId: fileId,
          }));
          if (state.open && byBotKey === state.byBotKey) return state;
          return { open: true, byBotKey };
        }),
      removeBot: (botKey) =>
        set((state) => {
          if (!(botKey in state.byBotKey)) return state;
          const { [botKey]: _removed, ...byBotKey } = state.byBotKey;
          return { byBotKey };
        }),
      setGroupTab: (groupKey, tab) =>
        set((state) => {
          const byGroupKey = updateGroupState(state.byGroupKey, groupKey, (current) => ({
            ...current,
            tab,
          }));
          return byGroupKey === state.byGroupKey ? state : { byGroupKey };
        }),
      openGroupItem: (groupKey, itemId) =>
        set((state) => {
          const byGroupKey = updateGroupState(state.byGroupKey, groupKey, (current) => ({
            ...current,
            tab: "home",
            selectedItemId: itemId,
          }));
          if (state.open && byGroupKey === state.byGroupKey) return state;
          return { open: true, byGroupKey };
        }),
      closeGroupItem: (groupKey) =>
        set((state) => {
          const byGroupKey = updateGroupState(state.byGroupKey, groupKey, (current) => ({
            ...current,
            selectedItemId: null,
          }));
          return byGroupKey === state.byGroupKey ? state : { byGroupKey };
        }),
      removeGroup: (groupKey) =>
        set((state) => {
          if (!(groupKey in state.byGroupKey)) return state;
          const { [groupKey]: _removed, ...byGroupKey } = state.byGroupKey;
          return { byGroupKey };
        }),
    }),
    {
      name: BOT_RIGHT_PANEL_STORAGE_KEY,
      version: BOT_RIGHT_PANEL_STORAGE_VERSION,
      storage: createJSONStorage(() =>
        resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined),
      ),
      partialize: (state): PersistedBotRightPanelState => ({
        open: state.open,
        widthPx: state.widthPx,
        byBotKey: state.byBotKey,
        byGroupKey: state.byGroupKey,
      }),
      migrate: migratePersistedBotRightPanelState,
    },
  ),
);

export function selectBotRightPanelState(
  byBotKey: Record<string, BotRightPanelPerBotState>,
  botKey: string | null | undefined,
): BotRightPanelPerBotState {
  if (!botKey) return DEFAULT_BOT_RIGHT_PANEL_STATE;
  return byBotKey[botKey] ?? DEFAULT_BOT_RIGHT_PANEL_STATE;
}

export function selectBotGroupRightPanelState(
  byGroupKey: Record<string, BotGroupRightPanelPerGroupState>,
  groupKey: string | null | undefined,
): BotGroupRightPanelPerGroupState {
  if (!groupKey) return DEFAULT_BOT_GROUP_RIGHT_PANEL_STATE;
  return byGroupKey[groupKey] ?? DEFAULT_BOT_GROUP_RIGHT_PANEL_STATE;
}
