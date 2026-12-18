import { botAutomationLastRun, formatBotHour } from "@t3tools/client-runtime/bots";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  BOT_MEMORY_MAX_CHARS,
  type Bot,
  type BotUpkeepRunResult,
  type BotUpkeepUndoResult,
  type BotUpkeepView,
  type EnvironmentId,
} from "@t3tools/contracts";
import { T, useGT, useLocale, useMessages } from "gt-react";
import { PlayIcon, RotateCcwIcon } from "lucide-react";
import { useRef, useState } from "react";
import { requestConfirmDialog } from "../../confirmDialog";
import { randomUUID } from "../../lib/utils";
import { useEnvironmentQuery } from "../../state/query";
import { readEnvironmentScope } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { weekdayShortLabel } from "../settings/scheduledTasksSettings.logic";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import {
  botAutomationReasonCode,
  botMemoryProposalIssue,
  botUpkeepDraftChanged,
  botUpkeepDraftFromConfig,
  botUpkeepDraftIssue,
  botUpkeepDraftToSetInput,
  type BotUpkeepDraft,
} from "./botIntelligence.logic";
import { BotFormField } from "./BotFormField";
import { botActionErrorText, isBotRevisionConflictError } from "./botPanelHelpers";
import {
  BOT_AUTOMATION_REASON_LABELS,
  BOT_AUTOMATION_STATUS_LABELS,
  BOT_HOME_FILE_REVISION_SOURCE_LABELS,
  BOT_UPKEEP_FREQUENCY_LABELS,
  botAutomationStatusVariant,
  WEEKDAY_ORDER,
  WEEKDAY_SHORT,
} from "./botPanelLabels";

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);

const UPKEEP_FREQUENCIES = ["off", "daily", "weekly"] as const;

function proposalIssueText(
  issue: ReturnType<typeof botMemoryProposalIssue>,
  gt: ReturnType<typeof useGT>,
): string {
  switch (issue) {
    case "empty":
      return gt("The memory proposal cannot be empty.");
    case "too_long":
      return gt("The memory proposal exceeds {limit} characters.", {
        limit: BOT_MEMORY_MAX_CHARS.toLocaleString(),
      });
    case "has_nul":
      return gt("The memory proposal contains unsupported characters.");
    default:
      return "";
  }
}

