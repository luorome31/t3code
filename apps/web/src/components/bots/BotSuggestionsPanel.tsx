import {
  botSuggestionCanConvert,
  botSuggestionCanDismiss,
  botSuggestionConvertedTarget,
  botSuggestionEvidenceLabel,
  groupBotSuggestions,
} from "@t3tools/client-runtime/bots";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  type Bot,
  type BotSuggestion,
  type BotSuggestionConvertResult,
  type BotSuggestionEvidenceKind,
  type BotSuggestionCreateInput,
  type EnvironmentId,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { msg, T, useGT, useLocale, useMessages } from "gt-react";
import {
  ArrowRightIcon,
  ExternalLinkIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  XIcon,
} from "lucide-react";
import { useRef, useState } from "react";
import { requestConfirmDialog } from "../../confirmDialog";
import { randomUUID } from "../../lib/utils";
import { useEnvironmentQuery } from "../../state/query";
import { readEnvironmentScope } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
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
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import {
  BOT_SUGGESTION_ACTION_KINDS,
  BOT_SUGGESTION_EVIDENCE_KINDS,
  botSuggestionCanEdit,
  botSuggestionConvertDraftFromSuggestion,
  botSuggestionConvertInputFromDraft,
  botSuggestionConvertIssue,
  botSuggestionCreateInputFromDraft,
  botSuggestionDraftFromSuggestion,
  botSuggestionDraftIssue,
  botSuggestionUpdateInputFromDraft,
  emptyBotSuggestionDraft,
  filterBotSuggestionsForPanel,
  type BotSuggestionConvertDraft,
  type BotSuggestionConvertIssue,
  type BotSuggestionDraft,
  type BotSuggestionDraftIssue,
  type BotSuggestionEvidenceDraft,
  type BotSuggestionFilter,
} from "./botIntelligence.logic";
import { BotFormField } from "./BotFormField";
import { botActionErrorText, botKeyedEntries } from "./botPanelHelpers";
import {
  BOT_SUGGESTION_ACTION_KIND_LABELS,
  BOT_SUGGESTION_EVIDENCE_KIND_LABELS,
  BOT_SUGGESTION_SOURCE_LABELS,
  BOT_SUGGESTION_STATUS_LABELS,
  botSuggestionStatusVariant,
} from "./botPanelLabels";

const FILTER_OPTIONS: ReadonlyArray<BotSuggestionFilter> = ["new", "dismissed", "converted", "all"];

const FILTER_LABELS: Record<BotSuggestionFilter, string> = {
  all: msg("All", { $context: "bot suggestion filter" }),
  new: msg("New", { $context: "bot suggestion status" }),
  dismissed: msg("Dismissed", { $context: "bot suggestion status" }),
  converted: msg("Converted", { $context: "bot suggestion status" }),
};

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

