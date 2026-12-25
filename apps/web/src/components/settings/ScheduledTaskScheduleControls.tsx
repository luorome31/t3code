import {
  SCHEDULED_TASK_PRECHECK_DEFAULT_MAX_OUTPUT_BYTES,
  SCHEDULED_TASK_PRECHECK_DEFAULT_TIMEOUT_MS,
  SCHEDULED_TASK_PRECHECK_MAX_OUTPUT_BYTES,
  SCHEDULED_TASK_PRECHECK_MAX_TIMEOUT_MS,
  SCHEDULED_TASK_PRECHECK_MIN_OUTPUT_BYTES,
  SCHEDULED_TASK_PRECHECK_MIN_TIMEOUT_MS,
  isValidIanaTimeZone,
  parseCronExpression,
  parseRruleExpression,
  type ScheduledTaskPrecheckResult,
} from "@t3tools/contracts";
import { scheduleTimeZoneLabel } from "@t3tools/client-runtime/scheduled-task-time-zone";
import { T, useGT, useLocale, useMessages } from "gt-react";
import type { Dispatch, ReactNode, SetStateAction } from "react";

import { WEEKDAY_ORDER, WEEKDAY_SHORT } from "../bots/botPanelLabels";
import { useClientSettings } from "../../hooks/useSettings";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import {
  isScheduleMode,
  precheckResultLabel,
  scheduleLabel,
  weekdayShortLabel,
  type DraftState,
  type ScheduleMode,
} from "./scheduledTasksSettings.logic";

function Field({
  label,
  hint,
  htmlFor,
  children,
}: {
  readonly label: string;
  readonly hint?: string;
  readonly htmlFor?: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label className="flex items-baseline justify-between" htmlFor={htmlFor}>
        <span>{label}</span>
        {hint ? (
          <span className="font-normal text-2xs text-muted-foreground/80">{hint}</span>
        ) : null}
      </Label>
      {children}
    </div>
  );
}

export function ScheduleModeToggleGroup({
  mode,
  onChange,
  offersOnce,
  includeWebhook,
  webhookDisabled = false,
}: {
  readonly mode: ScheduleMode;
  readonly onChange: (mode: ScheduleMode) => void;
  readonly offersOnce: boolean;
  readonly includeWebhook: boolean;
  readonly webhookDisabled?: boolean;
}) {
  const gt = useGT();
  return (
    <ToggleGroup
      aria-label={gt`Schedule type`}
      value={[mode]}
      onValueChange={(values) => {
        const next = values[0];
        if (isScheduleMode(next)) onChange(next);
      }}
    >
      <Toggle value="fixed">
        <T>At a time</T>
      </Toggle>
      {offersOnce || mode === "once" ? (
        <Toggle value="once">
          <T>Once</T>
        </Toggle>
      ) : null}
      <Toggle value="interval">
        <T>Every interval</T>
      </Toggle>
      <Toggle value="cron">
        <T>Cron</T>
      </Toggle>
      <Toggle value="rrule">
        <T>RRULE</T>
      </Toggle>
      {includeWebhook ? (
        <Toggle value="webhook" disabled={webhookDisabled && mode !== "webhook"}>
          <T>On webhook</T>
        </Toggle>
      ) : null}
    </ToggleGroup>
  );
}

