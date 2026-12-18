import {
  BOT_TOOL_CAPABILITIES,
  botAutomationLastRun,
  botSuggestionCanConvert,
  botSuggestionCanDismiss,
  botSuggestionConvertedTarget,
  botSuggestionEvidenceLabel,
  formatBotHour,
  groupBotSuggestions,
  type BotAutomationRunState,
} from "@t3tools/client-runtime/bots";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  BOT_MEMORY_MAX_CHARS,
  BOT_SKILL_FILE_MAX_BYTES,
  BOT_SKILL_FILE_MAX_CHARS,
  BOT_SKILL_NAME_MAX_CHARS,
  isBotError,
  type BotId,
  type BotLookAroundRunResult,
  type BotLookAroundView,
  type BotSkillSummary,
  type BotSuggestion,
  type BotSuggestionActionKind,
  type BotSuggestionConvertResult,
  type BotSuggestionEvidenceKind,
  type BotSuggestionSource,
  type BotSuggestionStatus,
  type BotToolCapability,
  type BotToolPolicyMode,
  type BotToolPolicyResult,
  type BotUpkeepRunResult,
  type BotUpkeepUndoResult,
  type BotUpkeepView,
  type EnvironmentId,
} from "@t3tools/contracts";
import { msg, T, useGT, useLocale, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";

import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { Notice } from "../../components/ui/Notice";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { uuidv4 } from "../../lib/uuid";
import { useEnvironmentQuery } from "../../state/query";
import { readEnvironmentScope } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import {
  BOT_SUGGESTION_ACTION_KINDS,
  BOT_SUGGESTION_EVIDENCE_KINDS,
  botAutomationReasonCode,
  botKeyedEntries,
  botLookAroundDraftChanged,
  botLookAroundDraftFromConfig,
  botLookAroundDraftIssue,
  botLookAroundDraftToSetInput,
  botMemoryProposalIssue,
  botSkillContentStats,
  botSkillDraftIssue,
  botSkillDraftToWriteInput,
  botSuggestionCanEdit,
  botSuggestionConvertDraftFromSuggestion,
  botSuggestionConvertInputFromDraft,
  botSuggestionConvertIssue,
  botSuggestionCreateInputFromDraft,
  botSuggestionDraftFromSuggestion,
  botSuggestionDraftIssue,
  botSuggestionUpdateInputFromDraft,
  botToolPolicyDraftChanged,
  botToolPolicyDraftFromPolicy,
  botToolPolicyDraftIssue,
  botToolPolicyDraftToPolicy,
  botUpkeepDraftChanged,
  botUpkeepDraftFromConfig,
  botUpkeepDraftIssue,
  botUpkeepDraftToSetInput,
  emptyBotSuggestionDraft,
  filterBotSuggestionsForPanel,
  toggleBotCapability,
  toggleBotLookAroundWeekday,
  type BotAutomationReasonCode,
  type BotLookAroundDraft,
  type BotLookAroundDraftIssue,
  type BotMemoryProposalIssue,
  type BotSkillDraftIssue,
  type BotSuggestionConvertDraft,
  type BotSuggestionConvertIssue,
  type BotSuggestionDraft,
  type BotSuggestionDraftIssue,
  type BotSuggestionEvidenceDraft,
  type BotSuggestionFilter,
  type BotToolPolicyDraft,
  type BotToolPolicyDraftIssue,
  type BotUpkeepDraft,
  type BotUpkeepDraftIssue,
} from "./botIntelligence.logic";
import { SettingsChoiceChip } from "./components/SettingsChoiceChip";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";

const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;
const UPKEEP_FREQUENCIES = ["off", "daily", "weekly"] as const;

const WEEKDAY_LABELS: Record<number, string> = {
  0: msg("Su", { $context: "two-letter Sunday" }),
  1: msg("Mo", { $context: "two-letter Monday" }),
  2: msg("Tu", { $context: "two-letter Tuesday" }),
  3: msg("We", { $context: "two-letter Wednesday" }),
  4: msg("Th", { $context: "two-letter Thursday" }),
  5: msg("Fr", { $context: "two-letter Friday" }),
  6: msg("Sa", { $context: "two-letter Saturday" }),
};

const AUTOMATION_STATUS_LABELS: Record<BotAutomationRunState, string> = {
  never: msg("Never run", { $context: "bot automation status" }),
  succeeded: msg("Succeeded", { $context: "bot automation status" }),
  failed: msg("Failed", { $context: "bot automation status" }),
  skipped: msg("Skipped", { $context: "bot automation status" }),
};

const AUTOMATION_REASON_LABELS: Record<BotAutomationReasonCode, string> = {
  disabled: msg("This automation is turned off."),
  busy: msg("The bot is busy with another run. Try again when it finishes."),
  tool_policy: msg("The bot's tool policy does not allow this automation."),
  bots_disabled: msg("Bots are disabled in Settings."),
  no_new_conversations: msg("No new conversations since the last upkeep run."),
  proposal_required: msg("New conversations need a memory proposal. Review the proposal below."),
  not_due: msg("This automation is not due yet."),
};

const UPKEEP_FREQUENCY_LABELS: Record<(typeof UPKEEP_FREQUENCIES)[number], string> = {
  off: msg("Off", { $context: "bot upkeep frequency" }),
  daily: msg("Daily", { $context: "bot upkeep frequency" }),
  weekly: msg("Weekly", { $context: "bot upkeep frequency" }),
};

const SUGGESTION_STATUS_LABELS: Record<BotSuggestionStatus, string> = {
  new: msg("New", { $context: "bot suggestion status" }),
  dismissed: msg("Dismissed", { $context: "bot suggestion status" }),
  converted: msg("Converted", { $context: "bot suggestion status" }),
};

const SUGGESTION_FILTER_LABELS: Record<BotSuggestionFilter, string> = {
  all: msg("All", { $context: "bot suggestion filter" }),
  new: msg("New", { $context: "bot suggestion status" }),
  dismissed: msg("Dismissed", { $context: "bot suggestion status" }),
  converted: msg("Converted", { $context: "bot suggestion status" }),
};

const SUGGESTION_ACTION_KIND_LABELS: Record<BotSuggestionActionKind, string> = {
  create_item: msg("Create item", { $context: "bot suggestion action kind" }),
  start_thread: msg("Start thread", { $context: "bot suggestion action kind" }),
  review: msg("Review", { $context: "bot suggestion action kind" }),
  none: msg("No action", { $context: "bot suggestion action kind" }),
};

const SUGGESTION_SOURCE_LABELS: Record<BotSuggestionSource, string> = {
  user: msg("User", { $context: "bot suggestion source" }),
  look_around: msg("Look around", { $context: "bot suggestion source" }),
  model: msg("Model", { $context: "bot suggestion source" }),
};

const SUGGESTION_EVIDENCE_KIND_LABELS: Record<BotSuggestionEvidenceKind, string> = {
  thread: msg("Thread", { $context: "bot suggestion evidence kind" }),
  item: msg("Item", { $context: "bot suggestion evidence kind" }),
  project: msg("Project", { $context: "bot suggestion evidence kind" }),
  pull_request: msg("Pull request", { $context: "bot suggestion evidence kind" }),
  issue: msg("Issue", { $context: "bot suggestion evidence kind" }),
  note: msg("Note", { $context: "bot suggestion evidence kind" }),
};

const TOOL_CAPABILITY_LABELS: Record<BotToolCapability, string> = {
  look_around: msg("Look around", { $context: "bot tool capability" }),
  memory_upkeep: msg("Memory upkeep", { $context: "bot tool capability" }),
  skills: msg("Skills", { $context: "bot tool capability" }),
  items: msg("Items", { $context: "bot tool capability" }),
  messaging: msg("Messaging", { $context: "bot tool capability" }),
  templates: msg("Templates", { $context: "bot tool capability" }),
  suggestions: msg("Suggestions", { $context: "bot tool capability" }),
  threads: msg("Threads", { $context: "bot tool capability" }),
  tool_policy: msg("Tool policy", { $context: "bot tool capability" }),
};

const TOOL_POLICY_MODE_LABELS: Record<BotToolPolicyMode, string> = {
  inherit: msg("Inherit", { $context: "bot tool policy mode" }),
  override: msg("Override", { $context: "bot tool policy mode" }),
};

const SUGGESTION_FILTERS: ReadonlyArray<BotSuggestionFilter> = [
  "new",
  "dismissed",
  "converted",
  "all",
];

function describeFailure(cause: unknown, resolve: ReturnType<typeof useMessages>): string {
  return cause instanceof Error
    ? (errorDisplayMessage(cause, resolve) ?? cause.message)
    : String(cause);
}

function isRevisionConflict(cause: unknown): boolean {
  return isBotError(cause) && cause.reason === "revision_conflict";
}

function issueText(
  issue: BotLookAroundDraftIssue | BotUpkeepDraftIssue | null,
  gt: ReturnType<typeof useGT>,
): string | null {
  if (issue === null) return null;
  switch (issue) {
    case "no_weekdays":
      return gt("Pick at least one weekday.");
    case "end_before_start":
      return gt("End time must be at or after the start time.");
    case "invalid_hour":
      return gt("Pick a valid hour.");
    case "invalid_interval":
      return gt("Pick an interval between 1 and 12 hours.");
    case "invalid_weekday":
      return gt("Pick valid weekdays.");
    case "invalid_frequency":
      return gt("Pick a valid frequency.");
  }
}

function suggestionDraftIssueText(
  issue: BotSuggestionDraftIssue,
  gt: ReturnType<typeof useGT>,
): string {
  switch (issue) {
    case "title_required":
      return gt("Add a title.");
    case "title_too_long":
      return gt("The title is too long.");
    case "summary_too_long":
      return gt("The summary is too long.");
    case "action_required":
      return gt("Add a suggested action.");
    case "action_too_long":
      return gt("The suggested action is too long.");
    case "evidence_too_many":
      return gt("Add at most 20 evidence entries.");
    case "evidence_label_required":
      return gt("Add a label to each evidence entry.");
    case "evidence_label_too_long":
      return gt("An evidence label is too long.");
    case "evidence_url_too_long":
      return gt("An evidence URL is too long.");
  }
}

function convertIssueText(issue: BotSuggestionConvertIssue, gt: ReturnType<typeof useGT>): string {
  switch (issue) {
    case "title_required":
      return gt("Add a title.");
    case "title_too_long":
      return gt("The title is too long.");
    case "body_too_long":
      return gt("The body is too long.");
  }
}

function skillIssueText(issue: BotSkillDraftIssue, gt: ReturnType<typeof useGT>): string {
  switch (issue) {
    case "name_required":
      return gt("Add a skill name.");
    case "name_too_long":
      return gt("The skill name is too long.");
    case "name_invalid":
      return gt("Use letters, numbers, dots, underscores, or dashes for the skill name.");
    case "name_exists":
      return gt("A skill with this name already exists.");
    case "content_too_long":
      return gt("The skill content exceeds the character limit.");
    case "content_too_large":
      return gt("The skill content exceeds the byte limit.");
    case "content_has_nul":
      return gt("The skill content contains unsupported characters.");
  }
}

function toolPolicyIssueText(issue: BotToolPolicyDraftIssue, gt: ReturnType<typeof useGT>): string {
  switch (issue) {
    case "capability_conflict":
      return gt("A capability cannot be both allowed and denied.");
    case "override_requires_capability":
      return gt("An override policy must allow at least one capability or all capabilities.");
    case "too_many_tools":
      return gt("Add at most 200 allowed tools.");
    case "tool_name_too_long":
      return gt("A tool name is too long.");
    case "too_many_mcp_servers":
      return gt("Add at most 50 allowed MCP servers.");
    case "mcp_server_too_long":
      return gt("An MCP server name is too long.");
  }
}

function proposalIssueText(issue: BotMemoryProposalIssue, gt: ReturnType<typeof useGT>): string {
  switch (issue) {
    case "empty":
      return gt("The memory proposal cannot be empty.");
    case "too_long":
      return gt("The memory proposal exceeds {limit} characters.", {
        limit: BOT_MEMORY_MAX_CHARS.toLocaleString(),
      });
    case "has_nul":
      return gt("The memory proposal contains unsupported characters.");
  }
}

function BotStepperRow(props: {
  readonly label: string;
  readonly value: string;
  readonly canDecrease: boolean;
  readonly canIncrease: boolean;
  readonly disabled?: boolean;
  readonly onDecrease: () => void;
  readonly onIncrease: () => void;
}) {
  const gt = useGT();
  const disabled = Boolean(props.disabled);
  return (
    <View className="min-h-14 flex-row items-center gap-3 border-t border-border-subtle px-4 py-3">
      <Text className="min-w-0 flex-1 text-base text-foreground">{props.label}</Text>
      <Text className="text-sm text-foreground-muted">{props.value}</Text>
      <Button
        size="compact"
        label="−"
        accessibilityLabel={gt("Decrease {label}", { label: props.label })}
        disabled={disabled || !props.canDecrease}
        onPress={props.onDecrease}
      />
      <Button
        size="compact"
        label="+"
        accessibilityLabel={gt("Increase {label}", { label: props.label })}
        disabled={disabled || !props.canIncrease}
        onPress={props.onIncrease}
      />
    </View>
  );
}

export function BotLookAroundSection({
  environmentId,
  botId,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const lookAroundQuery = useEnvironmentQuery(
    serverEnvironment.botsLookAroundGet({ environmentId, input: { botId } }),
  );
  const canRun = useAtomValue(serverEnvironment.botsLookAroundRun.permissionAtom(environmentId));
  const runLookAround = useAtomCommand(serverEnvironment.botsLookAroundRun, {
    label: "bot look around run",
    reportFailure: false,
  });
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [runResult, setRunResult] = useState<BotLookAroundRunResult | null>(null);
  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  const view = lookAroundQuery.data;

  const runNow = async () => {
    if (running || !canRun || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
      return;
    }
    setRunning(true);
    setError(null);
    setNotice(null);
    setRunResult(null);
    const result = await runLookAround({
      environmentId,
      input: { botId, trigger: "manual" },
    });
    setRunning(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(describeFailure(squashAtomCommandFailure(result), m));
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
    <>
      <SettingsSection
        title={gt("Look around")}
        footer={gt("Scan recent items, runs, and threads for suggestions. This runs read-only.")}
      >
        {lookAroundQuery.error ? (
          <View className="gap-2 p-4">
            <Text className="text-base text-danger-foreground">{lookAroundQuery.error}</Text>
            <View className="flex-row flex-wrap gap-2">
              <Button
                size="compact"
                label={running ? gt("Running…") : gt("Run now")}
                loading={running}
                disabled={running || !canRun}
                onPress={() => void runNow()}
              />
              <Button
                size="compact"
                label={gt("Retry")}
                disabled={running}
                onPress={() => lookAroundQuery.refresh()}
              />
            </View>
          </View>
        ) : !view ? (
          <Text className="p-4 text-base text-foreground-muted">
            <T>Loading look around…</T>
          </Text>
        ) : (
          <>
            <BotLookAroundConfigForm
              key={`${view.botId}:${JSON.stringify(view.config)}`}
              environmentId={environmentId}
              botId={botId}
              view={view}
              onEdited={() => setNotice(null)}
              onSaved={() => {
                setNotice(gt("Look around settings saved."));
                lookAroundQuery.refresh();
              }}
            />
            <View className="gap-1 border-t border-border-subtle px-4 py-3">
              <Text className="text-sm text-foreground-muted">
                {lastRun
                  ? `${m(AUTOMATION_STATUS_LABELS[lastRun.status])}${lastRun.at ? ` · ${gt("Last run {time}", { time: dateFormat.format(new Date(lastRun.at)) })}` : ""}`
                  : m(AUTOMATION_STATUS_LABELS.never)}
              </Text>
              {view.status.lastSuggestionCount !== undefined ? (
                <Text className="text-sm text-foreground-muted">
                  {gt("{count, plural, one {{count} suggestion} other {{count} suggestions}}", {
                    count: view.status.lastSuggestionCount,
                  })}
                </Text>
              ) : null}
              {view.nextRunAt ? (
                <Text className="text-sm text-foreground-muted">
                  {gt("Next run {time}", {
                    time: dateFormat.format(new Date(view.nextRunAt)),
                  })}
                </Text>
              ) : null}
              {lastReasonCode ? (
                <Text className="text-sm text-foreground-muted">
                  {m(AUTOMATION_REASON_LABELS[lastReasonCode])}
                </Text>
              ) : lastRun?.reason ? (
                <Text className="text-sm text-foreground-muted">{lastRun.reason}</Text>
              ) : null}
              {view.status.readOnly ? (
                <Text className="text-sm text-foreground-muted">
                  {gt("Read-only enforced by {by}", { by: view.status.readOnly.enforcedBy })}
                </Text>
              ) : null}
            </View>
            <View className="border-t border-border-subtle px-4 py-3">
              <Button
                size="compact"
                label={running ? gt("Running…") : gt("Run now")}
                loading={running}
                disabled={running || !canRun}
                onPress={() => void runNow()}
              />
            </View>
          </>
        )}
      </SettingsSection>
      {notice ? <Notice message={notice} /> : null}
      {runResult ? (
        <Notice
          tone={runResult.status === "failed" ? "danger" : "default"}
          message={`${m(AUTOMATION_STATUS_LABELS[runResult.status])}${
            runResult.status === "succeeded"
              ? ` · ${
                  runResult.suggestionIds.length === 0
                    ? gt("No new suggestions.")
                    : gt(
                        "{count, plural, one {{count} suggestion created.} other {{count} suggestions created.}}",
                        { count: runResult.suggestionIds.length },
                      )
                }`
              : runReasonCode
                ? ` · ${m(AUTOMATION_REASON_LABELS[runReasonCode])}`
                : runResult.reason
                  ? ` · ${runResult.reason}`
                  : ""
          }`}
        />
      ) : null}
      {error ? <Notice tone="danger" message={error} /> : null}
    </>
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
  readonly botId: BotId;
  readonly view: BotLookAroundView;
  readonly onEdited: () => void;
  readonly onSaved: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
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
        setError(describeFailure(squashAtomCommandFailure(result), m));
      }
      return;
    }
    onSaved();
  };

  return (
    <>
      <SettingsSwitchRow
        label={gt("Enabled")}
        subtitle={gt("Run automatically during active hours.")}
        value={draft.enabled}
        disabled={saving || !canSet}
        onValueChange={(enabled) => setDraft((current) => ({ ...current, enabled }))}
      />
      <View className="gap-2 border-t border-border-subtle px-4 py-3">
        <Text className="text-sm text-foreground-muted">
          <T>Active days</T>
        </Text>
        <View className="flex-row flex-wrap gap-2">
          {WEEKDAY_ORDER.map((day) => {
            const selected = draft.weekdays.includes(day);
            return (
              <SettingsChoiceChip
                key={day}
                label={m(WEEKDAY_LABELS[day] ?? msg("Day"))}
                selected={selected}
                disabled={saving || !canSet}
                onPress={() =>
                  setDraft((current) => ({
                    ...current,
                    weekdays: toggleBotLookAroundWeekday(current.weekdays, day),
                  }))
                }
              />
            );
          })}
        </View>
      </View>
      <BotStepperRow
        label={gt("Start hour")}
        value={formatBotHour(draft.startHour)}
        disabled={saving || !canSet}
        canDecrease={draft.startHour > 0}
        canIncrease={draft.startHour < 23}
        onDecrease={() =>
          setDraft((current) => ({
            ...current,
            startHour: Math.max(0, current.startHour - 1),
          }))
        }
        onIncrease={() =>
          setDraft((current) => ({
            ...current,
            startHour: Math.min(23, current.startHour + 1),
          }))
        }
      />
      <BotStepperRow
        label={gt("End hour")}
        value={formatBotHour(draft.endHour)}
        disabled={saving || !canSet}
        canDecrease={draft.endHour > 0}
        canIncrease={draft.endHour < 23}
        onDecrease={() =>
          setDraft((current) => ({
            ...current,
            endHour: Math.max(0, current.endHour - 1),
          }))
        }
        onIncrease={() =>
          setDraft((current) => ({
            ...current,
            endHour: Math.min(23, current.endHour + 1),
          }))
        }
      />
      <BotStepperRow
        label={gt("Every")}
        value={gt("{count} hours", { count: draft.intervalHours })}
        disabled={saving || !canSet}
        canDecrease={draft.intervalHours > 1}
        canIncrease={draft.intervalHours < 12}
        onDecrease={() =>
          setDraft((current) => ({
            ...current,
            intervalHours: Math.max(1, current.intervalHours - 1),
          }))
        }
        onIncrease={() =>
          setDraft((current) => ({
            ...current,
            intervalHours: Math.min(12, current.intervalHours + 1),
          }))
        }
      />
      <View className="gap-2 border-t border-border-subtle px-4 py-3">
        {issue ? (
          <Text className="text-sm text-danger-foreground">{issueText(issue, gt)}</Text>
        ) : null}
        {!canSet ? (
          <Text className="text-sm text-foreground-muted">
            <T>You don't have permission to change look around settings.</T>
          </Text>
        ) : null}
        <Button
          size="compact"
          tone="primary"
          label={saving ? gt("Saving…") : gt("Save")}
          loading={saving}
          disabled={saving || !canSet || issue !== null || !changed}
          onPress={() => void save()}
        />
      </View>
      {error ? <Notice tone="danger" message={error} /> : null}
    </>
  );
}

export function BotSuggestionsSection({
  environmentId,
  botId,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const selectDetail = useSelectWorkspaceDetail();
  const suggestionsQuery = useEnvironmentQuery(
    serverEnvironment.botsSuggestionsSubscribe({
      environmentId,
      input: { botId, limit: 200 },
    }),
  );
  const canDismiss = useAtomValue(
    serverEnvironment.botsSuggestionDismiss.permissionAtom(environmentId),
  );
  const canCreate = useAtomValue(
    serverEnvironment.botsSuggestionCreate.permissionAtom(environmentId),
  );
  const canUpdate = useAtomValue(
    serverEnvironment.botsSuggestionUpdate.permissionAtom(environmentId),
  );
  const canConvert = useAtomValue(
    serverEnvironment.botsSuggestionConvert.permissionAtom(environmentId),
  );
  const canRunLookAround = useAtomValue(
    serverEnvironment.botsLookAroundRun.permissionAtom(environmentId),
  );
  const dismissSuggestion = useAtomCommand(serverEnvironment.botsSuggestionDismiss, {
    label: "bot suggestion dismiss",
    reportFailure: false,
  });
  const runLookAround = useAtomCommand(serverEnvironment.botsLookAroundRun, {
    label: "bot look around run",
    reportFailure: false,
  });
  const [filter, setFilter] = useState<BotSuggestionFilter>("new");
  const [runningLookAround, setRunningLookAround] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editor, setEditor] = useState<
    | { readonly key: number; readonly kind: "create" }
    | { readonly key: number; readonly kind: "edit"; readonly suggestion: BotSuggestion }
    | { readonly key: number; readonly kind: "convert"; readonly suggestion: BotSuggestion }
    | null
  >(null);
  const [savingEditorKey, setSavingEditorKey] = useState<number | null>(null);
  const editorKeyRef = useRef(0);
  const activeEditorKeyRef = useRef<number | null>(null);
  const [convertResult, setConvertResult] = useState<BotSuggestionConvertResult | null>(null);
  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  const suggestions = suggestionsQuery.data?.suggestions ?? [];
  const groups = groupBotSuggestions(suggestions);
  const filtered = filterBotSuggestionsForPanel(suggestions, filter);
  const actionsLocked =
    busyId !== null || runningLookAround || editor !== null || savingEditorKey !== null;
  const countFor = (option: BotSuggestionFilter) =>
    option === "all" ? suggestions.length : groups[option].length;

  const openEditor = (
    next:
      | { readonly kind: "create" }
      | { readonly kind: "edit"; readonly suggestion: BotSuggestion }
      | { readonly kind: "convert"; readonly suggestion: BotSuggestion },
  ) => {
    if (activeEditorKeyRef.current !== null || busyId !== null) return;
    const key = editorKeyRef.current + 1;
    editorKeyRef.current = key;
    activeEditorKeyRef.current = key;
    setConvertResult(null);
    setError(null);
    setNotice(null);
    setEditor({ ...next, key });
  };

  const closeEditor = (key: number) => {
    if (activeEditorKeyRef.current !== key) return false;
    activeEditorKeyRef.current = null;
    setSavingEditorKey((current) => (current === key ? null : current));
    setEditor(null);
    return true;
  };

  const handleEditorSavingChange = (key: number, saving: boolean) => {
    if (activeEditorKeyRef.current !== key) return;
    setSavingEditorKey((current) => (saving ? key : current === key ? null : current));
  };

  const dismiss = async (suggestion: BotSuggestion) => {
    if (
      busyId !== null ||
      activeEditorKeyRef.current !== null ||
      !canDismiss ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    setBusyId(suggestion.id);
    setError(null);
    setNotice(null);
    const result = await dismissSuggestion({
      environmentId,
      input: { suggestionId: suggestion.id },
    });
    setBusyId(null);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(describeFailure(squashAtomCommandFailure(result), m));
      }
      return;
    }
    setNotice(gt("Suggestion dismissed."));
    setConvertResult(null);
  };

  const askDismiss = (suggestion: BotSuggestion) => {
    if (busyId !== null || activeEditorKeyRef.current !== null || !canDismiss) return;
    Dialog.confirm({
      title: gt('Dismiss "{title}"?', { title: suggestion.title }),
      message: gt("Dismissed suggestions stay in history but leave the new list."),
      confirmText: gt("Dismiss"),
      destructive: true,
      onConfirm: () => void dismiss(suggestion),
    });
  };

  const triggerLookAround = async () => {
    if (
      actionsLocked ||
      !canRunLookAround ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    setRunningLookAround(true);
    setError(null);
    setNotice(null);
    const result = await runLookAround({ environmentId, input: { botId } });
    setRunningLookAround(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(describeFailure(squashAtomCommandFailure(result), m));
      }
      return;
    }
    setNotice(
      result.value.status === "skipped"
        ? (result.value.reason ?? gt("Look around skipped."))
        : gt("Look around started."),
    );
  };

  return (
    <>
      <SettingsSection
        title={gt("Suggestions")}
        footer={gt(
          "Follow-up ideas from look around or the bot. Convert one into an item or thread.",
        )}
      >
        <View className="flex-row flex-wrap items-center justify-between gap-2 px-4 py-3">
          <Text className="min-w-0 flex-1 text-sm text-foreground-muted">
            {gt("{count, plural, one {{count} suggestion} other {{count} suggestions}}", {
              count: suggestions.length,
            })}
          </Text>
          <View className="flex-row flex-wrap items-center gap-2">
            <Button
              size="compact"
              label={runningLookAround ? gt("Looking around…") : gt("Look around")}
              loading={runningLookAround}
              disabled={!canRunLookAround || actionsLocked}
              onPress={() => void triggerLookAround()}
            />
            <Button
              size="compact"
              label={gt("New suggestion")}
              disabled={!canCreate || actionsLocked}
              onPress={() => openEditor({ kind: "create" })}
            />
          </View>
        </View>
        <View className="border-t border-border-subtle px-4 py-3">
          <SegmentedControl
            variant="card"
            size="compact"
            options={SUGGESTION_FILTERS.map((option) => ({
              value: option,
              label: `${m(SUGGESTION_FILTER_LABELS[option])} ${countFor(option)}`,
            }))}
            selected={filter}
            onSelect={(value) => setFilter(value as BotSuggestionFilter)}
          />
        </View>
        {suggestionsQuery.error ? (
          <Text className="p-4 text-base text-danger-foreground">{suggestionsQuery.error}</Text>
        ) : suggestionsQuery.data === null ? (
          <Text className="p-4 text-base text-foreground-muted">
            <T>Loading suggestions…</T>
          </Text>
        ) : filtered.length === 0 ? (
          <Text className="p-4 text-base text-foreground-muted">
            {suggestions.length === 0
              ? gt("No suggestions yet. Run look around or add one.")
              : gt("No suggestions in this status.")}
          </Text>
        ) : (
          filtered.map((suggestion) => {
            const busy = busyId === suggestion.id;
            const convertedTarget = botSuggestionConvertedTarget(suggestion);
            const disabled = busy || actionsLocked;
            return (
              <View key={suggestion.id} className="gap-2 border-t border-border-subtle px-4 py-3">
                <Text className="text-base font-t3-medium text-foreground">{suggestion.title}</Text>
                <Text className="text-sm text-foreground-muted">
                  {`${m(SUGGESTION_STATUS_LABELS[suggestion.status])}${
                    suggestion.suggestedActionKind
                      ? ` · ${m(SUGGESTION_ACTION_KIND_LABELS[suggestion.suggestedActionKind])}`
                      : ""
                  }${
                    suggestion.source ? ` · ${m(SUGGESTION_SOURCE_LABELS[suggestion.source])}` : ""
                  } · ${gt("Created {time}", {
                    time: dateFormat.format(new Date(suggestion.createdAt)),
                  })}`}
                </Text>
                {suggestion.summary.trim().length > 0 ? (
                  <Text className="text-sm text-foreground-muted">{suggestion.summary}</Text>
                ) : null}
                <Text className="text-sm text-foreground">
                  {`${gt("Suggested action:")} ${suggestion.suggestedAction}`}
                </Text>
                {suggestion.evidence.length > 0 ? (
                  <View className="gap-1">
                    {botKeyedEntries(
                      suggestion.evidence,
                      (evidence) =>
                        `${evidence.kind}:${evidence.label}:${evidence.threadId ?? evidence.itemId ?? evidence.url ?? ""}`,
                    ).map(({ key, item: evidence }) => {
                      const url = evidence.url?.trim();
                      return (
                        <View key={key} className="gap-0.5">
                          <Text className="text-sm text-foreground-muted">
                            {`${m(SUGGESTION_EVIDENCE_KIND_LABELS[evidence.kind])} · ${botSuggestionEvidenceLabel(evidence)}${url ? ` · ${url}` : ""}`}
                          </Text>
                          {evidence.threadId ? (
                            <Button
                              size="compact"
                              label={gt("Open evidence thread")}
                              onPress={() =>
                                selectDetail({
                                  name: "Thread",
                                  params: {
                                    environmentId: String(environmentId),
                                    threadId: String(evidence.threadId),
                                  },
                                })
                              }
                            />
                          ) : null}
                        </View>
                      );
                    })}
                  </View>
                ) : null}
                <View className="flex-row flex-wrap gap-2">
                  {botSuggestionCanEdit(suggestion) ? (
                    <Button
                      size="compact"
                      label={gt("Edit")}
                      disabled={disabled || !canUpdate}
                      onPress={() => openEditor({ kind: "edit", suggestion })}
                    />
                  ) : null}
                  {botSuggestionCanConvert(suggestion) && suggestion.status !== "converted" ? (
                    <Button
                      size="compact"
                      label={gt("Convert")}
                      disabled={disabled || !canConvert}
                      onPress={() => openEditor({ kind: "convert", suggestion })}
                    />
                  ) : null}
                  {botSuggestionCanDismiss(suggestion) ? (
                    <Button
                      size="compact"
                      label={gt("Dismiss")}
                      disabled={disabled || !canDismiss}
                      onPress={() => askDismiss(suggestion)}
                    />
                  ) : null}
                </View>
                {suggestion.status === "converted" ? (
                  <View className="gap-1">
                    {convertedTarget?.kind === "item" ? (
                      <Text className="text-sm text-foreground-muted">
                        <T>Converted to item</T>
                      </Text>
                    ) : null}
                    {convertedTarget?.kind === "thread" ? (
                      <Button
                        size="compact"
                        label={gt("Open converted thread")}
                        onPress={() =>
                          selectDetail({
                            name: "Thread",
                            params: {
                              environmentId: String(environmentId),
                              threadId: String(convertedTarget.threadId),
                            },
                          })
                        }
                      />
                    ) : null}
                    {suggestion.convertedAt ? (
                      <Text className="text-sm text-foreground-muted">
                        {gt("Converted {time}", {
                          time: dateFormat.format(new Date(suggestion.convertedAt)),
                        })}
                      </Text>
                    ) : null}
                  </View>
                ) : null}
                {suggestion.status === "dismissed" && suggestion.dismissedAt ? (
                  <Text className="text-sm text-foreground-muted">
                    {gt("Dismissed {time}", {
                      time: dateFormat.format(new Date(suggestion.dismissedAt)),
                    })}
                  </Text>
                ) : null}
              </View>
            );
          })
        )}
      </SettingsSection>
      {editor?.kind === "create" ? (
        <BotSuggestionForm
          key={editor.key}
          environmentId={environmentId}
          botId={botId}
          suggestion={null}
          onCancel={() => closeEditor(editor.key)}
          onSavingChange={(saving) => handleEditorSavingChange(editor.key, saving)}
          onSaved={(message) => {
            if (activeEditorKeyRef.current !== editor.key) return;
            setFilter("new");
            setNotice(message);
            setConvertResult(null);
            closeEditor(editor.key);
          }}
        />
      ) : null}
      {editor?.kind === "edit" ? (
        <BotSuggestionForm
          key={editor.key}
          environmentId={environmentId}
          botId={botId}
          suggestion={editor.suggestion}
          onCancel={() => closeEditor(editor.key)}
          onSavingChange={(saving) => handleEditorSavingChange(editor.key, saving)}
          onSaved={(message) => {
            if (activeEditorKeyRef.current !== editor.key) return;
            setNotice(message);
            setConvertResult(null);
            closeEditor(editor.key);
          }}
        />
      ) : null}
      {editor?.kind === "convert" ? (
        <BotSuggestionConvertForm
          key={editor.key}
          environmentId={environmentId}
          suggestion={editor.suggestion}
          onCancel={() => closeEditor(editor.key)}
          onSavingChange={(saving) => handleEditorSavingChange(editor.key, saving)}
          onConverted={(result) => {
            if (activeEditorKeyRef.current !== editor.key) return;
            setConvertResult(result);
            setNotice(null);
            closeEditor(editor.key);
          }}
        />
      ) : null}
      {convertResult ? (
        <Notice
          message={`${gt("Suggestion converted")}${
            convertResult.item
              ? ` · ${gt("Created item: {title}", { title: convertResult.item.title })}`
              : ""
          }${convertResult.threadId ? ` · ${gt("Started a new thread.")}` : ""}`}
        />
      ) : null}
      {convertResult?.threadId ? (
        <View className="px-1">
          <Button
            size="compact"
            label={gt("Open thread")}
            onPress={() =>
              selectDetail({
                name: "Thread",
                params: {
                  environmentId: String(environmentId),
                  threadId: String(convertResult.threadId),
                },
              })
            }
          />
        </View>
      ) : null}
      {notice ? <Notice message={notice} /> : null}
      {error ? <Notice tone="danger" message={error} /> : null}
    </>
  );
}

