import { SCHEDULED_TASK_CLIENT_CAPABILITIES } from "@t3tools/client-runtime/scheduled-task-capabilities";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import {
  SCHEDULED_TASK_MAX_MISSED_RUN_GRACE_MINUTES,
  SCHEDULED_TASK_MIN_MISSED_RUN_GRACE_MINUTES,
  SCHEDULED_TASK_PRECHECK_COMMAND_MAX_CHARS,
  SCHEDULED_TASK_PRECHECK_DEFAULT_MAX_OUTPUT_BYTES,
  SCHEDULED_TASK_PRECHECK_DEFAULT_TIMEOUT_MS,
  SCHEDULED_TASK_PRECHECK_MAX_OUTPUT_BYTES,
  SCHEDULED_TASK_PRECHECK_MAX_TIMEOUT_MS,
  SCHEDULED_TASK_PRECHECK_MIN_OUTPUT_BYTES,
  SCHEDULED_TASK_PRECHECK_MIN_TIMEOUT_MS,
  AuthOrchestrationOperateScope,
  type Bot,
  type BotGroup,
  type BotGroupMember,
  type BotGroupRoom,
  type BotGroupRoomId,
  type BotId,
  type EnvironmentId,
  type ScheduledTask,
} from "@t3tools/contracts";
import { T, useGT, useLocale, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { Notice } from "../../components/ui/Notice";
import { useEnvironmentQuery } from "../../state/query";
import { readEnvironmentScope } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { GROUP_TASK_STATUS_LABELS } from "./botGroupLabels";
import {
  BOT_GROUP_AUTOMATION_SCHEDULE_MODES,
  botGroupAutomationDraftIssues,
  botGroupAutomationDraftToUpsertInput,
  botGroupAutomationToDraft,
  emptyBotGroupAutomationDraft,
  type BotGroupAutomationDraftIssue,
  type BotGroupAutomationDraftState,
  type BotGroupAutomationScheduleMode,
} from "./botGroups.logic";
import { SettingsChoiceChip } from "./components/SettingsChoiceChip";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import {
  precheckConfigSummary,
  precheckResultLabel,
  scheduledTaskScheduleLabel,
  scheduledTaskWeekdayLabels,
} from "./scheduledTaskPresentation";

export function BotGroupAutomationsSection({
  environmentId,
  group,
  members,
  bots,
  rooms,
  selectedRoomId,
  offersOnce,
  offersPrecheck,
  offersMissedRunGrace = false,
  offersSkipPrecheck = false,
  onEditWebhookTask,
}: {
  readonly environmentId: EnvironmentId;
  readonly group: BotGroup;
  readonly members: ReadonlyArray<BotGroupMember>;
  readonly bots: ReadonlyArray<Bot>;
  readonly rooms: ReadonlyArray<BotGroupRoom>;
  readonly selectedRoomId: BotGroupRoomId | null;
  readonly offersOnce: boolean;
  readonly offersPrecheck: boolean;
  readonly offersMissedRunGrace?: boolean;
  readonly offersSkipPrecheck?: boolean;
  readonly onEditWebhookTask: (task: ScheduledTask) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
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
  const [formTask, setFormTask] = useState<
    { readonly kind: "create" } | { readonly kind: "edit"; readonly task: ScheduledTask } | null
  >(null);
  const roomName = (roomId: BotGroupRoomId | undefined): string =>
    roomId === undefined
      ? gt("Whole group")
      : (rooms.find((room) => room.id === roomId)?.name ?? roomId);
  const memberNames = new Map<BotId, string>(bots.map((bot) => [bot.id, bot.name]));
  for (const member of members) memberNames.set(member.botId, member.name);
  const memberName = (botId: BotId | null | undefined): string =>
    botId == null ? "" : `@${memberNames.get(botId) ?? botId}`;
  const tasks = (tasksQuery.data?.tasks ?? []).filter((task) => task.groupId === group.id);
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
      setActionError(describeFailure(squashAtomCommandFailure(result), m));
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
        capabilities: SCHEDULED_TASK_CLIENT_CAPABILITIES,
        ...(skipPrecheck ? { skipPrecheck: true } : {}),
      },
    });
    setBusyTaskId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      setActionError(describeFailure(squashAtomCommandFailure(result), m));
    }
  };

  const confirmDelete = (task: ScheduledTask) => {
    if (!guard(canDelete)) return;
    Dialog.confirm({
      title: gt('Delete "{title}"?', { title: task.title }),
      message: gt("This cannot be undone."),
      confirmText: gt("Delete"),
      destructive: true,
      onConfirm: () => void remove(task),
    });
  };

  const remove = async (task: ScheduledTask) => {
    if (!guard(canDelete)) return;
    setBusyTaskId(task.id);
    setActionError(null);
    const result = await deleteTask({ environmentId, input: { id: task.id } });
    setBusyTaskId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      setActionError(describeFailure(squashAtomCommandFailure(result), m));
    }
  };

  return (
    <>
      {!canEdit ? (
        <Notice message={gt("You don't have permission to manage group automations.")} />
      ) : null}
      <SettingsSection
        title={gt("Automations")}
        footer={
          tasksQuery.data !== null && tasks.length === 0
            ? gt("No scheduled tasks belong to this group yet.")
            : undefined
        }
      >
        <View className="px-4 py-3">
          <Button
            size="compact"
            label={gt("New automation")}
            icon="plus"
            disabled={!canEdit || members.length === 0}
            onPress={() => setFormTask({ kind: "create" })}
          />
        </View>
        {members.length === 0 ? (
          <Text className="border-t border-border-subtle px-4 py-3 text-sm text-foreground-muted">
            <T>Add a member bot before creating group automations.</T>
          </Text>
        ) : null}
        {tasksQuery.error ? (
          <Text className="border-t border-border-subtle p-4 text-sm text-danger-foreground">
            {tasksQuery.error}
          </Text>
        ) : tasksQuery.data === null ? (
          <Text className="border-t border-border-subtle p-4 text-sm text-foreground-muted">
            <T>Loading automations…</T>
          </Text>
        ) : tasks.length === 0 ? (
          <Text className="border-t border-border-subtle px-4 py-3 text-sm text-foreground-muted">
            <T>No scheduled tasks belong to this group yet.</T>
          </Text>
        ) : (
          tasks.map((task) => {
            const busy = busyTaskId === task.id || busyTaskId !== null;
            const schedule = scheduledTaskScheduleLabel(task, tasksQuery.data?.timeZone, m, locale);
            const details = [
              task.precheck ? precheckConfigSummary(task.precheck, m) : null,
              task.lastPrecheck ? precheckResultLabel(task.lastPrecheck, m) : null,
              task.lastPrecheck?.error ?? null,
              task.missedRunGraceMinutes !== undefined
                ? gt("Grace: {minutes}m", { minutes: task.missedRunGraceMinutes })
                : null,
              task.blockedByPolicy ?? null,
            ].filter((part): part is string => part !== null && part.length > 0);
            const skippedReason = task.lastRunStatus === "skipped" ? task.lastRunError : null;
            const failure = task.lastRunStatus === "failed" ? task.lastRunError : null;
            return (
              <View key={task.id} className="gap-2 border-t border-border-subtle px-4 py-3">
                <Text className="text-base font-t3-medium text-foreground">{task.title}</Text>
                <Text className="text-sm text-foreground-muted">
                  {`${task.enabled ? gt("Active") : gt("Paused")} · ${m(GROUP_TASK_STATUS_LABELS[task.lastRunStatus])}`}
                </Text>
                <Text className="text-sm text-foreground-muted">
                  {`${schedule} · ${roomName(task.roomId)}${task.botId ? ` · ${memberName(task.botId)}` : ""}`}
                </Text>
                {details.length > 0 ? (
                  <Text className="text-sm text-foreground-muted">{details.join(" · ")}</Text>
                ) : null}
                {skippedReason ? (
                  <Text className="text-sm text-foreground-muted">{skippedReason}</Text>
                ) : null}
                {failure ? <Text className="text-sm text-danger-foreground">{failure}</Text> : null}
                <View className="flex-row flex-wrap gap-2">
                  <Button
                    size="compact"
                    label={task.enabled ? gt("Pause") : gt("Resume")}
                    accessibilityLabel={
                      task.enabled
                        ? gt("Pause {name}", { name: task.title })
                        : gt("Resume {name}", { name: task.title })
                    }
                    disabled={!canToggle || busy}
                    onPress={() => void toggle(task, !task.enabled)}
                  />
                  {task.schedule.type !== "webhook" ? (
                    <Button
                      size="compact"
                      label={gt("Run now")}
                      accessibilityLabel={gt("Run {name} now", { name: task.title })}
                      disabled={!canRun || busy}
                      onPress={() => void runNow(task)}
                    />
                  ) : null}
                  {offersSkipPrecheck &&
                  task.precheck !== undefined &&
                  task.schedule.type !== "webhook" ? (
                    <Button
                      size="compact"
                      label={gt("Run (skip precheck)")}
                      accessibilityLabel={gt("Run {name} skipping precheck", { name: task.title })}
                      disabled={!canRun || busy}
                      onPress={() => void runNow(task, true)}
                    />
                  ) : null}
                  <Button
                    size="compact"
                    label={gt("Edit")}
                    accessibilityLabel={gt("Edit {name}", { name: task.title })}
                    disabled={!canEdit || busy}
                    onPress={() =>
                      task.schedule.type === "webhook"
                        ? onEditWebhookTask(task)
                        : setFormTask({ kind: "edit", task })
                    }
                  />
                  <Button
                    size="compact"
                    tone="danger"
                    label={gt("Delete")}
                    accessibilityLabel={gt("Delete {name}", { name: task.title })}
                    disabled={!canDelete || busy}
                    onPress={() => confirmDelete(task)}
                  />
                </View>
              </View>
            );
          })
        )}
      </SettingsSection>
      {formTask?.kind === "create" ? (
        <BotGroupAutomationForm
          environmentId={environmentId}
          group={group}
          members={members}
          rooms={rooms}
          selectedRoomId={selectedRoomId}
          task={null}
          timeZone={tasksQuery.data?.timeZone}
          offersOnce={offersOnce}
          offersPrecheck={offersPrecheck}
          offersMissedRunGrace={offersMissedRunGrace}
          onClose={() => setFormTask(null)}
        />
      ) : null}
      {formTask?.kind === "edit" ? (
        <BotGroupAutomationForm
          key={formTask.task.id}
          environmentId={environmentId}
          group={group}
          members={members}
          rooms={rooms}
          selectedRoomId={selectedRoomId}
          task={formTask.task}
          timeZone={tasksQuery.data?.timeZone}
          offersOnce={offersOnce}
          offersPrecheck={offersPrecheck}
          offersMissedRunGrace={offersMissedRunGrace}
          onClose={() => setFormTask(null)}
        />
      ) : null}
      {actionError ? <Notice tone="danger" message={actionError} /> : null}
    </>
  );
}

