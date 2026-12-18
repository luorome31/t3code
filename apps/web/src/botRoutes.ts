import type {
  BotGroupId,
  BotGroupItemId,
  BotId,
  BotItemId,
  EnvironmentId,
} from "@t3tools/contracts";

const BOT_HOME_VIEWS = ["overview", "chat", "files", "history", "config"] as const;
export type BotHomeView = (typeof BOT_HOME_VIEWS)[number];

export interface BotHomeSearch {
  readonly view?: BotHomeView;
  readonly itemId?: BotItemId;
}

export interface BotGroupsSearch {
  readonly environmentId?: EnvironmentId;
  readonly groupId?: BotGroupId;
  readonly itemId?: BotGroupItemId;
}

export function botHomeSearchFromUrl(search: Record<string, unknown>): BotHomeSearch {
  const rawView = typeof search.view === "string" ? search.view : undefined;
  const view =
    rawView && (BOT_HOME_VIEWS as ReadonlyArray<string>).includes(rawView)
      ? (rawView as BotHomeView)
      : undefined;
  const itemId =
    typeof search.itemId === "string" && search.itemId.trim().length > 0
      ? (search.itemId.trim() as BotItemId)
      : undefined;
  return {
    ...(view ? { view } : {}),
    ...(itemId ? { itemId } : {}),
  };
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

export function isBotGroupsRoutePathname(pathname: string): boolean {
  const normalized = pathname.replace(/\/$/, "");
  return normalized === "/bots/groups";
}