function BotSuggestionForm({
  environmentId,
  botId,
  suggestion,
  onCancel,
  onSavingChange,
  onSaved,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
  readonly suggestion: BotSuggestion | null;
  readonly onCancel: () => void;
  readonly onSavingChange: (saving: boolean) => void;
  readonly onSaved: (message: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const canCreate = useAtomValue(
    serverEnvironment.botsSuggestionCreate.permissionAtom(environmentId),
  );
  const canUpdate = useAtomValue(
    serverEnvironment.botsSuggestionUpdate.permissionAtom(environmentId),
  );
  const createSuggestion = useAtomCommand(serverEnvironment.botsSuggestionCreate, {
    label: "bot suggestion create",
    reportFailure: false,
  });
  const updateSuggestion = useAtomCommand(serverEnvironment.botsSuggestionUpdate, {
    label: "bot suggestion update",
    reportFailure: false,
  });
  const [draft, setDraftState] = useState<BotSuggestionDraft>(() =>
    suggestion === null ? emptyBotSuggestionDraft() : botSuggestionDraftFromSuggestion(suggestion),
  );
  const [saving, setSavingState] = useState(false);
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef<string | null>(null);
  const canSave = suggestion === null ? canCreate : canUpdate;
  const issue = botSuggestionDraftIssue(draft);
  const setSaving = (next: boolean) => {
    setSavingState(next);
    onSavingChange(next);
  };
  const setDraft = (update: (current: BotSuggestionDraft) => BotSuggestionDraft) => {
    requestId.current = null;
    setTouched(true);
    setDraftState(update);
  };

  const updateEvidence = (
    index: number,
    update: (current: BotSuggestionEvidenceDraft) => BotSuggestionEvidenceDraft,
  ) => {
    setDraft((current) => ({
      ...current,
      evidence: current.evidence.map((entry, entryIndex) =>
        entryIndex === index ? update(entry) : entry,
      ),
    }));
  };

  const submit = async () => {
    if (saving || !canSave || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
      return;
    }
    if (issue !== null) {
      setError(suggestionDraftIssueText(issue, gt));
      return;
    }
    setSaving(true);
    setError(null);
    if (suggestion === null) {
      const clientRequestId = requestId.current ?? uuidv4();
      requestId.current = clientRequestId;
      const input = botSuggestionCreateInputFromDraft(botId, draft, clientRequestId);
      if (input === null) {
        setSaving(false);
        setError(gt("Check the suggestion fields."));
        return;
      }
      const result = await createSuggestion({ environmentId, input });
      setSaving(false);
      if (result._tag === "Failure") {
        if (!isAtomCommandInterrupted(result)) {
          setError(describeFailure(squashAtomCommandFailure(result), m));
        }
        return;
      }
      onSaved(gt("Suggestion created."));
      return;
    }
    const input = botSuggestionUpdateInputFromDraft(suggestion.id, draft);
    if (input === null) {
      setSaving(false);
      setError(gt("Check the suggestion fields."));
      return;
    }
    const result = await updateSuggestion({ environmentId, input });
    setSaving(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(describeFailure(squashAtomCommandFailure(result), m));
      }
      return;
    }
    onSaved(gt("Suggestion updated."));
  };

  return (
    <>
      <SettingsSection title={suggestion === null ? gt("New suggestion") : gt("Edit suggestion")}>
        <View className="gap-2 px-4 py-3">
          <Text className="text-sm text-foreground-muted">
            <T>Title</T>
          </Text>
          <AppTextInput
            accessibilityLabel={gt("Suggestion title")}
            value={draft.title}
            editable={!saving}
            placeholder={gt("e.g. Investigate failing checks")}
            onChangeText={(title) => setDraft((current) => ({ ...current, title }))}
          />
          <Text className="text-sm text-foreground-muted">
            <T>Summary</T>
          </Text>
          <AppTextInput
            accessibilityLabel={gt("Suggestion summary")}
            value={draft.summary}
            editable={!saving}
            multiline
            textAlignVertical="top"
            placeholder={gt("Why does this matter?")}
            className="min-h-20"
            onChangeText={(summary) => setDraft((current) => ({ ...current, summary }))}
          />
          <Text className="text-sm text-foreground-muted">
            <T>Suggested action</T>
          </Text>
          <AppTextInput
            accessibilityLabel={gt("Suggested action")}
            value={draft.suggestedAction}
            editable={!saving}
            placeholder={gt("What should happen next?")}
            onChangeText={(suggestedAction) =>
              setDraft((current) => ({ ...current, suggestedAction }))
            }
          />
          <Text className="text-sm text-foreground-muted">
            <T>Action kind</T>
          </Text>
          <View className="flex-row flex-wrap gap-2">
            {BOT_SUGGESTION_ACTION_KINDS.map((kind) => (
              <SettingsChoiceChip
                key={kind}
                label={m(SUGGESTION_ACTION_KIND_LABELS[kind])}
                selected={draft.suggestedActionKind === kind}
                disabled={saving}
                onPress={() => setDraft((current) => ({ ...current, suggestedActionKind: kind }))}
              />
            ))}
          </View>
          <View className="flex-row items-center justify-between gap-3 pt-2">
            <Text className="min-w-0 flex-1 text-sm text-foreground-muted">
              <T>Evidence</T>
            </Text>
            <Button
              size="compact"
              label={gt("Add evidence")}
              disabled={saving}
              onPress={() =>
                setDraft((current) => ({
                  ...current,
                  evidence: [
                    ...current.evidence,
                    { rowId: uuidv4(), kind: "note", label: "", url: "" },
                  ],
                }))
              }
            />
          </View>
          {draft.evidence.length === 0 ? (
            <Text className="text-sm text-foreground-muted">
              <T>No evidence attached.</T>
            </Text>
          ) : (
            draft.evidence.map((evidence, index) => (
              <View
                key={evidence.rowId}
                className="gap-2 rounded-2xl border border-border-subtle p-3"
              >
                <View className="flex-row flex-wrap gap-2">
                  {BOT_SUGGESTION_EVIDENCE_KINDS.map((kind) => (
                    <SettingsChoiceChip
                      key={kind}
                      label={m(SUGGESTION_EVIDENCE_KIND_LABELS[kind])}
                      selected={evidence.kind === kind}
                      disabled={saving}
                      onPress={() =>
                        updateEvidence(index, (current) => ({
                          ...current,
                          kind,
                          ...(kind === "thread" ? {} : { threadId: undefined }),
                          ...(kind === "item" ? {} : { itemId: undefined }),
                        }))
                      }
                    />
                  ))}
                </View>
                <AppTextInput
                  accessibilityLabel={gt("Evidence label")}
                  value={evidence.label}
                  editable={!saving}
                  placeholder={gt("Label")}
                  onChangeText={(label) =>
                    updateEvidence(index, (current) => ({ ...current, label }))
                  }
                />
                <AppTextInput
                  accessibilityLabel={gt("Evidence URL")}
                  value={evidence.url}
                  editable={!saving}
                  placeholder={gt("URL (optional)")}
                  onChangeText={(url) => updateEvidence(index, (current) => ({ ...current, url }))}
                />
                <Button
                  size="compact"
                  label={gt("Remove")}
                  disabled={saving}
                  onPress={() =>
                    setDraft((current) => ({
                      ...current,
                      evidence: current.evidence.filter(
                        (_entry, entryIndex) => entryIndex !== index,
                      ),
                    }))
                  }
                />
              </View>
            ))
          )}
          {issue !== null && touched ? (
            <Text className="text-sm text-danger-foreground">
              {suggestionDraftIssueText(issue, gt)}
            </Text>
          ) : null}
        </View>
        <View className="flex-row flex-wrap gap-2 border-t border-border-subtle px-4 py-3">
          <Button size="compact" label={gt("Cancel")} disabled={saving} onPress={onCancel} />
          <Button
            size="compact"
            tone="primary"
            label={
              saving
                ? gt("Saving…")
                : suggestion === null
                  ? gt("Create suggestion")
                  : gt("Save suggestion")
            }
            loading={saving}
            disabled={saving || !canSave || issue !== null}
            onPress={() => void submit()}
          />
        </View>
      </SettingsSection>
      {error ? <Notice tone="danger" message={error} /> : null}
    </>
  );
}

function BotSuggestionConvertForm({
  environmentId,
  suggestion,
  onCancel,
  onSavingChange,
  onConverted,
}: {
  readonly environmentId: EnvironmentId;
  readonly suggestion: BotSuggestion;
  readonly onCancel: () => void;
  readonly onSavingChange: (saving: boolean) => void;
  readonly onConverted: (result: BotSuggestionConvertResult) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const canConvert = useAtomValue(
    serverEnvironment.botsSuggestionConvert.permissionAtom(environmentId),
  );
  const convertSuggestion = useAtomCommand(serverEnvironment.botsSuggestionConvert, {
    label: "bot suggestion convert",
    reportFailure: false,
  });
  const [draft, setDraftState] = useState<BotSuggestionConvertDraft>(() =>
    botSuggestionConvertDraftFromSuggestion(
      suggestion,
      suggestion.suggestedActionKind === "start_thread" ? "thread" : "item",
    ),
  );
  const [saving, setSavingState] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef<string | null>(null);
  const issue = botSuggestionConvertIssue(draft);
  const setSaving = (next: boolean) => {
    setSavingState(next);
    onSavingChange(next);
  };
  const setDraft = (update: (current: BotSuggestionConvertDraft) => BotSuggestionConvertDraft) => {
    requestId.current = null;
    setDraftState(update);
  };

  const submit = async () => {
    if (
      saving ||
      !canConvert ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    if (issue !== null) {
      setError(convertIssueText(issue, gt));
      return;
    }
    const clientRequestId = requestId.current ?? uuidv4();
    requestId.current = clientRequestId;
    const input = botSuggestionConvertInputFromDraft(
      suggestion.id,
      draft,
      clientRequestId ?? undefined,
    );
    if (input === null) {
      setError(gt("Check the conversion fields."));
      return;
    }
    setSaving(true);
    setError(null);
    const result = await convertSuggestion({ environmentId, input });
    setSaving(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(describeFailure(squashAtomCommandFailure(result), m));
      }
      return;
    }
    onConverted(result.value);
  };

  return (
    <>
      <SettingsSection title={gt("Convert suggestion")}>
        <View className="gap-2 px-4 py-3">
          <Text className="text-sm text-foreground-muted">{suggestion.title}</Text>
          <Text className="text-sm text-foreground-muted">
            <T>Convert to</T>
          </Text>
          <View className="flex-row flex-wrap gap-2">
            {(["item", "thread"] as const).map((target) => (
              <SettingsChoiceChip
                key={target}
                label={target === "item" ? gt("Item") : gt("Thread")}
                selected={draft.target === target}
                disabled={saving}
                onPress={() => setDraft((current) => ({ ...current, target }))}
              />
            ))}
          </View>
          {draft.target === "item" ? (
            <>
              <Text className="text-sm text-foreground-muted">
                <T>Title</T>
              </Text>
              <AppTextInput
                accessibilityLabel={gt("Item title")}
                value={draft.title}
                editable={!saving}
                onChangeText={(title) => setDraft((current) => ({ ...current, title }))}
              />
              <Text className="text-sm text-foreground-muted">
                <T>Body</T>
              </Text>
              <AppTextInput
                accessibilityLabel={gt("Item body")}
                value={draft.body}
                editable={!saving}
                multiline
                textAlignVertical="top"
                className="min-h-20"
                onChangeText={(body) => setDraft((current) => ({ ...current, body }))}
              />
            </>
          ) : (
            <Text className="text-sm text-foreground-muted">
              <T>
                Starts a new thread using this suggestion's title, summary, and suggested action.
              </T>
            </Text>
          )}
          {issue !== null ? (
            <Text className="text-sm text-danger-foreground">{convertIssueText(issue, gt)}</Text>
          ) : null}
        </View>
        <View className="flex-row flex-wrap gap-2 border-t border-border-subtle px-4 py-3">
          <Button size="compact" label={gt("Cancel")} disabled={saving} onPress={onCancel} />
          <Button
            size="compact"
            tone="primary"
            label={
              saving
                ? gt("Converting…")
                : draft.target === "item"
                  ? gt("Convert to item")
                  : gt("Convert to thread")
            }
            loading={saving}
            disabled={saving || !canConvert || issue !== null}
            onPress={() => void submit()}
          />
        </View>
      </SettingsSection>
      {error ? <Notice tone="danger" message={error} /> : null}
    </>
  );
}

export function BotUpkeepSection({
  environmentId,
  botId,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const upkeepQuery = useEnvironmentQuery(
    serverEnvironment.botsUpkeepGet({ environmentId, input: { botId } }),
  );
  const memoryQuery = useEnvironmentQuery(
    serverEnvironment.botHomeFile({ environmentId, input: { botId, kind: "memory" } }),
  );
  const revisionsQuery = useEnvironmentQuery(
    serverEnvironment.botHomeFileRevisions({ environmentId, input: { botId, kind: "memory" } }),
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
  const [notice, setNotice] = useState<string | null>(null);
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
  const canUndoRevision =
    latestRevision !== undefined &&
    latestRevision.source === "agent" &&
    latestRevision.revision > 1 &&
    memory !== null &&
    view?.status.lastAppliedRevision !== undefined &&
    view.status.lastAppliedRevision === memory.revision;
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

  const describeFailureMessage = (cause: unknown) => {
    if (isRevisionConflict(cause)) {
      setConflict(true);
      return gt(
        "memory.md changed since you loaded it. Reload the latest memory before applying again.",
      );
    }
    return cause instanceof Error
      ? (errorDisplayMessage(cause, m) ?? cause.message)
      : String(cause);
  };

  const runCheck = async () => {
    if (
      busy !== null ||
      conflict ||
      !canRun ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    setBusy("run");
    setError(null);
    setNotice(null);
    setRunResult(null);
    setApplyResult(null);
    setUndoResult(null);
    const result = await runUpkeep({
      environmentId,
      input: { botId, trigger: "manual" },
    });
    setBusy(null);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(describeFailureMessage(squashAtomCommandFailure(result)));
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
      busy !== null ||
      conflict ||
      !canApply ||
      memory === null ||
      proposalIssue !== null ||
      !proposalChanged ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    const clientRequestId = applyRequestId.current ?? uuidv4();
    applyRequestId.current = clientRequestId;
    setBusy("apply");
    setError(null);
    setApplyResult(null);
    setUndoResult(null);
    setRunResult(null);
    setNotice(null);
    const result = await applyUpkeep({
      environmentId,
      input: {
        botId,
        content: proposal,
        expectedRevision: memory.revision,
        clientRequestId,
      },
    });
    setBusy(null);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(describeFailureMessage(squashAtomCommandFailure(result)));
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
    if (busy !== null || conflict || !canUndo || !canUndoRevision || memory === null) return;
    if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) return;
    setBusy("undo");
    setError(null);
    setUndoResult(null);
    setApplyResult(null);
    setNotice(null);
    const result = await undoUpkeep({
      environmentId,
      input: { botId, expectedRevision: memory.revision },
    });
    setBusy(null);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(describeFailureMessage(squashAtomCommandFailure(result)));
      }
      return;
    }
    setUndoResult(result.value);
    refreshAll();
  };

  const askApply = () => {
    if (
      busy !== null ||
      conflict ||
      !canApply ||
      memory === null ||
      proposalIssue !== null ||
      !proposalChanged
    ) {
      return;
    }
    Dialog.confirm({
      title: gt("Apply this memory proposal?"),
      message: gt("memory.md will be rewritten and soul.md will not change."),
      confirmText: gt("Apply proposal"),
      onConfirm: () => void applyProposal(),
    });
  };

  const askUndo = () => {
    if (busy !== null || conflict || !canUndo || !canUndoRevision || memory === null) return;
    Dialog.confirm({
      title: gt("Undo the last memory upkeep?"),
      message: gt("memory.md will be restored from the previous revision."),
      confirmText: gt("Undo last upkeep"),
      destructive: true,
      onConfirm: () => void undo(),
    });
  };

  return (
    <>
      <SettingsSection
        title={gt("Memory upkeep")}
        footer={gt(
          "Periodically tidy memory.md from recent conversations. soul.md is never changed.",
        )}
      >
        {upkeepQuery.error ? (
          <View className="gap-2 p-4">
            <Text className="text-base text-danger-foreground">{upkeepQuery.error}</Text>
            <View className="flex-row flex-wrap gap-2">
              <Button
                size="compact"
                label={busy === "run" ? gt("Checking…") : gt("Run check")}
                loading={busy === "run"}
                disabled={busy !== null || !canRun || conflict}
                onPress={() => void runCheck()}
              />
              <Button
                size="compact"
                label={gt("Retry")}
                disabled={busy !== null}
                onPress={() => upkeepQuery.refresh()}
              />
            </View>
          </View>
        ) : !view ? (
          <Text className="p-4 text-base text-foreground-muted">
            <T>Loading memory upkeep…</T>
          </Text>
        ) : (
          <>
            <BotUpkeepConfigForm
              key={`${view.botId}:${JSON.stringify(view.config)}`}
              environmentId={environmentId}
              botId={botId}
              view={view}
              onEdited={() => setNotice(null)}
              onSaved={() => {
                setNotice(gt("Memory upkeep settings saved."));
                upkeepQuery.refresh();
              }}
            />
            <View className="gap-1 border-t border-border-subtle px-4 py-3">
              <Text className="text-sm text-foreground-muted">
                {lastRun
                  ? `${m(AUTOMATION_STATUS_LABELS[lastRun.status])}${lastRun.at ? ` · ${gt("Last run {time}", { time: dateFormat.format(new Date(lastRun.at)) })}` : ""}`
                  : m(AUTOMATION_STATUS_LABELS.never)}
              </Text>
              {view.status.lastAppliedRevision !== undefined ? (
                <Text className="text-sm text-foreground-muted">
                  {gt("Last applied revision {revision}", {
                    revision: view.status.lastAppliedRevision,
                  })}
                </Text>
              ) : null}
              {view.nextRunAt ? (
                <Text className="text-sm text-foreground-muted">
                  {gt("Next run {time}", {
                    time: dateFormat.format(new Date(view.nextRunAt)),
                  })}
                </Text>
              ) : null}
              {lastReasonCode ? (
                <Text className="text-sm text-foreground-muted">
                  {m(AUTOMATION_REASON_LABELS[lastReasonCode])}
                </Text>
              ) : lastRun?.reason ? (
                <Text className="text-sm text-foreground-muted">{lastRun.reason}</Text>
              ) : null}
            </View>
            <View className="border-t border-border-subtle px-4 py-3">
              <Button
                size="compact"
                label={busy === "run" ? gt("Checking…") : gt("Run check")}
                loading={busy === "run"}
                disabled={busy !== null || !canRun || conflict}
                onPress={() => void runCheck()}
              />
            </View>
          </>
        )}
      </SettingsSection>
      {notice ? <Notice message={notice} /> : null}
      {runResult ? (
        <Notice
          tone={runResult.status === "failed" ? "danger" : "default"}
          message={`${m(AUTOMATION_STATUS_LABELS[runResult.status])} · ${
            runResult.reason === "proposal_required"
              ? gt("A memory proposal is needed.")
              : runResult.reason === "no_new_conversations"
                ? gt("No new conversations to summarize.")
                : runResult.applied
                  ? gt("Memory proposal applied.")
                  : gt("No changes were applied.")
          }${runReasonCode ? ` · ${m(AUTOMATION_REASON_LABELS[runReasonCode])}` : runResult.reason ? ` · ${runResult.reason}` : ""}`}
        />
      ) : null}
      <SettingsSection title={gt("Memory proposal")}>
        <View className="gap-2 px-4 py-3">
          <Text className="text-sm text-foreground-muted">
            {memory
              ? gt("Current memory is revision {revision}.", { revision: memory.revision })
              : memoryQuery.error
                ? null
                : gt("Loading current memory…")}
          </Text>
          {memoryQuery.error ? (
            <View className="flex-row flex-wrap items-center gap-2">
              <Text className="text-sm text-danger-foreground">{memoryQuery.error}</Text>
              <Button
                size="compact"
                label={gt("Retry")}
                disabled={busy !== null}
                onPress={() => memoryQuery.refresh()}
              />
            </View>
          ) : null}
          <Button
            size="compact"
            label={gt("Use current memory")}
            disabled={!memory || busy !== null || conflict || !canApply}
            onPress={() => {
              if (memory) {
                prefilledProposal.current = memory.content;
                setProposal(memory.content);
                applyRequestId.current = null;
              }
            }}
          />
          <Text className="self-end text-sm text-foreground-muted">
            {`${proposalCount} / ${BOT_MEMORY_MAX_CHARS}`}
          </Text>
          <AppTextInput
            accessibilityLabel={gt("Proposed memory.md")}
            value={proposal}
            editable={canApply && busy === null}
            multiline
            textAlignVertical="top"
            placeholder={gt("Paste or write the proposed memory.md content…")}
            className="min-h-32"
            onChangeText={(value) => {
              applyRequestId.current = null;
              setProposal(value);
            }}
          />
          {proposalIssue !== null && proposal.length > 0 ? (
            <Text className="text-sm text-danger-foreground">
              {proposalIssueText(proposalIssue, gt)}
            </Text>
          ) : memory && !proposalChanged && proposal.length > 0 ? (
            <Text className="text-sm text-foreground-muted">
              <T>The proposal matches the current memory.</T>
            </Text>
          ) : proposal.length > 0 ? (
            <View className="gap-1">
              <Text className="text-sm text-foreground-muted">
                <T>Proposal preview</T>
              </Text>
              <Text className="rounded-2xl border border-border-subtle p-3 text-sm text-foreground">
                {proposal}
              </Text>
            </View>
          ) : null}
        </View>
        <View className="flex-row flex-wrap gap-2 border-t border-border-subtle px-4 py-3">
          <Button
            size="compact"
            label={busy === "undo" ? gt("Undoing…") : gt("Undo last upkeep")}
            loading={busy === "undo"}
            disabled={busy !== null || conflict || !canUndo || !canUndoRevision}
            onPress={askUndo}
          />
          <Button
            size="compact"
            tone="primary"
            label={busy === "apply" ? gt("Applying…") : gt("Apply proposal")}
            loading={busy === "apply"}
            disabled={
              busy !== null ||
              conflict ||
              !canApply ||
              memory === null ||
              proposalIssue !== null ||
              !proposalChanged
            }
            onPress={askApply}
          />
        </View>
      </SettingsSection>
      {applyResult ? (
        <Notice
          tone={applyResult.status === "failed" ? "danger" : "default"}
          message={`${m(AUTOMATION_STATUS_LABELS[applyResult.status])} · ${
            applyResult.applied && applyResult.memory
              ? gt("Memory updated to revision {revision}.", {
                  revision: applyResult.memory.revision,
                })
              : applyResult.status === "succeeded"
                ? gt("No changes were applied.")
                : ""
          }${applyReasonCode ? ` · ${m(AUTOMATION_REASON_LABELS[applyReasonCode])}` : applyResult.reason ? ` · ${applyResult.reason}` : ""}`}
        />
      ) : null}
      {undoResult ? (
        <Notice
          message={`${gt("Memory restored")} · ${gt("Restored revision {from} as revision {to}.", {
            from: undoResult.restoredFromRevision,
            to: undoResult.memory.revision,
          })}`}
        />
      ) : null}
      {error ? (
        <View className="gap-2 px-1">
          <Notice tone="danger" message={error} />
          {conflict ? (
            <Button
              size="compact"
              label={gt("Reload memory")}
              disabled={busy !== null}
              onPress={() => {
                setError(null);
                setConflict(false);
                refreshAll();
              }}
            />
          ) : null}
        </View>
      ) : null}
      <SettingsSection title={gt("Memory revision history")}>
        {revisionsQuery.error ? (
          <Text className="p-4 text-base text-danger-foreground">{revisionsQuery.error}</Text>
        ) : revisions === undefined ? (
          <Text className="p-4 text-base text-foreground-muted">
            <T>Loading revisions…</T>
          </Text>
        ) : revisions.length === 0 ? (
          <Text className="p-4 text-base text-foreground-muted">
            <T>No memory revisions yet.</T>
          </Text>
        ) : (
          revisions.slice(0, 4).map((revision) => (
            <View key={revision.revision} className="gap-1 border-t border-border-subtle px-4 py-3">
              <Text className="text-base text-foreground">
                {gt("Revision {revision}", { revision: revision.revision })}
              </Text>
              <Text className="text-sm text-foreground-muted">
                {`${revision.source === "user" ? gt("User", { $context: "bot home file revision source" }) : gt("Agent", { $context: "bot home file revision source" })} · ${dateFormat.format(new Date(revision.createdAt))}`}
              </Text>
            </View>
          ))
        )}
      </SettingsSection>
    </>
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
  readonly botId: BotId;
  readonly view: BotUpkeepView;
  readonly onEdited: () => void;
  readonly onSaved: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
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
        setError(describeFailure(squashAtomCommandFailure(result), m));
      }
      return;
    }
    onSaved();
  };

  const summary =
    !draft.enabled || draft.frequency === "off"
      ? gt("Memory upkeep is off.")
      : draft.frequency === "daily"
        ? gt("Runs daily at {time}.", { time: formatBotHour(draft.hour) })
        : gt("Runs every {weekday} at {time}.", {
            weekday: m(WEEKDAY_LABELS[draft.weekday] ?? msg("Day")),
            time: formatBotHour(draft.hour),
          });

  return (
    <>
      <SettingsSwitchRow
        label={gt("Enabled")}
        subtitle={summary}
        value={draft.enabled}
        disabled={saving || !canSet}
        onValueChange={(enabled) => setDraft((current) => ({ ...current, enabled }))}
      />
      <View className="gap-2 border-t border-border-subtle px-4 py-3">
        <Text className="text-sm text-foreground-muted">
          <T>Frequency</T>
        </Text>
        <View className="flex-row flex-wrap gap-2">
          {UPKEEP_FREQUENCIES.map((frequency) => (
            <SettingsChoiceChip
              key={frequency}
              label={m(UPKEEP_FREQUENCY_LABELS[frequency])}
              selected={draft.frequency === frequency}
              disabled={saving || !canSet}
              onPress={() => setDraft((current) => ({ ...current, frequency }))}
            />
          ))}
        </View>
      </View>
      <BotStepperRow
        label={gt("Hour")}
        value={formatBotHour(draft.hour)}
        disabled={saving || !canSet}
        canDecrease={draft.hour > 0}
        canIncrease={draft.hour < 23}
        onDecrease={() =>
          setDraft((current) => ({ ...current, hour: Math.max(0, current.hour - 1) }))
        }
        onIncrease={() =>
          setDraft((current) => ({ ...current, hour: Math.min(23, current.hour + 1) }))
        }
      />
      {draft.frequency === "weekly" ? (
        <View className="gap-2 border-t border-border-subtle px-4 py-3">
          <Text className="text-sm text-foreground-muted">
            <T>Weekday</T>
          </Text>
          <View className="flex-row flex-wrap gap-2">
            {WEEKDAY_ORDER.map((day) => (
              <SettingsChoiceChip
                key={day}
                label={m(WEEKDAY_LABELS[day] ?? msg("Day"))}
                selected={draft.weekday === day}
                disabled={saving || !canSet}
                onPress={() => setDraft((current) => ({ ...current, weekday: day }))}
              />
            ))}
          </View>
        </View>
      ) : null}
      <View className="gap-2 border-t border-border-subtle px-4 py-3">
        {issue ? (
          <Text className="text-sm text-danger-foreground">{issueText(issue, gt)}</Text>
        ) : null}
        {!canSet ? (
          <Text className="text-sm text-foreground-muted">
            <T>You don't have permission to change memory upkeep settings.</T>
          </Text>
        ) : null}
        <Button
          size="compact"
          tone="primary"
          label={saving ? gt("Saving…") : gt("Save")}
          loading={saving}
          disabled={saving || !canSet || issue !== null || !changed}
          onPress={() => void save()}
        />
      </View>
      {error ? <Notice tone="danger" message={error} /> : null}
    </>
  );
}