function describeFailure(cause: unknown, resolve: ReturnType<typeof useMessages>): string {
  return cause instanceof Error
    ? (errorDisplayMessage(cause, resolve) ?? cause.message)
    : String(cause);
}

function automationIssueText(
  issue: BotGroupAutomationDraftIssue,
  gt: ReturnType<typeof useGT>,
): string {
  switch (issue) {
    case "missed_run_grace_invalid":
      return gt("Enter whole minutes from {min} to {max}, or leave blank.", {
        min: SCHEDULED_TASK_MIN_MISSED_RUN_GRACE_MINUTES,
        max: SCHEDULED_TASK_MAX_MISSED_RUN_GRACE_MINUTES,
      });
    case "title_required":
    case "prompt_required":
      return gt("Add a title and prompt.");
    case "member_required":
      return gt("Pick a member bot.");
    case "room_unknown":
      return gt("Pick a valid room.");
    case "run_time_required":
      return gt("Pick a date and time.");
    case "interval_invalid":
      return gt("Intervals must be at least 1 minute. Update this interval before saving.");
    case "schedule_invalid":
    case "time_of_day_invalid":
    case "weekdays_required":
      return gt("Pick a valid schedule.");
    case "cron_invalid":
      return gt("Enter a 5-field cron expression, such as 0 9 * * 1-5.");
    case "rrule_invalid":
      return gt("Enter an RRULE such as FREQ=WEEKLY;BYDAY=MO,WE;BYHOUR=9. WEEKLY needs BYDAY.");
    case "time_zone_invalid":
      return gt("Enter an IANA time zone, such as America/New_York, or leave it blank.");
    case "precheck_command_required":
      return gt("Enter a command to run before each run, or turn precheck off.");
    case "precheck_command_too_long":
      return gt("Use at most {max} characters.", {
        max: SCHEDULED_TASK_PRECHECK_COMMAND_MAX_CHARS,
      });
    case "precheck_timeout_invalid":
      return gt("Enter whole milliseconds from {min} to {max}, or leave blank.", {
        min: SCHEDULED_TASK_PRECHECK_MIN_TIMEOUT_MS,
        max: SCHEDULED_TASK_PRECHECK_MAX_TIMEOUT_MS,
      });
    case "precheck_max_output_invalid":
      return gt("Enter whole bytes from {min} to {max}, or leave blank.", {
        min: SCHEDULED_TASK_PRECHECK_MIN_OUTPUT_BYTES,
        max: SCHEDULED_TASK_PRECHECK_MAX_OUTPUT_BYTES,
      });
  }
}

