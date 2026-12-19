import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { maskMarkdownFrontmatter } from "@t3tools/shared/markdownFrontmatter";
import {
  isBotError,
  AuthOrchestrationOperateScope,
  type BotImportApplyResult,
  type BotImportConflictStrategy,
  type BotImportEntryAction,
  type EnvironmentId,
  type ModelSelection,
  type ProjectId,
} from "@t3tools/contracts";
import type { MenuAction } from "@react-native-menu/menu";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { msg, T, useGT, useLocale, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Button } from "../../components/ui/Button";
import { Menu } from "../../components/ui/Menu";
import { Notice } from "../../components/ui/Notice";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { buildModelOptions } from "../../lib/modelOptions";
import { uuidv4 } from "../../lib/uuid";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useEnvironmentServerConfig, useProjects } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { readEnvironmentScope } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAtomValue } from "@effect/atom-react";
import { BotAvatarBadge } from "../bots/BotAvatarBadge";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { botKeyedEntries, botTemplateCreateInput } from "./botIntelligence.logic";
import { botProjectIdsForGroup, filterBotsByProject } from "./botsSettings.logic";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { scheduledTaskDefaultModel } from "./scheduledTaskDraft";
import { formatScheduledTaskInterval } from "./scheduledTaskPresentation";
import { useSettingsEnvironmentFilter } from "./settings-environment-filter";
import { settingsTargetsForProject } from "./settings-environment-filter.logic";

type BotTemplateImportRoutes = {
  SettingsBotHome: {
    readonly environmentId: EnvironmentId;
    readonly botId: string;
  };
};

const IMPORT_LAYOUT_LABELS = {
  orca: msg("Orca", { $context: "bot import folder layout" }),
  openclaw: msg("OpenClaw", { $context: "bot import folder layout" }),
  hermes: msg("Hermes", { $context: "bot import folder layout" }),
  generic: msg("Generic", { $context: "bot import folder layout" }),
  unknown: msg("Unknown", { $context: "bot import folder layout" }),
} as const;

const IMPORT_FILE_KIND_LABELS = {
  soul: msg("Soul", { $context: "bot import file kind" }),
  memory: msg("Memory", { $context: "bot import file kind" }),
  skill: msg("Skill", { $context: "bot import file kind" }),
} as const;

const IMPORT_ENTRY_ACTION_LABELS: Record<BotImportEntryAction, string> = {
  add: msg("Add", { $context: "bot import entry action" }),
  update: msg("Update", { $context: "bot import entry action" }),
  unchanged: msg("Unchanged", { $context: "bot import entry action" }),
  conflict: msg("Conflict", { $context: "bot import entry action" }),
};

const TEMPLATE_CATEGORY_LABELS: Readonly<Record<string, string>> = {
  review: msg("Review", { $context: "bot template category" }),
  release: msg("Release", { $context: "bot template category" }),
  triage: msg("Triage", { $context: "bot template category" }),
  development: msg("Development", { $context: "bot template category" }),
  maintenance: msg("Maintenance", { $context: "bot template category" }),
};

const IMPORT_SKIP_REASON_LABELS: Readonly<Record<string, string>> = {
  credential_file_skipped: msg("Credentials skipped", { $context: "bot import skip reason" }),
  symlink_skipped: msg("Symlink skipped", { $context: "bot import skip reason" }),
  not_a_file: msg("Not a file", { $context: "bot import skip reason" }),
  file_too_large: msg("File too large", { $context: "bot import skip reason" }),
  skill_limit_reached: msg("Skill limit reached", { $context: "bot import skip reason" }),
  unsupported_file_type: msg("Unsupported file type", { $context: "bot import skip reason" }),
  invalid_skill_name: msg("Invalid skill name", { $context: "bot import skip reason" }),
  invalid_content: msg("Invalid content", { $context: "bot import skip reason" }),
  invalid_skill: msg("Invalid skill", { $context: "bot import skip reason" }),
  no_supported_skill_file: msg("No supported skill file", { $context: "bot import skip reason" }),
  ambiguous_skill_folder: msg("Ambiguous skill folder", { $context: "bot import skip reason" }),
  too_large_for_bot_home: msg("Too large for bot home", { $context: "bot import skip reason" }),
  skill_too_large: msg("Skill file too large", { $context: "bot import skip reason" }),
};

function errorText(cause: unknown, messages: ReturnType<typeof useMessages>): string {
  return cause instanceof Error
    ? (errorDisplayMessage(cause, messages) ?? cause.message)
    : String(cause);
}

