import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  SCHEDULED_TASK_CLIENT_CAPABILITIES,
  scheduledTaskMissedRunGraceSupported,
  scheduledTaskPrecheckSupported,
  scheduledTaskSkipPrecheckSupported,
} from "@t3tools/client-runtime/scheduled-task-capabilities";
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
  type Bot,
  type EnvironmentId,
  type ScheduledTask,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, mSource, useGT, useLocale, useMessages } from "gt-react";
import {
  CalendarClockIcon,
  ExternalLinkIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";
import { requestConfirmDialog } from "../../confirmDialog";
import { useEnvironment } from "../../state/environments";
import type { MessageResolver } from "../../i18n/messages";
import { useClientSettings } from "../../hooks/useSettings";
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
  type DraftState,
} from "../settings/scheduledTasksSettings.logic";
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
import { Textarea } from "../ui/textarea";
import {
  BOT_AUTOMATION_TASK_STATUS_LABELS as TASK_STATUS_LABELS,
  botAutomationTaskStatusVariant as statusVariant,
} from "./botPanelLabels";

function errorText(cause: unknown, resolve: MessageResolver = mSource) {
  return cause instanceof Error ? (thrownErrorMessage(cause, resolve) ?? cause.message) : String(cause);
}

export function BotAutomationsPanel({
  environmentId,
  bot,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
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
      input: { capabilities: SCHEDULED_TASK_CLIENT_CAPABILITIES },
    }),
    messages,
  );
  const setTaskEnabled = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    label: "bot automation toggle",
    reportFailure: false,
  });
  const runTaskNow = useAtomCommand(serverEnvironment.runScheduledTaskNow, {
    label: "bot automation run now",
    reportFailure: false,
  });
  const deleteTask = useAtomCommand(serverEnvironment.deleteScheduledTask, {
    label: "bot automation delete",
    reportFailure: false,
  });
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const tasks = (tasksQuery.data?.tasks ?? []).filter(
    (task) => task.botId === bot.id && task.groupId === undefined,
  );
  const guard = (allowed: boolean) =>
    busyTaskId === null &&
    allowed &&
    readEnvironmentScope(environmentId, AuthOrchestrationOperateScope);

  const toggle = async (task: ScheduledTask, enabled: boolean) => {
    if (!guard(canToggle)) return;
    setBusyTaskId(task.id);
    setError(null);
    const result = await setTaskEnabled({
      environmentId,
      input: { id: task.id, enabled, capabilities: SCHEDULED_TASK_CLIENT_CAPABILITIES },
    });
    setBusyTaskId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      setError(errorText(squashAtomCommandFailure(result)));
    }
  };

  const runNow = async (task: ScheduledTask, skipPrecheck = false) => {
    if (!guard(canRun)) return;
    setBusyTaskId(task.id);
    setError(null);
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
      setError(errorText(squashAtomCommandFailure(result)));
    }
  };

  const remove = async (task: ScheduledTask) => {
    if (!guard(canDelete)) return;
    const message = `${gt`Delete "${task.title}"?`}\n${gt`This cannot be undone.`}`;
    const confirmed =
      (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message);
    if (!confirmed) return;
    setBusyTaskId(task.id);
    setError(null);
    const result = await deleteTask({ environmentId, input: { id: task.id } });
    setBusyTaskId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      setError(errorText(squashAtomCommandFailure(result)));
    }
  };

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium">
          <T>Automations</T>
        </h3>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="xs" variant="outline" disabled={!canEdit} onClick={() => setCreating(true)}>
            <PlusIcon />
            <T>New automation</T>
          </Button>
          <Button
            size="xs"
            variant="ghost-muted"
            render={<Link to="/settings/scheduled-tasks" search={{ environmentId }} />}
          >
            <ExternalLinkIcon />
            <T>Manage automations</T>
          </Button>
        </div>
      </div>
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
          <T>No scheduled tasks belong to this bot yet.</T>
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
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      {creating ? (
        <BotAutomationDialog
          environmentId={environmentId}
          bot={bot}
          timeZone={tasksQuery.data?.timeZone}
          busy={busyTaskId !== null}
          onClose={() => setCreating(false)}
          onError={setError}
        />
      ) : null}
    </section>
  );
}

