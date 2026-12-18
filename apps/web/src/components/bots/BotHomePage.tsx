import { selectBotThreads } from "@t3tools/client-runtime/bots";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  resolveEnvironmentMachineKind,
  type Bot,
  type BotId,
  type BotItemId,
  type BotThreadAssociation,
  type EnvironmentId,
} from "@t3tools/contracts";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import {
  ArrowLeftIcon,
  BotIcon,
  CalendarClockIcon,
  FolderInputIcon,
  HistoryIcon,
  HomeIcon,
  MessageSquareIcon,
  SettingsIcon,
  SlidersHorizontalIcon,
  LightbulbIcon,
} from "lucide-react";
import { useState } from "react";

import { buildBotHomeRouteParams, type BotHomeView } from "../../botRoutes";
import { isElectron } from "../../env";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { useThreadShells } from "../../state/entities";
import { useEnvironment, useEnvironments } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { buildThreadRouteParams } from "../../threadRoutes";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { useNavigateToMainApp } from "../sidebar/mainAppLocation";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../ui/empty";
import { SidebarInset, SidebarTrigger } from "../ui/sidebar";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { BotAgentControls } from "./BotAgentControls";
import { BotAutomationsPanel } from "./BotAutomationsPanel";
import { BotAvatar } from "./BotAvatar";
import { BotHomeChatPane } from "./BotHomeChatPane";
import { BotHomeFileEditor } from "./BotHomeFilesSection";
import { BotImportDialog } from "./BotImportDialog";
import { BotItemsPanel } from "./BotItemsPanel";
import { BotLookAroundPanel } from "./BotLookAroundPanel";
import { BotMemoryUpkeepPanel } from "./BotMemoryUpkeepPanel";
import { BotRunHistoryPanel } from "./BotRunHistoryPanel";
import { BotSkillsPanel } from "./BotSkillsPanel";
import { BotSuggestionsPanel } from "./BotSuggestionsPanel";
import { BotToolPolicyPanel } from "./BotToolPolicyPanel";
import { summarizeBotHomeOverview } from "./botHomePage.logic";
import { botHandleLabel } from "./botIdentity";

