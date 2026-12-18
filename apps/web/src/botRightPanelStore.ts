import { isBotFolderEntryId, type BotFolderEntryId } from "@t3tools/client-runtime/bots";
import type { BotId, BotItemId, EnvironmentId } from "@t3tools/contracts";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "./lib/storage";

export const BOT_RIGHT_PANEL_TABS = ["home", "automations", "chats", "files"] as const;
export type BotRightPanelTab = (typeof BOT_RIGHT_PANEL_TABS)[number];

export const BOT_RIGHT_PANEL_STORAGE_KEY = "t3code:bot-right-panel:v1";
export const BOT_RIGHT_PANEL_STORAGE_VERSION = 1;
export const BOT_RIGHT_PANEL_DEFAULT_WIDTH_PX = 380;
export const BOT_RIGHT_PANEL_MIN_WIDTH_PX = 300;
export const BOT_RIGHT_PANEL_MAX_WIDTH_PX = 560;
export const BOT_RIGHT_PANEL_MAX_BOT_ENTRIES = 50;

export function isBotRightPanelTab(value: string): value is BotRightPanelTab {
  return (BOT_RIGHT_PANEL_TABS as ReadonlyArray<string>).includes(value);
}

export function scopedBotKey(environmentId: EnvironmentId, botId: BotId): string {
  return `${environmentId}:${botId}`;
}

export interface BotRightPanelPerBotState {
  readonly tab: BotRightPanelTab;
  readonly selectedItemId: BotItemId | null;
  readonly selectedFileId: BotFolderEntryId;
}

export const DEFAULT_BOT_RIGHT_PANEL_STATE: BotRightPanelPerBotState = {
  tab: "home",
  selectedItemId: null,
  selectedFileId: "soul",
};

interface PersistedBotRightPanelState {
  readonly open: boolean;
  readonly widthPx: number;
  readonly byBotKey: Record<string, BotRightPanelPerBotState>;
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

export function migratePersistedBotRightPanelState(
  persistedState: unknown,
): PersistedBotRightPanelState {
  if (!persistedState || typeof persistedState !== "object") {
    return {
      open: true,
      widthPx: BOT_RIGHT_PANEL_DEFAULT_WIDTH_PX,
      byBotKey: {},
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

  return { open, widthPx, byBotKey };
}

export const useBotRightPanelStore = create<BotRightPanelStoreState>()(
  persist(
    (set) => ({
      open: true,
      widthPx: BOT_RIGHT_PANEL_DEFAULT_WIDTH_PX,
      byBotKey: {},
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
