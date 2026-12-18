import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  BOT_GROUP_MAX_MEMBERS,
  BOT_GROUP_NAME_MAX_CHARS,
  type Bot,
  type BotFollowUpPolicy,
  type BotGroup,
  type EnvironmentId,
  type ProjectId,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { useRef, useState } from "react";
import { requestConfirmDialog } from "../../confirmDialog";
import { randomUUID } from "../../lib/utils";
import { useEnvironment } from "../../state/environments";
import { useProjects } from "../../state/entities";
import { readEnvironmentScope } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { BotAvatar } from "./BotAvatar";
import { BotAvatarPickerButton } from "./BotAvatarPickerDialog";
import { BotFormField as Field } from "./BotFormField";
import { botActionErrorText } from "./botPanelHelpers";
import {
  BOT_FOLLOW_UP_POLICY_DESCRIPTIONS as FOLLOW_UP_POLICY_DESCRIPTIONS,
  BOT_FOLLOW_UP_POLICY_LABELS as FOLLOW_UP_POLICY_LABELS,
} from "./botPanelLabels";
import {
  botGroupDraftIssues,
  botGroupDraftToUpsertInput,
  botGroupFollowUpPolicyOptions,
  botGroupToDraft,
  emptyBotGroupDraft,
  type BotGroupDraftIssue,
  type BotGroupDraftState,
  type BotGroupFollowUpChoice,
} from "./botGroups.logic";
import { defaultBotProjectId, matchesBotScope } from "../settings/botsSettings.logic";
import { useOptionalSettingsScope } from "../settings/SettingsScopeContext";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";

function groupIssueMessage(issue: BotGroupDraftIssue, gt: ReturnType<typeof useGT>): string {
  switch (issue) {
    case "name_required":
      return gt("Add a group name.");
    case "name_too_long":
      return gt("Use at most {max} characters for the group name.", {
        max: BOT_GROUP_NAME_MAX_CHARS,
      });
    case "project_required":
      return gt("Pick a home project.");
    case "too_many_members":
      return gt("A group can have at most {max} members.", { max: BOT_GROUP_MAX_MEMBERS });
    case "duplicate_members":
      return gt("Each bot can only be added once.");
    case "unknown_member":
      return gt("A selected member is no longer available. Remove it and save again.");
    case "duplicate_member_names":
      return gt(
        "Member names must be unique within a group. Rename one of the selected bots first.",
      );
  }
}

