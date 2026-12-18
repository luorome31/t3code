import type {
  BotGroupId,
  BotGroupItem,
  BotId,
  BotItem,
  EnvironmentId,
  ThreadId as ThreadIdType,
} from "@t3tools/contracts";
import { ThreadId } from "@t3tools/contracts";
import type { RelayAgentActivityState } from "@t3tools/contracts/relay";

/**
 * Threadless Bot items publish under prefixed activity keys in the relay's
 * `threadId` slot; clients route by `deepLink` (`?itemId=`) and never treat
 * `bot-item:*` / `bot-group-item:*` keys as real threads.
 */
export type BotAttentionScope = "personal" | "group";

type AttentionItem = Pick<
  BotItem | BotGroupItem,
  "id" | "status" | "updatedAt" | "runtimeRequestId" | "requestState"
>;

const KEY_PREFIX: Record<BotAttentionScope, string> = {
  personal: "bot-item:",
  group: "bot-group-item:",
};

export function botAttentionKey(scope: BotAttentionScope, itemId: string): ThreadIdType {
  return ThreadId.make(`${KEY_PREFIX[scope]}${itemId}`);
}

function botAttentionDeepLink(input: {
  readonly environmentId: EnvironmentId;
  readonly scope: BotAttentionScope;
  readonly ownerId: BotId | BotGroupId;
  readonly itemId: string;
}): string {
  const basePath =
    input.scope === "group"
      ? `/settings/bot-groups/${encodeURIComponent(input.environmentId)}/${encodeURIComponent(input.ownerId)}`
      : `/settings/bots/${encodeURIComponent(input.environmentId)}/${encodeURIComponent(input.ownerId)}`;
  return `${basePath}?itemId=${encodeURIComponent(input.itemId)}`;
}

/** A live native request already alerts through its thread, so the item must not push twice. */
function itemHasLiveNativeRequest(
  item: Pick<AttentionItem, "runtimeRequestId" | "requestState">,
): boolean {
  return (
    item.runtimeRequestId !== undefined &&
    (item.requestState === undefined || item.requestState === "pending")
  );
}

/**
 * The relay activity for an item, or null when it should not alert. Only the
 * owner title (bot or group name) is published; item titles and bodies are
 * user content and stay on the environment.
 */
export function projectBotAttention(input: {
  readonly environmentId: EnvironmentId;
  readonly scope: BotAttentionScope;
  readonly ownerId: BotId | BotGroupId;
  readonly item: AttentionItem;
  readonly ownerTitle: string;
  readonly botsEnabled: boolean;
}): RelayAgentActivityState | null {
  const { item } = input;
  if (!input.botsEnabled || item.status !== "needs_you" || itemHasLiveNativeRequest(item)) {
    return null;
  }
  const ownerTitle = input.ownerTitle.trim();
  return {
    environmentId: input.environmentId,
    threadId: botAttentionKey(input.scope, item.id),
    projectTitle: (ownerTitle.length > 0
      ? ownerTitle
      : input.scope === "group"
        ? "Bot group"
        : "Bot") as RelayAgentActivityState["projectTitle"],
    threadTitle: (input.scope === "group"
      ? "Group item needs you"
      : "Bot item needs you") as RelayAgentActivityState["threadTitle"],
    phase: "waiting_for_input",
    headline: "Needs your input" as RelayAgentActivityState["headline"],
    modelTitle: (input.scope === "group"
      ? "Bot group"
      : "Bot") as RelayAgentActivityState["modelTitle"],
    updatedAt: item.updatedAt as RelayAgentActivityState["updatedAt"],
    deepLink: botAttentionDeepLink({
      environmentId: input.environmentId,
      scope: input.scope,
      ownerId: input.ownerId,
      itemId: item.id,
    }) as RelayAgentActivityState["deepLink"],
  };
}

export interface PublishedBotAttention {
  readonly identity: string;
  readonly updatedAt: string;
}

function attentionIdentity(state: RelayAgentActivityState): string {
  const { updatedAt: _updatedAt, ...meaningful } = state;
  return JSON.stringify(meaningful);
}

export interface BotAttentionPlan {
  readonly publish: ReadonlyArray<{
    readonly key: ThreadIdType;
    readonly state: RelayAgentActivityState;
  }>;
  /** Keys that held live state and no longer qualify; publish a null tombstone for each. */
  readonly clear: ReadonlyArray<ThreadIdType>;
}

/**
 * Diffs the desired activities against what was already published. An item
 * that stays in needs_you keeps its first alert time, since the relay alerts on
 * phase and time; leaving and re-entering the state alerts again.
 */
export function planBotAttentionPublish(input: {
  readonly desired: ReadonlyMap<ThreadIdType, RelayAgentActivityState>;
  readonly published: ReadonlyMap<ThreadIdType, PublishedBotAttention>;
}): BotAttentionPlan {
  const publish: Array<{ key: ThreadIdType; state: RelayAgentActivityState }> = [];
  for (const [key, state] of input.desired) {
    const previous = input.published.get(key);
    const stable =
      previous === undefined
        ? state
        : { ...state, updatedAt: previous.updatedAt as RelayAgentActivityState["updatedAt"] };
    if (previous?.identity === attentionIdentity(stable)) continue;
    publish.push({ key, state: stable });
  }
  const clear = [...input.published.keys()].filter((key) => !input.desired.has(key));
  return { publish, clear };
}

export function recordBotAttentionPublished(
  published: Map<ThreadIdType, PublishedBotAttention>,
  key: ThreadIdType,
  state: RelayAgentActivityState | null,
): void {
  if (state === null) {
    published.delete(key);
    return;
  }
  published.set(key, { identity: attentionIdentity(state), updatedAt: state.updatedAt });
}
