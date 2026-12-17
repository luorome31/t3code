import { botAutomationLastRun, formatBotHour } from "@t3tools/client-runtime/bots";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  type Bot,
  type BotLookAroundRunResult,
  type BotLookAroundView,
  type EnvironmentId,
} from "@t3tools/contracts";
import { T, useGT, useLocale, useMessages } from "gt-react";
import { PlayIcon } from "lucide-react";
import { useState } from "react";
import { useEnvironmentQuery } from "../../state/query";
import { readEnvironmentScope } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { ScheduledRelativeLabel } from "../settings/ScheduledTasksSettings";
import { weekdayShortLabel } from "../settings/scheduledTasksSettings.logic";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import {
  botAutomationReasonCode,
  botLookAroundDraftChanged,
  botLookAroundDraftFromConfig,
  botLookAroundDraftIssue,
  botLookAroundDraftToSetInput,
  type BotLookAroundDraft,
  type BotLookAroundDraftIssue,
} from "./botIntelligence.logic";
import { BotFormField } from "./BotFormField";
import { botActionErrorText } from "./botPanelHelpers";
import {
  BOT_AUTOMATION_REASON_LABELS,
  BOT_AUTOMATION_STATUS_LABELS,
  botAutomationStatusVariant,
  WEEKDAY_ORDER,
  WEEKDAY_SHORT,
} from "./botPanelLabels";

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const INTERVAL_HOURS = Array.from({ length: 12 }, (_, index) => index + 1);

function lookAroundIssueText(issue: BotLookAroundDraftIssue, gt: ReturnType<typeof useGT>): string {
  switch (issue) {
    case "no_weekdays":
      return gt("Pick at least one weekday.");
    case "end_before_start":
      return gt("End time must be at or after the start time.");
    case "invalid_hour":
      return gt("Pick a valid start and end hour.");
    case "invalid_interval":
      return gt("Pick an interval between 1 and 12 hours.");
    case "invalid_weekday":
      return gt("Pick valid weekdays.");
  }
}

function formatHourOption(hour: number): string {
  return formatBotHour(hour);
}

