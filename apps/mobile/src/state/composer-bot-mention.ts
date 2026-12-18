import { useAtomValue } from "@effect/atom-react";
import { botCoversProject } from "@t3tools/client-runtime/bots";
import type { Bot, BotId, ProjectId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { readBotAvatar, readBotSlug } from "../features/bots/botPresentation";
import { appAtomRegistry } from "./atom-registry";

export interface ComposerBotMentionTarget {
  readonly botId: BotId;
  readonly botName: string;
  readonly botSlug: string | null;
  readonly botAvatar: string | null;
  readonly clientRequestId: string | null;
}

const composerBotMentionsAtom = Atom.make<Readonly<Record<string, ComposerBotMentionTarget>>>(
  {},
).pipe(Atom.keepAlive, Atom.withLabel("mobile:composer-bot-mentions"));

export function getComposerBotMention(draftKey: string | null): ComposerBotMentionTarget | null {
  if (draftKey === null) return null;
  return appAtomRegistry.get(composerBotMentionsAtom)[draftKey] ?? null;
}

export function useComposerBotMention(draftKey: string | null): ComposerBotMentionTarget | null {
  const mentions = useAtomValue(composerBotMentionsAtom);
  if (draftKey === null) return null;
  return mentions[draftKey] ?? null;
}

export function setComposerBotMention(
  draftKey: string,
  bot: Pick<Bot, "id" | "name" | "settings"> & {
    readonly avatar?: string | null;
    readonly slug?: string | null;
  },
): void {
  const current = appAtomRegistry.get(composerBotMentionsAtom);
  appAtomRegistry.set(composerBotMentionsAtom, {
    ...current,
    [draftKey]: {
      botId: bot.id,
      botName: bot.name,
      botSlug: readBotSlug(bot),
      botAvatar: readBotAvatar(bot),
      clientRequestId: null,
    },
  });
}

export function ensureComposerBotMentionRequestId(
  draftKey: string,
  createRequestId: () => string,
): string | null {
  const current = appAtomRegistry.get(composerBotMentionsAtom);
  const existing = current[draftKey];
  if (!existing) return null;
  if (existing.clientRequestId !== null) return existing.clientRequestId;
  const requestId = createRequestId();
  appAtomRegistry.set(composerBotMentionsAtom, {
    ...current,
    [draftKey]: { ...existing, clientRequestId: requestId },
  });
  return requestId;
}

export function resetComposerBotMentionRequestId(draftKey: string): void {
  const current = appAtomRegistry.get(composerBotMentionsAtom);
  const existing = current[draftKey];
  if (!existing || existing.clientRequestId === null) return;
  appAtomRegistry.set(composerBotMentionsAtom, {
    ...current,
    [draftKey]: { ...existing, clientRequestId: null },
  });
}

export function clearComposerBotMention(draftKey: string): void {
  const current = appAtomRegistry.get(composerBotMentionsAtom);
  if (!(draftKey in current)) return;
  const next = { ...current };
  delete next[draftKey];
  appAtomRegistry.set(composerBotMentionsAtom, next);
}

export interface UnstructuredBotMentionMatch<
  TBot extends Pick<Bot, "id" | "name" | "settings"> = Pick<Bot, "id" | "name" | "settings">,
> {
  readonly bot: TBot;
  readonly token: string;
  readonly prompt: string;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Detects a message starting with `@<bot name>` or `@<bot slug>` (for example when typed manually
 * without choosing from the popover), so mobile can intercept and avoid leaking a bot mention to
 * the normal thread provider.
 */
export function detectUnstructuredBotMention<
  TBot extends Pick<Bot, "id" | "name" | "settings"> & {
    readonly slug?: string | null;
  },
>(text: string, bots: ReadonlyArray<TBot>): UnstructuredBotMentionMatch<TBot> | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("@") || bots.length === 0) return null;

  const candidates: Array<{ readonly bot: TBot; readonly handle: string }> = [];
  for (const bot of bots) {
    const slug = readBotSlug(bot);
    if (slug) candidates.push({ bot, handle: slug });
    const name = bot.name.trim();
    if (name.length > 0) candidates.push({ bot, handle: name });
  }
  // Prefer longer handles so `@issue-triage` wins over `@issue`.
  candidates.sort((left, right) => right.handle.length - left.handle.length);

  for (const { bot, handle } of candidates) {
    const match = new RegExp(`^@(${escapeRegExp(handle)})(?:$|[:\\s,]+([\\s\\S]*))$`, "i").exec(
      trimmed,
    );
    if (!match) continue;
    return {
      bot,
      token: `@${match[1] ?? handle}`,
      prompt: (match[2] ?? "").trim(),
    };
  }
  return null;
}

/** Filters bots that cover `projectId` (home project, managed projects, or all-projects Butler). */
export function filterBotsForProjectMention<
  TBot extends Pick<Bot, "homeProjectId" | "managedProjectIds" | "allProjects">,
>(bots: ReadonlyArray<TBot>, projectId: ProjectId | null): ReadonlyArray<TBot> {
  if (projectId === null) return bots;
  return bots.filter((bot) => botCoversProject(bot, projectId));
}

/** Matches bots for the `@` composer menu by name, optional slug, or id. */
export function matchProjectBotMentionCandidates<
  TBot extends Pick<Bot, "id" | "name" | "settings"> & {
    readonly slug?: string | null;
    readonly homeProjectId?: ProjectId;
    readonly managedProjectIds?: ReadonlyArray<ProjectId> | undefined;
    readonly allProjects?: boolean | undefined;
  },
>(
  bots: ReadonlyArray<TBot>,
  query: string,
  projectId: ProjectId | null = null,
): ReadonlyArray<TBot> {
  const scopedBots =
    projectId === null
      ? bots
      : bots.filter((bot) =>
          bot.homeProjectId === undefined
            ? true
            : botCoversProject(
                {
                  homeProjectId: bot.homeProjectId,
                  managedProjectIds: bot.managedProjectIds,
                  allProjects: bot.allProjects,
                },
                projectId,
              ),
        );
  const normalized = query.trim().toLowerCase().replace(/^@/, "");
  if (normalized.length === 0) {
    return [...scopedBots].sort((left, right) => left.name.localeCompare(right.name));
  }
  const ranked: Array<{ readonly bot: TBot; readonly rank: number }> = [];
  for (const bot of scopedBots) {
    const name = bot.name.toLowerCase();
    const slug = readBotSlug(bot) ?? "";
    const id = bot.id.toLowerCase();
    const rank =
      slug === normalized || name === normalized || id === normalized
        ? 0
        : slug.startsWith(normalized) || name.startsWith(normalized)
          ? 1
          : id.startsWith(normalized)
            ? 2
            : slug.includes(normalized) || name.includes(normalized) || id.includes(normalized)
              ? 3
              : -1;
    if (rank >= 0) ranked.push({ bot, rank });
  }
  return ranked
    .sort((left, right) => left.rank - right.rank || left.bot.name.localeCompare(right.bot.name))
    .map(({ bot }) => bot);
}
