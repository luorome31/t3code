import { selectBotThreads } from "@t3tools/client-runtime/bots";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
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
  ArrowUpIcon,
  BotIcon,
  CalendarClockIcon,
  FileTextIcon,
  FolderInputIcon,
  HistoryIcon,
  HomeIcon,
  LightbulbIcon,
  MessageSquareIcon,
  SettingsIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import { buildBotHomeRouteParams, type BotHomeView } from "../../botRoutes";
import { isElectron } from "../../env";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { randomUUID } from "../../lib/utils";
import { useThreadShells } from "../../state/entities";
import { useEnvironment, useEnvironments } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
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
import { Input } from "../ui/input";
import { SidebarInset, SidebarTrigger } from "../ui/sidebar";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { BotAgentControls } from "./BotAgentControls";
import { BotAutomationsPanel } from "./BotAutomationsPanel";
import { BotAvatar } from "./BotAvatar";
import { BotDecisionTimelinePanel } from "./BotDecisionTimelinePanel";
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
import { botAdditionalManagedProjectCount } from "../settings/botsSettings.logic";
import { summarizeBotHomeOverview } from "./botHomePage.logic";
import { botHandleLabel } from "./botIdentity";
import { botActionErrorText } from "./botPanelHelpers";

export function BotHomePage() {
  const params = useParams({ from: "/_chat/bots/$environmentId/$botId" });
  const search = useSearch({ from: "/_chat/bots/$environmentId/$botId" });
  const navigate = useNavigate();
  const navigateToMainApp = useNavigateToMainApp();
  const gt = useGT();
  const messages = useMessages();
  const environmentId = params.environmentId as EnvironmentId;
  const botId = params.botId as BotId;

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
  const itemsQuery = useEnvironmentQuery(
    connected &&
      botsEnabled &&
      bot !== null &&
      search.view === undefined &&
      search.itemId === undefined
      ? serverEnvironment.botItemsLive({ environmentId, input: { botId } })
      : null,
    messages,
  );
  const [chatStartedBotId, setChatStartedBotId] = useState<BotId | null>(null);
  const isBrandNewBot =
    bot !== null &&
    bot.homeThreadId === undefined &&
    associations.length === 0 &&
    (itemsQuery.data === null || itemsQuery.data.items.length === 0);
  const view: BotHomeView =
    search.view ??
    (search.itemId === undefined && (isBrandNewBot || chatStartedBotId === botId)
      ? "chat"
      : "overview");
  const [importing, setImporting] = useState(false);

  const setView = (nextView: BotHomeView) => {
    if (nextView !== "chat" && chatStartedBotId === botId) {
      setChatStartedBotId(null);
    }
    void navigate({
      to: "/bots/$environmentId/$botId",
      params: buildBotHomeRouteParams(environmentId, botId),
      search: nextView === "overview" && !isBrandNewBot ? {} : { view: nextView },
      replace: true,
    });
  };

  const handle = bot ? botHandleLabel(bot) : "";
  const additionalProjectCount = bot ? botAdditionalManagedProjectCount(bot) : 0;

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
              {bot?.allProjects === true ? (
                <Badge variant="secondary" size="sm">
                  <T>All projects</T>
                </Badge>
              ) : additionalProjectCount > 0 ? (
                <Badge variant="outline" size="sm">
                  {gt("+{count} projects", { count: additionalProjectCount })}
                </Badge>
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
                  next === "files" ||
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
                  <T>Home</T>
                </span>
              </Toggle>
              <Toggle value="chat">
                <MessageSquareIcon className="size-3.5" />
                <span className="hidden sm:inline">
                  <T>Chat</T>
                </span>
              </Toggle>
              <Toggle value="files">
                <FileTextIcon className="size-3.5" />
                <span className="hidden sm:inline">
                  <T>Soul &amp; memory</T>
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
          onChatStarted={() => {
            setChatStartedBotId(botId);
            if (search.view !== "chat") {
              setView("chat");
            }
          }}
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
                onBotChanged={() => botQuery.refresh()}
                onOpenChat={() => setView("chat")}
                onOpenFiles={() => setView("files")}
                onOpenConfig={() => setView("config")}
              />
            ) : view === "files" ? (
              <div className="space-y-6">
                <BotHomeFileEditor environmentId={environmentId} botId={bot.id} kind="soul" />
                <BotHomeFileEditor environmentId={environmentId} botId={bot.id} kind="memory" />
                <BotDecisionTimelinePanel environmentId={environmentId} botId={bot.id} />
              </div>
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
  onBotChanged,
  onOpenChat,
  onOpenFiles,
  onOpenConfig,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly highlightedItemId?: BotItemId | undefined;
  readonly onBotChanged: () => void;
  readonly onOpenChat: () => void;
  readonly onOpenFiles: () => void;
  readonly onOpenConfig: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const canSend = useAtomValue(serverEnvironment.sendBotMessage.permissionAtom(environmentId));
  const sendBotMessage = useAtomCommand(serverEnvironment.sendBotMessage, {
    label: "bot home quick send",
    reportFailure: false,
  });
  const [quickPrompt, setQuickPrompt] = useState("");
  const [sendingQuick, setSendingQuick] = useState(false);
  const [quickError, setQuickError] = useState<string | null>(null);
  const quickRequestIdRef = useRef<string | null>(null);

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

  const handleQuickSend = async () => {
    const text = quickPrompt.trim();
    if (
      text.length === 0 ||
      sendingQuick ||
      !canSend ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    const clientRequestId = quickRequestIdRef.current ?? randomUUID();
    quickRequestIdRef.current = clientRequestId;
    setSendingQuick(true);
    setQuickError(null);
    const result = await sendBotMessage({
      environmentId,
      input: {
        botId: bot.id,
        text,
        mode: "auto",
        clientRequestId,
      },
    });
    setSendingQuick(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setQuickError(botActionErrorText(squashAtomCommandFailure(result)));
      }
      return;
    }
    quickRequestIdRef.current = null;
    setQuickPrompt("");
    onBotChanged();
    onOpenChat();
  };

  return (
    <div className="space-y-6">
      <div className="space-y-3 rounded-xl border border-border/70 bg-card/60 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1.5">
            <p className="text-sm text-foreground">
              {bot.purpose.trim().length > 0 ? (
                bot.purpose
              ) : (
                <span className="text-muted-foreground">
                  <T>No purpose set yet. Start a chat or configure soul.md to guide this bot.</T>
                </span>
              )}
            </p>
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {counts.needsYou > 0 ? (
                <Badge variant="warning" size="sm">
                  {gt("{count} needs you", { count: counts.needsYou })}
                </Badge>
              ) : null}
              {counts.working > 0 ? (
                <Badge variant="info" size="sm">
                  {gt("{count} working", { count: counts.working })}
                </Badge>
              ) : null}
              {counts.waiting > 0 ? (
                <Badge variant="outline" size="sm">
                  {gt("{count} waiting", { count: counts.waiting })}
                </Badge>
              ) : null}
              {counts.newSuggestions > 0 ? (
                <Badge variant="outline" size="sm">
                  <LightbulbIcon className="size-3" />
                  {gt("{count} suggestions", { count: counts.newSuggestions })}
                </Badge>
              ) : null}
              {counts.totalAutomations > 0 ? (
                <Badge variant="outline" size="sm">
                  <CalendarClockIcon className="size-3" />
                  {gt("{active}/{total} automations", {
                    active: counts.activeAutomations,
                    total: counts.totalAutomations,
                  })}
                </Badge>
              ) : null}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button size="xs" variant="outline" onClick={onOpenChat}>
              <MessageSquareIcon className="size-3.5" />
              {bot.homeThreadId ? <T>Open chat</T> : <T>Start chat</T>}
            </Button>
            <Button size="xs" variant="ghost" onClick={onOpenFiles}>
              <FileTextIcon className="size-3.5" />
              <T>Soul &amp; memory</T>
            </Button>
            <Button size="xs" variant="ghost" onClick={onOpenConfig}>
              <SlidersHorizontalIcon className="size-3.5" />
              <T>Configure</T>
            </Button>
          </div>
        </div>

        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void handleQuickSend();
          }}
        >
          <div className="min-w-0 flex-1">
            <Input
              value={quickPrompt}
              disabled={!canSend || sendingQuick}
              aria-label={gt("Give {name} a job", { name: bot.name })}
              placeholder={gt("Give {name} a job or ask a question…", { name: bot.name })}
              onChange={(event) => {
                setQuickPrompt(event.target.value);
                if (quickError) setQuickError(null);
              }}
            />
          </div>
          <Button
            type="submit"
            size="sm"
            disabled={!canSend || sendingQuick || quickPrompt.trim().length === 0}
          >
            <ArrowUpIcon className="size-3.5" />
            {sendingQuick ? gt("Sending…") : gt("Send")}
          </Button>
        </form>
        {quickError ? (
          <p className="text-xs text-destructive" role="alert">
            {quickError}
          </p>
        ) : null}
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
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-medium text-foreground">
            <T>Configuration</T>
          </h2>
          <p className="text-xs text-muted-foreground">
            <T>Agent defaults, proactive checks, memory upkeep, skills, and tool access.</T>
          </p>
        </div>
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

      <BotAgentControls environmentId={environmentId} bot={bot} onChanged={onChanged} />
      <BotLookAroundPanel environmentId={environmentId} bot={bot} />
      <BotMemoryUpkeepPanel environmentId={environmentId} bot={bot} />
      <BotSkillsPanel environmentId={environmentId} bot={bot} />
      <BotToolPolicyPanel environmentId={environmentId} bot={bot} />
    </div>
  );
}