export function BotLookAroundPanel({
  environmentId,
  bot,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const lookAroundQuery = useEnvironmentQuery(
    serverEnvironment.botsLookAroundGet({ environmentId, input: { botId: bot.id } }),
    messages,
  );
  const canRun = useAtomValue(serverEnvironment.botsLookAroundRun.permissionAtom(environmentId));
  const runLookAround = useAtomCommand(serverEnvironment.botsLookAroundRun, {
    label: "bot look around run",
    reportFailure: false,
  });
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [configNotice, setConfigNotice] = useState<string | null>(null);
  const [runResult, setRunResult] = useState<BotLookAroundRunResult | null>(null);
  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  const view = lookAroundQuery.data;

  const runNow = async () => {
    if (running || !canRun || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
      return;
    }
    setRunning(true);
    setError(null);
    setRunResult(null);
    const result = await runLookAround({
      environmentId,
      input: { botId: bot.id, trigger: "manual" },
    });
    setRunning(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(botActionErrorText(squashAtomCommandFailure(result)));
      }
      return;
    }
    setRunResult(result.value);
    lookAroundQuery.refresh();
  };

  const lastRun = view ? botAutomationLastRun(view.status) : null;
  const lastReasonCode = lastRun ? botAutomationReasonCode(lastRun.reason ?? undefined) : null;
  const runReasonCode = runResult ? botAutomationReasonCode(runResult.reason ?? undefined) : null;

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <h3 className="text-sm font-medium">
            <T>Look around</T>
          </h3>
          <p className="text-xs text-muted-foreground">
            <T>Scan recent items, runs, and threads for suggestions. This runs read-only.</T>
          </p>
        </div>
        <Button
          size="xs"
          variant="outline"
          disabled={running || !canRun}
          onClick={() => void runNow()}
        >
          <PlayIcon />
          {running ? gt("Running…") : gt("Run now")}
        </Button>
      </div>
      {lookAroundQuery.error ? (
        <p className="text-sm text-destructive" role="status">
          {lookAroundQuery.error}
        </p>
      ) : !view ? (
        <p className="text-sm text-muted-foreground" role="status">
          <T>Loading look around…</T>
        </p>
      ) : (
        <>
          <BotLookAroundConfigForm
            key={`${view.botId}:${JSON.stringify(view.config)}`}
            environmentId={environmentId}
            botId={bot.id}
            view={view}
            onEdited={() => setConfigNotice(null)}
            onSaved={() => {
              setConfigNotice(gt("Look around settings saved."));
              lookAroundQuery.refresh();
            }}
          />
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {lastRun ? (
              <>
                <Badge variant={botAutomationStatusVariant(lastRun.status)} size="sm">
                  {messages(BOT_AUTOMATION_STATUS_LABELS[lastRun.status])}
                </Badge>
                {lastRun.at ? (
                  <span>
                    {gt("Last run {time}", { time: dateFormat.format(new Date(lastRun.at)) })}
                  </span>
                ) : null}
                {view.status.lastSuggestionCount !== undefined ? (
                  <span>
                    {gt("{count} suggestions", { count: view.status.lastSuggestionCount })}
                  </span>
                ) : null}
                {view.nextRunAt ? (
                  <span>
                    <T>Next</T> <ScheduledRelativeLabel value={view.nextRunAt} />
                  </span>
                ) : null}
              </>
            ) : null}
            {lastReasonCode ? (
              <span className="w-full">
                {messages(BOT_AUTOMATION_REASON_LABELS[lastReasonCode])}
              </span>
            ) : lastRun?.reason ? (
              <span className="w-full">{lastRun.reason}</span>
            ) : null}
          </div>
        </>
      )}
      {configNotice ? (
        <p className="text-sm text-muted-foreground" role="status">
          {configNotice}
        </p>
      ) : null}
      {runResult ? (
        <div className="space-y-1 rounded-md border border-border/60 px-3 py-2" role="status">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge variant={botAutomationStatusVariant(runResult.status)} size="sm">
              {messages(BOT_AUTOMATION_STATUS_LABELS[runResult.status])}
            </Badge>
            {runResult.status === "succeeded" ? (
              <span>
                {runResult.suggestionIds.length === 0
                  ? gt("No new suggestions.")
                  : runResult.suggestionIds.length === 1
                    ? gt("1 suggestion created.")
                    : gt("{count} suggestions created.", {
                        count: runResult.suggestionIds.length,
                      })}
              </span>
            ) : null}
          </div>
          {runReasonCode ? (
            <p className="text-xs text-muted-foreground">
              {messages(BOT_AUTOMATION_REASON_LABELS[runReasonCode])}
            </p>
          ) : runResult.reason ? (
            <p className="text-xs text-muted-foreground">{runResult.reason}</p>
          ) : null}
        </div>
      ) : null}
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}

