import { botUpdateInput } from "@t3tools/client-runtime/bots";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  resolveEnvironmentMachineKind,
  type BotId,
  type EnvironmentId,
} from "@t3tools/contracts";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { ArrowLeftIcon, BotIcon, PanelRightIcon, RotateCcwIcon, SettingsIcon } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import {
  BOT_RIGHT_PANEL_MAX_WIDTH_PX,
  BOT_RIGHT_PANEL_MIN_WIDTH_PX,
  scopedBotKey,
  selectBotRightPanelState,
  useBotRightPanelStore,
} from "../../botRightPanelStore";
import { buildBotHomeRouteParams, resolveBotPanelRouteIntent } from "../../botRoutes";
import { isElectron } from "../../env";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { m } from "../../i18n/messages";
import { randomUUID } from "../../lib/utils";
import { useEnvironment, useEnvironments } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { readEnvironmentScope } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { useNavigateToMainApp } from "../sidebar/mainAppLocation";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { stackedThreadToast, toastManager } from "../ui/toast";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../ui/empty";
import { SidebarInset, SidebarTrigger } from "../ui/sidebar";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { botAdditionalManagedProjectCount } from "../settings/botsSettings.logic";
import { BotAvatar } from "./BotAvatar";
import { BotAvatarPickerDialog } from "./BotAvatarPickerDialog";
import { BotHomeChatPane } from "./BotHomeChatPane";
import { BotImportDialog } from "./BotImportDialog";
import { BotRightPanel } from "./BotRightPanel";
import { summarizeBotHomeOverview } from "./botHomePage.logic";
import { botHandleLabel, readBotAvatar } from "./botIdentity";

const NARROW_VIEWPORT_QUERY = "(max-width: 767px)";

function subscribeNarrowViewport(listener: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }
  const media = window.matchMedia(NARROW_VIEWPORT_QUERY);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

function getNarrowViewportSnapshot(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia(NARROW_VIEWPORT_QUERY).matches;
}

