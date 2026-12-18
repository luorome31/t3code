import { resolveBotGroupMainRoom } from "@t3tools/client-runtime/bots";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  resolveEnvironmentMachineKind,
  type BotGroupId,
  type BotGroupRoomId,
  type EnvironmentId,
} from "@t3tools/contracts";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { ArrowLeftIcon, PanelRightIcon, PencilIcon, UsersIcon } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import {
  BOT_RIGHT_PANEL_MAX_WIDTH_PX,
  BOT_RIGHT_PANEL_MIN_WIDTH_PX,
  scopedBotGroupKey,
  useBotRightPanelStore,
} from "../../botRightPanelStore";
import { buildBotGroupHomeRouteParams } from "../../botRoutes";
import { isElectron } from "../../env";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { useEnvironment, useEnvironments } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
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
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { BotAvatarPickerDialog } from "./BotAvatarPickerDialog";
import { BotGroupAvatar } from "./BotGroupAvatar";
import { BotGroupChatPane } from "./BotGroupChatPane";
import { BotGroupEditorDialog } from "./BotGroupEditorDialog";
import { BotGroupRightPanel } from "./BotGroupRightPanel";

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

export function BotGroupHomePage() {
  const params = useParams({ from: "/_chat/bots/groups/$environmentId/$groupId" });
  const search = useSearch({ from: "/_chat/bots/groups/$environmentId/$groupId" });
  const navigate = useNavigate();
  const navigateToMainApp = useNavigateToMainApp();
  const gt = useGT();
  const messages = useMessages();
  const environmentId = params.environmentId as EnvironmentId;
  const groupId = params.groupId as BotGroupId;
  const groupKey = scopedBotGroupKey(environmentId, groupId);

  const { environments } = useEnvironments();
  const environment = useEnvironment(environmentId);
  const botsEnabled = useEnvironmentSettings(environmentId, (settings) => settings.botsEnabled);
  const connected =
    environment?.connection.phase === "connected" && environment.serverConfig !== null;

  const panelOpen = useBotRightPanelStore((state) => state.open);
  const panelWidthPx = useBotRightPanelStore((state) => state.widthPx);
  const togglePanelOpen = useBotRightPanelStore((state) => state.toggleOpen);
  const setPanelOpen = useBotRightPanelStore((state) => state.setOpen);
  const setPanelWidthPx = useBotRightPanelStore((state) => state.setWidthPx);
  const isNarrowViewport = useSyncExternalStore(
    subscribeNarrowViewport,
    getNarrowViewportSnapshot,
    () => false,
  );

  const groupQuery = useEnvironmentQuery(
    connected && botsEnabled
      ? serverEnvironment.botsGroupGet({ environmentId, input: { groupId } })
      : null,
    messages,
  );
  const botsQuery = useEnvironmentQuery(
    connected && botsEnabled ? serverEnvironment.botsLive({ environmentId, input: {} }) : null,
    messages,
  );
  const roomsQuery = useEnvironmentQuery(
    connected && botsEnabled
      ? serverEnvironment.botsGroupRoomsSubscribe({ environmentId, input: { groupId } })
      : null,
    messages,
  );
  const itemsQuery = useEnvironmentQuery(
    connected && botsEnabled
      ? serverEnvironment.botsGroupItemsSubscribe({ environmentId, input: { groupId } })
      : null,
    messages,
  );

  const group = groupQuery.data?.group ?? null;
  const members = groupQuery.data?.members ?? [];
  const bots = botsQuery.data?.bots ?? [];
  const roomViews = roomsQuery.data?.rooms ?? [];
  const rooms = roomViews.map((view) => view.room);
  const items = itemsQuery.data?.items ?? [];
  const handoffs = itemsQuery.data?.handoffs ?? [];
  const needsYouCount = items.filter((item) => item.status === "needs_you").length;

  const mainRoom = resolveBotGroupMainRoom(group, rooms);
  const [selectedRoomOverride, setSelectedRoomOverride] = useState<{
    readonly groupKey: string;
    readonly roomId: BotGroupRoomId;
  } | null>(() => (search.roomId ? { groupKey, roomId: search.roomId } : null));

  const effectiveRoomId =
    (search.roomId && rooms.some((room) => room.id === search.roomId) ? search.roomId : null) ??
    (selectedRoomOverride?.groupKey === groupKey &&
    rooms.some((room) => room.id === selectedRoomOverride.roomId)
      ? selectedRoomOverride.roomId
      : null) ??
    mainRoom?.id ??
    rooms[0]?.id ??
    null;
  const selectedRoomView =
    roomViews.find((view) => view.room.id === effectiveRoomId) ?? roomViews[0] ?? null;

  const [editingGroup, setEditingGroup] = useState(false);
  const [avatarPickerOpen, setAvatarPickerOpen] = useState(false);
  const [savingAvatar, setSavingAvatar] = useState(false);
  const canUpdateGroup = useAtomValue(
    serverEnvironment.botsGroupUpsert.permissionAtom(environmentId),
  );
  const upsertGroup = useAtomCommand(serverEnvironment.botsGroupUpsert, {
    label: "bot group avatar update",
    reportFailure: false,
  });

  const handleAvatarSave = async (nextAvatar: string) => {
    if (
      group === null ||
      savingAvatar ||
      !canUpdateGroup ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    const trimmed = nextAvatar.trim();
    setSavingAvatar(true);
    const result = await upsertGroup({
      environmentId,
      input: {
        id: group.id,
        name: group.name,
        homeProjectId: group.homeProjectId,
        avatar: trimmed.length > 0 ? trimmed : null,
      },
    });
    setSavingAvatar(false);
    if (result._tag === "Success") {
      groupQuery.refresh();
    }
  };

  const routeIntentKey =
    search.tab || search.itemId ? `${groupKey}:${search.tab ?? ""}:${search.itemId ?? ""}` : null;
  const lastAppliedIntentKeyRef = useRef<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Sync deep-link URL search params (?tab, ?itemId) into the right-panel store and clear them once applied.
  useEffect(() => {
    if (routeIntentKey === null) {
      lastAppliedIntentKeyRef.current = null;
      return;
    }
    if (lastAppliedIntentKeyRef.current === routeIntentKey) {
      return;
    }
    lastAppliedIntentKeyRef.current = routeIntentKey;
    const store = useBotRightPanelStore.getState();
    if (search.itemId !== undefined) {
      store.openGroupItem(groupKey, search.itemId);
    } else if (search.tab !== undefined) {
      store.setGroupTab(groupKey, search.tab);
      store.setOpen(true);
    }
    void navigate({
      to: "/bots/groups/$environmentId/$groupId",
      params: buildBotGroupHomeRouteParams(environmentId, groupId),
      search: search.roomId ? { roomId: search.roomId } : {},
      replace: true,
    });
  }, [
    environmentId,
    groupId,
    groupKey,
    navigate,
    routeIntentKey,
    search.itemId,
    search.roomId,
    search.tab,
  ]);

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

  const memberBots = group
    ? group.memberBotIds
        .map((id) => bots.find((bot) => bot.id === id) ?? members.find((m) => m.botId === id))
        .filter((entry): entry is NonNullable<typeof entry> => entry !== undefined)
    : [];

  return (
    <SidebarInset
      data-testid="bot-group-home-page"
      className="flex h-dvh min-h-0 flex-col overflow-hidden"
    >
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
          {group !== null && canUpdateGroup ? (
            <button
              type="button"
              disabled={savingAvatar}
              aria-label={gt("Change group avatar")}
              onClick={() => setAvatarPickerOpen(true)}
              className="inline-flex shrink-0 cursor-pointer rounded-md outline-none transition-opacity hover:opacity-85 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
            >
              <BotGroupAvatar group={group} members={memberBots} size="sm" />
            </button>
          ) : (
            <BotGroupAvatar group={group} members={memberBots} size="sm" />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h1 className="truncate text-sm font-semibold text-foreground">
                {group ? group.name : gt("Bot group")}
              </h1>
              {group ? (
                <>
                  <Badge variant="outline" size="sm">
                    {group.settings.mentionOnly ? gt("@mention only") : gt("All members")}
                  </Badge>
                  <Badge variant="secondary" size="sm">
                    {gt("{count} bots", { count: group.memberBotIds.length })}
                  </Badge>
                </>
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
          {group && canUpdateGroup ? (
            <Button
              size="xs"
              variant="ghost"
              aria-label={gt("Edit group")}
              onClick={() => setEditingGroup(true)}
            >
              <PencilIcon className="size-3.5" />
              <span className="hidden md:inline">
                <T>Edit group</T>
              </span>
            </Button>
          ) : null}
          {group ? (
            <Button
              size="xs"
              variant={panelOpen ? "secondary" : "ghost"}
              aria-label={gt("Toggle bot group panel")}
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
                <UsersIcon />
              </EmptyMedia>
              <EmptyTitle>
                <T>Environment disconnected</T>
              </EmptyTitle>
              <EmptyDescription>
                <T>Reconnect this environment to open this bot group.</T>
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
                <UsersIcon />
              </EmptyMedia>
              <EmptyTitle>
                <T>Bots are disabled</T>
              </EmptyTitle>
              <EmptyDescription>
                <T>
                  Turn on Enable bots in Settings → Bots to use bot groups. Existing rooms, items,
                  and automations are kept.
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
      ) : !group ? (
        <div className="flex min-h-0 flex-1 items-center justify-center p-6">
          {groupQuery.error ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <UsersIcon />
                </EmptyMedia>
                <EmptyTitle>
                  <T>Could not load bot group</T>
                </EmptyTitle>
                <EmptyDescription>{groupQuery.error}</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button size="sm" variant="outline" render={<Link to="/bots/groups" />}>
                  <T>All bot groups</T>
                </Button>
              </EmptyContent>
            </Empty>
          ) : (
            <p className="text-sm text-muted-foreground" role="status">
              <T>Loading bot group…</T>
            </p>
          )}
        </div>
      ) : (
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
            <BotGroupChatPane
              environmentId={environmentId}
              group={group}
              members={members}
              bots={bots}
              roomViews={roomViews}
              selectedRoomId={effectiveRoomId}
              onSelectRoom={(roomId) => setSelectedRoomOverride({ groupKey, roomId })}
              onGroupChanged={() => groupQuery.refresh()}
            />
          </div>

          {panelOpen ? (
            <div
              className={
                isNarrowViewport
                  ? "absolute inset-0 z-20 flex min-h-0 flex-col bg-background"
                  : "relative flex min-h-0 shrink-0 overflow-hidden border-l border-border/60 bg-card/40"
              }
              style={isNarrowViewport ? undefined : { width: `${panelWidthPx}px` }}
            >
              {!isNarrowViewport ? (
                <div
                  role="separator"
                  aria-orientation="vertical"
                  aria-label={gt("Resize bot group panel")}
                  onPointerDown={handleResizePointerDown}
                  className="w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-border"
                />
              ) : null}
              <BotGroupRightPanel
                key={groupKey}
                environmentId={environmentId}
                group={group}
                groupKey={groupKey}
                members={members}
                bots={bots}
                rooms={rooms}
                selectedRoomId={effectiveRoomId}
                memberStates={selectedRoomView?.memberStates ?? []}
                items={items}
                handoffs={handoffs}
                onGroupChanged={() => groupQuery.refresh()}
                onClose={isNarrowViewport ? () => setPanelOpen(false) : undefined}
              />
            </div>
          ) : null}
        </div>
      )}

      {editingGroup && group ? (
        <BotGroupEditorDialog
          initialEnvironmentId={environmentId}
          group={group}
          bots={bots}
          onSaved={() => groupQuery.refresh()}
          onClose={() => setEditingGroup(false)}
        />
      ) : null}

      {group ? (
        <BotAvatarPickerDialog
          open={avatarPickerOpen}
          onOpenChange={setAvatarPickerOpen}
          value={group.avatar ?? ""}
          group={group}
          groupMembers={memberBots}
          allowCompositeReset
          onSelect={(nextAvatar) => void handleAvatarSave(nextAvatar)}
        />
      ) : null}
    </SidebarInset>
  );
}
