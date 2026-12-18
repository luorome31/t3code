import {
  botHomeFileCharCount,
  botHomeFileMaxChars,
  isBotHomeFileOverLimit,
} from "@t3tools/client-runtime/bots";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  type Bot,
  type BotHomeFile,
  type BotHomeFileKind,
  type BotHomeFileRevision,
  type EnvironmentId,
} from "@t3tools/contracts";
import { msg, T, useGT, useLocale, useMessages } from "gt-react";
import { RotateCcwIcon } from "lucide-react";
import { useState } from "react";

import { m } from "../../i18n/messages";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import { BotFormField as Field } from "./BotFormField";
import { isBotRevisionConflictError } from "./botPanelHelpers";
import { BOT_HOME_FILE_REVISION_SOURCE_LABELS } from "./botPanelLabels";

const FILE_TITLES: Record<BotHomeFileKind, string> = {
  soul: msg("Soul (soul.md)"),
  memory: msg("Memory (memory.md)"),
};

export function BotHomeFileEditor({
  environmentId,
  botId,
  kind,
  mode = "edit",
  onSaved,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: Bot["id"];
  readonly kind: BotHomeFileKind;
  readonly mode?: "edit" | "history" | undefined;
  readonly onSaved?: (() => void) | undefined;
}) {
  const messages = useMessages();
  const fileQuery = useEnvironmentQuery(
    serverEnvironment.botHomeFile({ environmentId, input: { botId, kind } }),
    messages,
  );
  const revisionsQuery = useEnvironmentQuery(
    serverEnvironment.botHomeFileRevisions({ environmentId, input: { botId, kind } }),
    messages,
  );
  const file = fileQuery.data;
  return (
    <section className="space-y-3">
      <h3 className="text-sm font-medium">{messages(FILE_TITLES[kind])}</h3>
      {fileQuery.error ? (
        <p className="text-sm text-destructive" role="status">
          {fileQuery.error}
        </p>
      ) : !file ? (
        <p className="text-sm text-muted-foreground" role="status">
          <T>Loading file…</T>
        </p>
      ) : (
        <BotHomeFileEditorBody
          key={`${file.botId}:${file.kind}:${file.revision}`}
          environmentId={environmentId}
          botId={botId}
          kind={kind}
          mode={mode}
          file={file}
          revisions={revisionsQuery.data?.revisions}
          revisionsError={revisionsQuery.error}
          onRefresh={() => {
            fileQuery.refresh();
            revisionsQuery.refresh();
          }}
          onSaved={onSaved}
        />
      )}
    </section>
  );
}

function BotHomeFileEditorBody({
  environmentId,
  botId,
  kind,
  mode,
  file,
  revisions,
  revisionsError,
  onRefresh,
  onSaved,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: Bot["id"];
  readonly kind: BotHomeFileKind;
  readonly mode: "edit" | "history";
  readonly file: BotHomeFile;
  readonly revisions: ReadonlyArray<BotHomeFileRevision> | undefined;
  readonly revisionsError: string | null;
  readonly onRefresh: () => void;
  readonly onSaved?: (() => void) | undefined;
}) {
  const messages = useMessages();
  const gt = useGT();
  const locale = useLocale();
  const canWrite = useAtomValue(serverEnvironment.writeBotHomeFile.permissionAtom(environmentId));
  const write = useAtomCommand(serverEnvironment.writeBotHomeFile, {
    label: "bot home file write",
    reportFailure: false,
  });
  const [draft, setDraft] = useState(file.content);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const count = botHomeFileCharCount(draft);
  const limit = botHomeFileMaxChars(kind);
  const overLimit = isBotHomeFileOverLimit(kind, draft);
  const numberFormat = new Intl.NumberFormat(locale);
  const dateFormat = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const describeFailure = (cause: unknown) => {
    if (isBotRevisionConflictError(cause)) {
      setConflict(true);
      return gt("{file} changed since you loaded it. Reload the latest version before saving.", {
        file: messages(FILE_TITLES[kind]),
      });
    }
    return cause instanceof Error ? (thrownErrorMessage(cause, m) ?? cause.message) : String(cause);
  };
  const writeContent = async (content: string) => {
    if (busy || !canWrite || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
      return;
    }
    setBusy(true);
    setError(null);
    setConflict(false);
    const result = await write({
      environmentId,
      input: { botId, kind, content, expectedRevision: file.revision },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(describeFailure(squashAtomCommandFailure(result)));
      }
      return;
    }
    onRefresh();
    onSaved?.();
  };
  const revisionsToShow = revisions?.slice(0, 10) ?? [];
  return (
    <>
      {mode === "edit" ? (
        <>
          <Field
            label={messages(FILE_TITLES[kind])}
            htmlFor={`bot-home-file-${kind}`}
            hint={`${numberFormat.format(count)} / ${numberFormat.format(limit)}`}
          >
            <Textarea
              id={`bot-home-file-${kind}`}
              rows={8}
              readOnly={!canWrite}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
            />
          </Field>
          {overLimit ? (
            <p className="text-xs text-destructive" role="status">
              {gt("This file is over its {limit}-character limit.", {
                limit: numberFormat.format(limit),
              })}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">
              {gt("Revision {revision}", { revision: file.revision })}
            </span>
            <Button
              size="sm"
              disabled={busy || !canWrite || overLimit || draft === file.content}
              onClick={() => void writeContent(draft)}
            >
              {busy ? gt("Saving…") : gt("Save")}
            </Button>
          </div>
        </>
      ) : null}
      {error ? (
        <div className="space-y-1.5" role="alert">
          <p className="text-sm text-destructive">{error}</p>
          {conflict ? (
            <Button
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setError(null);
                setConflict(false);
                onRefresh();
              }}
            >
              <RotateCcwIcon />
              <T>Reload latest version</T>
            </Button>
          ) : null}
        </div>
      ) : null}
      {mode === "history" ? (
        <div className="space-y-2">
          <h4 className="text-xs font-medium text-muted-foreground">
            <T>Revision history</T>
          </h4>
          {revisionsError ? (
            <p className="text-xs text-destructive" role="status">
              {revisionsError}
            </p>
          ) : revisions === undefined ? (
            <p className="text-xs text-muted-foreground" role="status">
              <T>Loading revisions…</T>
            </p>
          ) : revisionsToShow.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              <T>No saved revisions yet.</T>
            </p>
          ) : (
            <div className="space-y-1.5">
              {revisionsToShow.map((revision) => {
                const isCurrent = revision.revision === file.revision;
                return (
                  <div
                    key={revision.revision}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/60 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="flex items-center gap-2 text-sm font-medium">
                        {gt("Revision {revision}", { revision: revision.revision })}
                        {isCurrent ? (
                          <Badge variant="secondary" size="sm">
                            <T>Current</T>
                          </Badge>
                        ) : null}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {messages(BOT_HOME_FILE_REVISION_SOURCE_LABELS[revision.source])} ·{" "}
                        {dateFormat.format(new Date(revision.createdAt))}
                      </p>
                    </div>
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={busy || !canWrite || isCurrent}
                      onClick={() => void writeContent(revision.content)}
                    >
                      <T>Restore</T>
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : null}
    </>
  );
}
