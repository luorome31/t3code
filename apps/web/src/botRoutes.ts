import { isBotFolderEntryId, type BotFolderEntryId } from "@t3tools/client-runtime/bots";
import type {
  BotGroupId,
  BotGroupItemId,
  BotGroupRoomId,
  BotId,
  BotItemId,
  EnvironmentId,
} from "@t3tools/contracts";

import {
  isBotGroupRightPanelTab,
  isBotRightPanelTab,
  type BotGroupRightPanelTab,
  type BotRightPanelTab,
} from "./botRightPanelStore";

const BOT_HOME_VIEWS = ["overview", "chat", "files", "history", "config"] as const;
export type BotHomeView = (typeof BOT_HOME_VIEWS)[number];

export interface BotHomeSearch {
  readonly view?: BotHomeView;
  readonly tab?: BotRightPanelTab;
  readonly itemId?: BotItemId;
  readonly file?: string;
}

export interface BotPanelRouteIntent {
  readonly tab?: BotRightPanelTab;
  readonly selectedItemId?: BotItemId;
  readonly selectedFileId?: BotFolderEntryId;
}

export interface BotGroupsSearch {
  readonly environmentId?: EnvironmentId;
  readonly groupId?: BotGroupId;
  readonly itemId?: BotGroupItemId;
}

export interface BotGroupHomeSearch {
  readonly roomId?: BotGroupRoomId;
  readonly tab?: BotGroupRightPanelTab;
  readonly itemId?: BotGroupItemId;
}

export function botHomeSearchFromUrl(search: Record<string, unknown>): BotHomeSearch {
  const rawView = typeof search.view === "string" ? search.view : undefined;
  const view =
    rawView && (BOT_HOME_VIEWS as ReadonlyArray<string>).includes(rawView)
      ? (rawView as BotHomeView)
      : undefined;
  const rawTab = typeof search.tab === "string" ? search.tab : undefined;
  const tab = rawTab && isBotRightPanelTab(rawTab) ? rawTab : undefined;
  const itemId =
    typeof search.itemId === "string" && search.itemId.trim().length > 0
      ? (search.itemId.trim() as BotItemId)
      : undefined;
  const file =
    typeof search.file === "string" && search.file.trim().length > 0
      ? search.file.trim()
      : undefined;
  return {
    ...(view ? { view } : {}),
    ...(tab ? { tab } : {}),
    ...(itemId ? { itemId } : {}),
    ...(file ? { file } : {}),
  };
}

function parseBotFolderEntryQuery(raw: string | undefined): BotFolderEntryId | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  if (isBotFolderEntryId(trimmed)) return trimmed;
  if (trimmed === "SOUL.md") return "soul";
  if (trimmed === "MEMORY.md") return "memory";
  if (trimmed === "decisions-log") return "decisions";
  if (trimmed === "bot-config") return "config";
  const skillPathMatch = /^skills\/([^/]+)\/SKILL\.md$/.exec(trimmed);
  if (skillPathMatch && skillPathMatch[1]) {
    return `skill:${skillPathMatch[1]}`;
  }
  return undefined;
}

/**
 * Maps current (`?tab=...&file=...&itemId=...`) and legacy (`?view=files|history|config`)
 * Bot route search params into an explicit right-panel state intent, or `null` when none is specified.
 */
export function resolveBotPanelRouteIntent(search: BotHomeSearch): BotPanelRouteIntent | null {
  const selectedFileId = parseBotFolderEntryQuery(search.file);

  if (search.tab !== undefined) {
    return {
      tab: search.tab,
      ...(search.tab === "home" && search.itemId !== undefined
        ? { selectedItemId: search.itemId }
        : {}),
      ...(search.tab === "files" && selectedFileId !== undefined ? { selectedFileId } : {}),
    };
  }

  if (search.itemId !== undefined) {
    return { tab: "home", selectedItemId: search.itemId };
  }

  if (selectedFileId !== undefined) {
    return { tab: "files", selectedFileId };
  }

  switch (search.view) {
    case "files":
      return { tab: "files" };
    case "history":
      return { tab: "chats" };
    case "config":
      return { tab: "files", selectedFileId: "config" };
    case "overview":
    case "chat":
      return { tab: "home" };
    default:
      return null;
  }
}

export function botGroupsSearchFromUrl(search: Record<string, unknown>): BotGroupsSearch {
  const environmentId =
    typeof search.environmentId === "string" && search.environmentId.trim().length > 0
      ? (search.environmentId.trim() as EnvironmentId)
      : undefined;
  const groupId =
    typeof search.groupId === "string" && search.groupId.trim().length > 0
      ? (search.groupId.trim() as BotGroupId)
      : undefined;
  const itemId =
    typeof search.itemId === "string" && search.itemId.trim().length > 0
      ? (search.itemId.trim() as BotGroupItemId)
      : undefined;
  return {
    ...(environmentId ? { environmentId } : {}),
    ...(groupId ? { groupId } : {}),
    ...(itemId ? { itemId } : {}),
  };
}

export function buildBotHomeRouteParams(
  environmentId: EnvironmentId,
  botId: BotId,
): {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
} {
  return { environmentId, botId };
}

export function isBotHomeRoutePathname(
  pathname: string,
  environmentId: EnvironmentId,
  botId: BotId,
): boolean {
  const parts = pathname.replace(/\/$/, "").split("/");
  if (parts.length !== 4 || parts[0] !== "" || parts[1] !== "bots") return false;
  try {
    return (
      decodeURIComponent(parts[2]!) === environmentId && decodeURIComponent(parts[3]!) === botId
    );
  } catch {
    return false;
  }
}

export function botGroupHomeSearchFromUrl(search: Record<string, unknown>): BotGroupHomeSearch {
  const roomId =
    typeof search.roomId === "string" && search.roomId.trim().length > 0
      ? (search.roomId.trim() as BotGroupRoomId)
      : undefined;
  const rawTab = typeof search.tab === "string" ? search.tab : undefined;
  const tab = rawTab && isBotGroupRightPanelTab(rawTab) ? rawTab : undefined;
  const itemId =
    typeof search.itemId === "string" && search.itemId.trim().length > 0
      ? (search.itemId.trim() as BotGroupItemId)
      : undefined;
  return {
    ...(roomId ? { roomId } : {}),
    ...(tab ? { tab } : {}),
    ...(itemId ? { itemId } : {}),
  };
}

export function buildBotGroupHomeRouteParams(
  environmentId: EnvironmentId,
  groupId: BotGroupId,
): {
  readonly environmentId: EnvironmentId;
  readonly groupId: BotGroupId;
} {
  return { environmentId, groupId };
}

export function isBotGroupHomeRoutePathname(
  pathname: string,
  environmentId?: EnvironmentId,
  groupId?: BotGroupId,
): boolean {
  const parts = pathname.replace(/\/$/, "").split("/");
  if (parts.length !== 5 || parts[0] !== "" || parts[1] !== "bots" || parts[2] !== "groups") {
    return false;
  }
  try {
    const decodedEnv = decodeURIComponent(parts[3]!);
    const decodedGroup = decodeURIComponent(parts[4]!);
    if (decodedEnv.length === 0 || decodedGroup.length === 0) return false;
    if (environmentId !== undefined && decodedEnv !== environmentId) return false;
    if (groupId !== undefined && decodedGroup !== groupId) return false;
    return true;
  } catch {
    return false;
  }
}

export function isBotGroupsRoutePathname(pathname: string): boolean {
  const normalized = pathname.replace(/\/$/, "");
  return normalized === "/bots/groups";
}