export function ScheduleDefinitionFields({
  draft,
  onChange,
  timeZone,
}: {
  readonly draft: DraftState;
  readonly onChange: Dispatch<SetStateAction<DraftState>>;
  readonly timeZone: string | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);

  if (draft.scheduleMode === "webhook") return null;

  if (draft.scheduleMode === "cron" || draft.scheduleMode === "rrule") {
    const isCron = draft.scheduleMode === "cron";
    const expression = (isCron ? draft.cronExpression : draft.rruleExpression).trim();
    const field = isCron ? "cronExpression" : "rruleExpression";
    const inputId = isCron ? "scheduled-task-cron" : "scheduled-task-rrule";
    const parsed =
      expression.length === 0
        ? null
        : isCron
          ? parseCronExpression(expression)
          : parseRruleExpression(expression);
    const expressionInvalid = expression.length > 0 && parsed === null;
    const scheduleTimeZone = draft.scheduleTimeZone.trim();
    const timeZoneInvalid = scheduleTimeZone.length > 0 && !isValidIanaTimeZone(scheduleTimeZone);
    const summary =
      parsed === null
        ? null
        : scheduleLabel(
            isCron
              ? {
                  type: "cron",
                  expression,
                  ...(scheduleTimeZone.length > 0 ? { timeZone: scheduleTimeZone } : {}),
                }
              : {
                  type: "rrule",
                  expression,
                  ...(scheduleTimeZone.length > 0 ? { timeZone: scheduleTimeZone } : {}),
                },
            timestampFormat,
            timeZone,
            undefined,
            messages,
            locale,
          );
    return (
      <div className="space-y-3">
        <Field label={isCron ? gt`Cron expression` : gt`RRULE expression`} htmlFor={inputId}>
          <Input
            id={inputId}
            value={isCron ? draft.cronExpression : draft.rruleExpression}
            placeholder={isCron ? gt`0 9 * * 1-5` : gt`FREQ=WEEKLY;BYDAY=MO,WE;BYHOUR=9`}
            aria-invalid={expressionInvalid}
            onChange={(event) =>
              onChange((current) => ({ ...current, [field]: event.target.value }))
            }
          />
        </Field>
        {expressionInvalid ? (
          <p className="text-xs text-destructive" role="alert">
            {isCron ? (
              <T>Enter a 5-field cron expression, such as 0 9 * * 1-5.</T>
            ) : (
              <T>Enter an RRULE such as FREQ=WEEKLY;BYDAY=MO,WE;BYHOUR=9. WEEKLY needs BYDAY.</T>
            )}
          </p>
        ) : summary !== null ? (
          <p className="text-xs text-muted-foreground">{summary}</p>
        ) : (
          <p className="text-xs text-muted-foreground">
            {isCron ? (
              <T>
                Five fields: minute hour day-of-month month day-of-week. Supports lists, ranges,
                steps, and JAN–DEC or SUN–SAT names.
              </T>
            ) : (
              <T>
                FREQ=DAILY|WEEKLY|MONTHLY|YEARLY with INTERVAL, BYMONTH, BYMONTHDAY, BYDAY, BYHOUR,
                BYMINUTE, or WKST.
              </T>
            )}
          </p>
        )}
        <Field
          label={gt`Time zone`}
          hint={gt`IANA, optional`}
          htmlFor="scheduled-task-schedule-time-zone"
        >
          <Input
            id="scheduled-task-schedule-time-zone"
            value={draft.scheduleTimeZone}
            placeholder={timeZone ?? gt`Server time zone`}
            aria-invalid={timeZoneInvalid}
            onChange={(event) =>
              onChange((current) => ({ ...current, scheduleTimeZone: event.target.value }))
            }
          />
        </Field>
        {timeZoneInvalid ? (
          <p className="text-xs text-destructive" role="alert">
            <T>Enter an IANA time zone, such as America/New_York, or leave it blank.</T>
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">
            <T>Leave blank to use the server's time zone.</T>
          </p>
        )}
      </div>
    );
  }

  if (draft.scheduleMode === "once") {
    return (
      <div className="flex items-center gap-2">
        <Label htmlFor="scheduled-task-run-at">
          <T>Run on</T>
        </Label>
        <Input
          type="datetime-local"
          id="scheduled-task-run-at"
          nativeInput
          className="w-56"
          value={draft.runAt}
          onChange={(event) => onChange((current) => ({ ...current, runAt: event.target.value }))}
        />
      </div>
    );
  }

  if (draft.scheduleMode === "fixed") {
    const runAtZone = scheduleTimeZoneLabel(timeZone);
    return (
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <Label htmlFor="scheduled-task-time">
            <T>Run at</T>
          </Label>
          <Input
            type="time"
            id="scheduled-task-time"
            aria-describedby={runAtZone === undefined ? undefined : "scheduled-task-time-zone"}
            nativeInput
            className="w-32"
            value={draft.timeOfDay}
            onChange={(event) =>
              onChange((current) => ({ ...current, timeOfDay: event.target.value }))
            }
          />
          {runAtZone === undefined ? null : (
            <span id="scheduled-task-time-zone" className="text-xs text-muted-foreground">
              {runAtZone}
            </span>
          )}
          <span className="text-xs text-muted-foreground">
            <T context="between the run time and the weekday buttons, as in Run at 9:00 on Mon Wed">
              on
            </T>
          </span>
        </div>
        <ToggleGroup
          multiple
          variant="outline"
          size="sm"
          aria-label={gt`Days to run`}
          value={[...draft.weekdays].map(String)}
          onValueChange={(values) => {
            if (values.length === 0) return;
            onChange((current) => ({
              ...current,
              weekdays: new Set(values.map(Number)),
            }));
          }}
        >
          {WEEKDAY_ORDER.map((day) => (
            <Toggle key={day} value={String(day)} aria-label={weekdayShortLabel(day, locale)}>
              {messages(WEEKDAY_SHORT[day])}
            </Toggle>
          ))}
        </ToggleGroup>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <Label htmlFor="scheduled-task-interval">
        <T>Run every</T>
      </Label>
      <Input
        type="number"
        id="scheduled-task-interval"
        nativeInput
        min={1}
        step="any"
        className="w-24"
        value={draft.intervalMinutes}
        onChange={(event) =>
          onChange((current) => ({ ...current, intervalMinutes: event.target.value }))
        }
      />
      <span className="text-xs text-muted-foreground">
        <T>minutes</T>
      </span>
    </div>
  );
}

export function ScheduledTaskPrecheckFields({
  draft,
  onChange,
  supported = true,
  lastPrecheck,
}: {
  readonly draft: DraftState;
  readonly onChange: Dispatch<SetStateAction<DraftState>>;
  readonly supported?: boolean | undefined;
  readonly lastPrecheck?: ScheduledTaskPrecheckResult | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const timeoutText = draft.precheckTimeoutMs.trim();
  const timeoutInvalid =
    timeoutText.length > 0 &&
    (!/^\d+$/.test(timeoutText) ||
      Number(timeoutText) < SCHEDULED_TASK_PRECHECK_MIN_TIMEOUT_MS ||
      Number(timeoutText) > SCHEDULED_TASK_PRECHECK_MAX_TIMEOUT_MS);
  const outputText = draft.precheckMaxOutputBytes.trim();
  const outputInvalid =
    outputText.length > 0 &&
    (!/^\d+$/.test(outputText) ||
      Number(outputText) < SCHEDULED_TASK_PRECHECK_MIN_OUTPUT_BYTES ||
      Number(outputText) > SCHEDULED_TASK_PRECHECK_MAX_OUTPUT_BYTES);
  return (
    <div className="space-y-3 rounded-md border border-border/60 px-3 py-2">
      {supported ? (
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <Label htmlFor="scheduled-task-precheck-enabled">
              <T>Run a precheck command</T>
            </Label>
            <p className="text-sm text-muted-foreground">
              <T>
                Runs in the project root before each run. A non-zero exit skips the run without
                starting the agent.
              </T>
            </p>
          </div>
          <Switch
            id="scheduled-task-precheck-enabled"
            checked={draft.precheckEnabled}
            onCheckedChange={(precheckEnabled) =>
              onChange((current) => ({ ...current, precheckEnabled }))
            }
          />
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          <T>Precheck commands need a newer server. Update this environment to use them.</T>
        </p>
      )}
      {supported && draft.precheckEnabled ? (
        <div className="space-y-3">
          <Field label={gt`Command`} htmlFor="scheduled-task-precheck-command">
            <Input
              id="scheduled-task-precheck-command"
              value={draft.precheckCommand}
              placeholder={gt`e.g. npm test`}
              onChange={(event) =>
                onChange((current) => ({ ...current, precheckCommand: event.target.value }))
              }
            />
          </Field>
          <p className="text-xs text-muted-foreground">
            <T>
              Runs with the server account's permissions. Its stdout is passed to the prompt as
              untrusted data and truncated to the output limit.
            </T>
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label={gt`Timeout`}
              hint={gt`ms, optional`}
              htmlFor="scheduled-task-precheck-timeout"
            >
              <Input
                id="scheduled-task-precheck-timeout"
                type="number"
                nativeInput
                min={SCHEDULED_TASK_PRECHECK_MIN_TIMEOUT_MS}
                max={SCHEDULED_TASK_PRECHECK_MAX_TIMEOUT_MS}
                placeholder={String(SCHEDULED_TASK_PRECHECK_DEFAULT_TIMEOUT_MS)}
                aria-invalid={timeoutInvalid}
                value={draft.precheckTimeoutMs}
                onChange={(event) =>
                  onChange((current) => ({
                    ...current,
                    precheckTimeoutMs: event.target.value,
                  }))
                }
              />
            </Field>
            <Field
              label={gt`Max output`}
              hint={gt`bytes, optional`}
              htmlFor="scheduled-task-precheck-output"
            >
              <Input
                id="scheduled-task-precheck-output"
                type="number"
                nativeInput
                min={SCHEDULED_TASK_PRECHECK_MIN_OUTPUT_BYTES}
                max={SCHEDULED_TASK_PRECHECK_MAX_OUTPUT_BYTES}
                placeholder={String(SCHEDULED_TASK_PRECHECK_DEFAULT_MAX_OUTPUT_BYTES)}
                aria-invalid={outputInvalid}
                value={draft.precheckMaxOutputBytes}
                onChange={(event) =>
                  onChange((current) => ({
                    ...current,
                    precheckMaxOutputBytes: event.target.value,
                  }))
                }
              />
            </Field>
          </div>
          {timeoutInvalid ? (
            <p className="text-xs text-destructive" role="alert">
              {gt`Enter whole milliseconds from ${SCHEDULED_TASK_PRECHECK_MIN_TIMEOUT_MS} to ${SCHEDULED_TASK_PRECHECK_MAX_TIMEOUT_MS}.`}
            </p>
          ) : null}
          {outputInvalid ? (
            <p className="text-xs text-destructive" role="alert">
              {gt`Enter whole bytes from ${SCHEDULED_TASK_PRECHECK_MIN_OUTPUT_BYTES} to ${SCHEDULED_TASK_PRECHECK_MAX_OUTPUT_BYTES}.`}
            </p>
          ) : null}
        </div>
      ) : null}
      {lastPrecheck ? (
        <div className="space-y-1 border-t border-border/60 pt-2">
          <p className="text-xs font-medium text-muted-foreground">
            <T>Last precheck</T>
          </p>
          <p className="text-xs">
            {precheckResultLabel(lastPrecheck, messages)}
            {lastPrecheck.error ? ` · ${lastPrecheck.error}` : ""}
          </p>
          {lastPrecheck.output.length > 0 ? (
            <Textarea
              readOnly
              rows={3}
              aria-label={gt`Last precheck output`}
              value={lastPrecheck.output}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