export function BotHomePage() {
  const params = useParams({ from: "/_chat/bots/$environmentId/$botId" });
  const search = useSearch({ from: "/_chat/bots/$environmentId/$botId" });
  const navigate = useNavigate();
  const navigateToMainApp = useNavigateToMainApp();
  const gt = useGT();
  const messages = useMessages();
  const environmentId = params.environmentId as EnvironmentId;
  const botId = params.botId as BotId;
  const view: BotHomeView = search.view ?? "overview";

  const { environments } = useEnvironments();
  const environment = useEnvironment(environmentId);
  const botsEnabled = useEnvironmentSettings(environmentId, (settings) => settings.botsEnabled);
  const connected =
    environment?.connection.phase === "connected" && environment.serverConfig !== null;

  const botQuery = useEnvironmentQuery(
    connected && botsEnabled ? serverEnvironment.botGet({ environmentId, input: { botId } }) : null,
    messages,
  );
  const bot = botQuery.data?.bot ?? null;
  const associations = botQuery.data?.threads ?? [];
  const [importing, setImporting] = useState(false);

  const setView = (nextView: BotHomeView) => {
    void navigate({
      to: "/bots/$environmentId/$botId",
      params: buildBotHomeRouteParams(environmentId, botId),
      search: nextView === "overview" ? {} : { view: nextView },
      replace: true,
    });
  };

  const handle = bot ? botHandleLabel(bot) : "";

  return (
    <SidebarInset className="flex h-dvh min-h-0 flex-col overflow-hidden">
      <WorkspacePageHeader electron={isElectron} className="border-b border-border/60">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <div className="md:hidden">
            <SidebarTrigger aria-label={gt("Toggle main sidebar")} />
          </div>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={gt("Back")}
            onClick={() => void navigateToMainApp()}
          >
            <ArrowLeftIcon className="size-4" />
          </Button>
          <BotAvatar bot={bot} size="sm" />
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-2">
              <h1 className="truncate text-sm font-semibold text-foreground">
                {bot ? bot.name : gt("Bot home")}
              </h1>
              {handle ? (
                <span className="hidden truncate text-xs text-muted-foreground sm:inline">
                  {handle}
                </span>
              ) : null}
              {environments.length > 1 && environment ? (
                <Badge variant="outline" size="sm">
                  <EnvironmentMachineIcon
                    kind={resolveEnvironmentMachineKind(environment.serverConfig)}
                    className="size-3"
                  />
                  {environment.label}
                </Badge>
              ) : null}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {bot ? (
            <ToggleGroup
              aria-label={gt("Bot home view")}
              value={[view]}
              onValueChange={(values) => {
                const next = values[0];
                if (
                  next === "overview" ||
                  next === "chat" ||
                  next === "history" ||
                  next === "config"
                ) {
                  setView(next);
                }
              }}
            >
              <Toggle value="overview">
                <HomeIcon className="size-3.5" />
                <span className="hidden sm:inline">
                  <T>Overview</T>
                </span>
              </Toggle>
              <Toggle value="chat">
                <MessageSquareIcon className="size-3.5" />
                <span className="hidden sm:inline">
                  <T>Chat</T>
                </span>
              </Toggle>
              <Toggle value="history">
                <HistoryIcon className="size-3.5" />
                <span className="hidden sm:inline">
                  <T>History</T>
                </span>
              </Toggle>
              <Toggle value="config">
                <SlidersHorizontalIcon className="size-3.5" />
                <span className="hidden sm:inline">
                  <T>Configure</T>
                </span>
              </Toggle>
            </ToggleGroup>
          ) : null}
          <Button
            size="xs"
            variant="ghost"
            render={<Link to="/settings/bots" />}
            aria-label={gt("Bot settings")}
          >
            <SettingsIcon className="size-3.5" />
            <span className="hidden md:inline">
              <T>Settings</T>
            </span>
          </Button>
        </div>
      </WorkspacePageHeader>

      {!connected ? (
        <div className="flex min-h-0 flex-1 items-center justify-center p-6">
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <BotIcon />
              </EmptyMedia>
              <EmptyTitle>
                <T>Environment disconnected</T>
              </EmptyTitle>
              <EmptyDescription>
                <T>Reconnect this environment to open the bot home.</T>
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button size="sm" variant="outline" render={<Link to="/settings/bots" />}>
                <T>Open bot settings</T>
              </Button>
            </EmptyContent>
          </Empty>
        </div>
      ) : !botsEnabled ? (
        <div className="flex min-h-0 flex-1 items-center justify-center p-6">
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <BotIcon />
              </EmptyMedia>
              <EmptyTitle>
                <T>Bots are disabled</T>
              </EmptyTitle>
              <EmptyDescription>
                <T>
                  Turn on Enable bots in Settings → Bots to use this bot. Existing files, memory,
                  chats, and items are kept.
                </T>
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button size="sm" variant="outline" render={<Link to="/settings/bots" />}>
                <T>Open bot settings</T>
              </Button>
            </EmptyContent>
          </Empty>
        </div>
      ) : !bot ? (
        <div className="flex min-h-0 flex-1 items-center justify-center p-6">
          {botQuery.error ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <BotIcon />
                </EmptyMedia>
                <EmptyTitle>
                  <T>Could not load bot</T>
                </EmptyTitle>
                <EmptyDescription>{botQuery.error}</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button size="sm" variant="outline" render={<Link to="/settings/bots" />}>
                  <T>Open bot settings</T>
                </Button>
              </EmptyContent>
            </Empty>
          ) : (
            <p className="text-sm text-muted-foreground" role="status">
              <T>Loading bot…</T>
            </p>
          )}
        </div>
      ) : view === "chat" ? (
        <BotHomeChatPane
          environmentId={environmentId}
          bot={bot}
          onBotChanged={() => botQuery.refresh()}
          onOpenConfig={() => setView("config")}
        />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <WorkspacePageContainer className="space-y-6 py-6">
            {botQuery.error ? (
              <p className="text-sm text-destructive" role="status">
                {botQuery.error}
              </p>
            ) : null}

            {/* Conditionally render only the active view to avoid duplicate idle subscriptions. */}
            {view === "overview" ? (
              <BotHomeOverviewSection
                environmentId={environmentId}
                bot={bot}
                highlightedItemId={search.itemId}
                onOpenChat={() => setView("chat")}
                onOpenHistory={() => setView("history")}
                onOpenConfig={() => setView("config")}
              />
            ) : view === "history" ? (
              <BotHomeHistorySection
                environmentId={environmentId}
                botId={botId}
                associations={associations}
              />
            ) : (
              <BotHomeConfigSection
                environmentId={environmentId}
                bot={bot}
                onChanged={() => botQuery.refresh()}
                onImport={() => setImporting(true)}
              />
            )}
          </WorkspacePageContainer>
        </div>
      )}

      {importing && bot ? (
        <BotImportDialog
          environmentId={environmentId}
          bot={bot}
          onClose={() => {
            setImporting(false);
            botQuery.refresh();
          }}
        />
      ) : null}
    </SidebarInset>
  );
}