export function BotSuggestionsPanel({
  environmentId,
  bot,
  compact = false,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly compact?: boolean | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const suggestionsQuery = useEnvironmentQuery(
    serverEnvironment.botsSuggestionsSubscribe({
      environmentId,
      input: { botId: bot.id, limit: 200 },
    }),
    messages,
  );
  const canDismiss = useAtomValue(
    serverEnvironment.botsSuggestionDismiss.permissionAtom(environmentId),
  );
  const canConvert = useAtomValue(
    serverEnvironment.botsSuggestionConvert.permissionAtom(environmentId),
  );
  const canUpdate = useAtomValue(
    serverEnvironment.botsSuggestionUpdate.permissionAtom(environmentId),
  );
  const canCreate = useAtomValue(
    serverEnvironment.botsSuggestionCreate.permissionAtom(environmentId),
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
  const [busyId, setBusyId] = useState<string | null>(null);
  const [runningLookAround, setRunningLookAround] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dialog, setDialog] = useState<
    | { readonly kind: "create" }
    | { readonly kind: "edit"; readonly suggestion: BotSuggestion }
    | { readonly kind: "convert"; readonly suggestion: BotSuggestion }
    | null
  >(null);
  const [convertResult, setConvertResult] = useState<BotSuggestionConvertResult | null>(null);
  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  const suggestions = suggestionsQuery.data?.suggestions ?? [];
  const groups = groupBotSuggestions(suggestions);
  const filtered = filterBotSuggestionsForPanel(suggestions, filter);
  const countFor = (option: BotSuggestionFilter) =>
    option === "all" ? suggestions.length : groups[option].length;

  const dismiss = async (suggestion: BotSuggestion) => {
    if (
      busyId !== null ||
      !canDismiss ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    const message = `${gt('Dismiss "{title}"?', { title: suggestion.title })}\n${gt(
      "Dismissed suggestions stay in history but leave the new list.",
    )}`;
    const confirmed = (await requestConfirmDialog(message)) ?? window.confirm(message);
    if (!confirmed) return;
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
        setError(botActionErrorText(squashAtomCommandFailure(result)));
      }
      return;
    }
    setNotice(gt("Suggestion dismissed."));
    setConvertResult(null);
  };

  const triggerLookAround = async () => {
    if (
      runningLookAround ||
      busyId !== null ||
      !canRunLookAround ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    setRunningLookAround(true);
    setError(null);
    setNotice(null);
    const result = await runLookAround({
      environmentId,
      input: { botId: bot.id, trigger: "manual" },
    });
    setRunningLookAround(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(botActionErrorText(squashAtomCommandFailure(result)));
      }
      return;
    }
    const created = result.value.suggestionIds.length;
    setNotice(
      created === 0
        ? gt("Look around finished with no new suggestions.")
        : created === 1
          ? gt("1 suggestion created.")
          : gt("{count} suggestions created.", { count: created }),
    );
  };

  return (
    <section className={compact ? "space-y-3" : "space-y-4"}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <h3
            className={
              compact ? "text-xs font-medium text-muted-foreground" : "text-sm font-medium"
            }
          >
            <T>Suggestions</T>
          </h3>
          {compact ? null : (
            <p className="text-xs text-muted-foreground">
              <T>
                Follow-up ideas from look around or the bot. Convert one into an item or thread.
              </T>
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="xs"
            variant="outline"
            disabled={!canRunLookAround || runningLookAround || busyId !== null}
            onClick={() => void triggerLookAround()}
          >
            <PlayIcon className="size-3" />
            {runningLookAround ? gt("Looking around…") : gt("Look around")}
          </Button>
          <Button
            size="xs"
            variant="ghost"
            disabled={!canCreate || busyId !== null}
            onClick={() => {
              setConvertResult(null);
              setDialog({ kind: "create" });
            }}
          >
            <PlusIcon />
            <T>New suggestion</T>
          </Button>
        </div>
      </div>
      {suggestions.length > 0 || filter !== "new" ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <ToggleGroup
            aria-label={gt("Suggestion status filter")}
            value={[filter]}
            onValueChange={(values) => {
              const next = values[0] as BotSuggestionFilter | undefined;
              if (next && FILTER_OPTIONS.includes(next)) setFilter(next);
            }}
          >
            {FILTER_OPTIONS.map((option) => (
              <Toggle key={option} value={option}>
                {messages(FILTER_LABELS[option])} {countFor(option)}
              </Toggle>
            ))}
          </ToggleGroup>
        </div>
      ) : null}
      {suggestionsQuery.error ? (
        <p className="text-sm text-destructive" role="status">
          {suggestionsQuery.error}
        </p>
      ) : suggestionsQuery.data === null ? (
        <p className="text-sm text-muted-foreground" role="status">
          <T>Loading suggestions…</T>
        </p>
      ) : filtered.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {suggestions.length === 0
            ? gt("No suggestions yet. Run look around or add one.")
            : gt("No suggestions in this status.")}
        </p>
      ) : (
        <div className="space-y-2">
          {filtered.map((suggestion) => {
            const busy = busyId === suggestion.id;
            const convertedTarget = botSuggestionConvertedTarget(suggestion);
            return (
              <article
                key={suggestion.id}
                className="space-y-2 rounded-md border border-border/60 px-3 py-2"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-sm font-medium text-foreground">{suggestion.title}</p>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant={botSuggestionStatusVariant(suggestion.status)} size="sm">
                        {messages(BOT_SUGGESTION_STATUS_LABELS[suggestion.status])}
                      </Badge>
                      {suggestion.suggestedActionKind ? (
                        <Badge variant="outline" size="sm">
                          {messages(
                            BOT_SUGGESTION_ACTION_KIND_LABELS[suggestion.suggestedActionKind],
                          )}
                        </Badge>
                      ) : null}
                      {suggestion.source ? (
                        <span className="text-xs text-muted-foreground">
                          {messages(BOT_SUGGESTION_SOURCE_LABELS[suggestion.source])}
                        </span>
                      ) : null}
                      <span className="text-xs text-muted-foreground">
                        {gt("Created {time}", {
                          time: dateFormat.format(new Date(suggestion.createdAt)),
                        })}
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    {botSuggestionCanEdit(suggestion) ? (
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={busy || busyId !== null || !canUpdate}
                        onClick={() => {
                          setConvertResult(null);
                          setDialog({ kind: "edit", suggestion });
                        }}
                      >
                        <PencilIcon />
                        <T>Edit</T>
                      </Button>
                    ) : null}
                    {botSuggestionCanConvert(suggestion) && suggestion.status !== "converted" ? (
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={busy || busyId !== null || !canConvert}
                        onClick={() => {
                          setConvertResult(null);
                          setDialog({ kind: "convert", suggestion });
                        }}
                      >
                        <ArrowRightIcon />
                        <T>Convert</T>
                      </Button>
                    ) : null}
                    {botSuggestionCanDismiss(suggestion) ? (
                      <Button
                        size="xs"
                        variant="ghost-muted"
                        disabled={busy || busyId !== null || !canDismiss}
                        onClick={() => void dismiss(suggestion)}
                      >
                        <XIcon />
                        <T>Dismiss</T>
                      </Button>
                    ) : null}
                  </div>
                </div>
                {suggestion.summary.trim().length > 0 ? (
                  <p className="whitespace-pre-wrap text-xs text-muted-foreground">
                    {suggestion.summary}
                  </p>
                ) : null}
                <p className="text-xs text-foreground">
                  <span className="text-muted-foreground">
                    <T>Suggested action:</T>
                  </span>{" "}
                  {suggestion.suggestedAction}
                </p>
                {suggestion.evidence.length > 0 ? (
                  <ul className="flex flex-wrap gap-1.5">
                    {botKeyedEntries(
                      suggestion.evidence,
                      (evidence) =>
                        `${evidence.kind}:${evidence.label}:${evidence.threadId ?? evidence.itemId ?? evidence.url ?? ""}`,
                    ).map(({ key, item: evidence }) => {
                      const label = botSuggestionEvidenceLabel(evidence);
                      const url = evidence.url?.trim();
                      const safeUrl = url && /^https?:\/\//i.test(url) ? url : null;
                      return (
                        <li
                          key={key}
                          className="inline-flex items-center gap-1 rounded-md border border-border/60 px-1.5 py-0.5 text-xs"
                        >
                          <Badge variant="outline" size="sm">
                            {messages(BOT_SUGGESTION_EVIDENCE_KIND_LABELS[evidence.kind])}
                          </Badge>
                          {evidence.threadId ? (
                            <Link
                              to="/$environmentId/$threadId"
                              params={buildThreadRouteParams(
                                scopeThreadRef(environmentId, evidence.threadId),
                              )}
                              className="underline-offset-2 hover:underline"
                            >
                              {label}
                            </Link>
                          ) : (
                            <span>{label}</span>
                          )}
                          {safeUrl ? (
                            <a
                              href={safeUrl}
                              target="_blank"
                              rel="noreferrer"
                              aria-label={gt("Open evidence link")}
                              className="inline-flex items-center text-muted-foreground hover:text-foreground"
                            >
                              <ExternalLinkIcon className="size-3" />
                            </a>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
                {suggestion.status === "converted" ? (
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    {convertedTarget?.kind === "item" ? (
                      <span>
                        <T>Converted to item</T>
                      </span>
                    ) : null}
                    {convertedTarget?.kind === "thread" ? (
                      <Link
                        to="/$environmentId/$threadId"
                        params={buildThreadRouteParams(
                          scopeThreadRef(environmentId, convertedTarget.threadId),
                        )}
                        className="underline-offset-2 hover:underline"
                      >
                        <T>Open converted thread</T>
                      </Link>
                    ) : null}
                    {suggestion.convertedAt ? (
                      <span>
                        {gt("Converted {time}", {
                          time: dateFormat.format(new Date(suggestion.convertedAt)),
                        })}
                      </span>
                    ) : null}
                  </div>
                ) : null}
                {suggestion.status === "dismissed" && suggestion.dismissedAt ? (
                  <p className="text-xs text-muted-foreground">
                    {gt("Dismissed {time}", {
                      time: dateFormat.format(new Date(suggestion.dismissedAt)),
                    })}
                  </p>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
      {convertResult ? (
        <div className="space-y-2 rounded-md border border-border/60 px-3 py-2" role="status">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge variant="success" size="sm">
              <T>Suggestion converted</T>
            </Badge>
            {convertResult.item ? (
              <span>{gt("Created item: {title}", { title: convertResult.item.title })}</span>
            ) : null}
            {convertResult.threadId ? (
              <span>
                <T>Started a new thread.</T>
              </span>
            ) : null}
          </div>
          {convertResult.threadId ? (
            <Button
              size="xs"
              variant="outline"
              render={
                <Link
                  to="/$environmentId/$threadId"
                  params={buildThreadRouteParams(
                    scopeThreadRef(environmentId, convertResult.threadId),
                  )}
                />
              }
            >
              <T>Open thread</T>
            </Button>
          ) : null}
        </div>
      ) : null}
      {notice ? (
        <p className="text-sm text-muted-foreground" role="status">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      {dialog?.kind === "create" ? (
        <BotSuggestionDialog
          environmentId={environmentId}
          botId={bot.id}
          suggestion={null}
          onClose={() => setDialog(null)}
          onSaved={(message) => {
            setFilter("new");
            setNotice(message);
            setConvertResult(null);
            setDialog(null);
          }}
        />
      ) : null}
      {dialog?.kind === "edit" ? (
        <BotSuggestionDialog
          key={dialog.suggestion.id}
          environmentId={environmentId}
          botId={bot.id}
          suggestion={dialog.suggestion}
          onClose={() => setDialog(null)}
          onSaved={(message) => {
            setNotice(message);
            setConvertResult(null);
            setDialog(null);
          }}
        />
      ) : null}
      {dialog?.kind === "convert" ? (
        <BotSuggestionConvertDialog
          key={dialog.suggestion.id}
          environmentId={environmentId}
          suggestion={dialog.suggestion}
          onClose={() => setDialog(null)}
          onConverted={(result) => {
            setConvertResult(result);
            setNotice(null);
            setDialog(null);
          }}
        />
      ) : null}
    </section>
  );
}

function BotSuggestionDialog({
  environmentId,
  botId,
  suggestion,
  onClose,
  onSaved,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: Bot["id"];
  readonly suggestion: BotSuggestion | null;
  readonly onClose: () => void;
  readonly onSaved: (message: string) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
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
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef<string | null>(null);
  const canSave = suggestion === null ? canCreate : canUpdate;
  const setDraft = (update: (current: BotSuggestionDraft) => BotSuggestionDraft) => {
    requestId.current = null;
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
    const issue = botSuggestionDraftIssue(draft);
    if (issue !== null) {
      setError(suggestionDraftIssueText(issue, gt));
      return;
    }
    setSaving(true);
    setError(null);
    if (suggestion === null) {
      const clientRequestId = requestId.current ?? randomUUID();
      requestId.current = clientRequestId;
      const input: BotSuggestionCreateInput | null = botSuggestionCreateInputFromDraft(
        botId,
        draft,
        clientRequestId,
      );
      if (input === null) {
        setSaving(false);
        setError(gt("Check the suggestion fields."));
        return;
      }
      const result = await createSuggestion({ environmentId, input });
      setSaving(false);
      if (result._tag === "Failure") {
        if (!isAtomCommandInterrupted(result)) {
          setError(botActionErrorText(squashAtomCommandFailure(result)));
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
        setError(botActionErrorText(squashAtomCommandFailure(result)));
      }
      return;
    }
    onSaved(gt("Suggestion updated."));
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {suggestion === null ? gt("New suggestion") : gt("Edit suggestion")}
          </DialogTitle>
          <DialogDescription>
            <T>Suggestions capture follow-up ideas for this bot.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <fieldset disabled={saving} className="min-w-0 space-y-3">
            <BotFormField label={gt("Title")} htmlFor="bot-suggestion-title">
              <Input
                id="bot-suggestion-title"
                value={draft.title}
                placeholder={gt("e.g. Investigate failing checks")}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, title: event.target.value }))
                }
              />
            </BotFormField>
            <BotFormField label={gt("Summary")} htmlFor="bot-suggestion-summary">
              <Textarea
                id="bot-suggestion-summary"
                rows={3}
                value={draft.summary}
                placeholder={gt("Why does this matter?")}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, summary: event.target.value }))
                }
              />
            </BotFormField>
            <BotFormField label={gt("Suggested action")} htmlFor="bot-suggestion-action">
              <Input
                id="bot-suggestion-action"
                value={draft.suggestedAction}
                placeholder={gt("What should happen next?")}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, suggestedAction: event.target.value }))
                }
              />
            </BotFormField>
            <BotFormField label={gt("Action kind")} htmlFor="bot-suggestion-action-kind">
              <Select
                value={draft.suggestedActionKind}
                onValueChange={(value) =>
                  setDraft((current) => ({
                    ...current,
                    suggestedActionKind: value as BotSuggestionDraft["suggestedActionKind"],
                  }))
                }
              >
                <SelectTrigger size="sm" id="bot-suggestion-action-kind">
                  <SelectValue>
                    {messages(BOT_SUGGESTION_ACTION_KIND_LABELS[draft.suggestedActionKind])}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {BOT_SUGGESTION_ACTION_KINDS.map((kind) => (
                    <SelectItem key={kind} value={kind}>
                      {messages(BOT_SUGGESTION_ACTION_KIND_LABELS[kind])}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </BotFormField>
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-muted-foreground">
                  <T>Evidence</T>
                </p>
                <Button
                  size="xs"
                  variant="ghost-muted"
                  onClick={() =>
                    setDraft((current) => ({
                      ...current,
                      evidence: [
                        ...current.evidence,
                        { rowId: randomUUID(), kind: "note", label: "", url: "" },
                      ],
                    }))
                  }
                >
                  <PlusIcon />
                  <T>Add evidence</T>
                </Button>
              </div>
              {draft.evidence.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  <T>No evidence attached.</T>
                </p>
              ) : (
                <div className="space-y-2">
                  {draft.evidence.map((evidence, index) => {
                    return (
                      <div
                        key={evidence.rowId}
                        className="space-y-2 rounded-md border border-border/60 px-2.5 py-2"
                      >
                        <div className="grid gap-2 sm:grid-cols-3">
                          <Select
                            value={evidence.kind}
                            onValueChange={(value) =>
                              updateEvidence(index, (current) => {
                                const kind = value as BotSuggestionEvidenceKind;
                                return {
                                  ...current,
                                  kind,
                                  ...(kind === "thread" ? {} : { threadId: undefined }),
                                  ...(kind === "item" ? {} : { itemId: undefined }),
                                };
                              })
                            }
                          >
                            <SelectTrigger size="sm" aria-label={gt("Evidence kind")}>
                              <SelectValue>
                                {messages(BOT_SUGGESTION_EVIDENCE_KIND_LABELS[evidence.kind])}
                              </SelectValue>
                            </SelectTrigger>
                            <SelectPopup>
                              {BOT_SUGGESTION_EVIDENCE_KINDS.map((kind) => (
                                <SelectItem key={kind} value={kind}>
                                  {messages(BOT_SUGGESTION_EVIDENCE_KIND_LABELS[kind])}
                                </SelectItem>
                              ))}
                            </SelectPopup>
                          </Select>
                          <Input
                            value={evidence.label}
                            aria-label={gt("Evidence label")}
                            placeholder={gt("Label")}
                            onChange={(event) =>
                              updateEvidence(index, (current) => ({
                                ...current,
                                label: event.target.value,
                              }))
                            }
                          />
                          <Input
                            value={evidence.url}
                            aria-label={gt("Evidence URL")}
                            placeholder={gt("URL (optional)")}
                            onChange={(event) =>
                              updateEvidence(index, (current) => ({
                                ...current,
                                url: event.target.value,
                              }))
                            }
                          />
                        </div>
                        <div className="flex justify-end">
                          <Button
                            size="xs"
                            variant="ghost-muted"
                            onClick={() =>
                              setDraft((current) => ({
                                ...current,
                                evidence: current.evidence.filter(
                                  (_entry, entryIndex) => entryIndex !== index,
                                ),
                              }))
                            }
                          >
                            <XIcon />
                            <T>Remove</T>
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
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
          <Button size="sm" disabled={saving || !canSave} onClick={() => void submit()}>
            {saving
              ? gt("Saving…")
              : suggestion === null
                ? gt("Create suggestion")
                : gt("Save suggestion")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function BotSuggestionConvertDialog({
  environmentId,
  suggestion,
  onClose,
  onConverted,
}: {
  readonly environmentId: EnvironmentId;
  readonly suggestion: BotSuggestion;
  readonly onClose: () => void;
  readonly onConverted: (result: BotSuggestionConvertResult) => void;
}) {
  const gt = useGT();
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
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef<string | null>(null);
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
    const issue = botSuggestionConvertIssue(draft);
    if (issue !== null) {
      setError(convertIssueText(issue, gt));
      return;
    }
    const clientRequestId = requestId.current ?? randomUUID();
    requestId.current = clientRequestId;
    const input = botSuggestionConvertInputFromDraft(suggestion.id, draft, clientRequestId);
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
        setError(botActionErrorText(squashAtomCommandFailure(result)));
      }
      return;
    }
    onConverted(result.value);
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            <T>Convert suggestion</T>
          </DialogTitle>
          <DialogDescription>{suggestion.title}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <fieldset disabled={saving} className="min-w-0 space-y-3">
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">
                <T>Convert to</T>
              </p>
              <ToggleGroup
                aria-label={gt("Convert target")}
                value={[draft.target]}
                onValueChange={(values) => {
                  const target = values[0];
                  if (target === "item" || target === "thread") {
                    setDraft((current) => ({ ...current, target }));
                  }
                }}
              >
                <Toggle value="item">
                  <T>Item</T>
                </Toggle>
                <Toggle value="thread">
                  <T>Thread</T>
                </Toggle>
              </ToggleGroup>
            </div>
            {draft.target === "item" ? (
              <>
                <BotFormField label={gt("Title")} htmlFor="bot-suggestion-convert-title">
                  <Input
                    id="bot-suggestion-convert-title"
                    value={draft.title}
                    onChange={(event) =>
                      setDraft((current) => ({ ...current, title: event.target.value }))
                    }
                  />
                </BotFormField>
                <BotFormField label={gt("Body")} htmlFor="bot-suggestion-convert-body">
                  <Textarea
                    id="bot-suggestion-convert-body"
                    rows={4}
                    value={draft.body}
                    onChange={(event) =>
                      setDraft((current) => ({ ...current, body: event.target.value }))
                    }
                  />
                </BotFormField>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">
                <T>
                  Starts a new thread using this suggestion's title, summary, and suggested action.
                </T>
              </p>
            )}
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
          <Button size="sm" disabled={saving || !canConvert} onClick={() => void submit()}>
            {saving
              ? gt("Converting…")
              : draft.target === "item"
                ? gt("Convert to item")
                : gt("Convert to thread")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