export function BotGroupEditorDialog({
  initialEnvironmentId,
  group,
  bots,
  defaultProjectId,
  onSaved,
  onClose,
}: {
  readonly initialEnvironmentId: EnvironmentId;
  readonly group: BotGroup | null;
  readonly bots: ReadonlyArray<Bot>;
  readonly defaultProjectId?: ProjectId | undefined;
  readonly onSaved?: ((group: BotGroup) => void) | undefined;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const settingsScope = useOptionalSettingsScope();
  const scope = settingsScope?.scope ?? null;
  const environmentId = initialEnvironmentId;
  const environment = useEnvironment(environmentId);
  const connected =
    environment?.connection.phase === "connected" && environment.serverConfig !== null;
  const allProjects = useProjects();
  const projects = allProjects
    .filter(
      (project) =>
        project.environmentId === environmentId &&
        (scope === null || matchesBotScope(scope, environmentId, project.id)),
    )
    .filter((project) => project.archivedAt == null || project.id === group?.homeProjectId)
    .sort((left, right) => Number(right.pinnedAt != null) - Number(left.pinnedAt != null));
  const canOperate = useAtomValue(serverEnvironment.botsGroupUpsert.permissionAtom(environmentId));
  const upsertGroup = useAtomCommand(serverEnvironment.botsGroupUpsert, {
    label: "bot group upsert",
    reportFailure: false,
  });
  const [draft, setDraft] = useState<BotGroupDraftState>(() =>
    group
      ? botGroupToDraft(group)
      : emptyBotGroupDraft(
          defaultProjectId ??
            (scope !== null
              ? defaultBotProjectId(
                  allProjects.filter(
                    (project) =>
                      project.environmentId === environmentId &&
                      matchesBotScope(scope, environmentId, project.id),
                  ),
                  scope,
                )
              : (projects[0]?.id ?? "")),
        ),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const createRequestId = useRef<string | null>(null);
  const issues = botGroupDraftIssues(draft, bots);
  const selectedProjectId = draft.homeProjectId || projects[0]?.id || "";
  const selectedProject = projects.find((project) => project.id === selectedProjectId);
  const followUpOptions = botGroupFollowUpPolicyOptions(draft);
  const liveIssues = issues.filter(
    (issue) => issue !== "name_required" && issue !== "project_required",
  );
  const selectedMemberBots = draft.memberBotIds
    .map((id) => bots.find((bot) => bot.id === id))
    .filter((bot): bot is Bot => bot !== undefined);

  const submit = async () => {
    if (
      saving ||
      !canOperate ||
      !connected ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    const nextDraft = { ...draft, homeProjectId: selectedProjectId };
    const nextIssues = botGroupDraftIssues(nextDraft, bots);
    if (nextIssues.length > 0) {
      setError(groupIssueMessage(nextIssues[0]!, gt));
      return;
    }
    if (!projects.some((project) => project.id === selectedProjectId)) {
      setError(gt("Pick a home project."));
      return;
    }
    if (group !== null) {
      const removed = group.memberBotIds.filter((botId) => !nextDraft.memberBotIds.includes(botId));
      if (removed.length > 0) {
        const names = removed
          .map((botId) => bots.find((bot) => bot.id === botId)?.name ?? botId)
          .join(", ");
        const message = `${gt('Remove {names} from "{group}"?', { names, group: group.name })}\n${gt("Their active runs in this group are interrupted, items assigned to them move to you, and their group automations are paused.")}`;
        const confirmed =
          (await requestConfirmDialog(message, { variant: "destructive" })) ??
          window.confirm(message);
        if (!confirmed) return;
      }
    }
    if (draft.editingId === null && createRequestId.current === null) {
      createRequestId.current = randomUUID();
    }
    const input = botGroupDraftToUpsertInput(
      nextDraft,
      draft.editingId === null ? (createRequestId.current ?? undefined) : undefined,
    );
    if (input === null) {
      setError(gt("Add a group name and home project."));
      return;
    }
    setError(null);
    setSaving(true);
    const result = await upsertGroup({ environmentId, input });
    setSaving(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(botActionErrorText(squashAtomCommandFailure(result)));
      }
      return;
    }
    onSaved?.(result.value.group);
    onClose();
  };

  const toggleMember = (botId: Bot["id"], checked: boolean) => {
    setDraft((current) => ({
      ...current,
      memberBotIds: checked
        ? [...current.memberBotIds, botId]
        : current.memberBotIds.filter((id) => id !== botId),
    }));
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : !saving && onClose())}>
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{group ? gt("Edit group") : gt("New group")}</DialogTitle>
          <DialogDescription>
            <T>Group local bots to share rooms, items, and automations.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <fieldset disabled={saving} className="min-w-0 space-y-5">
            {!connected ? (
              <p className="text-sm text-destructive">
                <T>Reconnect this environment before saving.</T>
              </p>
            ) : null}
            <div className="flex items-end gap-3">
              <BotAvatarPickerButton
                value={draft.avatar ?? ""}
                group={group}
                groupMembers={selectedMemberBots}
                seed={{ id: group?.id, name: draft.name || group?.name || "bot-group" }}
                allowCompositeReset
                size="lg"
                disabled={saving}
                dialogTitle={gt("Choose group avatar")}
                onChange={(nextAvatar) =>
                  setDraft((current) => ({ ...current, avatar: nextAvatar }))
                }
              />
              <div className="min-w-0 flex-1">
                <Field label={gt("Name")} htmlFor="bot-group-name">
                  <Input
                    id="bot-group-name"
                    maxLength={BOT_GROUP_NAME_MAX_CHARS}
                    placeholder={gt("e.g. Launch crew")}
                    value={draft.name}
                    onChange={(event) =>
                      setDraft((current) => ({ ...current, name: event.target.value }))
                    }
                  />
                </Field>
              </div>
            </div>
            <Field label={gt("Home project")} htmlFor="bot-group-project">
              <Select
                value={selectedProjectId}
                onValueChange={(projectId) =>
                  setDraft((current) => ({ ...current, homeProjectId: projectId ?? "" }))
                }
              >
                <SelectTrigger id="bot-group-project" size="sm">
                  <SelectValue placeholder={gt("Select a project")}>
                    {selectedProject?.title}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {projects.map((project) => (
                    <SelectItem key={project.id} value={project.id} label={project.title}>
                      <span className="block truncate">{project.title}</span>
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </Field>
            <div className="space-y-1.5">
              <Label className="flex items-baseline justify-between">
                <span>
                  <T>Members</T>
                </span>
                <span className="font-normal text-2xs text-muted-foreground/80">
                  {draft.memberBotIds.length} / {BOT_GROUP_MAX_MEMBERS}
                </span>
              </Label>
              {bots.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  <T>No bots available. Create a bot first.</T>
                </p>
              ) : (
                <div className="max-h-48 space-y-1 overflow-y-auto rounded-md border border-border/60 px-3 py-2">
                  {bots.map((bot) => {
                    const id = `bot-group-member-${bot.id}`;
                    const checked = draft.memberBotIds.includes(bot.id);
                    return (
                      <div key={bot.id} className="flex items-center gap-2 py-0.5">
                        <Checkbox
                          id={id}
                          checked={checked}
                          disabled={!checked && draft.memberBotIds.length >= BOT_GROUP_MAX_MEMBERS}
                          onCheckedChange={(value) => toggleMember(bot.id, value === true)}
                        />
                        <BotAvatar bot={bot} size="xs" />
                        <Label htmlFor={id}>{bot.name}</Label>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0 space-y-1">
                  <Label htmlFor="bot-group-mention-only">
                    <T>Only respond to mentions</T>
                  </Label>
                  <p className="text-sm text-muted-foreground">
                    <T>A room message without a member mention triggers no bot.</T>
                  </p>
                </div>
                <Switch
                  id="bot-group-mention-only"
                  checked={draft.mentionOnly}
                  onCheckedChange={(mentionOnly) =>
                    setDraft((current) => ({ ...current, mentionOnly }))
                  }
                />
              </div>
              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0 space-y-1">
                  <Label htmlFor="bot-group-quiet">
                    <T>Quiet by default</T>
                  </Label>
                  <p className="text-sm text-muted-foreground">
                    <T>
                      Keep group member worker threads quiet in the thread list and notifications
                      unless they need attention.
                    </T>
                  </p>
                </div>
                <Switch
                  id="bot-group-quiet"
                  checked={draft.quietByDefault}
                  onCheckedChange={(quietByDefault) =>
                    setDraft((current) => ({ ...current, quietByDefault }))
                  }
                />
              </div>
              <Field label={gt("While busy")} htmlFor="bot-group-follow-up">
                <Select
                  value={draft.followUpPolicy}
                  onValueChange={(value) =>
                    setDraft((current) => ({
                      ...current,
                      followUpPolicy: value as BotGroupFollowUpChoice,
                    }))
                  }
                >
                  <SelectTrigger size="sm" id="bot-group-follow-up">
                    <SelectValue>
                      {draft.followUpPolicy === "inherit"
                        ? gt("Inherit (default steer)")
                        : messages(FOLLOW_UP_POLICY_LABELS[draft.followUpPolicy])}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {followUpOptions.map((option) => (
                      <SelectItem key={option} value={option}>
                        <span className="min-w-0">
                          <span className="block truncate">
                            {option === "inherit"
                              ? gt("Inherit (default steer)")
                              : messages(FOLLOW_UP_POLICY_LABELS[option as BotFollowUpPolicy])}
                          </span>
                          <span className="block max-w-72 truncate text-xs text-muted-foreground">
                            {option === "inherit"
                              ? gt("Use the member bot's own follow-up policy.")
                              : messages(
                                  FOLLOW_UP_POLICY_DESCRIPTIONS[option as BotFollowUpPolicy],
                                )}
                          </span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </Field>
            </div>
            {liveIssues.map((issue) => (
              <p key={issue} className="text-sm text-destructive" role="status">
                {groupIssueMessage(issue, gt)}
              </p>
            ))}
            {error ? (
              <p className="text-sm text-destructive" role="alert">
                {error}
              </p>
            ) : null}
          </fieldset>
        </DialogPanel>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" size="sm" disabled={saving} />}>
            <T>Cancel</T>
          </DialogClose>
          <Button
            size="sm"
            disabled={saving || !canOperate || !connected}
            onClick={() => void submit()}
          >
            {saving ? gt("Saving…") : group ? gt("Save group") : gt("Create group")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