export function BotSkillsSection({
  environmentId,
  botId,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const skillsQuery = useEnvironmentQuery(
    serverEnvironment.botsSkillsList({ environmentId, input: { botId } }),
  );
  const canDelete = useAtomValue(serverEnvironment.botsSkillDelete.permissionAtom(environmentId));
  const canWrite = useAtomValue(serverEnvironment.botsSkillWrite.permissionAtom(environmentId));
  const deleteSkill = useAtomCommand(serverEnvironment.botsSkillDelete, {
    label: "bot skill delete",
    reportFailure: false,
  });
  const [editing, setEditing] = useState<
    | { readonly key: number; readonly kind: "new" }
    | { readonly key: number; readonly kind: "edit"; readonly skill: BotSkillSummary }
    | null
  >(null);
  const [savingEditorKey, setSavingEditorKey] = useState<number | null>(null);
  const editorKeyRef = useRef(0);
  const activeEditorKeyRef = useRef<number | null>(null);
  const [busyName, setBusyName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const numberFormat = new Intl.NumberFormat(locale);
  const skills = skillsQuery.data?.skills ?? [];
  const listLoaded = skillsQuery.data !== null && skillsQuery.error === null;
  const existingNames = listLoaded ? skills.map((skill) => skill.name) : null;
  const actionsLocked = busyName !== null || editing !== null || savingEditorKey !== null;

  const openEditor = (
    next: { readonly kind: "new" } | { readonly kind: "edit"; readonly skill: BotSkillSummary },
  ) => {
    if (activeEditorKeyRef.current !== null || busyName !== null) return;
    const key = editorKeyRef.current + 1;
    editorKeyRef.current = key;
    activeEditorKeyRef.current = key;
    setError(null);
    setNotice(null);
    setEditing({ ...next, key });
  };

  const closeEditor = (key: number) => {
    if (activeEditorKeyRef.current !== key) return false;
    activeEditorKeyRef.current = null;
    setSavingEditorKey((current) => (current === key ? null : current));
    setEditing(null);
    return true;
  };

  const handleEditorSavingChange = (key: number, saving: boolean) => {
    if (activeEditorKeyRef.current !== key) return;
    setSavingEditorKey((current) => (saving ? key : current === key ? null : current));
  };

  const remove = async (skill: BotSkillSummary) => {
    if (
      busyName !== null ||
      activeEditorKeyRef.current !== null ||
      !canDelete ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    setBusyName(skill.name);
    setError(null);
    setNotice(null);
    const result = await deleteSkill({
      environmentId,
      input: { botId, name: skill.name },
    });
    setBusyName(null);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(describeFailure(squashAtomCommandFailure(result), m));
      }
      return;
    }
    setNotice(gt("Skill deleted."));
    if (editing?.kind === "edit" && editing.skill.name === skill.name) {
      closeEditor(editing.key);
    }
    skillsQuery.refresh();
  };

  const askRemove = (skill: BotSkillSummary) => {
    if (busyName !== null || activeEditorKeyRef.current !== null || !canDelete) return;
    Dialog.confirm({
      title: gt('Delete skill "{name}"?', { name: skill.name }),
      message: gt("This cannot be undone."),
      confirmText: gt("Delete"),
      destructive: true,
      onConfirm: () => void remove(skill),
    });
  };

  return (
    <>
      <SettingsSection
        title={gt("Skills")}
        footer={gt("Markdown skills this bot can load into its context.")}
      >
        <View className="flex-row items-center justify-between gap-3 px-4 py-3">
          <Text className="min-w-0 flex-1 text-sm text-foreground-muted">
            {skillsQuery.data
              ? gt("Skills revision {revision}", { revision: skillsQuery.data.revision })
              : gt("Loading skills…")}
          </Text>
          <Button
            size="compact"
            label={gt("New skill")}
            disabled={!canWrite || actionsLocked || !listLoaded}
            onPress={() => openEditor({ kind: "new" })}
          />
        </View>
        {skillsQuery.error ? (
          <Text className="p-4 text-base text-danger-foreground">{skillsQuery.error}</Text>
        ) : skillsQuery.data === null ? (
          <Text className="p-4 text-base text-foreground-muted">
            <T>Loading skills…</T>
          </Text>
        ) : skills.length === 0 ? (
          <Text className="p-4 text-base text-foreground-muted">
            <T>No skills yet. Add a skill to give this bot reusable instructions.</T>
          </Text>
        ) : (
          skills.map((skill) => {
            const busy = busyName === skill.name;
            return (
              <View key={skill.name} className="gap-2 border-t border-border-subtle px-4 py-3">
                <Text className="text-base font-t3-medium text-foreground">{skill.name}</Text>
                {skill.description ? (
                  <Text className="text-sm text-foreground-muted">{skill.description}</Text>
                ) : null}
                <Text className="text-sm text-foreground-muted">
                  {`${skill.path} · ${gt("{bytes} B", { bytes: numberFormat.format(skill.bytes) })}`}
                </Text>
                <View className="flex-row flex-wrap gap-2">
                  <Button
                    size="compact"
                    label={gt("Edit")}
                    disabled={busy || actionsLocked || !canWrite}
                    onPress={() => openEditor({ kind: "edit", skill })}
                  />
                  <Button
                    size="compact"
                    label={gt("Delete")}
                    disabled={busy || actionsLocked || !canDelete}
                    onPress={() => askRemove(skill)}
                  />
                </View>
              </View>
            );
          })
        )}
      </SettingsSection>
      {editing?.kind === "new" ? (
        <BotSkillEditor
          key={editing.key}
          environmentId={environmentId}
          botId={botId}
          skill={null}
          existingNames={existingNames}
          listError={skillsQuery.error}
          onCancel={() => closeEditor(editing.key)}
          onSavingChange={(saving) => handleEditorSavingChange(editing.key, saving)}
          onSaved={() => {
            skillsQuery.refresh();
            if (activeEditorKeyRef.current !== editing.key) return;
            setNotice(gt("Skill saved."));
            closeEditor(editing.key);
          }}
        />
      ) : null}
      {editing?.kind === "edit" ? (
        <BotSkillEditor
          key={editing.key}
          environmentId={environmentId}
          botId={botId}
          skill={editing.skill}
          existingNames={[]}
          listError={null}
          onCancel={() => closeEditor(editing.key)}
          onSavingChange={(saving) => handleEditorSavingChange(editing.key, saving)}
          onSaved={() => {
            skillsQuery.refresh();
            if (activeEditorKeyRef.current !== editing.key) return;
            setNotice(gt("Skill saved."));
            closeEditor(editing.key);
          }}
        />
      ) : null}
      {notice ? <Notice message={notice} /> : null}
      {error ? <Notice tone="danger" message={error} /> : null}
    </>
  );
}

function BotSkillEditor({
  environmentId,
  botId,
  skill,
  existingNames,
  listError,
  onCancel,
  onSavingChange,
  onSaved,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
  readonly skill: BotSkillSummary | null;
  readonly existingNames: ReadonlyArray<string> | null;
  readonly listError: string | null;
  readonly onCancel: () => void;
  readonly onSavingChange: (saving: boolean) => void;
  readonly onSaved: () => void;
}) {
  const gt = useGT();
  const skillQuery = useEnvironmentQuery(
    skill === null
      ? null
      : serverEnvironment.botsSkillRead({ environmentId, input: { botId, name: skill.name } }),
  );
  const read = skillQuery.data;
  if (skill !== null && (skillQuery.error || read === null)) {
    return (
      <SettingsSection title={gt("Edit skill")}>
        <View className="gap-2 px-4 py-3">
          <Text className="text-sm text-foreground-muted">{skill.name}</Text>
          {skillQuery.error ? (
            <Text className="text-sm text-danger-foreground">{skillQuery.error}</Text>
          ) : (
            <Text className="text-sm text-foreground-muted">
              <T>Loading skill…</T>
            </Text>
          )}
          <Button size="compact" label={gt("Cancel")} onPress={onCancel} />
        </View>
      </SettingsSection>
    );
  }
  return (
    <BotSkillEditorForm
      key={`${skill?.name ?? "new"}:${read?.revision ?? 0}`}
      environmentId={environmentId}
      botId={botId}
      initialName={skill?.name ?? ""}
      initialContent={read?.content ?? ""}
      revision={read?.revision ?? null}
      existingNames={skill === null ? existingNames : []}
      listError={skill === null ? listError : null}
      onCancel={onCancel}
      onSavingChange={onSavingChange}
      onSaved={onSaved}
    />
  );
}

function BotSkillEditorForm({
  environmentId,
  botId,
  initialName,
  initialContent,
  revision,
  existingNames,
  listError,
  onCancel,
  onSavingChange,
  onSaved,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
  readonly initialName: string;
  readonly initialContent: string;
  readonly revision: number | null;
  readonly existingNames: ReadonlyArray<string> | null;
  readonly listError: string | null;
  readonly onCancel: () => void;
  readonly onSavingChange: (saving: boolean) => void;
  readonly onSaved: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const canWrite = useAtomValue(serverEnvironment.botsSkillWrite.permissionAtom(environmentId));
  const writeSkill = useAtomCommand(serverEnvironment.botsSkillWrite, {
    label: "bot skill write",
    reportFailure: false,
  });
  const [name, setName] = useState(initialName);
  const [content, setContent] = useState(initialContent);
  const [saving, setSavingState] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const editing = revision !== null;
  const listLoaded = existingNames !== null;
  const issue = botSkillDraftIssue({ name, content }, existingNames ?? []);
  const stats = botSkillContentStats(content);
  const numberFormat = new Intl.NumberFormat(locale);
  const dirty = editing ? content !== initialContent : name.trim().length > 0 || content.length > 0;
  const setSaving = (next: boolean) => {
    setSavingState(next);
    onSavingChange(next);
  };

  const save = async () => {
    if (
      saving ||
      !canWrite ||
      existingNames === null ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    const input = botSkillDraftToWriteInput(botId, { name, content }, existingNames);
    if (input === null || issue !== null) {
      if (issue !== null) setError(skillIssueText(issue, gt));
      return;
    }
    setSaving(true);
    setError(null);
    const result = await writeSkill({ environmentId, input });
    setSaving(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(describeFailure(squashAtomCommandFailure(result), m));
      }
      return;
    }
    onSaved();
  };

  return (
    <>
      <SettingsSection title={editing ? gt("Edit skill") : gt("New skill")}>
        <View className="gap-2 px-4 py-3">
          <Text className="text-sm text-foreground-muted">
            <T>Skills are markdown files stored under this bot's home.</T>
          </Text>
          <Text className="text-sm text-foreground-muted">
            <T>Name</T>
          </Text>
          <AppTextInput
            accessibilityLabel={gt("Skill name")}
            value={name}
            editable={!editing && !saving}
            placeholder={gt("e.g. review-checklist")}
            onChangeText={setName}
          />
          <Text className="self-end text-sm text-foreground-muted">
            {`${numberFormat.format(stats.chars)} / ${numberFormat.format(BOT_SKILL_FILE_MAX_CHARS)} · ${numberFormat.format(stats.bytes)} / ${numberFormat.format(BOT_SKILL_FILE_MAX_BYTES)} B`}
          </Text>
          <AppTextInput
            accessibilityLabel={gt("Skill content")}
            value={content}
            editable={canWrite && !saving}
            multiline
            textAlignVertical="top"
            placeholder={gt("Markdown instructions with optional YAML frontmatter")}
            className="min-h-40"
            onChangeText={setContent}
          />
          {!editing && !listLoaded ? (
            listError ? (
              <Text className="text-sm text-danger-foreground">{listError}</Text>
            ) : (
              <Text className="text-sm text-foreground-muted">
                <T>Loading skills…</T>
              </Text>
            )
          ) : null}
          {issue !== null && dirty && listLoaded ? (
            <Text className="text-sm text-danger-foreground">{skillIssueText(issue, gt)}</Text>
          ) : null}
          {revision !== null ? (
            <Text className="text-sm text-foreground-muted">
              {gt("Revision {revision}", { revision })}
            </Text>
          ) : (
            <Text className="text-sm text-foreground-muted">
              {gt("Use up to {count} characters in the skill name.", {
                count: BOT_SKILL_NAME_MAX_CHARS,
              })}
            </Text>
          )}
          {!canWrite ? (
            <Text className="text-sm text-foreground-muted">
              <T>You don't have permission to edit skills.</T>
            </Text>
          ) : null}
        </View>
        <View className="flex-row flex-wrap gap-2 border-t border-border-subtle px-4 py-3">
          <Button size="compact" label={gt("Cancel")} disabled={saving} onPress={onCancel} />
          <Button
            size="compact"
            tone="primary"
            label={saving ? gt("Saving…") : editing ? gt("Save skill") : gt("Create skill")}
            loading={saving}
            disabled={
              saving ||
              !canWrite ||
              (editing ? issue !== null : !listLoaded || issue !== null) ||
              !dirty
            }
            onPress={() => void save()}
          />
        </View>
      </SettingsSection>
      {error ? <Notice tone="danger" message={error} /> : null}
    </>
  );
}

export function BotToolPolicySection({
  environmentId,
  botId,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
}) {
  const gt = useGT();
  const [notice, setNotice] = useState<string | null>(null);
  const policyQuery = useEnvironmentQuery(
    serverEnvironment.botsToolPolicyGet({ environmentId, input: { botId } }),
  );
  const result = policyQuery.data;
  return (
    <>
      <SettingsSection
        title={gt("Tool policy")}
        footer={gt(
          "Limits which T3 built-in MCP tools and capabilities this bot may use. Provider-native shell or file tools follow the bot's runtime permissions.",
        )}
      >
        {policyQuery.error ? (
          <Text className="p-4 text-base text-danger-foreground">{policyQuery.error}</Text>
        ) : !result ? (
          <Text className="p-4 text-base text-foreground-muted">
            <T>Loading tool policy…</T>
          </Text>
        ) : (
          <BotToolPolicyEditor
            key={`${result.botId}:${JSON.stringify(result.policy)}`}
            environmentId={environmentId}
            botId={botId}
            result={result}
            onEdited={() => setNotice(null)}
            onSaved={() => {
              setNotice(gt("Tool policy saved."));
              policyQuery.refresh();
            }}
          />
        )}
      </SettingsSection>
      {notice ? <Notice message={notice} /> : null}
    </>
  );
}

function BotToolPolicyEditor({
  environmentId,
  botId,
  result,
  onEdited,
  onSaved,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
  readonly result: BotToolPolicyResult;
  readonly onEdited: () => void;
  readonly onSaved: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const canSet = useAtomValue(serverEnvironment.botsToolPolicySet.permissionAtom(environmentId));
  const setToolPolicy = useAtomCommand(serverEnvironment.botsToolPolicySet, {
    label: "bot tool policy set",
    reportFailure: false,
  });
  const [draft, setDraftState] = useState<BotToolPolicyDraft>(() =>
    botToolPolicyDraftFromPolicy(result.policy),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const issue = botToolPolicyDraftIssue(draft);
  const changed = botToolPolicyDraftChanged(draft, result.policy);
  const setDraft = (update: (current: BotToolPolicyDraft) => BotToolPolicyDraft) => {
    onEdited();
    setDraftState(update);
  };

  const save = async () => {
    if (saving || !canSet || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
      return;
    }
    const policy = botToolPolicyDraftToPolicy(draft);
    if (policy === null) return;
    setSaving(true);
    setError(null);
    const response = await setToolPolicy({ environmentId, input: { botId, policy } });
    setSaving(false);
    if (response._tag === "Failure") {
      if (!isAtomCommandInterrupted(response)) {
        setError(describeFailure(squashAtomCommandFailure(response), m));
      }
      return;
    }
    onSaved();
  };

  const effective = result.effective;
  const effectiveAllowed = effective.allowedCapabilities
    .map((capability) => m(TOOL_CAPABILITY_LABELS[capability]))
    .join(", ");
  const effectiveDenied = effective.deniedCapabilities
    .map((capability) => m(TOOL_CAPABILITY_LABELS[capability]))
    .join(", ");

  return (
    <>
      <View className="gap-2 px-4 py-3">
        <Text className="text-sm text-foreground-muted">
          <T>Mode</T>
        </Text>
        <View className="flex-row flex-wrap gap-2">
          {(["inherit", "override"] as const).map((mode) => (
            <SettingsChoiceChip
              key={mode}
              label={m(TOOL_POLICY_MODE_LABELS[mode])}
              selected={draft.mode === mode}
              disabled={saving || !canSet}
              onPress={() => setDraft((current) => ({ ...current, mode }))}
            />
          ))}
        </View>
      </View>
      <SettingsSwitchRow
        label={gt("Read-only")}
        subtitle={gt("Block write actions for bot tools.")}
        value={draft.readOnly}
        disabled={saving || !canSet}
        onValueChange={(readOnly) => setDraft((current) => ({ ...current, readOnly }))}
      />
      <View className="gap-2 border-t border-border-subtle px-4 py-3">
        <Text className="text-sm text-foreground-muted">
          <T>Allowed capabilities</T>
        </Text>
        <View className="flex-row flex-wrap gap-2">
          {(["all", "custom"] as const).map((mode) => (
            <SettingsChoiceChip
              key={mode}
              label={mode === "all" ? gt("All capabilities") : gt("Selected capabilities")}
              selected={draft.allowedCapabilitiesMode === mode}
              disabled={saving || !canSet}
              onPress={() =>
                setDraft((current) => ({
                  ...current,
                  allowedCapabilitiesMode: mode,
                  ...(mode === "all" ? { allowedCapabilities: [] } : {}),
                }))
              }
            />
          ))}
        </View>
        {draft.allowedCapabilitiesMode === "custom" ? (
          <View className="flex-row flex-wrap gap-2">
            {BOT_TOOL_CAPABILITIES.map((capability) => {
              const selected = draft.allowedCapabilities.includes(capability);
              return (
                <SettingsChoiceChip
                  key={capability}
                  label={m(TOOL_CAPABILITY_LABELS[capability])}
                  selected={selected}
                  disabled={saving || !canSet}
                  onPress={() =>
                    setDraft((current) => ({
                      ...current,
                      allowedCapabilities: toggleBotCapability(
                        current.allowedCapabilities,
                        capability,
                      ),
                      deniedCapabilities: selected
                        ? current.deniedCapabilities
                        : current.deniedCapabilities.filter((value) => value !== capability),
                    }))
                  }
                />
              );
            })}
          </View>
        ) : null}
      </View>
      <View className="gap-2 border-t border-border-subtle px-4 py-3">
        <Text className="text-sm text-foreground-muted">
          <T>Denied capabilities</T>
        </Text>
        <View className="flex-row flex-wrap gap-2">
          {BOT_TOOL_CAPABILITIES.map((capability) => {
            const selected = draft.deniedCapabilities.includes(capability);
            const blockedByAllowList =
              draft.allowedCapabilitiesMode === "custom" &&
              draft.allowedCapabilities.includes(capability);
            return (
              <SettingsChoiceChip
                key={capability}
                label={m(TOOL_CAPABILITY_LABELS[capability])}
                selected={selected}
                disabled={saving || !canSet || blockedByAllowList}
                onPress={() =>
                  setDraft((current) => ({
                    ...current,
                    deniedCapabilities: toggleBotCapability(current.deniedCapabilities, capability),
                  }))
                }
              />
            );
          })}
        </View>
      </View>
      <View className="gap-2 border-t border-border-subtle px-4 py-3">
        <Text className="text-sm text-foreground-muted">
          <T>Allowed tools</T>
        </Text>
        <AppTextInput
          accessibilityLabel={gt("Allowed tools")}
          value={draft.allowedTools}
          editable={canSet && !saving}
          multiline
          textAlignVertical="top"
          placeholder={gt("One tool name per line")}
          className="min-h-16"
          onChangeText={(allowedTools) => setDraft((current) => ({ ...current, allowedTools }))}
        />
        <Text className="text-sm text-foreground-muted">
          <T>Allowed MCP servers</T>
        </Text>
        <AppTextInput
          accessibilityLabel={gt("Allowed MCP servers")}
          value={draft.allowedMcpServers}
          editable={canSet && !saving}
          multiline
          textAlignVertical="top"
          placeholder={gt("One server name per line")}
          className="min-h-16"
          onChangeText={(allowedMcpServers) =>
            setDraft((current) => ({ ...current, allowedMcpServers }))
          }
        />
      </View>
      <View className="gap-2 border-t border-border-subtle px-4 py-3">
        <Text className="text-sm text-foreground-muted">
          <T>Effective policy</T>
        </Text>
        <Text className="text-sm text-foreground">
          {`${m(TOOL_POLICY_MODE_LABELS[effective.mode])}${effective.readOnly ? ` · ${gt("Read-only")}` : ""}`}
        </Text>
        <Text className="text-sm text-foreground">
          {`${gt("Allowed:")} ${effectiveAllowed.length > 0 ? effectiveAllowed : gt("None")}`}
        </Text>
        {effective.deniedCapabilities.length > 0 ? (
          <Text className="text-sm text-foreground">{`${gt("Denied:")} ${effectiveDenied}`}</Text>
        ) : null}
        {effective.allowedTools ? (
          <Text className="text-sm text-foreground">
            {`${gt("Allowed tools:")} ${effective.allowedTools.join(", ")}`}
          </Text>
        ) : null}
        {effective.allowedMcpServers ? (
          <Text className="text-sm text-foreground">
            {`${gt("Allowed MCP servers:")} ${effective.allowedMcpServers.join(", ")}`}
          </Text>
        ) : null}
        <Text className="text-sm text-foreground-muted">
          <T>Enforced by T3</T>
        </Text>
        {result.enforcement.enforced.map((line) => (
          <Text key={line} className="text-sm text-foreground-muted">
            {`· ${line}`}
          </Text>
        ))}
        <Text className="text-sm text-foreground-muted">
          <T>Depends on provider sandbox</T>
        </Text>
        {result.enforcement.sandboxDependent.map((line) => (
          <Text key={line} className="text-sm text-foreground-muted">
            {`· ${line}`}
          </Text>
        ))}
        {issue ? (
          <Text className="text-sm text-danger-foreground">{toolPolicyIssueText(issue, gt)}</Text>
        ) : null}
        {!canSet ? (
          <Text className="text-sm text-foreground-muted">
            <T>You don't have permission to change the tool policy.</T>
          </Text>
        ) : null}
        <View className="flex-row flex-wrap gap-2 pt-1">
          <Button
            size="compact"
            label={gt("Reset")}
            disabled={saving || !changed}
            onPress={() => {
              setError(null);
              onEdited();
              setDraftState(botToolPolicyDraftFromPolicy(result.policy));
            }}
          />
          <Button
            size="compact"
            tone="primary"
            label={saving ? gt("Saving…") : gt("Save policy")}
            loading={saving}
            disabled={saving || !canSet || issue !== null || !changed}
            onPress={() => void save()}
          />
        </View>
      </View>
      {error ? <Notice tone="danger" message={error} /> : null}
    </>
  );
}
