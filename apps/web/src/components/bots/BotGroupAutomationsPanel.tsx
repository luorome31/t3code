import {
  SCHEDULED_TASK_CLIENT_CAPABILITIES,
  scheduledTaskMissedRunGraceSupported,
  scheduledTaskPrecheckSupported,
  scheduledTaskSkipPrecheckSupported,
} from "@t3tools/client-runtime/scheduled-task-capabilities";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  SCHEDULED_TASK_DEFAULT_MISSED_RUN_GRACE_MINUTES,
  SCHEDULED_TASK_MAX_MISSED_RUN_GRACE_MINUTES,
  SCHEDULED_TASK_MIN_MISSED_RUN_GRACE_MINUTES,
  type BotGroup,
  type BotGroupMember,
  type BotGroupRoom,
  type BotGroupRoomId,
  type BotId,
  type EnvironmentId,
  type ScheduledTask,
  type ScheduledTaskUpsertInput,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, mSource, useGT, useLocale, useMessages } from "gt-react";
import {
  CalendarClockIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";
import { requestConfirmDialog } from "../../confirmDialog";
import type { MessageResolver } from "../../i18n/messages";
import { useClientSettings } from "../../hooks/useSettings";
import { useEnvironment } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { readEnvironmentScope } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  ScheduleDefinitionFields,
  ScheduleModeToggleGroup,
  ScheduledTaskPrecheckFields,
} from "../settings/ScheduledTaskScheduleControls";
import {
  emptyScheduledTaskDraft,
  precheckConfigSummary,
  precheckDraftErrors,
  precheckInputPatch,
  precheckResultLabel,
  scheduleDraftErrors,
  scheduleFromDraft,
  scheduleLabel,
  switchScheduleDraftMode,
  taskToDraft,
  type DraftState,
} from "../settings/scheduledTasksSettings.logic";
import { WHOLE_GROUP_ROOM_VALUE } from "./botGroups.logic";
import { ScheduledRelativeLabel } from "../settings/ScheduledRelativeLabel";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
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
import { Textarea } from "../ui/textarea";
import {
  BOT_AUTOMATION_TASK_STATUS_LABELS as TASK_STATUS_LABELS,
  botAutomationTaskStatusVariant as statusVariant,
} from "./botPanelLabels";

function errorText(cause: unknown, resolve: MessageResolver = mSource) {
  return cause instanceof Error ? (thrownErrorMessage(cause, resolve) ?? cause.message) : String(cause);
}