function weekdayLabel(index: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(
    Date.UTC(2024, 0, 7 + index),
  );
}

function templateScheduleLabel(
  schedule:
    | { readonly type: "interval"; readonly everyMs: number }
    | {
        readonly type: "fixed_time";
        readonly timeOfDay: string;
        readonly weekdays?: ReadonlyArray<number>;
      },
  gt: ReturnType<typeof useGT>,
  m: ReturnType<typeof useMessages>,
  locale: string,
): string {
  if (schedule.type === "interval") return formatScheduledTaskInterval(schedule.everyMs, m);
  const time = schedule.timeOfDay;
  if (schedule.weekdays === undefined || schedule.weekdays.length === 0) {
    return gt("Every day at {time}", { time });
  }
  if (schedule.weekdays.length === 7) return gt("Every day at {time}", { time });
  const days = schedule.weekdays.map((day) => weekdayLabel(day, locale)).join(", ");
  return gt("{days} at {time}", { days, time });
}

function SelectRow(props: {
  readonly label: string;
  readonly value: string;
  readonly actions: ReadonlyArray<MenuAction>;
  readonly onSelect: (id: string) => void;
  readonly disabled?: boolean;
  readonly borderTop?: boolean;
}) {
  const gt = useGT();
  const className = props.borderTop
    ? "min-h-14 flex-row items-center gap-3 border-t border-border-subtle px-4 py-3"
    : "min-h-14 flex-row items-center gap-3 px-4 py-3";
  if (props.disabled || props.actions.length === 0) {
    return (
      <View className={className}>
        <Text textRole="body" className="text-foreground">
          {props.label}
        </Text>
        <Text
          textRole="footnote"
          className="min-w-0 flex-1 text-right text-foreground-muted"
          numberOfLines={1}
        >
          {props.value}
        </Text>
      </View>
    );
  }
  return (
    <Menu
      actions={[...props.actions]}
      onPressAction={({ nativeEvent }) => props.onSelect(nativeEvent.event)}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("{label}, {value}", { label: props.label, value: props.value })}
        className={`${className} active:opacity-70`}
      >
        <Text textRole="body" className="text-foreground">
          {props.label}
        </Text>
        <Text
          textRole="footnote"
          className="min-w-0 flex-1 text-right text-foreground-muted"
          numberOfLines={1}
        >
          {props.value}
        </Text>
        <SymbolView
          name="chevron.right"
          size={14}
          tintColorClassName="accent-chevron"
          type="monochrome"
        />
      </Pressable>
    </Menu>
  );
}