export function BotMemoryUpkeepPanel({
  environmentId,
  bot,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const upkeepQuery = useEnvironmentQuery(
    serverEnvironment.botsUpkeepGet({ environmentId, input: { botId: bot.id } }),
    messages,
  );
  const memoryQuery = useEnvironmentQuery(
    serverEnvironment.botHomeFile({ environmentId, input: { botId: bot.id, kind: "memory" } }),
    messages,
  );
  const revisionsQuery = useEnvironmentQuery(
    serverEnvironment.botHomeFileRevisions({
      environmentId,
      input: { botId: bot.id, kind: "memory" },
    }),
    messages,
  );
  const canRun = useAtomValue(serverEnvironment.botsUpkeepRun.permissionAtom(environmentId));
  const canApply = useAtomValue(serverEnvironment.botsUpkeepApply.permissionAtom(environmentId));
  const canUndo = useAtomValue(serverEnvironment.botsUpkeepUndo.permissionAtom(environmentId));
  const runUpkeep = useAtomCommand(serverEnvironment.botsUpkeepRun, {
    label: "bot upkeep run",
    reportFailure: false,
  });
  const applyUpkeep = useAtomCommand(serverEnvironment.botsUpkeepApply, {
    label: "bot upkeep apply",
    reportFailure: false,
  });
  const undoUpkeep = useAtomCommand(serverEnvironment.botsUpkeepUndo, {
    label: "bot upkeep undo",
    reportFailure: false,
  });
  const [busy, setBusy] = useState<"run" | "apply" | "undo" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [configNotice, setConfigNotice] = useState<string | null>(null);
  const [proposal, setProposal] = useState("");
  const [runResult, setRunResult] = useState<BotUpkeepRunResult | null>(null);
  const [applyResult, setApplyResult] = useState<BotUpkeepRunResult | null>(null);
  const [undoResult, setUndoResult] = useState<BotUpkeepUndoResult | null>(null);
  const applyRequestId = useRef<string | null>(null);
  const prefilledProposal = useRef<string | null>(null);
  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  const view = upkeepQuery.data;
  const memory = memoryQuery.data;
  const revisions = revisionsQuery.data?.revisions;
  const latestRevision = revisions?.[0];
  const lastAppliedRevision = view?.status.lastAppliedRevision;
  const canUndoRevision =
    memory !== null &&
    latestRevision !== undefined &&
    latestRevision.source === "agent" &&
    latestRevision.revision > 1 &&
    (lastAppliedRevision === undefined || memory.revision === lastAppliedRevision);
  const proposalIssue = botMemoryProposalIssue(proposal);
  const proposalChanged = memory !== null && proposal !== memory.content;
  const proposalCount = Array.from(proposal).length;
  const lastRun = view ? botAutomationLastRun(view.status) : null;
  const lastReasonCode = lastRun ? botAutomationReasonCode(lastRun.reason ?? undefined) : null;
  const runReasonCode = runResult ? botAutomationReasonCode(runResult.reason ?? undefined) : null;
  const applyReasonCode = applyResult
    ? botAutomationReasonCode(applyResult.reason ?? undefined)
    : null;

  const refreshAll = () => {
    upkeepQuery.refresh();
    memoryQuery.refresh();
    revisionsQuery.refresh();
  };

  const describeFailure = (cause: unknown) => {
    if (isBotRevisionConflictError(cause)) {
      setConflict(true);
      return gt(
        "memory.md changed since you loaded it. Reload the latest memory before applying again.",
      );
    }
    return botActionErrorText(cause);
  };

  const runCheck = async () => {
    if (
      busy ||
      conflict ||
      !canRun ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    setBusy("run");
    if (!conflict) setError(null);
    setRunResult(null);
    setApplyResult(null);
    setUndoResult(null);
    const result = await runUpkeep({
      environmentId,
      input: { botId: bot.id, trigger: "manual" },
    });
    setBusy(null);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(botActionErrorText(squashAtomCommandFailure(result)));
      }
      return;
    }
    setRunResult(result.value);
    if (result.value.reason === "proposal_required") {
      setProposal((current) => {
        if (current.length === 0 || current === prefilledProposal.current) {
          const next = memory?.content ?? "";
          prefilledProposal.current = next;
          return next;
        }
        return current;
      });
      applyRequestId.current = null;
    }
    upkeepQuery.refresh();
  };

  const applyProposal = async () => {
    if (
      busy ||
      conflict ||
      !canApply ||
      memory === null ||
      proposalIssue !== null ||
      !proposalChanged ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    const message = `${gt("Apply this memory proposal?")}\n${gt(
      "memory.md will be rewritten and soul.md will not change.",
    )}`;
    const confirmed = (await requestConfirmDialog(message)) ?? window.confirm(message);
    if (!confirmed) return;
    const clientRequestId = applyRequestId.current ?? randomUUID();
    applyRequestId.current = clientRequestId;
    setBusy("apply");
    setError(null);
    setApplyResult(null);
    setUndoResult(null);
    setRunResult(null);
    const result = await applyUpkeep({
      environmentId,
      input: {
        botId: bot.id,
        content: proposal,
        expectedRevision: memory.revision,
        clientRequestId,
      },
    });
    setBusy(null);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(describeFailure(squashAtomCommandFailure(result)));
      }
      return;
    }
    setApplyResult(result.value);
    applyRequestId.current = null;
    if (result.value.applied) {
      prefilledProposal.current = null;
      setProposal("");
    }
    refreshAll();
  };

  const undo = async () => {
    if (busy || conflict || !canUndo || !canUndoRevision || memory === null) return;
    if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) return;
    const message = `${gt("Undo the last memory upkeep?")}\n${gt(
      "memory.md will be restored from the previous revision.",
    )}`;
    const confirmed = (await requestConfirmDialog(message)) ?? window.confirm(message);
    if (!confirmed) return;
    setBusy("undo");
    setError(null);
    setUndoResult(null);
    setApplyResult(null);
    const result = await undoUpkeep({
      environmentId,
      input: { botId: bot.id, expectedRevision: memory.revision },
    });
    setBusy(null);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(describeFailure(squashAtomCommandFailure(result)));
      }
      return;
    }
    setUndoResult(result.value);
    refreshAll();
  };

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <h3 className="text-sm font-medium">
            <T>Memory upkeep</T>
          </h3>
          <p className="text-xs text-muted-foreground">
            <T>Periodically tidy memory.md from recent conversations. soul.md is never changed.</T>
          </p>
        </div>
        <Button
          size="xs"
          variant="outline"
          disabled={busy !== null || !canRun || conflict}
          onClick={() => void runCheck()}
        >
          <PlayIcon />
          {busy === "run" ? gt("Checking…") : gt("Run check")}
        </Button>
      </div>
      {upkeepQuery.error ? (
        <p className="text-sm text-destructive" role="status">
          {upkeepQuery.error}
        </p>
      ) : !view ? (
        <p className="text-sm text-muted-foreground" role="status">
          <T>Loading memory upkeep…</T>
        </p>
      ) : (
        <>
          <BotUpkeepConfigForm
            key={`${view.botId}:${JSON.stringify(view.config)}`}
            environmentId={environmentId}
            botId={bot.id}
            view={view}
            onEdited={() => setConfigNotice(null)}
            onSaved={() => {
              setConfigNotice(gt("Memory upkeep settings saved."));
              upkeepQuery.refresh();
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
                    {gt("Last run {time}", {
                      time: dateFormat.format(new Date(lastRun.at)),
                    })}
                  </span>
                ) : null}
                {view.status.lastAppliedRevision !== undefined ? (
                  <span>
                    {gt("Last applied revision {revision}", {
                      revision: view.status.lastAppliedRevision,
                    })}
                  </span>
                ) : null}
                {view.nextRunAt ? (
                  <span>
                    {gt("Next run {time}", {
                      time: dateFormat.format(new Date(view.nextRunAt)),
                    })}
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
            <span>
              {runResult.reason === "proposal_required"
                ? gt("A memory proposal is needed.")
                : runResult.reason === "no_new_conversations"
                  ? gt("No new conversations to summarize.")
                  : runResult.applied
                    ? gt("Memory proposal applied.")
                    : gt("No changes were applied.")}
            </span>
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
      <div className="space-y-3 rounded-md border border-border/60 px-3 py-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-0.5">
            <h4 className="text-sm font-medium">
              <T>Memory proposal</T>
            </h4>
            <p className="text-xs text-muted-foreground">
              {memory
                ? gt("Current memory is revision {revision}.", { revision: memory.revision })
                : memoryQuery.error
                  ? null
                  : gt("Loading current memory…")}
            </p>
          </div>
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={!memory || busy !== null || conflict}
            onClick={() => {
              if (memory) {
                prefilledProposal.current = memory.content;
                setProposal(memory.content);
                applyRequestId.current = null;
              }
            }}
          >
            <T>Use current memory</T>
          </Button>
        </div>
        {memoryQuery.error ? (
          <div className="flex flex-wrap items-center gap-2" role="alert">
            <p className="text-sm text-destructive">{memoryQuery.error}</p>
            <Button
              size="xs"
              variant="outline"
              disabled={busy !== null}
              onClick={() => memoryQuery.refresh()}
            >
              <RotateCcwIcon />
              <T>Retry</T>
            </Button>
          </div>
        ) : null}
        <BotFormField
          label={gt("Proposed memory.md")}
          htmlFor="bot-upkeep-proposal"
          hint={`${proposalCount.toLocaleString()} / ${BOT_MEMORY_MAX_CHARS.toLocaleString()}`}
        >
          <Textarea
            id="bot-upkeep-proposal"
            rows={6}
            readOnly={!canApply}
            placeholder={gt("Paste or write the proposed memory.md content…")}
            value={proposal}
            onChange={(event) => {
              applyRequestId.current = null;
              setProposal(event.target.value);
            }}
          />
        </BotFormField>
        {proposalIssue ? (
          <p className="text-xs text-destructive" role="status">
            {proposalIssueText(proposalIssue, gt)}
          </p>
        ) : memory && !proposalChanged && proposal.length > 0 ? (
          <p className="text-xs text-muted-foreground" role="status">
            <T>The proposal matches the current memory.</T>
          </p>
        ) : proposal.length > 0 && proposalIssue === null ? (
          <div className="space-y-1">
            <p className="text-xs font-medium text-muted-foreground">
              <T>Proposal preview</T>
            </p>
            <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-md border border-border/60 bg-muted/30 px-2 py-1.5 text-xs">
              {proposal}
            </pre>
          </div>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            size="xs"
            variant="outline"
            disabled={busy !== null || conflict || !canUndo || !canUndoRevision}
            onClick={() => void undo()}
          >
            {busy === "undo" ? gt("Undoing…") : gt("Undo last upkeep")}
          </Button>
          <Button
            size="sm"
            disabled={
              busy !== null ||
              conflict ||
              !canApply ||
              memory === null ||
              proposalIssue !== null ||
              !proposalChanged
            }
            onClick={() => void applyProposal()}
          >
            {busy === "apply" ? gt("Applying…") : gt("Apply proposal")}
          </Button>
        </div>
      </div>
      {applyResult ? (
        <div className="space-y-1 rounded-md border border-border/60 px-3 py-2" role="status">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge variant={botAutomationStatusVariant(applyResult.status)} size="sm">
              {messages(BOT_AUTOMATION_STATUS_LABELS[applyResult.status])}
            </Badge>
            <span>
              {applyResult.applied && applyResult.memory
                ? gt("Memory updated to revision {revision}.", {
                    revision: applyResult.memory.revision,
                  })
                : applyResult.status === "succeeded"
                  ? gt("No changes were applied.")
                  : ""}
            </span>
          </div>
          {applyReasonCode ? (
            <p className="text-xs text-muted-foreground">
              {messages(BOT_AUTOMATION_REASON_LABELS[applyReasonCode])}
            </p>
          ) : applyResult.reason ? (
            <p className="text-xs text-muted-foreground">{applyResult.reason}</p>
          ) : null}
        </div>
      ) : null}
      {undoResult ? (
        <div className="space-y-1 rounded-md border border-border/60 px-3 py-2" role="status">
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <Badge variant="success" size="sm">
              <T>Memory restored</T>
            </Badge>
            <span>
              {gt("Restored revision {from} as revision {to}.", {
                from: undoResult.restoredFromRevision,
                to: undoResult.memory.revision,
              })}
            </span>
          </p>
        </div>
      ) : null}
      {error ? (
        <div className="space-y-1.5" role="alert">
          <p className="text-sm text-destructive">{error}</p>
          {conflict ? (
            <Button
              size="xs"
              variant="outline"
              disabled={busy !== null}
              onClick={() => {
                setError(null);
                setConflict(false);
                refreshAll();
              }}
            >
              <T>Reload memory</T>
            </Button>
          ) : null}
        </div>
      ) : null}
      <div className="space-y-2">
        <h4 className="text-xs font-medium text-muted-foreground">
          <T>Memory revision history</T>
        </h4>
        {revisionsQuery.error ? (
          <p className="text-xs text-destructive" role="status">
            {revisionsQuery.error}
          </p>
        ) : revisions === undefined ? (
          <p className="text-xs text-muted-foreground" role="status">
            <T>Loading revisions…</T>
          </p>
        ) : revisions.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            <T>No memory revisions yet.</T>
          </p>
        ) : (
          <div className="space-y-1">
            {revisions.slice(0, 4).map((revision) => (
              <div
                key={revision.revision}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/60 px-2.5 py-1.5 text-xs"
              >
                <span className="font-medium">
                  {gt("Revision {revision}", { revision: revision.revision })}
                </span>
                <span className="text-muted-foreground">
                  {messages(BOT_HOME_FILE_REVISION_SOURCE_LABELS[revision.source])} ·{" "}
                  {dateFormat.format(new Date(revision.createdAt))}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function BotUpkeepConfigForm({
  environmentId,
  botId,
  view,
  onEdited,
  onSaved,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: Bot["id"];
  readonly view: BotUpkeepView;
  readonly onEdited: () => void;
  readonly onSaved: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const canSet = useAtomValue(serverEnvironment.botsUpkeepSet.permissionAtom(environmentId));
  const setUpkeep = useAtomCommand(serverEnvironment.botsUpkeepSet, {
    label: "bot upkeep set",
    reportFailure: false,
  });
  const [draft, setDraftState] = useState<BotUpkeepDraft>(() =>
    botUpkeepDraftFromConfig(view.config),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const issue = botUpkeepDraftIssue(draft);
  const changed = botUpkeepDraftChanged(draft, view.config);
  const setDraft = (update: (current: BotUpkeepDraft) => BotUpkeepDraft) => {
    onEdited();
    setDraftState(update);
  };

  const save = async () => {
    if (saving || !canSet || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
      return;
    }
    const input = botUpkeepDraftToSetInput(botId, draft);
    if (input === null) return;
    setSaving(true);
    setError(null);
    const result = await setUpkeep({ environmentId, input });
    setSaving(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(botActionErrorText(squashAtomCommandFailure(result)));
      }
      return;
    }
    onSaved();
  };

  const scheduleSummary =
    !draft.enabled || draft.frequency === "off"
      ? gt("Memory upkeep is off.")
      : draft.frequency === "daily"
        ? gt("Runs daily at {time}.", { time: formatBotHour(draft.hour) })
        : gt("Runs every {weekday} at {time}.", {
            weekday: weekdayShortLabel(draft.weekday, locale),
            time: formatBotHour(draft.hour),
          });

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 rounded-md border border-border/60 px-3 py-2">
        <div className="min-w-0 space-y-0.5">
          <p className="text-sm font-medium">
            <T>Enabled</T>
          </p>
          <p className="text-xs text-muted-foreground">{scheduleSummary}</p>
        </div>
        <Switch
          checked={draft.enabled}
          disabled={saving || !canSet}
          aria-label={gt("Enable memory upkeep")}
          onCheckedChange={(checked) =>
            setDraft((current) => ({ ...current, enabled: checked === true }))
          }
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <BotFormField label={gt("Frequency")} htmlFor="bot-upkeep-frequency">
          <Select
            value={draft.frequency}
            disabled={saving || !canSet}
            onValueChange={(value) =>
              setDraft((current) => ({
                ...current,
                frequency: value as BotUpkeepDraft["frequency"],
              }))
            }
          >
            <SelectTrigger size="sm" id="bot-upkeep-frequency">
              <SelectValue>{messages(BOT_UPKEEP_FREQUENCY_LABELS[draft.frequency])}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {UPKEEP_FREQUENCIES.map((frequency) => (
                <SelectItem key={frequency} value={frequency}>
                  {messages(BOT_UPKEEP_FREQUENCY_LABELS[frequency])}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </BotFormField>
        <BotFormField label={gt("Hour")} htmlFor="bot-upkeep-hour">
          <Select
            value={String(draft.hour)}
            disabled={saving || !canSet}
            onValueChange={(value) => setDraft((current) => ({ ...current, hour: Number(value) }))}
          >
            <SelectTrigger size="sm" id="bot-upkeep-hour">
              <SelectValue>{formatBotHour(draft.hour)}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {HOURS.map((hour) => (
                <SelectItem key={hour} value={String(hour)} label={formatBotHour(hour)}>
                  {formatBotHour(hour)}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </BotFormField>
        {draft.frequency === "weekly" ? (
          <BotFormField label={gt("Weekday")} htmlFor="bot-upkeep-weekday">
            <Select
              value={String(draft.weekday)}
              disabled={saving || !canSet}
              onValueChange={(value) =>
                setDraft((current) => ({ ...current, weekday: Number(value) }))
              }
            >
              <SelectTrigger size="sm" id="bot-upkeep-weekday">
                <SelectValue>{messages(WEEKDAY_SHORT[draft.weekday])}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {WEEKDAY_ORDER.map((day) => (
                  <SelectItem key={day} value={String(day)} label={weekdayShortLabel(day, locale)}>
                    {messages(WEEKDAY_SHORT[day])}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </BotFormField>
        ) : null}
      </div>
      {issue ? (
        <p className="text-xs text-destructive" role="status">
          <T>Fix the memory upkeep schedule.</T>
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-2">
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