function BotHomeOverviewSection({
  environmentId,
  bot,
  highlightedItemId,
  onOpenChat,
  onOpenHistory,
  onOpenConfig,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly highlightedItemId?: BotItemId | undefined;
  readonly onOpenChat: () => void;
  readonly onOpenHistory: () => void;
  readonly onOpenConfig: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  // Atom families deduplicate these live subscriptions with the panels rendered below.
  const itemsQuery = useEnvironmentQuery(
    serverEnvironment.botItemsLive({ environmentId, input: { botId: bot.id } }),
    messages,
  );
  const suggestionsQuery = useEnvironmentQuery(
    serverEnvironment.botsSuggestionsSubscribe({ environmentId, input: { botId: bot.id } }),
    messages,
  );
  const tasksQuery = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
    messages,
  );

  const counts = summarizeBotHomeOverview({
    botId: bot.id,
    items: itemsQuery.data?.items ?? [],
    suggestions: suggestionsQuery.data?.suggestions ?? [],
    tasks: tasksQuery.data?.tasks ?? [],
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-border/70 bg-card/60 p-4">
        <div className="min-w-0 flex-1 space-y-1">
          <p className="text-sm text-foreground">
            {bot.purpose.trim().length > 0 ? (
              bot.purpose
            ) : (
              <span className="text-muted-foreground">
                <T>No purpose set yet. Start a chat or configure soul.md to guide this bot.</T>
              </span>
            )}
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-1 text-xs text-muted-foreground">
            {counts.needsYou > 0 ? (
              <Badge variant="warning" size="sm">
                {gt("{count} needs you", { count: counts.needsYou })}
              </Badge>
            ) : null}
            <Badge variant="info" size="sm">
              {gt("{count} working", { count: counts.working })}
            </Badge>
            <Badge variant="outline" size="sm">
              {gt("{count} waiting", { count: counts.waiting })}
            </Badge>
            <Badge variant="outline" size="sm">
              <LightbulbIcon className="size-3" />
              {gt("{count} suggestions", { count: counts.newSuggestions })}
            </Badge>
            <Badge variant="outline" size="sm">
              <CalendarClockIcon className="size-3" />
              {gt("{active}/{total} automations", {
                active: counts.activeAutomations,
                total: counts.totalAutomations,
              })}
            </Badge>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={onOpenChat}>
            <MessageSquareIcon className="size-3.5" />
            {bot.homeThreadId ? <T>Open chat</T> : <T>Start chat</T>}
          </Button>
          <Button size="sm" variant="outline" onClick={onOpenHistory}>
            <HistoryIcon className="size-3.5" />
            <T>History</T>
          </Button>
          <Button size="sm" variant="ghost" onClick={onOpenConfig}>
            <SlidersHorizontalIcon className="size-3.5" />
            <T>Configure</T>
          </Button>
        </div>
      </div>

      {/* Priority order: Needs you / Working / Waiting -> Suggestions -> Automations */}
      <BotItemsPanel
        environmentId={environmentId}
        botId={bot.id}
        bot={bot}
        highlightedItemId={highlightedItemId}
      />
      <BotSuggestionsPanel environmentId={environmentId} bot={bot} />
      <BotAutomationsPanel environmentId={environmentId} bot={bot} />
    </div>
  );
}

function BotHomeHistorySection({
  environmentId,
  botId,
  associations,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
  readonly associations: ReadonlyArray<BotThreadAssociation>;
}) {
  const gt = useGT();
  const threadShells = useThreadShells();
  const envThreads = threadShells.filter((thread) => thread.environmentId === environmentId);
  const groups = selectBotThreads(botId, associations, envThreads);

  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <h2 className="text-sm font-medium text-foreground">
          <T>Threads</T>
        </h2>
        <BotHomeThreadList
          environmentId={environmentId}
          title={gt("Home thread")}
          entries={groups.home}
          empty={gt("No home thread yet. Start a chat to create one.")}
        />
        <BotHomeThreadList
          environmentId={environmentId}
          title={gt("Worker & scheduled threads")}
          entries={groups.workers}
          empty={gt("No worker threads yet.")}
        />
      </section>
      <BotRunHistoryPanel environmentId={environmentId} botId={botId} />
    </div>
  );
}

