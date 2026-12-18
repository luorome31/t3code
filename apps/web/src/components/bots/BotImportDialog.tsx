import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  isBotError,
  type Bot,
  type BotId,
  type BotImportApplyResult,
  type BotImportConflictStrategy,
  type BotImportEntryAction,
  type BotImportPlan,
  type EnvironmentId,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";
import { useEnvironmentQuery } from "../../state/query";
import { readEnvironmentScope } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { scheduleLabel } from "../settings/scheduledTasksSettings.logic";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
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
import { BotFormField } from "./BotFormField";
import { botActionErrorText, botKeyedEntries } from "./botPanelHelpers";
import {
  BOT_IMPORT_FILE_KIND_LABELS,
  BOT_IMPORT_LAYOUT_LABELS,
  botImportSkipReasonLabel,
} from "./botPanelLabels";

function importActionBadgeVariant(
  action: BotImportEntryAction,
): "success" | "info" | "outline" | "warning" {
  switch (action) {
    case "add":
      return "success";
    case "update":
      return "info";
    case "unchanged":
      return "outline";
    case "conflict":
      return "warning";
  }
}

export function BotImportDialog({
  environmentId,
  bot,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const canApply = useAtomValue(serverEnvironment.botsImportApply.permissionAtom(environmentId));
  const botsQuery = useEnvironmentQuery(
    serverEnvironment.botsLive({ environmentId, input: {} }),
    messages,
  );
  const availableBots = botsQuery.data?.bots ?? [bot];
  const [targetBotId, setTargetBotId] = useState<BotId>(bot.id);
  const targetBot = availableBots.find((candidate) => candidate.id === targetBotId) ?? bot;
  const applyImport = useAtomCommand(serverEnvironment.botsImportApply, {
    label: "bot import apply",
    reportFailure: false,
  });
  const [path, setPath] = useState("");
  const [inspectedPath, setInspectedPath] = useState<string | null>(null);
  const [conflictStrategy, setConflictStrategy] = useState<BotImportConflictStrategy>("keep_local");
  const [confirmed, setConfirmed] = useState(false);
  const [applying, setApplying] = useState(false);
  const [changed, setChanged] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BotImportApplyResult | null>(null);
  const inspectQuery = useEnvironmentQuery(
    inspectedPath === null
      ? null
      : serverEnvironment.botsImportInspect({
          environmentId,
          input: { path: inspectedPath, botId: targetBot.id },
        }),
    messages,
  );
  const plan = inspectQuery.data;
  const incremental = plan?.incremental;
  const fileDiffByTarget = new Map(
    (incremental?.files ?? []).map((entry) => [entry.targetPath, entry] as const),
  );
  const taskDiffByTitle = new Map(
    (incremental?.tasks ?? []).map((entry) => [entry.title, entry] as const),
  );
  const inspecting = inspectQuery.isPending;
  const trimmedPath = path.trim();
  const pathChanged = inspectedPath !== null && trimmedPath !== inspectedPath;
  const nothingToApply = plan !== null && plan.files.length === 0 && plan.tasks.length === 0;

  const inspect = () => {
    if (applying) return;
    if (trimmedPath.length === 0) {
      setError(gt("Enter a folder path to inspect."));
      return;
    }
    setError(null);
    setChanged(false);
    setConfirmed(false);
    setResult(null);
    if (inspectedPath === trimmedPath) {
      inspectQuery.refresh();
    } else {
      setInspectedPath(trimmedPath);
    }
  };

  const apply = async () => {
    if (
      applying ||
      inspecting ||
      inspectQuery.error !== null ||
      !canApply ||
      plan === null ||
      !confirmed ||
      nothingToApply ||
      pathChanged ||
      changed ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    setApplying(true);
    setError(null);
    setChanged(false);
    setResult(null);
    const response = await applyImport({
      environmentId,
      input: {
        botId: targetBot.id,
        path: plan.sourcePath,
        confirmed: true,
        expectedPlanHash: plan.planHash,
        ...(incremental ? { conflictStrategy } : {}),
      },
    });
    setApplying(false);
    if (response._tag === "Failure") {
      if (!isAtomCommandInterrupted(response)) {
        const cause = squashAtomCommandFailure(response);
        if (isBotError(cause) && cause.reason === "import_changed") {
          setChanged(true);
          setConfirmed(false);
          setError(
            gt(
              "The import folder changed since it was inspected. Inspect it again before applying.",
            ),
          );
        } else {
          setError(botActionErrorText(cause));
        }
      }
      return;
    }
    setResult(response.value);
    setConfirmed(false);
    inspectQuery.refresh();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !applying) onClose();
      }}
    >
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            <T>Import folder</T>
          </DialogTitle>
          <DialogDescription>
            {gt(
              "Load soul, memory, skills, and paused automations from a bot folder into {name}.",
              { name: targetBot.name },
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <fieldset disabled={applying} className="min-w-0 space-y-4">
            {availableBots.length > 1 ? (
              <BotFormField label={gt("Target bot")} htmlFor="bot-import-target">
                <Select
                  value={targetBot.id}
                  onValueChange={(value) => {
                    if (!value) return;
                    setTargetBotId(value as BotId);
                    setError(null);
                    setChanged(false);
                    setConfirmed(false);
                    setResult(null);
                  }}
                >
                  <SelectTrigger size="sm" id="bot-import-target">
                    <SelectValue>{targetBot.name}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {availableBots.map((candidate) => (
                      <SelectItem key={candidate.id} value={candidate.id}>
                        {candidate.name}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </BotFormField>
            ) : null}
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-0 flex-1">
                <BotFormField label={gt("Bot folder path")} htmlFor="bot-import-path">
                  <Input
                    id="bot-import-path"
                    value={path}
                    placeholder="/path/to/bot-folder"
                    onChange={(event) => {
                      setPath(event.target.value);
                      setError(null);
                      setChanged(false);
                      setConfirmed(false);
                      setResult(null);
                    }}
                  />
                </BotFormField>
              </div>
              <Button
                size="sm"
                variant="outline"
                disabled={applying || inspecting || trimmedPath.length === 0}
                onClick={inspect}
              >
                <T>Inspect</T>
              </Button>
            </div>
            {inspectedPath === null ? (
              <p className="text-xs text-muted-foreground">
                <T>Inspect a folder to see what will be imported before writing files.</T>
              </p>
            ) : inspectQuery.error ? (
              <p className="text-sm text-destructive" role="alert">
                {inspectQuery.error}
              </p>
            ) : plan === null ? (
              <p className="text-sm text-muted-foreground" role="status">
                <T>Inspecting folder…</T>
              </p>
            ) : (
              <div className="space-y-4 rounded-md border border-border/60 px-3 py-3">
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <Badge variant="outline" size="sm">
                    {messages(BOT_IMPORT_LAYOUT_LABELS[plan.layout])}
                  </Badge>
                  {incremental?.isReimport ? (
                    <Badge variant="secondary" size="sm">
                      <T>Incremental re-import</T>
                    </Badge>
                  ) : null}
                  {incremental?.hasConflicts ? (
                    <Badge variant="warning" size="sm">
                      <T>Local conflicts</T>
                    </Badge>
                  ) : null}
                  <span className="truncate">{plan.sourcePath}</span>
                </div>
                {incremental?.hasConflicts ? (
                  <BotFormField
                    label={gt("Conflict handling")}
                    htmlFor="bot-import-conflict-strategy"
                  >
                    <Select
                      value={conflictStrategy}
                      onValueChange={(value) => {
                        if (value === "keep_local" || value === "overwrite") {
                          setConflictStrategy(value);
                        }
                      }}
                    >
                      <SelectTrigger size="sm" id="bot-import-conflict-strategy">
                        <SelectValue>
                          {conflictStrategy === "keep_local"
                            ? gt("Keep local changes (default)")
                            : gt("Overwrite local changes")}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectPopup>
                        <SelectItem value="keep_local">
                          {gt("Keep local changes (default)")}
                        </SelectItem>
                        <SelectItem value="overwrite">{gt("Overwrite local changes")}</SelectItem>
                      </SelectPopup>
                    </Select>
                  </BotFormField>
                ) : null}
                <p className="text-xs text-muted-foreground">
                  <T>
                    Imported content is untrusted. Review the plan before applying. Credentials,
                    keys, and browser logins are skipped.
                  </T>
                </p>
                {plan.warnings.length > 0 ? (
                  <div className="space-y-1 rounded-md border border-border/60 px-2.5 py-2">
                    <p className="text-xs font-medium">
                      <T>Warnings</T>
                    </p>
                    {botKeyedEntries(plan.warnings, (warning) => warning).map(
                      ({ key, item: warning }) => (
                        <p key={key} className="text-xs text-muted-foreground">
                          {warning}
                        </p>
                      ),
                    )}
                  </div>
                ) : null}
                {pathChanged ? (
                  <p className="text-xs text-muted-foreground" role="status">
                    <T>Click Inspect to preview the edited path.</T>
                  </p>
                ) : null}
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-muted-foreground">
                    {gt("Files to import ({count})", { count: plan.files.length })}
                  </p>
                  {plan.files.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      <T>No files will be imported.</T>
                    </p>
                  ) : (
                    <div className="space-y-1">
                      {plan.files.map((file) => (
                        <BotImportFilePreview
                          key={file.targetPath}
                          file={file}
                          action={fileDiffByTarget.get(file.targetPath)?.action}
                        />
                      ))}
                    </div>
                  )}
                </div>
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-muted-foreground">
                    {gt("Tasks to create ({count})", { count: plan.tasks.length })}
                  </p>
                  {plan.tasks.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      <T>No tasks will be created.</T>
                    </p>
                  ) : (
                    <div className="space-y-1">
                      {botKeyedEntries(plan.tasks, (task) => task.title).map(
                        ({ key, item: task }) => {
                          const taskAction = taskDiffByTitle.get(task.title)?.action;
                          return (
                            <details
                              key={key}
                              className="rounded-md border border-border/60 px-2.5 py-1.5 text-xs"
                            >
                              <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2">
                                <span className="flex items-center gap-1.5 font-medium">
                                  {task.title}
                                  {taskAction ? (
                                    <Badge variant={importActionBadgeVariant(taskAction)} size="sm">
                                      {taskAction}
                                    </Badge>
                                  ) : null}
                                </span>
                                <span className="flex items-center gap-1.5 text-muted-foreground">
                                  {scheduleLabel(task.schedule, undefined, undefined, messages)}
                                  <Badge variant="outline" size="sm">
                                    <T>Paused</T>
                                  </Badge>
                                </span>
                              </summary>
                              <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded-md border border-border/60 bg-muted/30 px-2 py-1.5">
                                {task.prompt}
                              </pre>
                            </details>
                          );
                        },
                      )}
                    </div>
                  )}
                </div>
                {plan.skipped.length > 0 ? (
                  <div className="space-y-1.5">
                    <p className="text-xs font-medium text-muted-foreground">
                      {gt("Skipped entries ({count})", { count: plan.skipped.length })}
                    </p>
                    <div className="space-y-1">
                      {botKeyedEntries(
                        plan.skipped,
                        (entry) => `${entry.sourcePath}:${entry.reason}`,
                      ).map(({ key, item: entry }) => (
                        <div
                          key={key}
                          className="flex flex-wrap items-center justify-between gap-2 text-xs"
                        >
                          <span className="truncate">{entry.sourcePath}</span>
                          <Badge variant="outline" size="sm">
                            {messages(botImportSkipReasonLabel(entry.reason))}
                          </Badge>
                        </div>
                      ))}
                    </div>{" "}
                  </div>
                ) : null}
                {nothingToApply ? (
                  <p className="text-xs text-muted-foreground" role="status">
                    <T>Nothing to import from this folder.</T>
                  </p>
                ) : (
                  <div className="flex items-start gap-2">
                    <Checkbox
                      id="bot-import-confirm"
                      checked={confirmed}
                      disabled={applying || inspecting || !canApply}
                      onCheckedChange={(checked) => setConfirmed(checked === true)}
                    />
                    <Label htmlFor="bot-import-confirm">
                      <T>
                        I understand imported content is untrusted and confirm writing these files.
                      </T>
                    </Label>
                  </div>
                )}
              </div>
            )}
            {result ? (
              <div
                className="space-y-1.5 rounded-md border border-border/60 px-3 py-2"
                role="status"
              >
                <p className="flex flex-wrap items-center gap-2 text-sm">
                  <Badge variant="success" size="sm">
                    <T>Import complete</T>
                  </Badge>
                  <span>
                    {gt("Files imported: {count}", { count: result.appliedFiles.length })}
                  </span>
                  <span>
                    {gt("Paused tasks created: {count}", { count: result.createdTaskIds.length })}
                  </span>
                  {result.preservedFiles && result.preservedFiles.length > 0 ? (
                    <span>
                      {gt("Local files preserved: {count}", {
                        count: result.preservedFiles.length,
                      })}
                    </span>
                  ) : null}
                  {result.unchangedFiles && result.unchangedFiles.length > 0 ? (
                    <span>
                      {gt("Unchanged files: {count}", {
                        count: result.unchangedFiles.length,
                      })}
                    </span>
                  ) : null}
                </p>
                {result.appliedFiles.length > 0 ? (
                  <p className="text-xs text-muted-foreground">{result.appliedFiles.join(", ")}</p>
                ) : null}
              </div>
            ) : null}
            {error ? (
              <div className="space-y-1.5" role="alert">
                <p className="text-sm text-destructive">{error}</p>
                {changed ? (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={applying || inspecting}
                    onClick={() => {
                      setError(null);
                      setChanged(false);
                      setConfirmed(false);
                      inspectQuery.refresh();
                    }}
                  >
                    <T>Inspect again</T>
                  </Button>
                ) : null}
              </div>
            ) : null}
          </fieldset>
        </DialogPanel>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" size="sm" disabled={applying} />}>
            <T>Cancel</T>
          </DialogClose>
          <Button
            size="sm"
            disabled={
              applying ||
              inspecting ||
              inspectQuery.error !== null ||
              !canApply ||
              plan === null ||
              !confirmed ||
              nothingToApply ||
              pathChanged ||
              changed ||
              !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
            }
            onClick={() => void apply()}
          >
            {applying ? gt("Importing…") : gt("Apply import")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function BotImportFilePreview({
  file,
  action,
}: {
  readonly file: BotImportPlan["files"][number];
  readonly action?: BotImportEntryAction | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [open, setOpen] = useState(false);
  return (
    <details className="text-xs" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="flex flex-wrap items-center gap-2">
        <Badge variant="outline" size="sm">
          {messages(BOT_IMPORT_FILE_KIND_LABELS[file.kind])}
        </Badge>
        {action ? (
          <Badge variant={importActionBadgeVariant(action)} size="sm">
            {action}
          </Badge>
        ) : null}
        <span className="font-medium">{file.targetPath}</span>
        <span className="text-muted-foreground">
          {file.sourcePath} · {gt("{bytes} B", { bytes: file.bytes })}
        </span>
      </summary>
      {open ? (
        <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded-md border border-border/60 bg-muted/30 px-2 py-1.5">
          {file.content}
        </pre>
      ) : null}
    </details>
  );
}