export function BotGroupAutomationsPanel({
  environmentId,
  group,
  members,
  rooms,
  selectedRoomId,
}: {
  readonly environmentId: EnvironmentId;
  readonly group: BotGroup;
  readonly members: ReadonlyArray<BotGroupMember>;
  readonly rooms: ReadonlyArray<BotGroupRoom>;
  readonly selectedRoomId: BotGroupRoomId | null;
}) {
  const gt = useGT();
  const messages = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const locale = useLocale();
  const environment = useEnvironment(environmentId);
  const offersSkipPrecheck = scheduledTaskSkipPrecheckSupported(
    environment?.serverConfig?.environment.capabilities,
  );
  const canRun = useAtomValue(serverEnvironment.runScheduledTaskNow.permissionAtom(environmentId));
  const canEdit = useAtomValue(serverEnvironment.upsertScheduledTask.permissionAtom(environmentId));
  const canToggle = useAtomValue(
    serverEnvironment.setScheduledTaskEnabled.permissionAtom(environmentId),
  );
  const canDelete = useAtomValue(
    serverEnvironment.deleteScheduledTask.permissionAtom(environmentId),
  );
  const tasksQuery = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({
      environmentId,
      input: {
        capabilities: SCHEDULED_TASK_CLIENT_CAPABILITIES,
        groupId: group.id,
      },
    }),
    messages,
  );
  const setTaskEnabled = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    label: "bot group automation toggle",
    reportFailure: false,
  });
  const runTaskNow = useAtomCommand(serverEnvironment.runScheduledTaskNow, {
    label: "bot group automation run now",
    reportFailure: false,
  });
  const deleteTask = useAtomCommand(serverEnvironment.deleteScheduledTask, {
    label: "bot group automation delete",
    reportFailure: false,
  });
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<
    { readonly kind: "create" } | { readonly kind: "edit"; readonly task: ScheduledTask } | null
  >(null);
  const roomName = (roomId: BotGroupRoomId | undefined): string =>
    roomId === undefined
      ? gt`Whole group`
      : (rooms.find((room) => room.id === roomId)?.name ?? roomId);
  const memberName = (botId: BotId | null | undefined): string =>
    botId == null ? "" : `@${members.find((member) => member.botId === botId)?.name ?? botId}`;
  const tasks = tasksQuery.data?.tasks ?? [];
  const guard = (allowed: boolean) =>
    busyTaskId === null &&
    allowed &&
    readEnvironmentScope(environmentId, AuthOrchestrationOperateScope);

  const toggle = async (task: ScheduledTask, enabled: boolean) => {
    if (!guard(canToggle)) return;
    setBusyTaskId(task.id);
    setActionError(null);
    const result = await setTaskEnabled({
      environmentId,
      input: { id: task.id, enabled, capabilities: SCHEDULED_TASK_CLIENT_CAPABILITIES },
    });
    setBusyTaskId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      setActionError(errorText(squashAtomCommandFailure(result)));
    }
  };

  const runNow = async (task: ScheduledTask, skipPrecheck = false) => {
    if (!guard(canRun)) return;
    setBusyTaskId(task.id);
    setActionError(null);
    const result = await runTaskNow({
      environmentId,
      input: {
        id: task.id,
        ...(skipPrecheck ? { skipPrecheck: true } : {}),
        capabilities: SCHEDULED_TASK_CLIENT_CAPABILITIES,
      },
    });
    setBusyTaskId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      setActionError(errorText(squashAtomCommandFailure(result)));
    }
  };

  const remove = async (task: ScheduledTask) => {
    if (!guard(canDelete)) return;
    const message = `${gt`Delete "${task.title}"?`}\n${gt`This cannot be undone.`}`;
    const confirmed =
      (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message);
    if (!confirmed) return;
    setBusyTaskId(task.id);
    setActionError(null);
    const result = await deleteTask({ environmentId, input: { id: task.id } });
    setBusyTaskId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      setActionError(errorText(squashAtomCommandFailure(result)));
    }
  };

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium">
          <T>Automations</T>
        </h3>
        <Button
          size="xs"
          variant="outline"
          disabled={!canEdit || members.length === 0}
          onClick={() => setDialog({ kind: "create" })}
        >
          <PlusIcon />
          <T>New automation</T>
        </Button>
      </div>
      {members.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          <T>Add a member bot before creating group automations.</T>
        </p>
      ) : null}
      {tasksQuery.error ? (
        <p className="text-sm text-destructive" role="status">
          {tasksQuery.error}
        </p>
      ) : tasksQuery.data === null ? (
        <p className="text-sm text-muted-foreground" role="status">
          <T>Loading automations…</T>
        </p>
      ) : tasks.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          <T>No scheduled tasks belong to this group yet.</T>
        </p>
      ) : (
        <div className="space-y-1.5">
          {tasks.map((task) => {
            const busy = busyTaskId === task.id;
            return (
              <article
                key={task.id}
                className="flex flex-wrap items-start justify-between gap-2 rounded-md border border-border/60 px-3 py-2"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    <CalendarClockIcon className="size-3.5 text-muted-foreground" />
                    {task.title}
                    {!task.enabled ? (
                      <Badge variant="outline" size="sm">
                        <T>Paused</T>
                      </Badge>
                    ) : null}
                    <Badge variant={statusVariant(task.lastRunStatus)} size="sm">
                      {messages(TASK_STATUS_LABELS[task.lastRunStatus])}
                    </Badge>
                    {task.lastPrecheck !== undefined ? (
                      <Badge
                        variant={
                          task.lastPrecheck.status === "succeeded"
                            ? "success"
                            : task.lastPrecheck.status === "failed"
                              ? "error"
                              : "warning"
                        }
                        size="sm"
                        title={task.lastPrecheck.error ?? undefined}
                      >
                        {precheckResultLabel(task.lastPrecheck, messages)}
                      </Badge>
                    ) : null}
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="outline" size="sm">
                      {roomName(task.roomId)}
                    </Badge>
                    {task.botId ? (
                      <Badge variant="outline" size="sm">
                        {memberName(task.botId)}
                      </Badge>
                    ) : null}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {scheduleLabel(
                      task.schedule,
                      timestampFormat,
                      tasksQuery.data?.timeZone,
                      task.nextRunAt,
                      messages,
                      locale,
                    )}
                    {task.enabled && task.nextRunAt !== null ? (
                      <>
                        {" · "}
                        <T>
                          next <ScheduledRelativeLabel value={task.nextRunAt} />
                        </T>
                      </>
                    ) : null}
                    {task.precheck !== undefined
                      ? ` · ${precheckConfigSummary(task.precheck, messages)}`
                      : ""}
                    {task.lastRunError ? ` · ${task.lastRunError}` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={!canToggle || busy || busyTaskId !== null}
                    onClick={() => void toggle(task, !task.enabled)}
                  >
                    {task.enabled ? <PauseIcon /> : <PlayIcon />}
                    {task.enabled ? gt`Pause` : gt`Resume`}
                  </Button>
                  {task.schedule.type !== "webhook" ? (
                    <>
                      <Button
                        size="xs"
                        variant="ghost-muted"
                        disabled={!canRun || busy || busyTaskId !== null}
                        onClick={() => void runNow(task)}
                      >
                        <T>Run now</T>
                      </Button>
                      {task.precheck !== undefined && offersSkipPrecheck ? (
                        <Button
                          size="xs"
                          variant="ghost-muted"
                          disabled={!canRun || busy || busyTaskId !== null}
                          onClick={() => void runNow(task, true)}
                        >
                          <T>Run without precheck</T>
                        </Button>
                      ) : null}
                    </>
                  ) : null}
                  {task.schedule.type === "webhook" ? (
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      disabled={!canEdit || busy || busyTaskId !== null}
                      aria-label={gt`Edit ${task.title}`}
                      render={
                        <Link
                          to="/settings/scheduled-tasks"
                          search={{ environmentId, taskId: task.id }}
                        />
                      }
                    >
                      <PencilIcon className="size-3.5" />
                    </Button>
                  ) : (
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      disabled={!canEdit || busy || busyTaskId !== null}
                      aria-label={gt`Edit ${task.title}`}
                      onClick={() => setDialog({ kind: "edit", task })}
                    >
                      <PencilIcon className="size-3.5" />
                    </Button>
                  )}
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    disabled={!canDelete || busy || busyTaskId !== null}
                    aria-label={gt`Delete ${task.title}`}
                    onClick={() => void remove(task)}
                  >
                    <Trash2Icon className="size-3.5" />
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      )}
      {actionError ? (
        <p className="text-sm text-destructive" role="alert">
          {actionError}
        </p>
      ) : null}
      {dialog?.kind === "create" ? (
        <BotGroupAutomationDialog
          environmentId={environmentId}
          group={group}
          members={members}
          rooms={rooms}
          selectedRoomId={selectedRoomId}
          task={null}
          timeZone={tasksQuery.data?.timeZone}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === "edit" ? (
        <BotGroupAutomationDialog
          key={dialog.task.id}
          environmentId={environmentId}
          group={group}
          members={members}
          rooms={rooms}
          selectedRoomId={selectedRoomId}
          task={dialog.task}
          timeZone={tasksQuery.data?.timeZone}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </section>
  );
}

function BotGroupAutomationDialog({
  environmentId,
  group,
  members,
  rooms,
  selectedRoomId,
  task,
  timeZone,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly group: BotGroup;
  readonly members: ReadonlyArray<BotGroupMember>;
  readonly rooms: ReadonlyArray<BotGroupRoom>;
  readonly selectedRoomId: BotGroupRoomId | null;
  readonly task: ScheduledTask | null;
  readonly timeZone: string | undefined;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const environment = useEnvironment(environmentId);
  const canEdit = useAtomValue(serverEnvironment.upsertScheduledTask.permissionAtom(environmentId));
  const upsertTask = useAtomCommand(serverEnvironment.upsertScheduledTask, {
    label: "bot group automation upsert",
    reportFailure: false,
  });
  const [draft, setDraft] = useState<DraftState>(() =>
    task
      ? taskToDraft(task)
      : { ...emptyScheduledTaskDraft(), scheduleMode: "interval", intervalMinutes: "60" },
  );
  const [memberBotId, setMemberBotId] = useState<string>(
    () => task?.botId ?? members[0]?.botId ?? "",
  );
  const [roomId, setRoomId] = useState<string>(() =>
    task === null ? (selectedRoomId ?? "") : (task.roomId ?? ""),
  );
  const [missedRunGraceInput, setMissedRunGraceInput] = useState<string>(() =>
    task?.missedRunGraceMinutes !== undefined ? String(task.missedRunGraceMinutes) : "",
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const offersOnce = environment?.serverConfig?.environment.capabilities.oneTimeSchedules === true;
  const offersPrecheck = scheduledTaskPrecheckSupported(
    environment?.serverConfig?.environment.capabilities,
  );
  const offersMissedRunGrace = scheduledTaskMissedRunGraceSupported(
    environment?.serverConfig?.environment.capabilities,
  );
  const isCalendarSchedule =
    draft.scheduleMode === "fixed" ||
    draft.scheduleMode === "cron" ||
    draft.scheduleMode === "rrule";

  const submit = async () => {
    if (saving || !canEdit || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
      return;
    }
    const title = draft.title.trim();
    const prompt = draft.prompt.trim();
    if (title.length === 0 || prompt.length === 0) {
      setError(gt`Add a title and prompt.`);
      return;
    }
    if (!members.some((member) => member.botId === memberBotId)) {
      setError(gt`Pick a member bot.`);
      return;
    }
    const schedule = scheduleFromDraft(draft);
    if (schedule === null) {
      setError(scheduleDraftErrors(draft)[0]?.description ?? gt`Pick a valid schedule.`);
      return;
    }
    if (draft.precheckEnabled && !offersPrecheck) {
      setError(gt`This environment runs an older T3 Code. Update it to run precheck commands.`);
      return;
    }
    const precheckPatch = precheckInputPatch(draft);
    if (precheckPatch === null) {
      setError(precheckDraftErrors(draft)[0]?.description ?? gt`Precheck is incomplete`);
      return;
    }
    let missedRunGraceMinutes: number | null | undefined;
    if (offersMissedRunGrace && isCalendarSchedule) {
      const trimmedGrace = missedRunGraceInput.trim();
      if (trimmedGrace.length > 0) {
        const parsed = Number(trimmedGrace);
        if (
          !Number.isInteger(parsed) ||
          parsed < SCHEDULED_TASK_MIN_MISSED_RUN_GRACE_MINUTES ||
          parsed > SCHEDULED_TASK_MAX_MISSED_RUN_GRACE_MINUTES
        ) {
          setError(
            gt`Missed-run grace must be a whole number between ${SCHEDULED_TASK_MIN_MISSED_RUN_GRACE_MINUTES} and ${SCHEDULED_TASK_MAX_MISSED_RUN_GRACE_MINUTES} minutes.`,
          );
          return;
        }
        missedRunGraceMinutes = parsed;
      } else if (task?.missedRunGraceMinutes !== undefined) {
        missedRunGraceMinutes = null;
      }
    }
    const input: ScheduledTaskUpsertInput = {
      ...(task === null ? {} : { id: task.id, requireExisting: true }),
      title,
      prompt,
      enabled: draft.enabled,
      schedule,
      botId: memberBotId as BotId,
      groupId: group.id,
      roomId: roomId.length > 0 ? (roomId as BotGroupRoomId) : null,
      ...precheckPatch,
      ...(missedRunGraceMinutes !== undefined ? { missedRunGraceMinutes } : {}),
      capabilities: SCHEDULED_TASK_CLIENT_CAPABILITIES,
      creationSource: "web",
    };
    setError(null);
    setSaving(true);
    const result = await upsertTask({ environmentId, input });
    setSaving(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(errorText(squashAtomCommandFailure(result)));
      }
      return;
    }
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : !saving && onClose())}>
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {task === null ? gt`New group automation` : gt`Edit group automation`}
          </DialogTitle>
          <DialogDescription>
            <T>Group runs use the member bot's home project, model, and workspace.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <fieldset disabled={saving} className="min-w-0 space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="bot-group-automation-title">
                <T>Title</T>
              </Label>
              <Input
                id="bot-group-automation-title"
                value={draft.title}
                placeholder={gt`e.g. Daily room stand-up`}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, title: event.target.value }))
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bot-group-automation-prompt">
                <T>Prompt</T>
              </Label>
              <Textarea
                id="bot-group-automation-prompt"
                rows={4}
                value={draft.prompt}
                placeholder={gt`What should the bot do each time?`}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, prompt: event.target.value }))
                }
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="bot-group-automation-bot">
                  <T>Member bot</T>
                </Label>
                <Select value={memberBotId} onValueChange={(value) => setMemberBotId(value ?? "")}>
                  <SelectTrigger size="sm" id="bot-group-automation-bot">
                    <SelectValue placeholder={gt`Select a member`}>
                      {members.find((member) => member.botId === memberBotId)?.name}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {members.map((member) => (
                      <SelectItem key={member.botId} value={member.botId} label={member.name}>
                        {member.name}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="bot-group-automation-room">
                  <T>Room</T>
                </Label>
                <Select
                  value={roomId.length === 0 ? WHOLE_GROUP_ROOM_VALUE : roomId}
                  onValueChange={(value) =>
                    setRoomId(value === WHOLE_GROUP_ROOM_VALUE ? "" : (value ?? ""))
                  }
                >
                  <SelectTrigger size="sm" id="bot-group-automation-room">
                    <SelectValue>
                      {roomId.length === 0
                        ? gt`Whole group`
                        : (rooms.find((room) => room.id === roomId)?.name ?? roomId)}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value={WHOLE_GROUP_ROOM_VALUE}>{gt`Whole group`}</SelectItem>
                    {rooms.map((room) => (
                      <SelectItem key={room.id} value={room.id} label={room.name}>
                        {room.name}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            </div>
            <div className="space-y-3">
              <Label>
                <T>Schedule</T>
              </Label>
              <ScheduleModeToggleGroup
                mode={draft.scheduleMode}
                offersOnce={offersOnce}
                includeWebhook={false}
                onChange={(mode) => setDraft((current) => switchScheduleDraftMode(current, mode))}
              />
              <ScheduleDefinitionFields draft={draft} onChange={setDraft} timeZone={timeZone} />
              {offersMissedRunGrace && isCalendarSchedule ? (
                <div className="space-y-1.5">
                  <Label htmlFor="bot-group-automation-missed-grace">
                    <T>Missed-run grace window (minutes, optional)</T>
                  </Label>
                  <Input
                    id="bot-group-automation-missed-grace"
                    type="number"
                    min={SCHEDULED_TASK_MIN_MISSED_RUN_GRACE_MINUTES}
                    max={SCHEDULED_TASK_MAX_MISSED_RUN_GRACE_MINUTES}
                    placeholder={String(SCHEDULED_TASK_DEFAULT_MISSED_RUN_GRACE_MINUTES)}
                    value={missedRunGraceInput}
                    onChange={(event) => setMissedRunGraceInput(event.target.value)}
                  />
                </div>
              ) : null}
            </div>
            <ScheduledTaskPrecheckFields
              draft={draft}
              onChange={setDraft}
              supported={offersPrecheck}
              lastPrecheck={task?.lastPrecheck}
            />
            <div className="flex items-center justify-between gap-4">
              <Label htmlFor="bot-group-automation-enabled">
                <T>Enabled</T>
              </Label>
              <Switch
                id="bot-group-automation-enabled"
                checked={draft.enabled}
                onCheckedChange={(enabled) => setDraft((current) => ({ ...current, enabled }))}
              />
            </div>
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
          <Button size="sm" disabled={saving || !canEdit} onClick={() => void submit()}>
            {saving
              ? gt`Saving…`
              : task === null
                ? gt`Create automation`
                : gt`Save automation`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
