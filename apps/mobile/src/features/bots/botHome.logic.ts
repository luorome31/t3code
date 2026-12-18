import {
  countBotItems,
  isActiveBotRunStatus,
  selectBotThreads,
} from "@t3tools/client-runtime/bots";
import type {
  Bot,
  BotItem,
  BotRun,
  BotSuggestion,
  BotThreadAssociation,
  ScheduledTask,
  ThreadId,
} from "@t3tools/contracts";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";

export interface BotHomeWorkSummary {
  readonly needsYou: number;
  readonly working: number;
  readonly waiting: number;
  readonly suggestions: number;
  readonly automations: number;
  readonly activeAutomations: number;
  readonly workerThreads: number;
  readonly homeThreadId: ThreadId | null;
}

/**
 * Computes the priority work counters surfaced at the top of Bot Home:
 * Needs you / Working / Waiting / Suggestions / Automations.
 */
export function deriveBotHomeWorkSummary(input: {
  readonly bot: Pick<Bot, "id" | "homeThreadId">;
  readonly associations: ReadonlyArray<BotThreadAssociation>;
  readonly items: ReadonlyArray<BotItem>;
  readonly runs: ReadonlyArray<BotRun>;
  readonly suggestions: ReadonlyArray<BotSuggestion>;
  readonly tasks: ReadonlyArray<ScheduledTask>;
}): BotHomeWorkSummary {
  const counts = countBotItems(input.items.filter((item) => item.botId === input.bot.id));
  const activeRuns = input.runs.filter(
    (run) => run.botId === input.bot.id && isActiveBotRunStatus(run.status),
  ).length;
  const newSuggestions = input.suggestions.filter(
    (suggestion) => suggestion.botId === input.bot.id && suggestion.status === "new",
  ).length;
  const botTasks = input.tasks.filter((task) => task.botId === input.bot.id);
  const activeAutomations = botTasks.filter((task) => task.enabled).length;
  const groupedThreads = selectBotThreads(input.bot.id, input.associations, []);
  const homeThreadId =
    input.bot.homeThreadId ?? groupedThreads.home[0]?.association.threadId ?? null;

  return {
    needsYou: counts.needsYou,
    working: Math.max(counts.inProgress, activeRuns),
    waiting: counts.waiting,
    suggestions: newSuggestions,
    automations: botTasks.length,
    activeAutomations,
    workerThreads: groupedThreads.workers.length,
    homeThreadId,
  };
}

/** Starter prompts for first-chat onboarding when a bot has not started its home thread yet. */
export function buildBotFirstChatPrompts(
  bot: Pick<Bot, "name" | "purpose">,
  projectTitle: string | null,
  resolve: MessageResolver = m,
): ReadonlyArray<string> {
  const purpose = bot.purpose.trim();
  const project = projectTitle?.trim() || resolve(msg("this project"));
  return [
    purpose.length > 0
      ? resolve(msg("Introduce yourself and outline how you will handle: {purpose}", { purpose }))
      : resolve(msg("Introduce yourself and review the current state of {project}.", { project })),
    resolve(msg("Check {project} for anything urgent that needs my attention.", { project })),
    resolve(
      msg("Suggest 2–3 recurring automations that would be useful for {project}.", { project }),
    ),
  ];
}
