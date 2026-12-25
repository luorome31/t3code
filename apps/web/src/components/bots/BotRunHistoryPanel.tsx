import { orderBotRuns } from "@t3tools/client-runtime/bots";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { Bot, BotRun, BotRunSourceKind, EnvironmentId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { msg, T, useLocale, useMessages, type Msg } from "gt-react";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { Badge } from "../ui/badge";
import {
  BOT_RUN_STATUS_LABELS as STATUS_LABELS,
  botRunStatusVariant as statusVariant,
} from "./botPanelLabels";

const SOURCE_LABELS: Record<BotRunSourceKind, string | Msg> = {
  manual: msg({ context: "bot run source" })`Manual`,
  automation: msg({ context: "bot run source" })`Automation`,
  mention: msg({ context: "bot run source" })`Mention`,
  handoff: msg({ context: "bot run source" })`Handoff`,
};

export function BotRunHistoryPanel({
  environmentId,
  botId,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: Bot["id"];
}) {
  const messages = useMessages();
  const locale = useLocale();
  const runsQuery = useEnvironmentQuery(
    serverEnvironment.botRunsLive({ environmentId, input: { botId, limit: 50 } }),
    messages,
  );
  const dateFormat = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const runs = orderBotRuns(runsQuery.data?.runs ?? []);
  return (
    <section className="space-y-3">
      <h3 className="text-sm font-medium">
        <T>Run history</T>
      </h3>
      {runsQuery.error ? (
        <p className="text-sm text-destructive" role="status">
          {runsQuery.error}
        </p>
      ) : runsQuery.data === null ? (
        <p className="text-sm text-muted-foreground" role="status">
          <T>Loading runs…</T>
        </p>
      ) : runs.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          <T>No runs recorded yet.</T>
        </p>
      ) : (
        <div className="space-y-1.5">
          {runs.map((run: BotRun) => (
            <article
              key={run.id}
              className="flex flex-wrap items-start justify-between gap-2 rounded-md border border-border/60 px-3 py-2"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <p className="flex flex-wrap items-center gap-1.5 text-sm">
                  <Badge variant="outline" size="sm">
                    {messages(SOURCE_LABELS[run.sourceKind])}
                  </Badge>
                  <Badge variant={statusVariant(run.status)} size="sm">
                    {messages(STATUS_LABELS[run.status])}
                  </Badge>
                  <span className="text-xs text-muted-foreground">
                    {dateFormat.format(new Date(run.startedAt))}
                  </span>
                </p>
                <p className="text-xs text-muted-foreground">
                  {run.modelSelection.instanceId} / {run.modelSelection.model}
                  {run.finishedAt ? ` · ${dateFormat.format(new Date(run.finishedAt))}` : ""}
                </p>
                {run.error ? (
                  <p className="line-clamp-2 text-xs text-destructive">{run.error}</p>
                ) : null}
              </div>
              {run.threadId ? (
                <Link
                  to="/$environmentId/$threadId"
                  params={buildThreadRouteParams(scopeThreadRef(environmentId, run.threadId))}
                  className="text-xs text-muted-foreground underline-offset-2 hover:underline"
                >
                  <T>Open thread</T>
                </Link>
              ) : null}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
