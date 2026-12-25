import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  resolveEnvironmentMachineKind,
  type Bot,
  type BotTemplateSummary,
  type EnvironmentId,
  type ProjectId,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import { maskMarkdownFrontmatter } from "@t3tools/shared/markdownFrontmatter";
import { T, useGT, useMessages } from "gt-react";
import { useRef, useState } from "react";
import { useClientSettings, useEnvironmentSettings } from "../../hooks/useSettings";
import { randomUUID } from "../../lib/utils";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { useEnvironment, useEnvironments } from "../../state/environments";
import { useProjects } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { readEnvironmentScope } from "../../state/session";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import ChatMarkdown from "../ChatMarkdown";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { scheduleLabel } from "../settings/scheduledTasksSettings.logic";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "../settings/settingsLayout";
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
import { botTemplateCreateInput } from "./botIntelligence.logic";
import { BotAvatar } from "./BotAvatar";
import { BotAvatarPickerButton } from "./BotAvatarPickerDialog";
import { normalizeBotSlug } from "./botIdentity";
import { BotFormField } from "./BotFormField";
import { botActionErrorText, botKeyedEntries } from "./botPanelHelpers";
import { useOptionalSettingsScope } from "../settings/SettingsScopeContext";
import {
  botDefaultModel,
  botModelKey,
  defaultBotProjectId,
  matchesBotScope,
  parseBotModelKey,
} from "../settings/botsSettings.logic";

