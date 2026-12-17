import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  type Bot,
  type EnvironmentId,
  type ScheduledTask,
  type ScheduledTaskUpsertInput,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { msg, T, useGT, useMessages } from "gt-react";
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
import { m } from "../../i18n/messages";
import { useEnvironmentQuery } from "../../state/query";
import { readEnvironmentScope } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { scheduleLabel } from "../settings/scheduledTasksSettings.logic";
import { ScheduledRelativeLabel } from "../settings/ScheduledTasksSettings";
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
import { Textarea } from "../ui/textarea";

const TASK_STATUS_LABELS: Record<ScheduledTask["lastRunStatus"], string> = {
  never: msg("Never run", { $context: "bot automation status" }),
  running: msg("Running", { $context: "bot automation status" }),
  succeeded: msg("Succeeded", { $context: "bot automation status" }),
  failed: msg("Failed", { $context: "bot automation status" }),
  skipped: msg("Skipped", { $context: "bot automation status" }),
};

function statusVariant(status: ScheduledTask["lastRunStatus"]) {
  if (status === "failed") return "error" as const;
  if (status === "succeeded") return "success" as const;
  if (status === "running") return "info" as const;
  return "outline" as const;
}

type ScheduleMode = "interval" | "fixed_time";

const SCHEDULE_MODE_LABELS: Record<ScheduleMode, string> = {
  interval: msg("Every few minutes", { $context: "bot automation schedule" }),
  fixed_time: msg("Every day at a time", { $context: "bot automation schedule" }),
};

