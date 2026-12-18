function dataFromNotificationResponse(response: unknown): Record<string, unknown> | null {
  if (typeof response !== "object" || response === null) {
    return null;
  }
  const notification = (response as { readonly notification?: unknown }).notification;
  if (typeof notification !== "object" || notification === null) {
    return null;
  }
  const request = (notification as { readonly request?: unknown }).request;
  if (typeof request !== "object" || request === null) {
    return null;
  }
  const content = (request as { readonly content?: unknown }).content;
  if (typeof content !== "object" || content === null) {
    return null;
  }
  const data = (content as { readonly data?: unknown }).data;
  return typeof data === "object" && data !== null ? (data as Record<string, unknown>) : null;
}

function identifierFromNotificationResponse(response: unknown): string | null {
  if (typeof response !== "object" || response === null) {
    return null;
  }
  const notification = (response as { readonly notification?: unknown }).notification;
  if (typeof notification !== "object" || notification === null) {
    return null;
  }
  const request = (notification as { readonly request?: unknown }).request;
  if (typeof request !== "object" || request === null) {
    return null;
  }
  const identifier = (request as { readonly identifier?: unknown }).identifier;
  return typeof identifier === "string" ? identifier : null;
}

const SYNTHETIC_BOT_ATTENTION_PREFIXES = ["bot-item:", "bot-group-item:"] as const;

function isSyntheticBotAttentionThreadId(threadId: string): boolean {
  return SYNTHETIC_BOT_ATTENTION_PREFIXES.some((prefix) => threadId.startsWith(prefix));
}

function encodeThreadDeepLink(input: {
  readonly environmentId: string;
  readonly threadId: string;
}): string | null {
  if (
    input.environmentId.length === 0 ||
    input.threadId.length === 0 ||
    isSyntheticBotAttentionThreadId(input.threadId)
  ) {
    return null;
  }
  try {
    return `/threads/${encodeURIComponent(input.environmentId)}/${encodeURIComponent(input.threadId)}`;
  } catch {
    return null;
  }
}

function encodeBotAttentionDeepLink(input: {
  readonly kind: "bots" | "bot-groups";
  readonly environmentId: string;
  readonly ownerId: string;
  readonly itemId?: string | undefined;
}): string | null {
  if (
    input.environmentId.length === 0 ||
    input.ownerId.length === 0 ||
    (input.itemId !== undefined && input.itemId.length === 0)
  ) {
    return null;
  }
  try {
    const base = `/settings/${input.kind}/${encodeURIComponent(input.environmentId)}/${encodeURIComponent(input.ownerId)}`;
    return input.itemId === undefined ? base : `${base}?itemId=${encodeURIComponent(input.itemId)}`;
  } catch {
    return null;
  }
}

function normalizeThreadDeepLink(value: string): string | null {
  const parts = value.split("/");
  if (parts.length !== 4 || parts[0] !== "" || parts[1] !== "threads") {
    return null;
  }

  try {
    return encodeThreadDeepLink({
      environmentId: decodeURIComponent(parts[2] ?? ""),
      threadId: decodeURIComponent(parts[3] ?? ""),
    });
  } catch {
    return null;
  }
}

function normalizeBotAttentionDeepLink(pathname: string, query: string | undefined): string | null {
  const parts = pathname.split("/");
  if (
    parts.length !== 5 ||
    parts[0] !== "" ||
    parts[1] !== "settings" ||
    (parts[2] !== "bots" && parts[2] !== "bot-groups")
  ) {
    return null;
  }

  let itemId: string | undefined;
  if (query !== undefined) {
    const params = new URLSearchParams(query);
    const entries = [...params.entries()];
    if (entries.length !== 1 || entries[0]?.[0] !== "itemId" || entries[0][1].length === 0) {
      return null;
    }
    itemId = entries[0][1];
  }

  try {
    return encodeBotAttentionDeepLink({
      kind: parts[2],
      environmentId: decodeURIComponent(parts[3] ?? ""),
      ownerId: decodeURIComponent(parts[4] ?? ""),
      itemId,
    });
  } catch {
    return null;
  }
}

function normalizeAgentNotificationDeepLink(value: string): string | null {
  if (value.trim() !== value || value.startsWith("//") || value.includes("#")) {
    return null;
  }
  const queryIndex = value.indexOf("?");
  const pathname = queryIndex >= 0 ? value.slice(0, queryIndex) : value;
  const query = queryIndex >= 0 ? value.slice(queryIndex + 1) : undefined;
  if (pathname.startsWith("/threads/")) {
    return query === undefined ? normalizeThreadDeepLink(pathname) : null;
  }
  if (pathname.startsWith("/settings/bots/") || pathname.startsWith("/settings/bot-groups/")) {
    return normalizeBotAttentionDeepLink(pathname, query);
  }
  return null;
}

export function deepLinkScreenPath(deepLink: string): string {
  const queryIndex = deepLink.indexOf("?");
  return queryIndex >= 0 ? deepLink.slice(0, queryIndex) : deepLink;
}

export function threadDeepLinkOnScreen(pathname: string): string | null {
  const screenPath = deepLinkScreenPath(pathname);
  const threadMatch = /^\/threads\/([^/]+)\/([^/]+)(?:\/|$)/.exec(screenPath);
  if (threadMatch?.[1] && threadMatch[2]) {
    return `/threads/${threadMatch[1]}/${threadMatch[2]}`;
  }
  const botMatch = /^\/settings\/(bots|bot-groups)\/([^/]+)\/([^/]+)(?:\/|$)/.exec(screenPath);
  if (botMatch?.[1] && botMatch[2] && botMatch[3]) {
    return `/settings/${botMatch[1]}/${botMatch[2]}/${botMatch[3]}`;
  }
  return null;
}

export function extractAgentNotificationDeepLink(response: unknown): string | null {
  const data = dataFromNotificationResponse(response);
  const deepLink = data?.deepLink;
  if (typeof deepLink === "string") {
    const normalizedDeepLink = normalizeAgentNotificationDeepLink(deepLink);
    if (normalizedDeepLink) {
      return normalizedDeepLink;
    }
  }

  const environmentId = data?.environmentId;
  const threadId = data?.threadId;
  if (typeof environmentId === "string" && typeof threadId === "string") {
    return encodeThreadDeepLink({ environmentId, threadId });
  }
  return null;
}

export function routeAgentNotificationResponseOnce(input: {
  readonly handledResponseIds: Set<string>;
  readonly response: unknown;
  readonly navigate: (deepLink: string) => void;
}): void {
  const responseId = identifierFromNotificationResponse(input.response);
  if (responseId && input.handledResponseIds.has(responseId)) {
    return;
  }
  const deepLink = extractAgentNotificationDeepLink(input.response);
  if (deepLink) {
    input.navigate(deepLink);
  }
  if (responseId) {
    input.handledResponseIds.add(responseId);
  }
}
