import {
  resolveEnvironmentMachineKind,
  type Bot,
  type BotGroup,
  type BotGroupId,
  type EnvironmentId,
} from "@t3tools/contracts";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { ArrowLeftIcon, PlusIcon, SettingsIcon, UsersIcon } from "lucide-react";
import { useState } from "react";

import { buildBotGroupHomeRouteParams } from "../../botRoutes";
import { isElectron } from "../../env";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { useProjects } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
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
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { BotGroupAvatar } from "./BotGroupAvatar";
import { BotGroupEditorDialog } from "./BotGroupEditorDialog";

export function BotGroupsPage() {
  const search = useSearch({ from: "/_chat/bots/groups/" });
  const navigate = useNavigate();
  const navigateToMainApp = useNavigateToMainApp();
  const gt = useGT();
  const { environments } = useEnvironments();

  const visibleEnvironments = search.environmentId
    ? environments.filter((env) => env.environmentId === search.environmentId)
    : environments;

  const openGroup = (environmentId: EnvironmentId, groupId: BotGroupId) => {
    void navigate({
      to: "/bots/groups/$environmentId/$groupId",
      params: buildBotGroupHomeRouteParams(environmentId, groupId),
    });
  };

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
          <UsersIcon className="size-4 shrink-0 text-muted-foreground" />
          <h1 className="truncate text-sm font-semibold text-foreground">
            <T>Bot groups</T>
          </h1>
        </div>
        <Button size="xs" variant="ghost" render={<Link to="/settings/bots" />}>
          <SettingsIcon className="size-3.5" />
          <T>Manage in settings</T>
        </Button>
      </WorkspacePageHeader>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <WorkspacePageContainer className="space-y-6 py-6">
          {visibleEnvironments.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <UsersIcon />
                </EmptyMedia>
                <EmptyTitle>
                  <T>No environments available</T>
                </EmptyTitle>
                <EmptyDescription>
                  <T>Connect an environment to view local bot groups.</T>
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            visibleEnvironments.map((environment) => (
              <BotGroupsEnvironmentBlock
                key={environment.environmentId}
                environment={environment}
                showEnvironmentHeader={visibleEnvironments.length > 1}
                onOpenGroup={(groupId) => openGroup(environment.environmentId, groupId)}
              />
            ))
          )}
        </WorkspacePageContainer>
      </div>
    </SidebarInset>
  );
}

function BotGroupsEnvironmentBlock({
  environment,
  showEnvironmentHeader,
  onOpenGroup,
}: {
  readonly environment: ReturnType<typeof useEnvironments>["environments"][number];
  readonly showEnvironmentHeader: boolean;
  readonly onOpenGroup: (groupId: BotGroupId) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const environmentId = environment.environmentId;
  const botsEnabled = useEnvironmentSettings(environmentId, (settings) => settings.botsEnabled);
  const connected =
    environment.connection.phase === "connected" && environment.serverConfig !== null;
  const projects = useProjects();
  const [creating, setCreating] = useState(false);

  const botsQuery = useEnvironmentQuery(
    connected && botsEnabled ? serverEnvironment.botsLive({ environmentId, input: {} }) : null,
    messages,
  );
  const groupsQuery = useEnvironmentQuery(
    connected && botsEnabled
      ? serverEnvironment.botsGroupsSubscribe({ environmentId, input: {} })
      : null,
    messages,
  );

  if (!connected || !botsEnabled) {
    return null;
  }

  const bots = botsQuery.data?.bots ?? [];
  const groups = groupsQuery.data?.groups ?? [];
  const hasActiveProject = projects.some(
    (project) => project.environmentId === environmentId && project.archivedAt == null,
  );
  const projectName = (projectId: string) =>
    projects.find((project) => project.environmentId === environmentId && project.id === projectId)
      ?.title ?? gt("Unknown project");

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        {showEnvironmentHeader ? (
          <h2 className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
            <EnvironmentMachineIcon
              kind={resolveEnvironmentMachineKind(environment.serverConfig)}
              className="size-3.5"
            />
            {environment.label}
          </h2>
        ) : (
          <span />
        )}
        <Button
          size="xs"
          variant="outline"
          disabled={!hasActiveProject}
          onClick={() => setCreating(true)}
        >
          <PlusIcon className="size-3.5" />
          <T>New bot group</T>
        </Button>
      </div>

      {groupsQuery.error ? (
        <p className="text-sm text-destructive" role="status">
          {groupsQuery.error}
        </p>
      ) : !groupsQuery.data ? (
        <p className="text-sm text-muted-foreground" role="status">
          <T>Loading bot groups…</T>
        </p>
      ) : groups.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <UsersIcon />
            </EmptyMedia>
            <EmptyTitle>
              <T>No local bot groups</T>
            </EmptyTitle>
            <EmptyDescription>
              <T>Create a local bot group to coordinate bots in shared rooms.</T>
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button
              size="sm"
              variant="outline"
              disabled={!hasActiveProject}
              onClick={() => setCreating(true)}
            >
              <PlusIcon className="size-3.5" />
              <T>New bot group</T>
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <div className="space-y-2">
          {groups.map((group: BotGroup) => {
            const memberBots = group.memberBotIds
              .map((id) => bots.find((bot) => bot.id === id))
              .filter((bot): bot is Bot => bot !== undefined);
            const memberNames = group.memberBotIds.map(
              (id) => bots.find((bot) => bot.id === id)?.name ?? id,
            );
            return (
              <div
                key={group.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/70 bg-card/60 px-4 py-3"
              >
                <button
                  type="button"
                  onClick={() => onOpenGroup(group.id)}
                  className="min-w-0 flex-1 cursor-pointer space-y-1 text-left"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <BotGroupAvatar group={group} members={memberBots} size="sm" />
                    <span className="truncate text-sm font-medium text-foreground">
                      {group.name}
                    </span>
                    <Badge variant="outline" size="sm">
                      {gt("{count} members", { count: group.memberBotIds.length })}
                    </Badge>
                    {group.settings.quietByDefault ? (
                      <Badge variant="secondary" size="sm">
                        <T>Quiet</T>
                      </Badge>
                    ) : null}
                  </div>
                  <p className="truncate text-xs text-muted-foreground">
                    {gt("Home: {project}", { project: projectName(group.homeProjectId) })}
                    {memberNames.length > 0 ? ` · ${memberNames.join(", ")}` : ""}
                  </p>
                </button>
                <Button size="xs" variant="outline" onClick={() => onOpenGroup(group.id)}>
                  <T>Open workspace</T>
                </Button>
              </div>
            );
          })}
        </div>
      )}

      {creating ? (
        <BotGroupEditorDialog
          initialEnvironmentId={environmentId}
          group={null}
          bots={bots}
          onSaved={(created) => onOpenGroup(created.id)}
          onClose={() => setCreating(false)}
        />
      ) : null}
    </section>
  );
}
