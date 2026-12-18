import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  type Bot,
  type BotGroup,
  type BotGroupId,
  type EnvironmentId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { MoreHorizontalIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { buildBotGroupHomeRouteParams } from "../../botRoutes";
import { requestConfirmDialog } from "../../confirmDialog";
import { useEnvironmentQuery } from "../../state/query";
import { readEnvironmentScope } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useProjects } from "../../state/entities";
import { useSettingsScope } from "../settings/SettingsScopeContext";
import { SettingsRow } from "../settings/settingsLayout";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { BotGroupAvatar } from "./BotGroupAvatar";
import { BotGroupEditorDialog } from "./BotGroupEditorDialog";
import { botActionErrorText } from "./botPanelHelpers";
import { matchesBotScope } from "../settings/botsSettings.logic";

export function BotGroupsSection({
  environmentId,
  bots,
}: {
  readonly environmentId: EnvironmentId;
  readonly bots: ReadonlyArray<Bot>;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const { scope } = useSettingsScope();
  const projects = useProjects();
  const canUpsert = useAtomValue(serverEnvironment.botsGroupUpsert.permissionAtom(environmentId));
  const canDelete = useAtomValue(serverEnvironment.botsGroupDelete.permissionAtom(environmentId));
  const groupsQuery = useEnvironmentQuery(
    serverEnvironment.botsGroupsSubscribe({ environmentId, input: {} }),
    messages,
  );
  const groups = groupsQuery.data?.groups.filter((group) =>
    matchesBotScope(scope, environmentId, group.homeProjectId),
  );
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<BotGroup | null>(null);
  const [busyId, setBusyId] = useState<BotGroupId | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const deleteGroup = useAtomCommand(serverEnvironment.botsGroupDelete, {
    label: "bot group delete",
    reportFailure: false,
  });
  const projectName = (projectId: string) =>
    projects.find((project) => project.environmentId === environmentId && project.id === projectId)
      ?.title ?? gt("Unknown project");
  const memberBots = (group: BotGroup) =>
    group.memberBotIds
      .map((id) => bots.find((bot) => bot.id === id))
      .filter((bot): bot is Bot => bot !== undefined);
  const memberNames = (group: BotGroup) =>
    group.memberBotIds.map((id) => bots.find((bot) => bot.id === id)?.name ?? id);
  const handleDelete = async (group: BotGroup) => {
    if (
      busyId !== null ||
      !canDelete ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    const message = `${gt('Delete "{name}"?', { name: group.name })}\n${gt("Its member bots are removed, active runs are interrupted, its rooms, messages, shared items, and handoffs are deleted, and its group automations are deleted.")}`;
    const confirmed =
      (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message);
    if (!confirmed) return;
    setBusyId(group.id);
    setActionError(null);
    const result = await deleteGroup({ environmentId, input: { groupId: group.id } });
    setBusyId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      setActionError(botActionErrorText(squashAtomCommandFailure(result)));
    }
  };
  return (
    <>
      <SettingsRow
        title={gt("Bot groups")}
        description={gt(
          "Run several local bots in shared rooms with shared items and automations.",
        )}
        control={
          <Button
            size="xs"
            variant="outline"
            disabled={
              !canUpsert ||
              !projects.some(
                (project) => project.environmentId === environmentId && project.archivedAt == null,
              )
            }
            onClick={() => setCreating(true)}
          >
            <PlusIcon />
            <T>New group</T>
          </Button>
        }
      />
      {groupsQuery.error ? (
        <SettingsRow title={gt("Could not load bot groups")} description={groupsQuery.error} />
      ) : !groupsQuery.data ? (
        <SettingsRow title={gt("Loading bot groups…")} role="status" />
      ) : groups === undefined || groups.length === 0 ? (
        <SettingsRow
          title={gt("No bot groups")}
          description={gt("Create a group to coordinate bots in one shared room.")}
        />
      ) : (
        groups.map((group) => (
          <SettingsRow
            key={group.id}
            title={
              <span className="inline-flex min-w-0 items-center gap-2">
                <BotGroupAvatar group={group} members={memberBots(group)} size="sm" />
                <span className="truncate">{group.name}</span>
              </span>
            }
            description={gt("Members: {members}", {
              members:
                memberNames(group).length > 0
                  ? memberNames(group).join(", ")
                  : gt("No member bots"),
            })}
            status={
              <div className="flex flex-wrap items-center gap-2">
                <span>{gt("Home: {project}", { project: projectName(group.homeProjectId) })}</span>
                <span>·</span>
                <Badge variant="outline">
                  {gt("{count} members", { count: group.memberBotIds.length })}
                </Badge>
                {group.settings.mentionOnly ? (
                  <Badge variant="outline">
                    <T>Mention only</T>
                  </Badge>
                ) : null}
                {group.settings.quietByDefault ? (
                  <Badge variant="outline">
                    <T>Quiet by default</T>
                  </Badge>
                ) : null}
              </div>
            }
            control={
              <div className="flex items-center gap-2">
                <Button
                  size="xs"
                  variant="outline"
                  aria-label={gt("Open {name}", { name: group.name })}
                  onClick={() =>
                    void navigate({
                      to: "/bots/groups/$environmentId/$groupId",
                      params: buildBotGroupHomeRouteParams(environmentId, group.id),
                    })
                  }
                >
                  <T>Open</T>
                </Button>
                <Menu>
                  <MenuTrigger
                    render={
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        disabled={busyId === group.id || (!canUpsert && !canDelete)}
                        aria-label={gt("Actions for {name}", { name: group.name })}
                      />
                    }
                  >
                    <MoreHorizontalIcon className="size-4" />
                  </MenuTrigger>
                  <MenuPopup align="end">
                    <MenuItem disabled={!canUpsert} onClick={() => setEditing(group)}>
                      <PencilIcon />
                      <T>Edit</T>
                    </MenuItem>
                    <MenuSeparator />
                    <MenuItem
                      disabled={!canDelete || busyId === group.id}
                      onClick={() => void handleDelete(group)}
                    >
                      <Trash2Icon />
                      <T>Delete</T>
                    </MenuItem>
                  </MenuPopup>
                </Menu>
              </div>
            }
          />
        ))
      )}
      {actionError ? (
        <SettingsRow title={gt("Could not delete bot group")} description={actionError} />
      ) : null}
      {creating ? (
        <BotGroupEditorDialog
          initialEnvironmentId={environmentId}
          group={null}
          bots={bots}
          onClose={() => setCreating(false)}
        />
      ) : null}
      {editing ? (
        <BotGroupEditorDialog
          initialEnvironmentId={environmentId}
          group={editing}
          bots={bots}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </>
  );
}