export function BotTemplateDialog({
  initialEnvironmentId,
  defaultProjectId,
  onCreated,
  onClose,
}: {
  readonly initialEnvironmentId: EnvironmentId;
  readonly defaultProjectId?: ProjectId | undefined;
  readonly onCreated?: ((environmentId: EnvironmentId, bot: Bot) => void) | undefined;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const settingsScope = useOptionalSettingsScope();
  const { environments: allEnvironments } = useEnvironments();
  const connectedEnvironments =
    settingsScope?.connectedEnvironments ??
    allEnvironments.filter(
      (entry) => entry.connection.phase === "connected" && entry.serverConfig !== null,
    );
  const scope = settingsScope?.scope ?? null;
  const [environmentId, setEnvironmentId] = useState(initialEnvironmentId);
  const environment = useEnvironment(environmentId);
  const connected =
    environment?.connection.phase === "connected" && environment.serverConfig !== null;
  const allProjects = useProjects();
  const projectsOn = (id: EnvironmentId) =>
    allProjects
      .filter(
        (project) =>
          project.environmentId === id &&
          project.archivedAt == null &&
          (scope === null || matchesBotScope(scope, id, project.id)),
      )
      .sort((left, right) => Number(right.pinnedAt != null) - Number(left.pinnedAt != null));
  const scopedProjects = projectsOn(environmentId);
  const settings = useEnvironmentSettings(environmentId);
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const canOperate = useAtomValue(
    serverEnvironment.botsTemplateCreate.permissionAtom(environmentId),
  );
  const createFromTemplate = useAtomCommand(serverEnvironment.botsTemplateCreate, {
    label: "bot template create",
    reportFailure: false,
  });
  const templatesQuery = useEnvironmentQuery(
    serverEnvironment.botsTemplatesList({ environmentId, input: {} }),
    messages,
  );
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [avatar, setAvatar] = useState("");
  const [projectId, setProjectId] = useState<string>(() => {
    if (defaultProjectId && scopedProjects.some((project) => project.id === defaultProjectId)) {
      return defaultProjectId;
    }
    return scope !== null
      ? defaultBotProjectId(scopedProjects, scope)
      : (scopedProjects.find((project) => project.pinnedAt != null)?.id ??
          scopedProjects[0]?.id ??
          "");
  });
  const [modelKey, setModelKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef<string | null>(null);
  const trimmedName = name.trim();
  const previewQuery = useEnvironmentQuery(
    selectedTemplateId === null
      ? null
      : serverEnvironment.botsTemplatePreview({
          environmentId,
          input: { templateId: selectedTemplateId },
        }),
    messages,
  );
  const preview = previewQuery.data;
  const selectedProject =
    scopedProjects.find((project) => project.id === projectId) ?? scopedProjects[0];
  const selectedProjectId = selectedProject?.id ?? "";
  const instanceEntries = providerInstanceEntriesFor(
    providers,
    settings,
    selectedProject?.id ?? null,
  );
  const firstInstance = instanceEntries[0];
  const draftSelection = modelKey ? parseBotModelKey(modelKey) : null;
  const activeSelection =
    draftSelection &&
    instanceEntries.some((entry) => entry.instanceId === draftSelection.instanceId && entry.enabled)
      ? draftSelection
      : botDefaultModel(settings, selectedProject ?? null, instanceEntries);
  const activeInstanceId =
    activeSelection?.instanceId ?? firstInstance?.instanceId ?? ("" as ProviderInstanceId);
  const activeModel = activeSelection?.model ?? "";
  const modelOptionsByInstance = getCustomModelOptionsByInstance(
    settings,
    providers,
    activeInstanceId,
    activeModel,
  );
  const resetRequestId = () => {
    requestId.current = null;
  };

  const chooseTemplate = (template: BotTemplateSummary) => {
    resetRequestId();
    setError(null);
    setSelectedTemplateId(template.id);
  };

  const submit = async () => {
    if (
      saving ||
      !canOperate ||
      !connected ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    if (selectedTemplateId === null) {
      setError(gt`Select a template.`);
      return;
    }
    if (selectedProjectId.length === 0) {
      setError(gt`Select a home project.`);
      return;
    }
    if (activeSelection === null) {
      setError(gt`Select a model.`);
      return;
    }
    const clientRequestId = requestId.current ?? randomUUID();
    requestId.current = clientRequestId;
    const normalizedSlug = normalizeBotSlug(slug);
    const trimmedAvatar = avatar.trim();
    const input = botTemplateCreateInput(
      {
        templateId: selectedTemplateId,
        name,
        projectId: selectedProjectId,
        ...(normalizedSlug.length > 0 ? { slug: normalizedSlug } : {}),
        ...(trimmedAvatar.length > 0 ? { avatar: trimmedAvatar } : {}),
      },
      activeSelection,
      clientRequestId ?? undefined,
    );
    if (input === null) {
      setError(gt`Check the template, name, project, and model.`);
      return;
    }
    setSaving(true);
    setError(null);
    const result = await createFromTemplate({ environmentId, input });
    setSaving(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(botActionErrorText(squashAtomCommandFailure(result)));
      }
      return;
    }
    onCreated?.(environmentId, result.value.bot);
    onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogPopup className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            <T>Create bot from template</T>
          </DialogTitle>
          <DialogDescription>
            <T>Templates add starter files, skills, and paused automations.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <fieldset disabled={saving} className="min-w-0 space-y-4">
            {!connected ? (
              <p className="text-sm text-destructive">
                <T>Reconnect this environment before creating a bot.</T>
              </p>
            ) : null}
            <div className="grid gap-3 sm:grid-cols-2">
              <BotFormField label={gt`Runs on`} htmlFor="bot-template-environment">
                <Select
                  value={environmentId}
                  disabled={saving}
                  onValueChange={(id) => {
                    const next = connectedEnvironments.find((entry) => entry.environmentId === id);
                    if (!next) return;
                    resetRequestId();
                    setEnvironmentId(next.environmentId);
                    const nextProjects = projectsOn(next.environmentId);
                    setProjectId(
                      scope !== null
                        ? defaultBotProjectId(nextProjects, scope)
                        : (nextProjects.find((project) => project.pinnedAt != null)?.id ??
                            nextProjects[0]?.id ??
                            ""),
                    );
                    setModelKey("");
                  }}
                >
                  <SelectTrigger id="bot-template-environment" size="sm">
                    <SelectValue>
                      <span className="flex items-center gap-2">
                        <EnvironmentMachineIcon
                          kind={resolveEnvironmentMachineKind(environment?.serverConfig ?? null)}
                          className="size-4"
                        />
                        {environment?.label ?? gt`Unavailable environment`}
                      </span>
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {connectedEnvironments.map((entry) => (
                      <SelectItem
                        key={entry.environmentId}
                        value={entry.environmentId}
                        label={entry.label}
                      >
                        {entry.label}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </BotFormField>
              <BotFormField label={gt`Home project`} htmlFor="bot-template-project">
                <Select
                  value={selectedProjectId}
                  disabled={saving}
                  onValueChange={(nextProjectId) => {
                    resetRequestId();
                    setProjectId(nextProjectId ?? "");
                  }}
                >
                  <SelectTrigger size="sm" id="bot-template-project">
                    <SelectValue placeholder={gt`Select a project`}>
                      {selectedProject?.title}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {scopedProjects.map((project) => (
                      <SelectItem key={project.id} value={project.id} label={project.title}>
                        {project.title}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </BotFormField>
            </div>
            <BotFormField
              label={gt`Name (optional)`}
              htmlFor="bot-template-name"
              hint={gt`Defaults to the template name`}
            >
              <Input
                id="bot-template-name"
                value={name}
                placeholder={preview?.template.name ?? gt`Template name`}
                onChange={(event) => {
                  resetRequestId();
                  setName(event.target.value);
                }}
              />
            </BotFormField>
            <div className="grid gap-3 sm:grid-cols-2">
              <BotFormField
                label={gt`Slug (optional)`}
                htmlFor="bot-template-slug"
                hint={
                  slug.trim().length > 0
                    ? `@${normalizeBotSlug(slug) || "bot"}`
                    : gt`Auto-generated`
                }
              >
                <Input
                  id="bot-template-slug"
                  value={slug}
                  placeholder={
                    normalizeBotSlug(name || preview?.template.name || "") || gt`e.g. env-doctor`
                  }
                  onChange={(event) => {
                    resetRequestId();
                    setSlug(event.target.value);
                  }}
                />
              </BotFormField>
              <BotFormField label={gt`Avatar (optional)`}>
                <BotAvatarPickerButton
                  value={avatar || preview?.template.avatar || ""}
                  seed={{
                    id: preview?.template.id,
                    name: name || preview?.template.name,
                  }}
                  size="md"
                  showLabel
                  disabled={saving}
                  onChange={(nextAvatar) => {
                    resetRequestId();
                    setAvatar(nextAvatar);
                  }}
                />
              </BotFormField>
            </div>
            <BotFormField label={gt`Model`}>
              <div>
                <ProviderModelPicker
                  environmentId={environmentId}
                  disabled={saving || !connected}
                  activeInstanceId={activeInstanceId}
                  model={activeModel}
                  lockedProvider={null}
                  instanceEntries={instanceEntries}
                  modelOptionsByInstance={modelOptionsByInstance}
                  isComposerOwned={false}
                  triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
                  onInstanceModelChange={(instanceId, model) => {
                    resetRequestId();
                    setModelKey(botModelKey({ instanceId, model }));
                  }}
                />
              </div>
            </BotFormField>
            <div className="space-y-2">
              <p className="text-xs font-medium text-muted-foreground">
                <T>Templates</T>
              </p>
              {templatesQuery.error ? (
                <p className="text-sm text-destructive" role="status">
                  {templatesQuery.error}
                </p>
              ) : templatesQuery.data === null ? (
                <p className="text-sm text-muted-foreground" role="status">
                  <T>Loading templates…</T>
                </p>
              ) : templatesQuery.data.templates.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  <T>No templates available.</T>
                </p>
              ) : (
                <div className="space-y-1.5">
                  {templatesQuery.data.templates.map((template) => {
                    const selected = selectedTemplateId === template.id;
                    return (
                      <article
                        key={template.id}
                        className="flex flex-wrap items-start justify-between gap-2 rounded-md border border-border/60 px-3 py-2"
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                            <BotAvatar
                              avatar={template.avatar}
                              seed={{ id: template.id, name: template.name }}
                              size="sm"
                            />
                            {template.name}
                            {template.category ? (
                              <Badge variant="secondary" size="sm">
                                {template.category}
                              </Badge>
                            ) : null}
                            <Badge variant="outline" size="sm">
                              {gt`v${template.version}`}
                            </Badge>
                          </p>
                          <p className="text-xs text-muted-foreground">{template.description}</p>
                          <p className="text-xs text-muted-foreground">{template.purpose}</p>
                        </div>
                        <Button
                          size="xs"
                          variant={selected ? "secondary" : "outline"}
                          aria-label={gt`Preview ${template.name}`}
                          onClick={() => chooseTemplate(template)}
                        >
                          {selected ? gt`Selected` : gt`Preview`}
                        </Button>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
            {selectedTemplateId === null ? (
              <p className="text-xs text-muted-foreground">
                <T>Select a template to preview its files and tasks.</T>
              </p>
            ) : previewQuery.error ? (
              <p className="text-sm text-destructive" role="alert">
                {previewQuery.error}
              </p>
            ) : preview === null ? (
              <p className="text-sm text-muted-foreground" role="status">
                <T>Loading template preview…</T>
              </p>
            ) : (
              <div className="space-y-3 rounded-md border border-border/60 px-3 py-2">
                <div className="space-y-0.5">
                  <p className="text-sm font-medium">
                    {trimmedName.length > 0 ? trimmedName : preview.name}
                  </p>
                  <p className="text-xs text-muted-foreground">{preview.purpose}</p>
                </div>
                <div className="space-y-1">
                  <p className="text-xs font-medium text-muted-foreground">
                    <T>Files</T>
                  </p>
                  {preview.files.map((file) => (
                    <details key={file.path} className="text-xs">
                      <summary className="cursor-pointer">
                        {file.path}{" "}
                        <span className="text-muted-foreground">
                          ({gt`${file.bytes} B`})
                        </span>
                      </summary>
                      {file.path.toLowerCase().endsWith(".md") ? (
                        <div className="mt-1 max-h-56 overflow-auto rounded-md border border-border/60 bg-muted/20 px-3 py-2">
                          <ChatMarkdown
                            text={maskMarkdownFrontmatter(file.content)}
                            cwd={selectedProject?.workspaceRoot}
                            environmentId={environmentId}
                            headingLevelOffset={3}
                            className="text-xs leading-relaxed"
                          />
                        </div>
                      ) : (
                        <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded-md border border-border/60 bg-muted/30 px-2 py-1.5">
                          {file.content}
                        </pre>
                      )}
                    </details>
                  ))}
                </div>
                <div className="space-y-1">
                  <p className="text-xs font-medium text-muted-foreground">
                    <T>Automations</T>
                  </p>
                  {preview.tasks.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      <T>No scheduled tasks.</T>
                    </p>
                  ) : (
                    <>
                      <p className="text-xs text-muted-foreground">
                        <T>Scheduled tasks are created paused.</T>
                      </p>
                      <div className="space-y-1">
                        {botKeyedEntries(preview.tasks, (task) => task.title).map(
                          ({ key, item: task }) => (
                            <details
                              key={key}
                              className="rounded-md border border-border/60 px-2.5 py-1.5 text-xs"
                            >
                              <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2">
                                <span className="font-medium">{task.title}</span>
                                <span className="flex items-center gap-1.5 text-muted-foreground">
                                  {scheduleLabel(task.schedule, timestampFormat, undefined, undefined, messages)}
                                  <Badge variant="outline" size="sm">
                                    <T>Paused</T>
                                  </Badge>
                                </span>
                              </summary>
                              <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded-md border border-border/60 bg-muted/30 px-2 py-1.5">
                                {task.prompt}
                              </pre>
                            </details>
                          ),
                        )}
                      </div>
                    </>
                  )}
                </div>
              </div>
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
              !canOperate ||
              !connected ||
              !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) ||
              selectedTemplateId === null ||
              preview === null ||
              selectedProjectId.length === 0 ||
              activeSelection === null
            }
            onClick={() => void submit()}
          >
            {saving ? gt`Creating…` : gt`Create bot`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
