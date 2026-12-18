import {
  buildBotDecisionTimeline,
  type BotDecisionTimelineEntry,
} from "@t3tools/client-runtime/bots";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { BotId, EnvironmentId, ThreadId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { msg, T, useGT, useLocale, useMessages } from "gt-react";
import {
  ArrowRightLeftIcon,
  ArrowUpRightIcon,
  BookOpenIcon,
  CheckCircle2Icon,
  FileTextIcon,
} from "lucide-react";
import { useState } from "react";

import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { buildThreadRouteParams } from "../../threadRoutes";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Toggle, ToggleGroup } from "../ui/toggle-group";

type TimelineFilter = "all" | "decisions" | "files" | "handoffs";

const REVISION_SOURCE_LABELS: Record<string, string> = {
  agent: msg("Bot", { $context: "bot revision source" }),
  bot: msg("Bot", { $context: "bot revision source" }),
  upkeep: msg("Upkeep", { $context: "bot revision source" }),
  user: msg("You", { $context: "bot revision source" }),
  import: msg("Import", { $context: "bot revision source" }),
  template: msg("Template", { $context: "bot revision source" }),
};

const HANDOFF_STATUS_LABELS: Record<string, string> = {
  delivered: msg("Delivered", { $context: "bot handoff status" }),
  queued: msg("Queued", { $context: "bot handoff status" }),
  failed: msg("Failed", { $context: "bot handoff status" }),
};

function matchesFilter(entry: BotDecisionTimelineEntry, filter: TimelineFilter): boolean {
  if (filter === "all") return true;
  if (filter === "decisions") return entry.kind === "decision";
  if (filter === "files") return entry.kind === "memory" || entry.kind === "soul";
  return entry.kind === "handoff";
}