function BotHomeThreadList({
  environmentId,
  title,
  entries,
  empty,
}: {
  readonly environmentId: EnvironmentId;
  readonly title: string;
  readonly entries: ReadonlyArray<{
    readonly association: BotThreadAssociation;
    readonly thread: { readonly title: string } | null;
  }>;
  readonly empty: string;
}) {
  const gt = useGT();
  return (
    <div className="space-y-1.5">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      {entries.length === 0 ? (
        <p className="text-xs text-muted-foreground">{empty}</p>
      ) : (
        <div className="space-y-1">
          {entries.map(({ association, thread }) => (
            <Link
              key={association.threadId}
              to="/$environmentId/$threadId"
              params={buildThreadRouteParams(scopeThreadRef(environmentId, association.threadId))}
              className="flex min-w-0 items-center gap-2 rounded-md border border-border/60 px-3 py-2 text-sm text-foreground hover:bg-accent"
            >
              <span className="min-w-0 flex-1 truncate">
                {thread?.title.trim() || gt("Untitled thread")}
              </span>
              {association.kind === "scheduled" ? (
                <Badge variant="outline" size="sm">
                  <T>Scheduled</T>
                </Badge>
              ) : null}
              {association.quiet ? (
                <Badge variant="secondary" size="sm">
                  <T>Quiet</T>
                </Badge>
              ) : null}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

type ConfigSection = "agent" | "files" | "intelligence" | "tools";

function BotHomeConfigSection({
  environmentId,
  bot,
  onChanged,
  onImport,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly onChanged: () => void;
  readonly onImport: () => void;
}) {
  const gt = useGT();
  const [section, setSection] = useState<ConfigSection>("agent");
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ToggleGroup
          aria-label={gt("Bot configuration section")}
          value={[section]}
          onValueChange={(values) => {
            const next = values[0];
            if (
              next === "agent" ||
              next === "files" ||
              next === "intelligence" ||
              next === "tools"
            ) {
              setSection(next);
            }
          }}
        >
          <Toggle value="agent">
            <T>Agent</T>
          </Toggle>
          <Toggle value="files">
            <T>Soul &amp; memory</T>
          </Toggle>
          <Toggle value="intelligence">
            <T>Maintenance</T>
          </Toggle>
          <Toggle value="tools">
            <T>Skills &amp; tools</T>
          </Toggle>
        </ToggleGroup>
        <div className="flex items-center gap-2">
          <Button size="xs" variant="outline" onClick={onImport}>
            <FolderInputIcon className="size-3.5" />
            <T>Import folder…</T>
          </Button>
          <Button size="xs" variant="outline" render={<Link to="/settings/bots" />}>
            <SettingsIcon className="size-3.5" />
            <T>Edit in settings</T>
          </Button>
        </div>
      </div>

      {/* Render only the selected config section so low-frequency panels do not subscribe eagerly. */}
      {section === "agent" ? (
        <BotAgentControls environmentId={environmentId} bot={bot} onChanged={onChanged} />
      ) : section === "files" ? (
        <div className="space-y-6">
          <BotHomeFileEditor environmentId={environmentId} botId={bot.id} kind="soul" />
          <BotHomeFileEditor environmentId={environmentId} botId={bot.id} kind="memory" />
        </div>
      ) : section === "intelligence" ? (
        <div className="space-y-6">
          <BotLookAroundPanel environmentId={environmentId} bot={bot} />
          <BotMemoryUpkeepPanel environmentId={environmentId} bot={bot} />
        </div>
      ) : (
        <div className="space-y-6">
          <BotSkillsPanel environmentId={environmentId} bot={bot} />
          <BotToolPolicyPanel environmentId={environmentId} bot={bot} />
        </div>
      )}
    </div>
  );
}