function errorText(cause: unknown) {
  return cause instanceof Error ? (thrownErrorMessage(cause, m) ?? cause.message) : String(cause);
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
  const canOperate = useAtomValue(
    serverEnvironment.runScheduledTaskNow.permissionAtom(environmentId),
  );
  const tasksQuery = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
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

  const tasks = (tasksQuery.data?.tasks ?? []).filter((task) => task.botId === bot.id);
  const guard = () =>
    busyTaskId === null &&
    canOperate &&
    readEnvironmentScope(environmentId, AuthOrchestrationOperateScope);

  const toggle = async (task: ScheduledTask, enabled: boolean) => {
    if (!guard()) return;
    setBusyTaskId(task.id);
    setError(null);
    const result = await setTaskEnabled({
      environmentId,
      input: { id: task.id, enabled },
    });
    setBusyTaskId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      setError(errorText(squashAtomCommandFailure(result)));
    }
  };

  const runNow = async (task: ScheduledTask) => {
    if (!guard()) return;
    setBusyTaskId(task.id);
    setError(null);
    const result = await runTaskNow({ environmentId, input: { id: task.id } });
    setBusyTaskId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      setError(errorText(squashAtomCommandFailure(result)));
    }
  };

  const remove = async (task: ScheduledTask) => {
    if (!guard()) return;
    const message = `${gt('Delete "{title}"?', { title: task.title })}\n${gt("This cannot be undone.")}`;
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
          <Button
            size="xs"
            variant="outline"
            disabled={!canOperate}
            onClick={() => setCreating(true)}
          >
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
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {scheduleLabel(
                      task.schedule,
                      tasksQuery.data?.timeZone,
                      task.nextRunAt,
                      messages,
                    )}
                    {task.enabled && task.nextRunAt !== null ? (
                      <>
                        {" · "}
                        <T>
                          next <ScheduledRelativeLabel value={task.nextRunAt} />
                        </T>
                      </>
                    ) : null}
                    {task.lastRunError ? ` · ${task.lastRunError}` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={!canOperate || busy || busyTaskId !== null}
                    onClick={() => void toggle(task, !task.enabled)}
                  >
                    {task.enabled ? <PauseIcon /> : <PlayIcon />}
                    {task.enabled ? gt("Pause") : gt("Resume")}
                  </Button>
                  {task.schedule.type !== "webhook" ? (
                    <Button
                      size="xs"
                      variant="ghost-muted"
                      disabled={!canOperate || busy || busyTaskId !== null}
                      onClick={() => void runNow(task)}
                    >
                      <T>Run now</T>
                    </Button>
                  ) : null}
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    disabled={!canOperate || busy || busyTaskId !== null}
                    aria-label={gt("Edit {title}", { title: task.title })}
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
                    disabled={!canOperate || busy || busyTaskId !== null}
                    aria-label={gt("Delete {title}", { title: task.title })}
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
  busy,
  onClose,
  onError,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onError: (message: string | null) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const canOperate = useAtomValue(
    serverEnvironment.upsertScheduledTask.permissionAtom(environmentId),
  );
  const upsertTask = useAtomCommand(serverEnvironment.upsertScheduledTask, {
    label: "bot automation create",
    reportFailure: false,
  });
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState("");
  const [mode, setMode] = useState<ScheduleMode>("interval");
  const [minutes, setMinutes] = useState("60");
  const [timeOfDay, setTimeOfDay] = useState("09:00");
  const [localError, setLocalError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (
      saving ||
      !canOperate ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    const trimmedTitle = title.trim();
    const trimmedPrompt = prompt.trim();
    if (trimmedTitle.length === 0 || trimmedPrompt.length === 0) {
      setLocalError(gt("Add a title and prompt."));
      return;
    }
    let schedule: ScheduledTaskUpsertInput["schedule"];
    if (mode === "interval") {
      const parsedMinutes = Number(minutes);
      if (!Number.isInteger(parsedMinutes) || parsedMinutes < 1) {
        setLocalError(gt("Enter at least one minute."));
        return;
      }
      schedule = { type: "interval", everyMs: parsedMinutes * 60_000 };
    } else {
      if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(timeOfDay)) {
        setLocalError(gt("Enter a time as HH:MM."));
        return;
      }
      schedule = { type: "fixed_time", timeOfDay };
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
        workspaceStrategy: bot.workspaceStrategy,
        modelSelection: bot.modelSelection,
        runtimeMode: bot.runtimeMode,
        interactionMode: bot.interactionMode,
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
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            <T>New automation</T>
          </DialogTitle>
          <DialogDescription>
            {gt("Scheduled runs use this bot's home project, model, and files.")}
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
                value={title}
                placeholder={gt("e.g. Morning issue triage")}
                onChange={(event) => setTitle(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bot-automation-prompt">
                <T>Prompt</T>
              </Label>
              <Textarea
                id="bot-automation-prompt"
                rows={4}
                value={prompt}
                placeholder={gt("What should the bot do each time?")}
                onChange={(event) => setPrompt(event.target.value)}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="bot-automation-schedule">
                  <T>Schedule</T>
                </Label>
                <Select value={mode} onValueChange={(value) => setMode(value as ScheduleMode)}>
                  <SelectTrigger size="sm" id="bot-automation-schedule">
                    <SelectValue>{messages(SCHEDULE_MODE_LABELS[mode])}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {(["interval", "fixed_time"] as const).map((option) => (
                      <SelectItem key={option} value={option}>
                        {messages(SCHEDULE_MODE_LABELS[option])}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
              {mode === "interval" ? (
                <div className="space-y-1.5">
                  <Label htmlFor="bot-automation-minutes">
                    <T>Every (minutes)</T>
                  </Label>
                  <Input
                    id="bot-automation-minutes"
                    type="number"
                    min={1}
                    value={minutes}
                    onChange={(event) => setMinutes(event.target.value)}
                  />
                </div>
              ) : (
                <div className="space-y-1.5">
                  <Label htmlFor="bot-automation-time">
                    <T>Time</T>
                  </Label>
                  <Input
                    id="bot-automation-time"
                    type="time"
                    value={timeOfDay}
                    onChange={(event) => setTimeOfDay(event.target.value)}
                  />
                </div>
              )}
            </div>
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
            {saving ? gt("Saving…") : gt("Create automation")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