export function BotDecisionTimelinePanel({
  environmentId,
  botId,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const [filter, setFilter] = useState<TimelineFilter>("all");

  const itemsQuery = useEnvironmentQuery(
    serverEnvironment.botItemsLive({ environmentId, input: { botId } }),
    messages,
  );
  const memoryRevisionsQuery = useEnvironmentQuery(
    serverEnvironment.botHomeFileRevisions({ environmentId, input: { botId, kind: "memory" } }),
    messages,
  );
  const soulRevisionsQuery = useEnvironmentQuery(
    serverEnvironment.botHomeFileRevisions({ environmentId, input: { botId, kind: "soul" } }),
    messages,
  );
  const botsQuery = useEnvironmentQuery(
    serverEnvironment.botsLive({ environmentId, input: {} }),
    messages,
  );

  const botNamesById = new Map((botsQuery.data?.bots ?? []).map((bot) => [bot.id, bot.name]));
  const entries = buildBotDecisionTimeline({
    items: itemsQuery.data?.items ?? [],
    replies: itemsQuery.data?.replies,
    handoffs: itemsQuery.data?.handoffs,
    memoryRevisions: memoryRevisionsQuery.data?.revisions,
    soulRevisions: soulRevisionsQuery.data?.revisions,
    botNamesById,
  });
  const filteredEntries = entries.filter((entry) => matchesFilter(entry, filter));
  const loading =
    itemsQuery.data === null &&
    memoryRevisionsQuery.data === null &&
    soulRevisionsQuery.data === null &&
    !itemsQuery.error &&
    !memoryRevisionsQuery.error &&
    !soulRevisionsQuery.error;
  const error = itemsQuery.error ?? memoryRevisionsQuery.error ?? soulRevisionsQuery.error;
  const dateFormat = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });

  const formatParticipant = (label: string) => {
    if (label === "user") return gt("You");
    if (label === "bot") return gt("Bot");
    return label;
  };

  const renderThreadLink = (threadId: ThreadId | null | undefined) => {
    if (!threadId) return null;
    return (
      <Button
        size="xs"
        variant="ghost"
        render={
          <Link
            to="/$environmentId/$threadId"
            params={buildThreadRouteParams(scopeThreadRef(environmentId, threadId))}
          />
        }
      >
        <ArrowUpRightIcon className="size-3.5" />
        <T>View thread</T>
      </Button>
    );
  };

  return (
    <section
      className="space-y-3 border-t border-border/60 pt-6"
      data-testid="bot-decision-timeline"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-medium">
            <T>Decisions &amp; memory log</T>
          </h3>
          <p className="text-xs text-muted-foreground">
            <T>Timeline of approvals, replies, memory and soul updates, and handoffs.</T>
          </p>
        </div>
        <ToggleGroup
          aria-label={gt("Filter decisions and memory log")}
          value={[filter]}
          onValueChange={(values) => {
            const next = values[0];
            if (next === "all" || next === "decisions" || next === "files" || next === "handoffs") {
              setFilter(next);
            }
          }}
        >
          <Toggle value="all">
            <T>All</T>
          </Toggle>
          <Toggle value="decisions">
            <T>Decisions</T>
          </Toggle>
          <Toggle value="files">
            <T>Memory &amp; soul</T>
          </Toggle>
          <Toggle value="handoffs">
            <T>Handoffs</T>
          </Toggle>
        </ToggleGroup>
      </div>

      {error ? (
        <p className="text-sm text-destructive" role="status">
          {error}
        </p>
      ) : loading ? (
        <p className="text-sm text-muted-foreground" role="status">
          <T>Loading log…</T>
        </p>
      ) : filteredEntries.length === 0 ? (
        <p className="rounded-md border border-border/60 px-3 py-4 text-xs text-muted-foreground">
          <T>No recorded decisions, memory updates, or handoffs yet.</T>
        </p>
      ) : (
        <ul className="space-y-2">
          {filteredEntries.map((entry) => {
            const createdDate = new Date(entry.createdAt);
            const timestamp = Number.isNaN(createdDate.getTime())
              ? entry.createdAt
              : dateFormat.format(createdDate);

            if (entry.kind === "decision") {
              return (
                <li
                  key={entry.id}
                  className="space-y-1.5 rounded-lg border border-border/60 bg-card/40 px-3.5 py-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <CheckCircle2Icon className="size-3.5 shrink-0 text-success" />
                      <span className="truncate text-sm font-medium">{entry.itemTitle}</span>
                      <Badge
                        variant={entry.answeredRuntimeRequest ? "success" : "secondary"}
                        size="sm"
                      >
                        {entry.answeredRuntimeRequest ? gt("Approved / Answered") : gt("Reply")}
                      </Badge>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-muted-foreground">{timestamp}</span>
                      {renderThreadLink(entry.threadId)}
                    </div>
                  </div>
                  {entry.prompt ? (
                    <p className="text-xs text-muted-foreground">
                      {gt("Prompt: {prompt}", { prompt: entry.prompt })}
                    </p>
                  ) : null}
                  <p className="text-sm text-foreground">{entry.replyText}</p>
                </li>
              );
            }

            if (entry.kind !== "handoff") {
              const sourceLabel = REVISION_SOURCE_LABELS[entry.source];
              return (
                <li
                  key={entry.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-card/40 px-3.5 py-2.5"
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    {entry.kind === "memory" ? (
                      <BookOpenIcon className="size-3.5 shrink-0 text-muted-foreground" />
                    ) : (
                      <FileTextIcon className="size-3.5 shrink-0 text-muted-foreground" />
                    )}
                    <span className="text-sm font-medium">
                      {entry.kind === "memory"
                        ? gt("MEMORY.md · Revision #{revision}", { revision: entry.revision })
                        : gt("SOUL.md · Revision #{revision}", { revision: entry.revision })}
                    </span>
                    <Badge variant="outline" size="sm">
                      {sourceLabel ? messages(sourceLabel) : entry.source}
                    </Badge>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-muted-foreground">{timestamp}</span>
                    {renderThreadLink(entry.threadId)}
                  </div>
                </li>
              );
            }

            const statusLabel = entry.status ? HANDOFF_STATUS_LABELS[entry.status] : undefined;
            return (
              <li
                key={entry.id}
                className="space-y-1.5 rounded-lg border border-border/60 bg-card/40 px-3.5 py-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <ArrowRightLeftIcon className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="truncate text-sm font-medium">{entry.itemTitle}</span>
                    <span className="text-xs text-muted-foreground">
                      {gt("{from} → {to}", {
                        from: formatParticipant(entry.fromLabel),
                        to: formatParticipant(entry.toLabel),
                      })}
                    </span>
                    {entry.status ? (
                      <Badge
                        variant={entry.status === "delivered" ? "success" : "outline"}
                        size="sm"
                      >
                        {statusLabel ? messages(statusLabel) : entry.status}
                      </Badge>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-muted-foreground">{timestamp}</span>
                    {renderThreadLink(entry.targetThreadId)}
                  </div>
                </div>
                {entry.note ? <p className="text-xs text-muted-foreground">{entry.note}</p> : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
