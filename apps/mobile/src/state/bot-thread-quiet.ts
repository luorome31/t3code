import {
  allBotOwnedThreadIds,
  botNeedsYouThreadIds,
  findBotThreadOwnership,
  quietBotThreadIds,
  type BotThreadOwnership,
} from "@t3tools/client-runtime/bots";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult, Atom } from "effect/reactivity";

import { serverEnvironment } from "./server";

const quietBotThreadsAtom = Atom.family((key: string) =>
  Atom.make((get) =>
    key === ""
      ? []
      : (key.split("\n") as EnvironmentId[]).flatMap((environmentId) => {
          const config = get(serverEnvironment.configValueAtom(environmentId));
          if (config?.settings.botsEnabled !== true) return [];
          return [
            {
              environmentId,
              result: get(serverEnvironment.botsLive({ environmentId, input: {} })),
              itemsResult: get(serverEnvironment.botItemsLive({ environmentId, input: {} })),
            },
          ];
        }),
  ).pipe(Atom.withLabel(`mobile:quiet-bot-threads:${key}`)),
);

const environmentBotsWhenEnabledAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    const config = get(serverEnvironment.configValueAtom(environmentId));
    if (config?.settings.botsEnabled !== true) return null;
    const result = get(serverEnvironment.botsLive({ environmentId, input: {} }));
    return AsyncResult.isSuccess(result) ? result.value : null;
  }).pipe(Atom.withLabel(`mobile:environment-bots-enabled:${environmentId}`)),
);

const EMPTY_BOT_THREAD_OWNERSHIP = Atom.make<BotThreadOwnership | null>(null).pipe(
  Atom.withLabel("mobile:bot-thread-ownership:empty"),
);

export type { BotThreadOwnership };

const botThreadOwnershipAtom = Atom.family((scopedKey: string) =>
  Atom.make((get): BotThreadOwnership | null => {
    const separator = scopedKey.indexOf(":");
    if (separator <= 0) return null;
    const environmentId = scopedKey.slice(0, separator) as EnvironmentId;
    const threadId = scopedKey.slice(separator + 1) as ThreadId;
    const snapshot = get(environmentBotsWhenEnabledAtom(environmentId));
    if (snapshot === null) return null;
    const association = snapshot.threads.find((entry) => entry.threadId === threadId);
    if (!association) return null;
    if (association.kind === "home") {
      const bot = snapshot.bots.find((entry) => entry.id === association.botId);
      return bot ? { bot, association, item: null } : null;
    }
    const itemsResult = get(
      serverEnvironment.botItemsLive({ environmentId, input: { botId: association.botId } }),
    );
    const items = AsyncResult.isSuccess(itemsResult) ? itemsResult.value.items : undefined;
    return findBotThreadOwnership({
      threadId,
      bots: snapshot.bots,
      associations: snapshot.threads,
      items,
    });
  }).pipe(Atom.withLabel(`mobile:bot-thread-ownership:${scopedKey}`)),
);

/**
 * Returns the owning bot and association for a thread when bots are enabled in that environment,
 * or null when bots are disabled or the thread does not belong to a bot.
 */
export function useBotThreadOwnership(
  environmentId: EnvironmentId | null,
  threadId: ThreadId | null,
): BotThreadOwnership | null {
  return useAtomValue(
    environmentId === null || threadId === null
      ? EMPTY_BOT_THREAD_OWNERSHIP
      : botThreadOwnershipAtom(`${environmentId}:${threadId}`),
  );
}

/**
 * Scoped thread keys for automated/mention/scheduled bot threads, which stay quiet unless they
 * need attention. Respects each environment's `botsEnabled` setting.
 */
export function useQuietBotThreadKeys(
  environmentIds: ReadonlyArray<EnvironmentId>,
): ReadonlySet<string> {
  const key = [...new Set(environmentIds)].sort().join("\n");
  const entries = useAtomValue(quietBotThreadsAtom(key));
  const keys = new Set<string>();
  for (const { environmentId, result, itemsResult } of entries) {
    if (!AsyncResult.isSuccess(result)) continue;
    const needsYouThreads = AsyncResult.isSuccess(itemsResult)
      ? botNeedsYouThreadIds(itemsResult.value.items, result.value.bots)
      : null;
    for (const threadId of quietBotThreadIds(result.value.threads)) {
      if (needsYouThreads?.has(threadId)) continue;
      keys.add(`${environmentId}:${threadId}`);
    }
  }
  return keys;
}

/**
 * Scoped thread keys for every thread owned by any bot (`home`, `worker`, `scheduled`) in
 * environments where `botsEnabled === true`, so ordinary thread shelves stay strictly isolated.
 */
export function useBotOwnedThreadKeys(
  environmentIds: ReadonlyArray<EnvironmentId>,
): ReadonlySet<string> {
  const key = [...new Set(environmentIds)].sort().join("\n");
  const entries = useAtomValue(quietBotThreadsAtom(key));
  const keys = new Set<string>();
  for (const { environmentId, result } of entries) {
    if (!AsyncResult.isSuccess(result)) continue;
    for (const threadId of allBotOwnedThreadIds(result.value.threads)) {
      keys.add(`${environmentId}:${threadId}`);
    }
  }
  return keys;
}