function BotAutomationDialog({
  environmentId,
  bot,
  timeZone,
  busy,
  onClose,
  onError,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly timeZone: string | undefined;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onError: (message: string | null) => void;
}) {
  const gt = useGT();
  const environment = useEnvironment(environmentId);
  const canOperate = useAtomValue(
    serverEnvironment.upsertScheduledTask.permissionAtom(environmentId),
  );
  const upsertTask = useAtomCommand(serverEnvironment.upsertScheduledTask, {
    label: "bot automation create",
    reportFailure: false,
  });
  const [draft, setDraft] = useState<DraftState>(() => ({
    ...emptyScheduledTaskDraft(),
    scheduleMode: "interval",
    intervalMinutes: "60",
  }));
  const [missedRunGraceInput, setMissedRunGraceInput] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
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
    if (
      saving ||
      !canOperate ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    const trimmedTitle = draft.title.trim();
    const trimmedPrompt = draft.prompt.trim();
    if (trimmedTitle.length === 0 || trimmedPrompt.length === 0) {
      setLocalError(gt`Add a title and prompt.`);
      return;
    }
    const schedule = scheduleFromDraft(draft);
    if (schedule === null) {
      setLocalError(scheduleDraftErrors(draft)[0]?.description ?? gt`Pick a valid schedule.`);
      return;
    }
    if (draft.precheckEnabled && !offersPrecheck) {
      setLocalError(
        gt`This environment runs an older T3 Code. Update it to run precheck commands.`,
      );
      return;
    }
    const precheckPatch = precheckInputPatch(draft);
    if (precheckPatch === null) {
      setLocalError(precheckDraftErrors(draft)[0]?.description ?? gt`Precheck is incomplete`);
      return;
    }
    let missedRunGraceMinutes: number | undefined;
    if (offersMissedRunGrace && isCalendarSchedule && missedRunGraceInput.trim().length > 0) {
      const parsed = Number(missedRunGraceInput.trim());
      if (
        !Number.isInteger(parsed) ||
        parsed < SCHEDULED_TASK_MIN_MISSED_RUN_GRACE_MINUTES ||
        parsed > SCHEDULED_TASK_MAX_MISSED_RUN_GRACE_MINUTES
      ) {
        setLocalError(
          gt`Missed-run grace must be a whole number between ${SCHEDULED_TASK_MIN_MISSED_RUN_GRACE_MINUTES} and ${SCHEDULED_TASK_MAX_MISSED_RUN_GRACE_MINUTES} minutes.`,
        );
        return;
      }
      missedRunGraceMinutes = parsed;
    }
    setLocalError(null);
    setSaving(true);
    const result = await upsertTask({
      environmentId,
      input: {
        title: trimmedTitle,
        prompt: trimmedPrompt,
        enabled: true,
        schedule,
        botId: bot.id,
        projectId: bot.homeProjectId,
        ...precheckPatch,
        ...(missedRunGraceMinutes !== undefined ? { missedRunGraceMinutes } : {}),
        capabilities: SCHEDULED_TASK_CLIENT_CAPABILITIES,
        creationSource: "web",
      },
    });
    setSaving(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const message = errorText(squashAtomCommandFailure(result));
        setLocalError(message);
        onError(message);
      }
      return;
    }
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>
            <T>New automation</T>
          </DialogTitle>
          <DialogDescription>
            {gt`Scheduled runs use this bot's home project, model, and files.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <fieldset disabled={saving || busy} className="min-w-0 space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="bot-automation-title">
                <T>Title</T>
              </Label>
              <Input
                id="bot-automation-title"
                value={draft.title}
                placeholder={gt`e.g. Morning issue triage`}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, title: event.target.value }))
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bot-automation-prompt">
                <T>Prompt</T>
              </Label>
              <Textarea
                id="bot-automation-prompt"
                rows={4}
                value={draft.prompt}
                placeholder={gt`What should the bot do each time?`}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, prompt: event.target.value }))
                }
              />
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
                  <Label htmlFor="bot-automation-missed-grace">
                    <T>Missed-run grace window (minutes, optional)</T>
                  </Label>
                  <Input
                    id="bot-automation-missed-grace"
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
            />
            {localError ? (
              <p className="text-sm text-destructive" role="alert">
                {localError}
              </p>
            ) : null}
          </fieldset>
        </DialogPanel>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" size="sm" disabled={saving || busy} />}>
            <T>Cancel</T>
          </DialogClose>
          <Button size="sm" disabled={saving || busy || !canOperate} onClick={() => void submit()}>
            {saving ? gt`Saving…` : gt`Create automation`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
