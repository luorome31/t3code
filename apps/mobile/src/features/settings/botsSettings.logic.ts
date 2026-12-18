import {
  botCoversProject,
  botHomeFileCharCount,
  botHomeFileMaxChars,
  isBotHomeFileOverLimit,
  selectBotThreads,
  type BotThreadGroups,
} from "@t3tools/client-runtime/bots";
import {
  isBotError,
  type BotHomeFileKind,
  type BotId,
  type BotThreadAssociation,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";

export interface BotProjectFilterGroup {
  readonly members: ReadonlyArray<{
    readonly project: {
      readonly environmentId: EnvironmentId;
      readonly id: ProjectId;
    };
  }>;
}

/**
 * The home projects a bot must belong to for the selected project filter. `null` means the
 * filter is off; an absent group (an unavailable project) matches nothing.
 */
export function botProjectIdsForGroup(
  group: BotProjectFilterGroup | null | undefined,
  environmentId: EnvironmentId,
): ReadonlyArray<ProjectId> | null {
  if (group === null) return null;
  return (
    group?.members
      .filter((member) => member.project.environmentId === environmentId)
      .map((member) => member.project.id) ?? []
  );
}

export function filterBotsByProject<
  TBot extends {
    readonly homeProjectId: ProjectId;
    readonly managedProjectIds?: ReadonlyArray<ProjectId> | undefined;
    readonly allProjects?: boolean | undefined;
  },
>(bots: ReadonlyArray<TBot>, projectIds: ReadonlyArray<ProjectId> | null): ReadonlyArray<TBot> {
  return projectIds === null
    ? bots
    : bots.filter((bot) => projectIds.some((projectId) => botCoversProject(bot, projectId)));
}

export interface BotSendAttemptState {
  readonly requestId: string | null;
}

export const INITIAL_BOT_SEND_ATTEMPT: BotSendAttemptState = { requestId: null };

/** Reuses the attempt's request id so retrying the same send is idempotent on the server. */
export function beginBotSendAttempt(
  attempt: BotSendAttemptState,
  createRequestId: () => string,
): { readonly requestId: string; readonly attempt: BotSendAttemptState } {
  const requestId = attempt.requestId ?? createRequestId();
  return { requestId, attempt: { requestId } };
}

export function resetBotSendAttempt(): BotSendAttemptState {
  return INITIAL_BOT_SEND_ATTEMPT;
}

export interface BotHomeFileSaveState {
  readonly count: number;
  readonly limit: number;
  readonly overLimit: boolean;
  readonly dirty: boolean;
  readonly canSave: boolean;
}

export function botHomeFileSaveState(
  kind: BotHomeFileKind,
  savedContent: string,
  draft: string,
  options: { readonly busy: boolean; readonly canWrite: boolean },
): BotHomeFileSaveState {
  const overLimit = isBotHomeFileOverLimit(kind, draft);
  const dirty = draft !== savedContent;
  return {
    count: botHomeFileCharCount(draft),
    limit: botHomeFileMaxChars(kind),
    overLimit,
    dirty,
    canSave: options.canWrite && !options.busy && !overLimit && dirty,
  };
}

export function isBotRevisionConflict(cause: unknown): boolean {
  return isBotError(cause) && cause.reason === "revision_conflict";
}

export function selectBotThreadGroupsForEnvironment<
  TThread extends { readonly id: ThreadId; readonly environmentId: EnvironmentId },
>(
  botId: BotId,
  environmentId: EnvironmentId,
  associations: ReadonlyArray<BotThreadAssociation>,
  threads: ReadonlyArray<TThread>,
): BotThreadGroups<TThread> {
  return selectBotThreads(
    botId,
    associations,
    threads.filter((thread) => thread.environmentId === environmentId),
  );
}
