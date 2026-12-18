import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  BOT_SKILL_FILE_MAX_BYTES,
  BOT_SKILL_FILE_MAX_CHARS,
  BOT_SKILL_NAME_MAX_CHARS,
  type Bot,
  type BotSkillSummary,
  type EnvironmentId,
} from "@t3tools/contracts";
import { T, useGT, useLocale, useMessages } from "gt-react";
import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { requestConfirmDialog } from "../../confirmDialog";
import { useEnvironmentQuery } from "../../state/query";
import { readEnvironmentScope } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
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
import { Textarea } from "../ui/textarea";
import {
  botSkillContentStats,
  botSkillDraftIssue,
  botSkillDraftToWriteInput,
  type BotSkillDraftIssue,
} from "./botIntelligence.logic";
import { BotFormField } from "./BotFormField";
import { botActionErrorText } from "./botPanelHelpers";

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

export function BotSkillsPanel({
  environmentId,
  bot,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const skillsQuery = useEnvironmentQuery(
    serverEnvironment.botsSkillsList({ environmentId, input: { botId: bot.id } }),
    messages,
  );
  const canDelete = useAtomValue(serverEnvironment.botsSkillDelete.permissionAtom(environmentId));
  const canWrite = useAtomValue(serverEnvironment.botsSkillWrite.permissionAtom(environmentId));
  const deleteSkill = useAtomCommand(serverEnvironment.botsSkillDelete, {
    label: "bot skill delete",
    reportFailure: false,
  });
  const [editing, setEditing] = useState<
    { readonly kind: "new" } | { readonly kind: "edit"; readonly skill: BotSkillSummary } | null
  >(null);
  const [busyName, setBusyName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const numberFormat = new Intl.NumberFormat(locale);
  const skills = skillsQuery.data?.skills ?? [];
  const listLoaded = skillsQuery.data !== null && skillsQuery.error === null;
  const liveExistingNames = listLoaded ? skills.map((skill) => skill.name) : null;

  const remove = async (skill: BotSkillSummary) => {
    if (
      busyName !== null ||
      !canDelete ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    const message = `${gt('Delete skill "{name}"?', { name: skill.name })}\n${gt(
      "This cannot be undone.",
    )}`;
    const confirmed =
      (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message);
    if (!confirmed) return;
    setBusyName(skill.name);
    setError(null);
    setNotice(null);
    const result = await deleteSkill({
      environmentId,
      input: { botId: bot.id, name: skill.name },
    });
    setBusyName(null);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(botActionErrorText(squashAtomCommandFailure(result)));
      }
      return;
    }
    setNotice(gt("Skill deleted."));
    if (editing?.kind === "edit" && editing.skill.name === skill.name) setEditing(null);
    skillsQuery.refresh();
  };

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <h3 className="text-sm font-medium">
            <T>Skills</T>
          </h3>
          <p className="text-xs text-muted-foreground">
            <T>Markdown skills this bot can load into its context.</T>
          </p>
        </div>
        <Button
          size="xs"
          variant="outline"
          disabled={!canWrite || busyName !== null || !listLoaded}
          onClick={() => setEditing({ kind: "new" })}
        >
          <PlusIcon />
          <T>New skill</T>
        </Button>
      </div>
      {skillsQuery.error ? (
        <p className="text-sm text-destructive" role="status">
          {skillsQuery.error}
        </p>
      ) : skillsQuery.data === null ? (
        <p className="text-sm text-muted-foreground" role="status">
          <T>Loading skills…</T>
        </p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            {gt("Skills revision {revision}", { revision: skillsQuery.data.revision })}
          </p>
          {skills.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              <T>No skills yet. Add a skill to give this bot reusable instructions.</T>
            </p>
          ) : (
            <div className="space-y-1.5">
              {skills.map((skill) => {
                const busy = busyName === skill.name;
                return (
                  <article
                    key={skill.name}
                    className="flex flex-wrap items-start justify-between gap-2 rounded-md border border-border/60 px-3 py-2"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                        {skill.name}
                        <Badge variant="outline" size="sm">
                          {gt("{bytes} B", { bytes: numberFormat.format(skill.bytes) })}
                        </Badge>
                      </p>
                      {skill.description ? (
                        <p className="line-clamp-2 text-xs text-muted-foreground">
                          {skill.description}
                        </p>
                      ) : null}
                      <p className="truncate text-xs text-muted-foreground">{skill.path}</p>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={busy || busyName !== null || !canWrite}
                        onClick={() => setEditing({ kind: "edit", skill })}
                      >
                        <PencilIcon />
                        <T>Edit</T>
                      </Button>
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        disabled={busy || busyName !== null || !canDelete}
                        aria-label={gt("Delete skill {name}", { name: skill.name })}
                        onClick={() => void remove(skill)}
                      >
                        <Trash2Icon className="size-3.5" />
                      </Button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}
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
      {editing?.kind === "new" ? (
        <BotSkillEditorDialog
          environmentId={environmentId}
          botId={bot.id}
          skill={null}
          existingNames={liveExistingNames}
          listError={skillsQuery.error}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setNotice(gt("Skill saved."));
            setEditing(null);
            skillsQuery.refresh();
          }}
        />
      ) : null}
      {editing?.kind === "edit" ? (
        <BotSkillEditorDialog
          key={editing.skill.name}
          environmentId={environmentId}
          botId={bot.id}
          skill={editing.skill}
          existingNames={[]}
          listError={null}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setNotice(gt("Skill saved."));
            setEditing(null);
            skillsQuery.refresh();
          }}
        />
      ) : null}
    </section>
  );
}

export function BotSkillEditorDialog({
  environmentId,
  botId,
  skill,
  existingNames,
  listError,
  onClose,
  onSaved,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: Bot["id"];
  readonly skill: BotSkillSummary | null;
  readonly existingNames: ReadonlyArray<string> | null;
  readonly listError: string | null;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}) {
  const messages = useMessages();
  const skillQuery = useEnvironmentQuery(
    skill === null
      ? null
      : serverEnvironment.botsSkillRead({
          environmentId,
          input: { botId, name: skill.name },
        }),
    messages,
  );
  const read = skillQuery.data;
  if (skill !== null && (skillQuery.error || read === null)) {
    return (
      <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
        <DialogPopup className="max-w-xl">
          <DialogHeader>
            <DialogTitle>
              <T>Edit skill</T>
            </DialogTitle>
            <DialogDescription>{skill.name}</DialogDescription>
          </DialogHeader>
          <DialogPanel>
            {skillQuery.error ? (
              <p className="text-sm text-destructive" role="alert">
                {skillQuery.error}
              </p>
            ) : (
              <p className="text-sm text-muted-foreground" role="status">
                <T>Loading skill…</T>
              </p>
            )}
          </DialogPanel>
        </DialogPopup>
      </Dialog>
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
      onClose={onClose}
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
  onClose,
  onSaved,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: Bot["id"];
  readonly initialName: string;
  readonly initialContent: string;
  readonly revision: number | null;
  readonly existingNames: ReadonlyArray<string> | null;
  readonly listError: string | null;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const canWrite = useAtomValue(serverEnvironment.botsSkillWrite.permissionAtom(environmentId));
  const writeSkill = useAtomCommand(serverEnvironment.botsSkillWrite, {
    label: "bot skill write",
    reportFailure: false,
  });
  const [name, setName] = useState(initialName);
  const [content, setContent] = useState(initialContent);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const editing = revision !== null;
  const listLoaded = existingNames !== null;
  const issue = botSkillDraftIssue({ name, content }, existingNames ?? []);
  const stats = botSkillContentStats(content);
  const numberFormat = new Intl.NumberFormat(locale);
  const dirty = editing ? content !== initialContent : name.trim().length > 0 || content.length > 0;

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
        setError(botActionErrorText(squashAtomCommandFailure(result)));
      }
      return;
    }
    onSaved();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{editing ? gt("Edit skill") : gt("New skill")}</DialogTitle>
          <DialogDescription>
            <T>Skills are markdown files stored under this bot's home.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <fieldset disabled={saving} className="min-w-0 space-y-3">
            <BotFormField label={gt("Name")} htmlFor="bot-skill-name">
              <Input
                id="bot-skill-name"
                value={name}
                disabled={editing}
                placeholder={gt("e.g. review-checklist")}
                onChange={(event) => setName(event.target.value)}
              />
            </BotFormField>
            <BotFormField
              label={gt("Content")}
              htmlFor="bot-skill-content"
              hint={`${numberFormat.format(stats.chars)} / ${numberFormat.format(
                BOT_SKILL_FILE_MAX_CHARS,
              )} · ${numberFormat.format(stats.bytes)} / ${numberFormat.format(
                BOT_SKILL_FILE_MAX_BYTES,
              )} B`}
            >
              <Textarea
                id="bot-skill-content"
                rows={10}
                value={content}
                readOnly={!canWrite}
                placeholder={gt("Markdown instructions with optional YAML frontmatter")}
                onChange={(event) => setContent(event.target.value)}
              />
            </BotFormField>
            {!editing && !listLoaded ? (
              listError ? (
                <p className="text-sm text-destructive" role="alert">
                  {listError}
                </p>
              ) : (
                <p className="text-sm text-muted-foreground" role="status">
                  <T>Loading skills…</T>
                </p>
              )
            ) : null}
            {issue !== null && dirty && listLoaded ? (
              <p className="text-xs text-destructive" role="status">
                {skillIssueText(issue, gt)}
              </p>
            ) : null}
            {revision !== null ? (
              <p className="text-xs text-muted-foreground">
                {gt("Revision {revision}", { revision })}
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">
                {gt("Use up to {count} characters in the skill name.", {
                  count: BOT_SKILL_NAME_MAX_CHARS,
                })}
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
          <Button
            size="sm"
            disabled={
              saving ||
              !canWrite ||
              (editing ? issue !== null : !listLoaded || issue !== null) ||
              !dirty
            }
            onClick={() => void save()}
          >
            {saving ? gt("Saving…") : editing ? gt("Save skill") : gt("Create skill")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