function precheckIssueText(
  issue: "command_required" | "command_too_long" | "timeout_invalid" | "max_output_invalid",
  gt: ReturnType<typeof useGT>,
): string {
  switch (issue) {
    case "command_required":
      return gt("Enter a command to run before each run, or turn precheck off.");
    case "command_too_long":
      return gt("Use at most {max} characters.", {
        max: SCHEDULED_TASK_PRECHECK_COMMAND_MAX_CHARS,
      });
    case "timeout_invalid":
      return gt("Enter whole milliseconds from {min} to {max}, or leave blank.", {
        min: SCHEDULED_TASK_PRECHECK_MIN_TIMEOUT_MS,
        max: SCHEDULED_TASK_PRECHECK_MAX_TIMEOUT_MS,
      });
    case "max_output_invalid":
      return gt("Enter whole bytes from {min} to {max}, or leave blank.", {
        min: SCHEDULED_TASK_PRECHECK_MIN_OUTPUT_BYTES,
        max: SCHEDULED_TASK_PRECHECK_MAX_OUTPUT_BYTES,
      });
  }
}

function BotGroupAutomationForm({
  environmentId,
  group,
  members,
  rooms,
  selectedRoomId,
  task,
  timeZone,
  offersOnce,
  offersPrecheck,
  offersMissedRunGrace,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly group: BotGroup;
  readonly members: ReadonlyArray<BotGroupMember>;
  readonly rooms: ReadonlyArray<BotGroupRoom>;
  readonly selectedRoomId: BotGroupRoomId | null;
  readonly task: ScheduledTask | null;
  readonly timeZone: string | undefined;
  readonly offersOnce: boolean;
  readonly offersPrecheck: boolean;
  readonly offersMissedRunGrace: boolean;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const canEdit = useAtomValue(serverEnvironment.upsertScheduledTask.permissionAtom(environmentId));
  const upsertTask = useAtomCommand(serverEnvironment.upsertScheduledTask, {
    label: "bot group automation upsert",
    reportFailure: false,
  });
  const [draft, setDraftState] = useState<BotGroupAutomationDraftState>(() =>
    task
      ? botGroupAutomationToDraft(task)
      : emptyBotGroupAutomationDraft(members[0]?.botId ?? "", selectedRoomId ?? ""),
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const weekdays = scheduledTaskWeekdayLabels(locale);
  const schedule = draft.schedule;
  const update = (
    updateDraft: (current: BotGroupAutomationDraftState) => BotGroupAutomationDraftState,
  ) => {
    setError(null);
    setDraftState(updateDraft);
  };
  const updateSchedule = (
    updateScheduleDraft: (
      current: BotGroupAutomationDraftState["schedule"],
    ) => BotGroupAutomationDraftState["schedule"],
  ) => {
    update((current) => ({ ...current, schedule: updateScheduleDraft(current.schedule) }));
  };
  const scheduleModes: ReadonlyArray<{
    readonly value: BotGroupAutomationScheduleMode;
    readonly label: string;
  }> = [
    { value: "fixed_time", label: gt("At a time") },
    ...(offersOnce || schedule.mode === "once"
      ? [{ value: "once" as const, label: gt("Once", { $context: "one-time schedule option" }) }]
      : []),
    { value: "interval", label: gt("Interval") },
    { value: "cron", label: gt("Cron") },
    { value: "rrule", label: gt("RRULE") },
  ];
  const selectedMode = BOT_GROUP_AUTOMATION_SCHEDULE_MODES.includes(
    schedule.mode as BotGroupAutomationScheduleMode,
  )
    ? (schedule.mode as BotGroupAutomationScheduleMode)
    : "interval";
  const submit = async () => {
    if (saving || !canEdit || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
      return;
    }
    if (draft.schedule.precheckEnabled && !offersPrecheck) {
      setError(
        gt("This environment runs an older {product}. Update it to run precheck commands.", {
          product: "T3 Code",
        }),
      );
      return;
    }
    const issues = botGroupAutomationDraftIssues(draft, members, rooms);
    if (issues.length > 0) {
      setError(automationIssueText(issues[0]!, gt));
      return;
    }
    const input = botGroupAutomationDraftToUpsertInput(draft, group.id);
    if (input === null) {
      setError(gt("Pick a valid schedule."));
      return;
    }
    setError(null);
    setSaving(true);
    const result = await upsertTask({ environmentId, input });
    setSaving(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(describeFailure(squashAtomCommandFailure(result), m));
      }
      return;
    }
    onClose();
  };

  return (
    <SettingsSection
      title={task === null ? gt("New group automation") : gt("Edit group automation")}
      footer={gt("Group runs use the member bot's home project, model, and workspace.")}
    >
      <View className="gap-2 px-4 py-3">
        <Text className="text-sm text-foreground-muted">
          <T>Title</T>
        </Text>
        <AppTextInput
          accessibilityLabel={gt("Automation title")}
          value={draft.title}
          editable={!saving}
          placeholder={gt("e.g. Daily room stand-up")}
          onChangeText={(title) => update((current) => ({ ...current, title }))}
        />
        <Text className="mt-2 text-sm text-foreground-muted">
          <T>Prompt</T>
        </Text>
        <AppTextInput
          accessibilityLabel={gt("Automation prompt")}
          value={draft.prompt}
          editable={!saving}
          multiline
          textAlignVertical="top"
          className="min-h-24"
          placeholder={gt("What should the bot do each time?")}
          onChangeText={(prompt) => update((current) => ({ ...current, prompt }))}
        />
        <Text className="mt-2 text-sm text-foreground-muted">
          <T>Member bot</T>
        </Text>
        <View className="flex-row flex-wrap gap-2">
          {members.map((member) => (
            <SettingsChoiceChip
              key={member.botId}
              label={member.name}
              selected={draft.memberBotId === member.botId}
              disabled={saving}
              onPress={() => update((current) => ({ ...current, memberBotId: member.botId }))}
            />
          ))}
        </View>
        <Text className="mt-2 text-sm text-foreground-muted">
          <T>Room</T>
        </Text>
        <View className="flex-row flex-wrap gap-2">
          <SettingsChoiceChip
            label={gt("Whole group")}
            selected={draft.roomId.length === 0}
            disabled={saving}
            onPress={() => update((current) => ({ ...current, roomId: "" }))}
          />
          {rooms.map((room) => (
            <SettingsChoiceChip
              key={room.id}
              label={room.name}
              selected={draft.roomId === room.id}
              disabled={saving}
              onPress={() => update((current) => ({ ...current, roomId: room.id }))}
            />
          ))}
        </View>
      </View>
      <SettingsSwitchRow
        label={gt("Enabled")}
        value={draft.enabled}
        disabled={saving}
        onValueChange={(enabled) => update((current) => ({ ...current, enabled }))}
      />
      <View className="gap-2 border-t border-border-subtle px-4 py-3">
        <Text className="text-sm text-foreground-muted">
          <T>Schedule type</T>
        </Text>
        <View className="flex-row flex-wrap gap-2">
          {scheduleModes.map((option) => (
            <SettingsChoiceChip
              key={option.value}
              label={option.label}
              selected={selectedMode === option.value}
              disabled={saving}
              onPress={() =>
                updateSchedule((current) => ({
                  ...current,
                  mode: option.value,
                  runAt:
                    option.value === "once" && !current.runAt
                      ? new Date(Math.ceil(Date.now() / 3_600_000) * 3_600_000).toISOString()
                      : current.runAt,
                }))
              }
            />
          ))}
        </View>
      </View>
      {schedule.mode === "fixed_time" ? (
        <>
          <View className="gap-2 border-t border-border-subtle px-4 py-3">
            <Text className="text-sm text-foreground-muted">
              {gt("Time", { $context: "time of day" })}
            </Text>
            <AppTextInput
              accessibilityLabel={gt("Run time")}
              value={schedule.timeOfDay}
              editable={!saving}
              onChangeText={(timeOfDay) => updateSchedule((current) => ({ ...current, timeOfDay }))}
            />
          </View>
          <View className="gap-2 border-t border-border-subtle px-4 py-3">
            <Text className="text-sm text-foreground-muted">
              <T>Days to run</T>
            </Text>
            <View className="flex-row flex-wrap gap-2">
              {weekdays.map((day) => (
                <SettingsChoiceChip
                  key={day.index}
                  label={day.label}
                  selected={schedule.weekdays.includes(day.index)}
                  disabled={saving}
                  onPress={() =>
                    updateSchedule((current) => {
                      const selected = current.weekdays.includes(day.index);
                      return {
                        ...current,
                        weekdays: selected
                          ? current.weekdays.filter((index) => index !== day.index)
                          : [...current.weekdays, day.index],
                      };
                    })
                  }
                />
              ))}
            </View>
            <Text className="text-sm text-foreground-muted">
              <T>Time uses the environment's time zone, which may differ from your phone's.</T>
            </Text>
          </View>
        </>
      ) : schedule.mode === "once" ? (
        <View className="gap-2 border-t border-border-subtle px-4 py-3">
          <Text className="text-sm text-foreground-muted">
            <T>Run on</T>
          </Text>
          <AppTextInput
            accessibilityLabel={gt("Run on")}
            value={schedule.runAt}
            editable={!saving}
            onChangeText={(runAt) => updateSchedule((current) => ({ ...current, runAt }))}
          />
          <Text className="text-sm text-foreground-muted">
            <T>Enter a date and time, such as 2026-01-01T09:00:00Z.</T>
          </Text>
        </View>
      ) : schedule.mode === "interval" ? (
        <View className="gap-2 border-t border-border-subtle px-4 py-3">
          <Text className="text-sm text-foreground-muted">
            <T>Run every</T>
          </Text>
          <AppTextInput
            accessibilityLabel={gt("Interval minutes")}
            value={schedule.intervalMinutes}
            editable={!saving}
            keyboardType="decimal-pad"
            onChangeText={(intervalMinutes) =>
              updateSchedule((current) => ({ ...current, intervalMinutes }))
            }
          />
          <Text className="text-sm text-foreground-muted">
            <T>minutes</T>
          </Text>
        </View>
      ) : schedule.mode === "cron" || schedule.mode === "rrule" ? (
        <>
          {schedule.mode === "cron" ? (
            <View className="gap-2 border-t border-border-subtle px-4 py-3">
              <Text className="text-sm text-foreground-muted">
                <T>Cron expression</T>
              </Text>
              <AppTextInput
                accessibilityLabel={gt("Cron expression")}
                value={schedule.cronExpression}
                editable={!saving}
                placeholder={gt("0 9 * * 1-5")}
                onChangeText={(cronExpression) =>
                  updateSchedule((current) => ({ ...current, cronExpression }))
                }
              />
            </View>
          ) : (
            <View className="gap-2 border-t border-border-subtle px-4 py-3">
              <Text className="text-sm text-foreground-muted">
                <T>RRULE expression</T>
              </Text>
              <AppTextInput
                accessibilityLabel={gt("RRULE expression")}
                value={schedule.rruleExpression}
                editable={!saving}
                placeholder={gt("FREQ=WEEKLY;BYDAY=MO,WE;BYHOUR=9")}
                onChangeText={(rruleExpression) =>
                  updateSchedule((current) => ({ ...current, rruleExpression }))
                }
              />
            </View>
          )}
          <View className="gap-2 border-t border-border-subtle px-4 py-3">
            <Text className="text-sm text-foreground-muted">
              <T>Time zone</T>
            </Text>
            <AppTextInput
              accessibilityLabel={gt("Time zone")}
              value={schedule.timeZone}
              editable={!saving}
              placeholder={timeZone ?? gt("Server time zone")}
              onChangeText={(value) =>
                updateSchedule((current) => ({ ...current, timeZone: value }))
              }
            />
            <Text className="text-sm text-foreground-muted">
              <T>Leave blank to use the server's time zone.</T>
            </Text>
          </View>
        </>
      ) : null}
      {offersMissedRunGrace &&
      (schedule.mode === "fixed_time" ||
        schedule.mode === "cron" ||
        schedule.mode === "rrule" ||
        schedule.mode === "once") ? (
        <View className="gap-2 border-t border-border-subtle px-4 py-3">
          <Text className="text-sm text-foreground-muted">
            <T>Missed run grace (minutes, optional)</T>
          </Text>
          <AppTextInput
            accessibilityLabel={gt("Missed run grace minutes")}
            value={draft.missedRunGraceMinutes}
            editable={!saving}
            keyboardType="number-pad"
            placeholder={gt("Default")}
            onChangeText={(missedRunGraceMinutes) =>
              update((current) => ({ ...current, missedRunGraceMinutes }))
            }
          />
        </View>
      ) : null}
      {offersPrecheck ? (
        <>
          <SettingsSwitchRow
            label={gt("Run a precheck command")}
            subtitle={gt(
              "Runs in the project root before each run. A non-zero exit skips the run without starting the agent.",
            )}
            value={schedule.precheckEnabled}
            disabled={saving}
            onValueChange={(precheckEnabled) =>
              updateSchedule((current) => ({ ...current, precheckEnabled }))
            }
          />
          {schedule.precheckEnabled ? (
            <>
              <View className="gap-2 border-t border-border-subtle px-4 py-3">
                <Text className="text-sm text-foreground-muted">
                  <T>Command</T>
                </Text>
                <AppTextInput
                  accessibilityLabel={gt("Precheck command")}
                  value={schedule.precheckCommand}
                  editable={!saving}
                  placeholder={gt("e.g. npm test")}
                  onChangeText={(precheckCommand) =>
                    updateSchedule((current) => ({ ...current, precheckCommand }))
                  }
                />
                <Text className="text-sm text-foreground-muted">
                  <T>Timeout</T>
                </Text>
                <AppTextInput
                  accessibilityLabel={gt("Precheck timeout")}
                  value={schedule.precheckTimeoutMs}
                  editable={!saving}
                  keyboardType="number-pad"
                  placeholder={String(SCHEDULED_TASK_PRECHECK_DEFAULT_TIMEOUT_MS)}
                  onChangeText={(precheckTimeoutMs) =>
                    updateSchedule((current) => ({ ...current, precheckTimeoutMs }))
                  }
                />
                <Text className="text-sm text-foreground-muted">
                  <T>Max output</T>
                </Text>
                <AppTextInput
                  accessibilityLabel={gt("Precheck max output")}
                  value={schedule.precheckMaxOutputBytes}
                  editable={!saving}
                  keyboardType="number-pad"
                  placeholder={String(SCHEDULED_TASK_PRECHECK_DEFAULT_MAX_OUTPUT_BYTES)}
                  onChangeText={(precheckMaxOutputBytes) =>
                    updateSchedule((current) => ({ ...current, precheckMaxOutputBytes }))
                  }
                />
              </View>
              {schedule.precheckCommand.trim().length === 0 && schedule.precheckEnabled ? (
                <Text className="px-4 pb-3 text-sm text-danger-foreground">
                  {precheckIssueText("command_required", gt)}
                </Text>
              ) : null}
            </>
          ) : null}
        </>
      ) : (
        <View className="border-t border-border-subtle px-4 py-3">
          <Text className="text-sm text-foreground-muted">
            <T>Precheck commands need a newer server. Update this environment to use them.</T>
          </Text>
        </View>
      )}
      {error ? (
        <Text className="px-4 pb-3 text-sm text-danger-foreground" role="alert">
          {error}
        </Text>
      ) : null}
      <View className="flex-row flex-wrap gap-2 border-t border-border-subtle px-4 py-3">
        <Button
          tone="primary"
          label={
            saving ? gt("Saving…") : task === null ? gt("Create automation") : gt("Save automation")
          }
          loading={saving}
          disabled={!canEdit}
          onPress={() => void submit()}
        />
        <Button label={gt("Cancel")} disabled={saving} onPress={onClose} />
      </View>
    </SettingsSection>
  );
}
