import { orderBotRuns, selectBotThreadsFromSource } from "@t3tools/client-runtime/bots";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  Bot,
  BotRunStatus,
  BotThreadAssociation,
  EnvironmentId,
  ThreadId,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { msg, T, useGT, useMessages, type Msg } from "gt-react";
import { BotIcon } from "lucide-react";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { buildThreadRouteParams } from "../../threadRoutes";
import { ThreadDetailsSection } from "../chat/ThreadDetailsSection";
import { Badge } from "../ui/badge";

const RUN_STATUS_LABELS: Record<BotRunStatus, string | Msg> = {
  queued: msg({ context: "bot run status" })`Queued`,
  running: msg({ context: "bot run status" })`Running`,
  needs_you: msg({ context: "bot run status" })`Needs you`,
  waiting: msg({ context: "bot run status" })`Waiting`,
  succeeded: msg({ context: "bot run status" })`Succeeded`,
  failed: msg({ context: "bot run status" })`Failed`,
  skipped: msg({ context: "bot run status" })`Skipped`,
  cancelled: msg({ context: "bot run status" })`Cancelled`,
};

function statusVariant(status: BotRunStatus) {
  if (status === "failed") return "error" as const;
  if (status === "succeeded") return "success" as const;
  if (status === "running") return "info" as const;
  if (status === "needs_you") return "warning" as const;
  return "outline" as const;
}

/** Non-turn bot cards for mentions launched from this thread, shown in the details panel. */
export function ThreadBotMentionsPanel({
  environmentId,
  threadId,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const messages = useMessages();
  const botsQuery = useEnvironmentQuery(
    serverEnvironment.botsLive({ environmentId, input: {} }),
    messages,
  );
  const mentions = selectBotThreadsFromSource(botsQuery.data?.threads ?? [], threadId);
  if (mentions.length === 0) return null;
  return (
    <ThreadBotMentionsList
      environmentId={environmentId}
      mentions={mentions}
      bots={botsQuery.data?.bots ?? []}
    />
  );
}

function ThreadBotMentionsList({
  environmentId,
  mentions,
  bots,
}: {
  readonly environmentId: EnvironmentId;
  readonly mentions: ReadonlyArray<BotThreadAssociation>;
  readonly bots: ReadonlyArray<Pick<Bot, "id" | "name">>;
}) {
  const gt = useGT();
  const messages = useMessages();
  const runsQuery = useEnvironmentQuery(
    serverEnvironment.botRunsLive({ environmentId, input: { limit: 100 } }),
    messages,
  );
  const runs = orderBotRuns(runsQuery.data?.runs ?? []);
  const botName = (botId: string) => bots.find((bot) => bot.id === botId)?.name ?? messages(msg`Bot`);
  return (
    <ThreadDetailsSection
      headingId="thread-details-bot-mentions-heading"
      title={gt`Bot mentions`}
    >
      <ul className="m-0 list-none p-0">
        {mentions.map((association) => {
          const run = runs.find((entry) => entry.threadId === association.threadId);
          return (
            <li key={association.threadId}>
              <Link
                to="/$environmentId/$threadId"
                params={buildThreadRouteParams(scopeThreadRef(environmentId, association.threadId))}
                className="flex min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-foreground hover:bg-accent"
              >
                <BotIcon className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{botName(association.botId)}</span>
                {run ? (
                  <Badge variant={statusVariant(run.status)} size="sm">
                    {messages(RUN_STATUS_LABELS[run.status])}
                  </Badge>
                ) : (
                  <Badge variant="outline" size="sm">
                    <T>Open bot thread</T>
                  </Badge>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </ThreadDetailsSection>
  );
}