function ExpandableContent(props: {
  readonly label: string;
  readonly content: string;
  readonly expandedLabel: string;
  readonly markdown?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const markdownStyles = useMarkdownPreviewStyles();
  return (
    <View className="gap-1">
      <Button
        size="compact"
        label={open ? props.expandedLabel : props.label}
        onPress={() => setOpen((current) => !current)}
      />
      {open ? (
        props.markdown ? (
          <View className="rounded-2xl border border-border-subtle p-3">
            <SelectableMarkdownText
              markdown={maskMarkdownFrontmatter(props.content)}
              textStyle={markdownStyles.nativeTextStyle}
            />
          </View>
        ) : (
          <Text className="rounded-2xl border border-border-subtle p-3 text-sm text-foreground">
            {props.content}
          </Text>
        )
      ) : null}
    </View>
  );
}

export function SettingsBotTemplatesRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<BotTemplateImportRoutes>>();
  const { availableTargets, selectedTargets, selectedProjectKey, projectGroups } =
    useSettingsEnvironmentFilter();
  const selectedGroup = projectGroups.find((group) => group.key === selectedProjectKey);
  const projectFilter = selectedProjectKey === null ? null : selectedGroup;
  const targets = settingsTargetsForProject(selectedTargets, projectFilter);
  const allProjects = useProjects();
  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<EnvironmentId | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState<ProjectId | null>(null);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [avatar, setAvatar] = useState("");
  const [selectedModel, setSelectedModel] = useState<ModelSelection | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef<{ readonly scope: string; readonly id: string } | null>(null);
  const filterScope = `${selectedProjectKey ?? ""}:${targets.map((target) => target.environmentId).join(",")}`;
  const [lastFilterScope, setLastFilterScope] = useState(filterScope);
  if (lastFilterScope !== filterScope) {
    setLastFilterScope(filterScope);
    setSelectedEnvironmentId(null);
    setSelectedProjectId(null);
    setSelectedTemplateId(null);
    setSelectedModel(null);
    setError(null);
  }
  const activeEnvironment =
    targets.find((target) => target.environmentId === selectedEnvironmentId) ?? targets[0] ?? null;
  const environmentId = activeEnvironment?.environmentId ?? null;
  const canCreate = useAtomValue(
    serverEnvironment.botsTemplateCreate.permissionAtom(environmentId),
  );
  const createFromTemplate = useAtomCommand(serverEnvironment.botsTemplateCreate, {
    label: "bot template create",
    reportFailure: false,
  });
  const templatesQuery = useEnvironmentQuery(
    environmentId === null
      ? null
      : serverEnvironment.botsTemplatesList({ environmentId, input: {} }),
  );
  const previewQuery = useEnvironmentQuery(
    environmentId === null || selectedTemplateId === null
      ? null
      : serverEnvironment.botsTemplatePreview({
          environmentId,
          input: { templateId: selectedTemplateId },
        }),
  );
  const config = useEnvironmentServerConfig(environmentId);
  const projectIds =
    environmentId === null ? null : botProjectIdsForGroup(projectFilter, environmentId);
  const projects = allProjects
    .filter(
      (project) =>
        project.environmentId === environmentId &&
        project.archivedAt == null &&
        (projectIds === null || projectIds.includes(project.id)),
    )
    .sort((left, right) => Number(right.pinnedAt != null) - Number(left.pinnedAt != null));
  const activeProject =
    projects.find((project) => project.id === selectedProjectId) ?? projects[0] ?? null;
  const defaultModel = scheduledTaskDefaultModel(config, activeProject);
  const activeModel = selectedModel ?? defaultModel;
  const modelOptions = buildModelOptions(config, activeModel, undefined, activeProject?.id ?? null);
  const activeModelLabel =
    modelOptions.find(
      (option) =>
        option.selection.instanceId === activeModel?.instanceId &&
        option.selection.model === activeModel.model,
    )?.label ??
    activeModel?.model ??
    (modelOptions.length === 0 ? gt("No models available") : gt("Choose a model"));
  const selectedTemplate = previewQuery.data?.template;
  const preview = previewQuery.data;
  const trimmedName = name.trim();

  const resetRequestId = () => {
    requestId.current = null;
    setError(null);
  };

  const submit = async () => {
    if (
      saving ||
      environmentId === null ||
      !canCreate ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    if (selectedTemplateId === null) {
      setError(gt("Select a template."));
      return;
    }
    if (activeProject === null) {
      setError(gt("Select a home project."));
      return;
    }
    if (activeModel === null) {
      setError(gt("Select a model."));
      return;
    }
    if (requestId.current?.scope !== filterScope) {
      requestId.current = { scope: filterScope, id: uuidv4() };
    }
    const input = botTemplateCreateInput(
      { templateId: selectedTemplateId, name, slug, avatar, projectId: activeProject.id },
      activeModel,
      requestId.current.id,
    );
    if (input === null) {
      setError(gt("Check the template, name, home project, and model."));
      return;
    }
    setSaving(true);
    setError(null);
    const response = await createFromTemplate({ environmentId, input });
    setSaving(false);
    if (response._tag === "Failure") {
      if (!isAtomCommandInterrupted(response)) {
        setError(errorText(squashAtomCommandFailure(response), m));
      }
      return;
    }
    requestId.current = null;
    navigation.replace("SettingsBotHome", {
      environmentId,
      botId: response.value.bot.id,
    });
  };

  return (
    <SettingsScreen title={gt("Create from template")}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-5 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <Text className="px-1 text-sm text-foreground-muted">
          <T>Templates add starter files, skills, and paused automations.</T>
        </Text>
        {availableTargets.length === 0 ? (
          <Text className="px-2 text-base text-foreground-muted">
            <T>Connect an environment to create a bot from a template.</T>
          </Text>
        ) : targets.length === 0 ? (
          <Text className="px-2 text-base text-foreground-muted">
            <T>No environments match these filters. Change the filter above.</T>
          </Text>
        ) : (
          <>
            <SettingsSection title={gt("Destination")}>
              <SelectRow
                label={gt("Runs on")}
                value={activeEnvironment?.label ?? gt("Unavailable environment")}
                actions={targets.map((target) => ({
                  id: target.environmentId,
                  title: target.label,
                }))}
                disabled={saving}
                onSelect={(id) => {
                  const target = targets.find((entry) => entry.environmentId === id);
                  if (!target) return;
                  resetRequestId();
                  setSelectedEnvironmentId(target.environmentId);
                  setSelectedProjectId(null);
                  setSelectedModel(null);
                  setSelectedTemplateId(null);
                }}
              />
              <SelectRow
                borderTop
                label={gt("Home project")}
                value={
                  activeProject?.title ??
                  (projects.length === 0 ? gt("No projects available") : gt("Choose project"))
                }
                actions={projects.map((project) => ({
                  id: project.id,
                  title: project.title,
                }))}
                disabled={saving}
                onSelect={(id) => {
                  const project = projects.find((entry) => entry.id === id);
                  if (!project) return;
                  resetRequestId();
                  setSelectedProjectId(project.id);
                  setSelectedModel(null);
                }}
              />
              <View className="gap-2 border-t border-border-subtle px-4 py-3">
                <Text className="text-sm text-foreground-muted">
                  <T>Name (optional)</T>
                </Text>
                <AppTextInput
                  accessibilityLabel={gt("Bot name")}
                  value={name}
                  editable={!saving}
                  placeholder={preview?.name ?? preview?.template.name ?? gt("Template name")}
                  onChangeText={(value) => {
                    resetRequestId();
                    setName(value);
                  }}
                />
                <Text className="text-sm text-foreground-muted">
                  <T>Defaults to the template name.</T>
                </Text>
                <Text className="mt-2 text-sm text-foreground-muted">
                  <T>Slug (optional)</T>
                </Text>
                <AppTextInput
                  accessibilityLabel={gt("Bot slug")}
                  value={slug}
                  editable={!saving}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder={gt("e.g. local-dev-maintainer")}
                  onChangeText={(value) => {
                    resetRequestId();
                    setSlug(value);
                  }}
                />
                <Text className="mt-2 text-sm text-foreground-muted">
                  <T>Avatar (optional)</T>
                </Text>
                <AppTextInput
                  accessibilityLabel={gt("Bot avatar")}
                  value={avatar}
                  editable={!saving}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder={selectedTemplate?.avatar ?? gt("Emoji or image URL")}
                  onChangeText={(value) => {
                    resetRequestId();
                    setAvatar(value);
                  }}
                />
              </View>
              <SelectRow
                borderTop
                label={gt("Model")}
                value={activeModelLabel}
                actions={modelOptions.map((option) => ({
                  id: option.key,
                  title: option.label,
                }))}
                disabled={saving || environmentId === null}
                onSelect={(key) => {
                  const option = modelOptions.find((entry) => entry.key === key);
                  if (!option) return;
                  resetRequestId();
                  setSelectedModel(option.selection);
                }}
              />
            </SettingsSection>
            <SettingsSection title={gt("Templates")}>
              {templatesQuery.error ? (
                <Text className="p-4 text-base text-danger-foreground">{templatesQuery.error}</Text>
              ) : templatesQuery.data === null ? (
                <Text className="p-4 text-base text-foreground-muted">
                  <T>Loading templates…</T>
                </Text>
              ) : templatesQuery.data.templates.length === 0 ? (
                <Text className="p-4 text-base text-foreground-muted">
                  <T>No templates available.</T>
                </Text>
              ) : (
                templatesQuery.data.templates.map((template) => {
                  const selected = selectedTemplateId === template.id;
                  return (
                    <View
                      key={template.id}
                      className="gap-2 border-t border-border-subtle px-4 py-3"
                    >
                      <View className="flex-row items-center gap-2.5">
                        <BotAvatarBadge
                          avatar={template.avatar ?? null}
                          seed={template.id || template.name}
                          size="md"
                        />
                        <Text className="min-w-0 flex-1 text-base font-t3-medium text-foreground">
                          {`${template.name} · ${gt("v{version}", { version: template.version })}${
                            template.category
                              ? ` · ${
                                  TEMPLATE_CATEGORY_LABELS[template.category]
                                    ? m(TEMPLATE_CATEGORY_LABELS[template.category]!)
                                    : template.category
                                }`
                              : ""
                          }`}
                        </Text>
                      </View>
                      <Text className="text-sm text-foreground-muted">{template.description}</Text>
                      <Text className="text-sm text-foreground-muted">{template.purpose}</Text>
                      <View className="flex-row">
                        <Button
                          size="compact"
                          label={selected ? gt("Selected") : gt("Preview")}
                          disabled={saving}
                          accessibilityLabel={gt("Preview {name}", { name: template.name })}
                          onPress={() => {
                            resetRequestId();
                            setSelectedTemplateId(template.id);
                          }}
                        />
                      </View>
                    </View>
                  );
                })
              )}
            </SettingsSection>
            {selectedTemplateId === null ? (
              <Text className="px-2 text-sm text-foreground-muted">
                <T>Select a template to preview its files and tasks.</T>
              </Text>
            ) : previewQuery.error ? (
              <Text className="px-2 text-sm text-danger-foreground">{previewQuery.error}</Text>
            ) : preview === null ? (
              <Text className="px-2 text-sm text-foreground-muted">
                <T>Loading template preview…</T>
              </Text>
            ) : (
              <SettingsSection title={gt("Preview")}>
                <View className="gap-2 px-4 py-3">
                  <Text className="text-base font-t3-medium text-foreground">
                    {trimmedName.length > 0
                      ? trimmedName
                      : (selectedTemplate?.name ?? preview.name)}
                  </Text>
                  <Text className="text-sm text-foreground-muted">{preview.purpose}</Text>
                </View>
                <View className="gap-2 border-t border-border-subtle px-4 py-3">
                  <Text className="text-sm text-foreground-muted">
                    <T>Files</T>
                  </Text>
                  {preview.files.map((file) => (
                    <View key={file.path} className="gap-1">
                      <Text className="text-sm text-foreground">
                        {`${file.path} · ${gt("{bytes} B", { bytes: file.bytes })}`}
                      </Text>
                      <ExpandableContent
                        label={gt("Show file content")}
                        expandedLabel={gt("Hide file content")}
                        content={file.content}
                        markdown={file.path.toLowerCase().endsWith(".md")}
                      />
                    </View>
                  ))}
                </View>
                <View className="gap-2 border-t border-border-subtle px-4 py-3">
                  <Text className="text-sm text-foreground-muted">
                    <T>Automations</T>
                  </Text>
                  {preview.tasks.length === 0 ? (
                    <Text className="text-sm text-foreground-muted">
                      <T>No scheduled tasks.</T>
                    </Text>
                  ) : (
                    <>
                      <Text className="text-sm text-foreground-muted">
                        <T>Scheduled tasks are created paused.</T>
                      </Text>
                      {botKeyedEntries(preview.tasks, (task) => task.title).map(
                        ({ key, item: task }) => (
                          <View
                            key={key}
                            className="gap-1 rounded-2xl border border-border-subtle p-3"
                          >
                            <Text className="text-sm text-foreground">{task.title}</Text>
                            <Text className="text-sm text-foreground-muted">
                              {`${templateScheduleLabel(task.schedule, gt, m, locale)} · ${gt("Paused")}`}
                            </Text>
                            <ExpandableContent
                              label={gt("Show prompt")}
                              expandedLabel={gt("Hide prompt")}
                              content={task.prompt}
                            />
                          </View>
                        ),
                      )}
                    </>
                  )}
                </View>
              </SettingsSection>
            )}
            {error ? <Notice tone="danger" message={error} /> : null}
            {!canCreate ? (
              <Text className="px-2 text-sm text-foreground-muted">
                <T>You don't have permission to create bots in this environment.</T>
              </Text>
            ) : null}
            <View className="px-1">
              <Button
                tone="primary"
                fullWidth
                label={saving ? gt("Creating…") : gt("Create bot")}
                loading={saving}
                disabled={
                  saving ||
                  environmentId === null ||
                  !canCreate ||
                  templatesQuery.data === null ||
                  selectedTemplateId === null
                }
                onPress={() => void submit()}
              />
            </View>
          </>
        )}
      </ScrollView>
    </SettingsScreen>
  );
}

export function SettingsBotImportRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const insets = useSafeAreaInsets();
  const { availableTargets, selectedTargets, selectedProjectKey, projectGroups } =
    useSettingsEnvironmentFilter();
  const selectedGroup = projectGroups.find((group) => group.key === selectedProjectKey);
  const projectFilter = selectedProjectKey === null ? null : selectedGroup;
  const targets = settingsTargetsForProject(selectedTargets, projectFilter);
  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<EnvironmentId | null>(null);
  const [selectedBotId, setSelectedBotId] = useState<string | null>(null);
  const [path, setPath] = useState("");
  const [inspectedPath, setInspectedPath] = useState<string | null>(null);
  const [conflictStrategy, setConflictStrategy] = useState<BotImportConflictStrategy>("keep_local");
  const [confirmed, setConfirmed] = useState(false);
  const [applying, setApplying] = useState(false);
  const [changed, setChanged] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BotImportApplyResult | null>(null);
  const filterScope = `${selectedProjectKey ?? ""}:${targets.map((target) => target.environmentId).join(",")}`;
  const [lastFilterScope, setLastFilterScope] = useState(filterScope);
  if (lastFilterScope !== filterScope) {
    setLastFilterScope(filterScope);
    setSelectedEnvironmentId(null);
    setSelectedBotId(null);
    setInspectedPath(null);
    setConfirmed(false);
    setChanged(false);
    setError(null);
    setResult(null);
  }
  const activeEnvironment =
    targets.find((target) => target.environmentId === selectedEnvironmentId) ?? targets[0] ?? null;
  const environmentId = activeEnvironment?.environmentId ?? null;
  const canApply = useAtomValue(serverEnvironment.botsImportApply.permissionAtom(environmentId));
  const applyImport = useAtomCommand(serverEnvironment.botsImportApply, {
    label: "bot import apply",
    reportFailure: false,
  });
  const botsQuery = useEnvironmentQuery(
    environmentId === null ? null : serverEnvironment.botsLive({ environmentId, input: {} }),
  );
  const bots = filterBotsByProject(
    botsQuery.data?.bots ?? [],
    environmentId === null ? null : botProjectIdsForGroup(projectFilter, environmentId),
  );
  const activeBot =
    bots.find((bot) => bot.id === selectedBotId) ?? (bots.length === 1 ? (bots[0] ?? null) : null);
  const inspectQuery = useEnvironmentQuery(
    environmentId === null || inspectedPath === null
      ? null
      : serverEnvironment.botsImportInspect({
          environmentId,
          input: {
            path: inspectedPath,
            ...(activeBot ? { botId: activeBot.id } : {}),
          },
        }),
  );
  const plan = inspectQuery.data;
  const incremental = plan?.incremental;
  const fileDiffByTargetPath = new Map(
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
    if (inspecting || applying) return;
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
      environmentId === null ||
      activeBot === null ||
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
        botId: activeBot.id,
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
          setError(errorText(cause, m));
        }
      }
      return;
    }
    setResult(response.value);
    setConfirmed(false);
    inspectQuery.refresh();
    botsQuery.refresh();
  };

  return (
    <SettingsScreen title={gt("Import bot folder")}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-5 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <Text className="px-1 text-sm text-foreground-muted">
          {activeBot
            ? gt(
                "Load soul, memory, skills, and paused automations from a bot folder into {name}.",
                { name: activeBot.name },
              )
            : gt("Load soul, memory, skills, and paused automations from a bot folder into a bot.")}
        </Text>
        {availableTargets.length === 0 ? (
          <Text className="px-2 text-base text-foreground-muted">
            <T>Connect an environment to import a bot folder.</T>
          </Text>
        ) : targets.length === 0 ? (
          <Text className="px-2 text-base text-foreground-muted">
            <T>No environments match these filters. Change the filter above.</T>
          </Text>
        ) : (
          <>
            <SettingsSection title={gt("Destination")}>
              <SelectRow
                label={gt("Runs on")}
                value={activeEnvironment?.label ?? gt("Unavailable environment")}
                actions={targets.map((target) => ({
                  id: target.environmentId,
                  title: target.label,
                }))}
                disabled={applying}
                onSelect={(id) => {
                  const target = targets.find((entry) => entry.environmentId === id);
                  if (!target) return;
                  setSelectedEnvironmentId(target.environmentId);
                  setSelectedBotId(null);
                  setInspectedPath(null);
                  setConfirmed(false);
                  setChanged(false);
                  setError(null);
                  setResult(null);
                }}
              />
              {botsQuery.error ? (
                <Text className="border-t border-border-subtle p-4 text-sm text-danger-foreground">
                  {botsQuery.error}
                </Text>
              ) : botsQuery.data === null ? (
                <Text className="border-t border-border-subtle p-4 text-sm text-foreground-muted">
                  <T>Loading bots…</T>
                </Text>
              ) : bots.length === 0 ? (
                <Text className="border-t border-border-subtle p-4 text-sm text-foreground-muted">
                  <T>No bots in this environment. Turn on bots or create one first.</T>
                </Text>
              ) : (
                <SelectRow
                  borderTop
                  label={gt("Bot")}
                  value={activeBot?.name ?? gt("Choose bot")}
                  actions={bots.map((bot) => ({ id: bot.id, title: bot.name }))}
                  disabled={applying}
                  onSelect={(id) => {
                    setSelectedBotId(id);
                    setConfirmed(false);
                    setChanged(false);
                    setError(null);
                    setResult(null);
                  }}
                />
              )}
            </SettingsSection>
            <SettingsSection title={gt("Bot folder")}>
              <View className="gap-2 px-4 py-3">
                <Text className="text-sm text-foreground-muted">
                  <T>Bot folder path</T>
                </Text>
                <AppTextInput
                  accessibilityLabel={gt("Bot folder path")}
                  value={path}
                  editable={!applying}
                  placeholder="/path/to/bot-folder"
                  onChangeText={(value) => {
                    setPath(value);
                    setError(null);
                    setChanged(false);
                    setConfirmed(false);
                    setResult(null);
                  }}
                />
              </View>
              <View className="border-t border-border-subtle px-4 py-3">
                <Button
                  size="compact"
                  label={inspecting ? gt("Inspecting…") : gt("Inspect")}
                  loading={inspecting}
                  disabled={applying || inspecting || trimmedPath.length === 0}
                  onPress={inspect}
                />
              </View>
            </SettingsSection>
            {inspectedPath === null ? (
              <Text className="px-2 text-sm text-foreground-muted">
                <T>Inspect a folder to see what will be imported before writing files.</T>
              </Text>
            ) : pathChanged ? (
              <Text className="px-2 text-sm text-foreground-muted">
                <T>Click Inspect to preview the edited path.</T>
              </Text>
            ) : inspectQuery.error ? (
              <Notice tone="danger" message={inspectQuery.error} />
            ) : plan === null ? (
              <Text className="px-2 text-sm text-foreground-muted">
                <T>Inspecting folder…</T>
              </Text>
            ) : (
              <SettingsSection title={gt("Import plan")}>
                <View className="gap-2 px-4 py-3">
                  <Text className="text-sm text-foreground">
                    {`${m(IMPORT_LAYOUT_LABELS[plan.layout])} · ${plan.sourcePath}`}
                  </Text>
                  <Text className="text-sm text-foreground-muted">
                    <T>
                      Imported content is untrusted. Review the plan before applying. Credentials,
                      keys, and browser logins are skipped.
                    </T>
                  </Text>
                </View>
                {plan.warnings.length > 0 ? (
                  <View className="gap-1 border-t border-border-subtle px-4 py-3">
                    <Text className="text-sm text-foreground-muted">
                      <T>Warnings</T>
                    </Text>
                    {botKeyedEntries(plan.warnings, (warning) => warning).map(
                      ({ key, item: warning }) => (
                        <Text key={key} className="text-sm text-foreground-muted">
                          {warning}
                        </Text>
                      ),
                    )}
                  </View>
                ) : null}
                <View className="gap-2 border-t border-border-subtle px-4 py-3">
                  <Text className="text-sm text-foreground-muted">
                    {gt("Files to import ({count})", { count: plan.files.length })}
                  </Text>
                  {plan.files.length === 0 ? (
                    <Text className="text-sm text-foreground-muted">
                      <T>No files will be imported.</T>
                    </Text>
                  ) : (
                    plan.files.map((file) => {
                      const diff = fileDiffByTargetPath.get(file.targetPath);
                      return (
                        <View
                          key={file.targetPath}
                          className="gap-1 rounded-2xl border border-border-subtle p-3"
                        >
                          <Text className="text-sm text-foreground">
                            {`${m(IMPORT_FILE_KIND_LABELS[file.kind])} · ${file.targetPath}${
                              diff ? ` · ${m(IMPORT_ENTRY_ACTION_LABELS[diff.action])}` : ""
                            }`}
                          </Text>
                          <Text className="text-sm text-foreground-muted">
                            {`${file.sourcePath} · ${gt("{bytes} B", { bytes: file.bytes })}`}
                          </Text>
                          <ExpandableContent
                            label={gt("Show file content")}
                            expandedLabel={gt("Hide file content")}
                            content={file.content}
                          />
                        </View>
                      );
                    })
                  )}
                </View>
                <View className="gap-2 border-t border-border-subtle px-4 py-3">
                  <Text className="text-sm text-foreground-muted">
                    {gt("Tasks to create ({count})", { count: plan.tasks.length })}
                  </Text>
                  {plan.tasks.length === 0 ? (
                    <Text className="text-sm text-foreground-muted">
                      <T>No tasks will be created.</T>
                    </Text>
                  ) : (
                    botKeyedEntries(plan.tasks, (task) => task.title).map(({ key, item: task }) => {
                      const diff = taskDiffByTitle.get(task.title);
                      return (
                        <View
                          key={key}
                          className="gap-1 rounded-2xl border border-border-subtle p-3"
                        >
                          <Text className="text-sm text-foreground">
                            {`${task.title}${diff ? ` · ${m(IMPORT_ENTRY_ACTION_LABELS[diff.action])}` : ""}`}
                          </Text>
                          <Text className="text-sm text-foreground-muted">
                            {`${templateScheduleLabel(task.schedule, gt, m, locale)} · ${gt("Paused")}`}
                          </Text>
                          <ExpandableContent
                            label={gt("Show prompt")}
                            expandedLabel={gt("Hide prompt")}
                            content={task.prompt}
                          />
                        </View>
                      );
                    })
                  )}
                </View>
                {plan.skipped.length > 0 ? (
                  <View className="gap-1 border-t border-border-subtle px-4 py-3">
                    <Text className="text-sm text-foreground-muted">
                      {gt("Skipped entries ({count})", { count: plan.skipped.length })}
                    </Text>
                    {botKeyedEntries(
                      plan.skipped,
                      (entry) => `${entry.sourcePath}:${entry.reason}`,
                    ).map(({ key, item: entry }) => (
                      <View key={key} className="flex-row items-center justify-between gap-2">
                        <Text className="min-w-0 flex-1 text-sm text-foreground-muted">
                          {entry.sourcePath}
                        </Text>
                        <Text className="text-sm text-foreground-muted">
                          {IMPORT_SKIP_REASON_LABELS[entry.reason] !== undefined
                            ? m(IMPORT_SKIP_REASON_LABELS[entry.reason]!)
                            : entry.reason}
                        </Text>
                      </View>
                    ))}
                  </View>
                ) : null}
                {incremental && incremental.isReimport ? (
                  <View className="gap-2 border-t border-border-subtle px-4 py-3">
                    <Text className="text-sm text-foreground-muted">
                      <T>Conflict resolution</T>
                    </Text>
                    <SegmentedControl
                      variant="card"
                      options={[
                        { value: "keep_local", label: gt("Keep local edits") },
                        { value: "overwrite", label: gt("Overwrite local") },
                      ]}
                      selected={conflictStrategy}
                      onSelect={(value) => setConflictStrategy(value as BotImportConflictStrategy)}
                    />
                    {incremental.hasConflicts ? (
                      <Text className="text-xs text-foreground-muted">
                        <T>
                          Some files or tasks were edited locally since the last import. Keep local
                          edits is selected by default.
                        </T>
                      </Text>
                    ) : null}
                  </View>
                ) : null}
                {nothingToApply ? (
                  <Text className="border-t border-border-subtle px-4 py-3 text-sm text-foreground-muted">
                    <T>Nothing to import from this folder.</T>
                  </Text>
                ) : (
                  <SettingsSwitchRow
                    label={gt(
                      "I understand imported content is untrusted and confirm writing these files.",
                    )}
                    value={confirmed}
                    disabled={applying || inspecting || !canApply}
                    onValueChange={(value) => setConfirmed(value)}
                  />
                )}
              </SettingsSection>
            )}
            {result ? (
              <Notice
                message={`${gt("Import complete")} · ${gt("Files imported: {count}", {
                  count: result.appliedFiles.length,
                })} · ${gt("Paused tasks created: {count}", {
                  count: result.createdTaskIds.length,
                })}${result.appliedFiles.length > 0 ? ` · ${result.appliedFiles.join(", ")}` : ""}`}
              />
            ) : null}
            {error ? (
              <>
                <Notice tone="danger" message={error} />
                {changed ? (
                  <View className="px-1">
                    <Button
                      size="compact"
                      label={gt("Inspect again")}
                      disabled={applying || inspecting}
                      onPress={() => {
                        setError(null);
                        setChanged(false);
                        setConfirmed(false);
                        inspectQuery.refresh();
                      }}
                    />
                  </View>
                ) : null}
              </>
            ) : null}
            {activeBot === null && bots.length > 1 ? (
              <Text className="px-2 text-sm text-foreground-muted">
                <T>Choose the bot to import into.</T>
              </Text>
            ) : null}
            {!canApply && environmentId !== null ? (
              <Text className="px-2 text-sm text-foreground-muted">
                <T>You don't have permission to import into this environment.</T>
              </Text>
            ) : null}
            <View className="px-1">
              <Button
                tone="primary"
                fullWidth
                label={applying ? gt("Importing…") : gt("Apply import")}
                loading={applying}
                disabled={
                  applying ||
                  inspecting ||
                  inspectQuery.error !== null ||
                  environmentId === null ||
                  activeBot === null ||
                  !canApply ||
                  plan === null ||
                  !confirmed ||
                  nothingToApply ||
                  pathChanged ||
                  changed
                }
                onPress={() => void apply()}
              />
            </View>
          </>
        )}
      </ScrollView>
    </SettingsScreen>
  );
}
