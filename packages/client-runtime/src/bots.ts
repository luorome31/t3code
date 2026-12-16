import {
  BOT_MEMORY_MAX_CHARS,
  BOT_SOUL_MAX_CHARS,
  type BotHomeFileKind,
  type BotId,
  type BotThreadAssociation,
  type ThreadId,
} from "@t3tools/contracts";

export interface BotThreadEntry<TThread> {
  readonly association: BotThreadAssociation;
  readonly thread: TThread | null;
}

export interface BotThreadGroups<TThread> {
  readonly home: ReadonlyArray<BotThreadEntry<TThread>>;
  readonly workers: ReadonlyArray<BotThreadEntry<TThread>>;
}

/** Matches a bot's thread associations with the threads loaded for its environment. */
export function selectBotThreads<TThread extends { readonly id: ThreadId }>(
  botId: BotId,
  associations: ReadonlyArray<BotThreadAssociation>,
  threads: ReadonlyArray<TThread>,
): BotThreadGroups<TThread> {
  const threadsById = new Map(threads.map((thread) => [thread.id, thread] as const));
  const home: BotThreadEntry<TThread>[] = [];
  const workers: BotThreadEntry<TThread>[] = [];
  for (const association of associations) {
    if (association.botId !== botId) continue;
    const entry = { association, thread: threadsById.get(association.threadId) ?? null };
    if (association.kind === "home") home.push(entry);
    else workers.push(entry);
  }
  const byRecentAssociation = (left: BotThreadEntry<TThread>, right: BotThreadEntry<TThread>) =>
    right.association.updatedAt.localeCompare(left.association.updatedAt);
  home.sort(byRecentAssociation);
  workers.sort(
    (left, right) =>
      Number(left.association.kind === "scheduled") -
        Number(right.association.kind === "scheduled") || byRecentAssociation(left, right),
  );
  return { home, workers };
}

/** The bot that owns a thread, or null when no bot is associated with it. */
export function botForThread(
  associations: ReadonlyArray<BotThreadAssociation>,
  threadId: ThreadId,
): BotId | null {
  return associations.find((association) => association.threadId === threadId)?.botId ?? null;
}

export const BOT_HOME_FILE_LIMITS: Readonly<Record<BotHomeFileKind, number>> = {
  soul: BOT_SOUL_MAX_CHARS,
  memory: BOT_MEMORY_MAX_CHARS,
};

/** Limits count code points, matching the server's `Array.from(content).length` check. */
export function botHomeFileCharCount(content: string): number {
  return Array.from(content).length;
}

export function botHomeFileMaxChars(kind: BotHomeFileKind): number {
  return BOT_HOME_FILE_LIMITS[kind];
}

export function isBotHomeFileOverLimit(kind: BotHomeFileKind, content: string): boolean {
  return botHomeFileCharCount(content) > BOT_HOME_FILE_LIMITS[kind];
}