export function BotHomePage() {
  const params = useParams({ from: "/_chat/bots/$environmentId/$botId" });
  const search = useSearch({ from: "/_chat/bots/$environmentId/$botId" });
  const navigate = useNavigate();
  const navigateToMainApp = useNavigateToMainApp();
  const gt = useGT();
  const messages = useMessages();
  const environmentId = params.environmentId as EnvironmentId;
  const botId = params.botId as BotId;
  const botKey = scopedBotKey(environmentId, botId);

  const { environments } = useEnvironments();
  const environment = useEnvironment(environmentId);
  const botsEnabled = useEnvironmentSettings(environmentId, (settings) => settings.botsEnabled);
  const connected =
    environment?.connection.phase === "connected" && environment.serverConfig !== null;

  const panelOpen = useBotRightPanelStore((state) => state.open);
  const panelTab = useBotRightPanelStore(
    (state) => selectBotRightPanelState(state.byBotKey, botKey).tab,
  );
  const panelWidthPx = useBotRightPanelStore((state) => state.widthPx);
  const togglePanelOpen = useBotRightPanelStore((state) => state.toggleOpen);
  const setPanelOpen = useBotRightPanelStore((state) => state.setOpen);
  const setBotTab = useBotRightPanelStore((state) => state.setBotTab);
  const setPanelWidthPx = useBotRightPanelStore((state) => state.setWidthPx);
  const openBotItem = useBotRightPanelStore((state) => state.openBotItem);
  const selectBotFile = useBotRightPanelStore((state) => state.selectBotFile);
  const isNarrowViewport = useSyncExternalStore(
    subscribeNarrowViewport,
    getNarrowViewportSnapshot,
    () => false,
  );

  const botQuery = useEnvironmentQuery(
    connected && botsEnabled ? serverEnvironment.botGet({ environmentId, input: { botId } }) : null,
    messages,
  );
  const bot = botQuery.data?.bot ?? null;
  const associations = botQuery.data?.threads ?? [];
  const soul = botQuery.data?.soul ?? null;
  const memory = botQuery.data?.memory ?? null;

  const itemsQuery = useEnvironmentQuery(
    connected && botsEnabled && bot !== null
      ? serverEnvironment.botItemsLive({ environmentId, input: { botId } })
      : null,
    messages,
  );
  const overviewCounts = summarizeBotHomeOverview({
    botId,
    items: itemsQuery.data?.items ?? [],
    suggestions: [],
    tasks: [],
  });
  const needsYouCount = overviewCounts.needsYou;

  const [importing, setImporting] = useState(false);
  const [avatarPickerOpen, setAvatarPickerOpen] = useState(false);
  const [savingAvatar, setSavingAvatar] = useState(false);
  const [sessionNonce, setSessionNonce] = useState(0);
  const [hasStartedSession, setHasStartedSession] = useState(false);
  const [rotatingSession, setRotatingSession] = useState(false);
  const canUpdateBot = useAtomValue(serverEnvironment.upsertBot.permissionAtom(environmentId));
  const canRotateHomeSession = useAtomValue(
    serverEnvironment.rotateBotHomeSession.permissionAtom(environmentId),
  );
  const upsertBot = useAtomCommand(serverEnvironment.upsertBot, {
    label: "bot avatar update",
    reportFailure: false,
  });
  const rotateBotHomeSession = useAtomCommand(serverEnvironment.rotateBotHomeSession, {
    label: "bot rotate home session",
    reportFailure: false,
  });

  const handleRotateHomeSession = async (options?: { readonly distillMemory?: boolean }) => {
    if (
      bot === null ||
      rotatingSession ||
      !canRotateHomeSession ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    const distillMemory = options?.distillMemory === true;
    setRotatingSession(true);
    const result = await rotateBotHomeSession({
      environmentId,
      input: {
        botId: bot.id,
        clientRequestId: randomUUID(),
        distillMemory,
      },
    });
    setRotatingSession(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const cause = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt("Could not start a new session"),
            description:
              cause instanceof Error
                ? (thrownErrorMessage(cause, m) ?? cause.message)
                : String(cause),
          }),
        );
      }
      return;
    }
    setHasStartedSession(false);
    setSessionNonce((previous) => previous + 1);
    botQuery.refresh();
    toastManager.add(
      stackedThreadToast({
        type: "success",
        title: gt("Started fresh Home session"),
        description:
          distillMemory && result.value.memoryUpkeepTriggered
            ? gt("Memory distillation ran and the previous chat is saved in Chats.")
            : gt("The previous Home chat is saved in Chats."),
      }),
    );
  };

  const handleAvatarSave = async (nextAvatar: string) => {
    if (
      bot === null ||
      savingAvatar ||
      !canUpdateBot ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    const trimmed = nextAvatar.trim();
    setSavingAvatar(true);
    const result = await upsertBot({
      environmentId,
      input: {
        ...botUpdateInput(bot, {}, { clientRequestId: randomUUID() }),
        avatar: trimmed.length > 0 ? trimmed : null,
      },
    });
    setSavingAvatar(false);
    if (result._tag === "Success") {
      botQuery.refresh();
    }
  };

  const routeIntent = resolveBotPanelRouteIntent(search);
  const routeIntentKey = routeIntent
    ? `${botKey}:${routeIntent.tab ?? ""}:${routeIntent.selectedItemId ?? ""}:${routeIntent.selectedFileId ?? ""}`
    : null;
  const lastAppliedIntentKeyRef = useRef<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Sync deep-link URL search params (?itemId, ?tab, ?file, legacy ?view) into the right-panel store and clear them once applied.
  useEffect(() => {
    if (routeIntent === null || routeIntentKey === null) {
      lastAppliedIntentKeyRef.current = null;
      return;
    }
    if (lastAppliedIntentKeyRef.current === routeIntentKey) {
      return;
    }
    lastAppliedIntentKeyRef.current = routeIntentKey;
    const store = useBotRightPanelStore.getState();
    if (routeIntent.selectedItemId !== undefined) {
      store.openBotItem(botKey, routeIntent.selectedItemId);
    } else if (routeIntent.selectedFileId !== undefined) {
      store.selectBotFile(botKey, routeIntent.selectedFileId);
    } else if (routeIntent.tab !== undefined) {
      store.setBotTab(botKey, routeIntent.tab);
      store.setOpen(true);
    }
    void navigate({
      to: "/bots/$environmentId/$botId",
      params: buildBotHomeRouteParams(environmentId, botId),
      search: {},
      replace: true,
    });
  }, [botId, botKey, environmentId, navigate, routeIntent, routeIntentKey]);

  const resizeCleanupRef = useRef<(() => void) | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cleans up active window pointer drag listeners if unmounted mid-resize
  useEffect(
    () => () => {
      resizeCleanupRef.current?.();
      resizeCleanupRef.current = null;
    },
    [],
  );

  const handleResizePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    resizeCleanupRef.current?.();
    const startX = event.clientX;
    const startWidth = panelWidthPx;
    const handlePointerMove = (moveEvent: PointerEvent) => {
      const delta = startX - moveEvent.clientX;
      const nextWidth = Math.min(
        BOT_RIGHT_PANEL_MAX_WIDTH_PX,
        Math.max(BOT_RIGHT_PANEL_MIN_WIDTH_PX, startWidth + delta),
      );
      setPanelWidthPx(nextWidth);
    };
    const cleanup = () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", cleanup);
      window.removeEventListener("pointercancel", cleanup);
      if (resizeCleanupRef.current === cleanup) {
        resizeCleanupRef.current = null;
      }
    };
    resizeCleanupRef.current = cleanup;
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", cleanup);
    window.addEventListener("pointercancel", cleanup);
  };

  const handle = bot ? botHandleLabel(bot) : "";
  const additionalProjectCount = bot ? botAdditionalManagedProjectCount(bot) : 0;
  const hasHomeSession = Boolean(bot?.homeThreadId) || hasStartedSession;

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
          {bot !== null && canUpdateBot ? (
            <button
              type="button"
              disabled={savingAvatar}
              aria-label={gt("Change avatar")}
              onClick={() => setAvatarPickerOpen(true)}
              className="inline-flex shrink-0 cursor-pointer rounded-md outline-none transition-opacity hover:opacity-85 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
            >
              <BotAvatar bot={bot} size="sm" />
            </button>
          ) : (
            <BotAvatar bot={bot} size="sm" />
          )}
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
          {bot && hasHomeSession && canRotateHomeSession ? (
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={rotatingSession}
                    aria-label={gt("Start fresh Home session")}
                  />
                }
              >
                <RotateCcwIcon className="size-3.5" />
                <span className="hidden md:inline">
                  <T>New session</T>
                </span>
              </MenuTrigger>
              <MenuPopup align="end">
                <MenuItem
                  disabled={rotatingSession}
                  onClick={() => void handleRotateHomeSession({ distillMemory: false })}
                >
                  <T>Start fresh session</T>
                </MenuItem>
                <MenuItem
                  disabled={rotatingSession}
                  onClick={() => void handleRotateHomeSession({ distillMemory: true })}
                >
                  <T>Distill memory & start fresh</T>
                </MenuItem>
              </MenuPopup>
            </Menu>
          ) : null}
          {bot ? (
            <Button
              size="xs"
              variant={panelOpen ? "secondary" : "ghost"}
              aria-label={gt("Toggle bot panel")}
              aria-pressed={panelOpen}
              onClick={togglePanelOpen}
            >
              <PanelRightIcon className="size-3.5" />
              {!panelOpen && needsYouCount > 0 ? (
                <Badge variant="warning" size="sm">
                  {needsYouCount}
                </Badge>
              ) : null}
            </Button>
          ) : null}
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
      ) : (
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
            <BotHomeChatPane
              key={`${botKey}:${sessionNonce}`}
              environmentId={environmentId}
              bot={bot}
              hideDispatchStrip={panelOpen && panelTab === "home"}
              onOpenHomePanel={() => {
                setBotTab(botKey, "home");
                setPanelOpen(true);
              }}
              onBotChanged={() => botQuery.refresh()}
              onOpenConfig={() => selectBotFile(botKey, "config")}
              onSelectItem={(itemId) => openBotItem(botKey, itemId)}
              onChatStarted={() => setHasStartedSession(true)}
              onRotateHomeSession={canRotateHomeSession ? handleRotateHomeSession : undefined}
              rotatingSession={rotatingSession}
            />
          </div>

          {panelOpen ? (
            <div
              className={
                isNarrowViewport
                  ? "absolute inset-0 z-20 flex min-h-0 flex-col bg-background"
                  : "relative flex min-h-0 shrink-0 border-l border-border/60 bg-card/40 overflow-hidden"
              }
              style={isNarrowViewport ? undefined : { width: `${panelWidthPx}px` }}
            >
              {!isNarrowViewport ? (
                <div
                  role="separator"
                  aria-orientation="vertical"
                  aria-label={gt("Resize bot panel")}
                  onPointerDown={handleResizePointerDown}
                  className="w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-border"
                />
              ) : null}
              <BotRightPanel
                key={botKey}
                environmentId={environmentId}
                bot={bot}
                botKey={botKey}
                associations={associations}
                soul={soul}
                memory={memory}
                onBotChanged={() => botQuery.refresh()}
                onImport={() => setImporting(true)}
                onClose={isNarrowViewport ? () => setPanelOpen(false) : undefined}
              />
            </div>
          ) : null}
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

      {bot ? (
        <BotAvatarPickerDialog
          open={avatarPickerOpen}
          onOpenChange={setAvatarPickerOpen}
          value={readBotAvatar(bot)}
          seed={{ id: bot.id, slug: bot.slug, name: bot.name }}
          onSelect={(nextAvatar) => void handleAvatarSave(nextAvatar)}
        />
      ) : null}
    </SidebarInset>
  );
}