function BotLookAroundConfigForm({
  environmentId,
  botId,
  view,
  onEdited,
  onSaved,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: Bot["id"];
  readonly view: BotLookAroundView;
  readonly onEdited: () => void;
  readonly onSaved: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const canSet = useAtomValue(serverEnvironment.botsLookAroundSet.permissionAtom(environmentId));
  const setLookAround = useAtomCommand(serverEnvironment.botsLookAroundSet, {
    label: "bot look around set",
    reportFailure: false,
  });
  const [draft, setDraftState] = useState<BotLookAroundDraft>(() =>
    botLookAroundDraftFromConfig(view.config),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const issue = botLookAroundDraftIssue(draft);
  const changed = botLookAroundDraftChanged(draft, view.config);
  const setDraft = (update: (current: BotLookAroundDraft) => BotLookAroundDraft) => {
    onEdited();
    setDraftState(update);
  };

  const save = async () => {
    if (saving || !canSet || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
      return;
    }
    const input = botLookAroundDraftToSetInput(botId, draft);
    if (input === null) return;
    setSaving(true);
    setError(null);
    const result = await setLookAround({ environmentId, input });
    setSaving(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(botActionErrorText(squashAtomCommandFailure(result)));
      }
      return;
    }
    onSaved();
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 rounded-md border border-border/60 px-3 py-2">
        <div className="min-w-0 space-y-0.5">
          <p className="text-sm font-medium">
            <T>Enabled</T>
          </p>
          <p className="text-xs text-muted-foreground">
            <T>Run automatically during active hours.</T>
          </p>
        </div>
        <Switch
          checked={draft.enabled}
          disabled={saving || !canSet}
          aria-label={gt("Enable look around")}
          onCheckedChange={(checked) =>
            setDraft((current) => ({ ...current, enabled: checked === true }))
          }
        />
      </div>
      <div className="space-y-1.5">
        <p className="text-xs font-medium text-muted-foreground">
          <T>Active days</T>
        </p>
        <ToggleGroup
          multiple
          variant="outline"
          size="sm"
          aria-label={gt("Look around weekdays")}
          value={draft.weekdays.map(String)}
          disabled={saving || !canSet}
          onValueChange={(values) => {
            if (values.length === 0) return;
            setDraft((current) => ({
              ...current,
              weekdays: values.map(Number),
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
      <div className="grid gap-3 sm:grid-cols-3">
        <BotFormField label={gt("From")} htmlFor="bot-look-around-start">
          <Select
            value={String(draft.startHour)}
            disabled={saving || !canSet}
            onValueChange={(value) =>
              setDraft((current) => ({ ...current, startHour: Number(value) }))
            }
          >
            <SelectTrigger size="sm" id="bot-look-around-start">
              <SelectValue>{formatHourOption(draft.startHour)}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {HOURS.map((hour) => (
                <SelectItem key={hour} value={String(hour)} label={formatHourOption(hour)}>
                  {formatHourOption(hour)}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </BotFormField>
        <BotFormField label={gt("To")} htmlFor="bot-look-around-end">
          <Select
            value={String(draft.endHour)}
            disabled={saving || !canSet}
            onValueChange={(value) =>
              setDraft((current) => ({ ...current, endHour: Number(value) }))
            }
          >
            <SelectTrigger size="sm" id="bot-look-around-end">
              <SelectValue>{formatHourOption(draft.endHour)}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {HOURS.map((hour) => (
                <SelectItem key={hour} value={String(hour)} label={formatHourOption(hour)}>
                  {formatHourOption(hour)}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </BotFormField>
        <BotFormField label={gt("Every")} htmlFor="bot-look-around-interval">
          <Select
            value={String(draft.intervalHours)}
            disabled={saving || !canSet}
            onValueChange={(value) =>
              setDraft((current) => ({ ...current, intervalHours: Number(value) }))
            }
          >
            <SelectTrigger size="sm" id="bot-look-around-interval">
              <SelectValue>{gt("{count} hours", { count: draft.intervalHours })}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {INTERVAL_HOURS.map((hours) => (
                <SelectItem
                  key={hours}
                  value={String(hours)}
                  label={gt("{count} hours", { count: hours })}
                >
                  {gt("{count} hours", { count: hours })}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </BotFormField>
      </div>
      {issue ? (
        <p className="text-xs text-destructive" role="status">
          {lookAroundIssueText(issue, gt)}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">
          {gt("Active {start}–{end}", {
            start: formatHourOption(draft.startHour),
            end: formatHourOption(draft.endHour),
          })}
        </span>
        <Button
          size="sm"
          disabled={saving || !canSet || issue !== null || !changed}
          onClick={() => void save()}
        >
          {saving ? gt("Saving…") : gt("Save")}
        </Button>
      </div>
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
