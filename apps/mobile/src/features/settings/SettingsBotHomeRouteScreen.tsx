import { useAtomValue } from "@effect/atom-react";
import {
  botHomeFileCharCount,
  buildBotFolderEntries,
  type BotFolderEntryId,
} from "@t3tools/client-runtime/bots";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { SCHEDULED_TASK_CLIENT_CAPABILITIES } from "@t3tools/client-runtime/scheduled-task-capabilities";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { maskMarkdownFrontmatter } from "@t3tools/shared/markdownFrontmatter";
import {
  AuthOrchestrationOperateScope,
  BotId,
  EnvironmentId,
  type Bot,
  type BotHomeFile,
  type BotHomeFileKind,
  type BotHomeFileRevision,
  type BotSendMode,
  type BotSendResult,
  type BotSkillSummary,
  type BotThreadAssociation,
  type ThreadId,
} from "@t3tools/contracts";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { msg, T, useGT, useLocale, useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListRow } from "../../components/ui/ListRow";
import { Notice } from "../../components/ui/Notice";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { uuidv4 } from "../../lib/uuid";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useProjects, useThreadShells } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useWorkspaceEnvironments } from "../../state/workspace";
import { BotAvatarBadge } from "../bots/BotAvatarBadge";
import { buildBotFirstChatPrompts, deriveBotHomeWorkSummary } from "../bots/botHome.logic";
import {
  botRuntimeModeLabel,
  botWorkspaceBoundaryHint,
  botWorkspaceStrategyLabel,
  readBotAvatar,
  readBotSlug,
  resolveMobileBotFollowUpPolicy,
} from "../bots/botPresentation";
import { useWorkspaceBackNavigation } from "../layout/workspace/useAndroidWorkspaceNavigation";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import {
  BotActiveDispatchStrip,
  BotAgentSection,
  BotAutomationsSection,
  BotDecisionTimelineSection,
  BotFollowUpSection,
  BotItemsSection,
  BotRunHistorySection,
} from "./BotHomeSections";
import {
  BotLookAroundSection,
  BotSkillsSection,
  BotSuggestionsSection,
  BotToolPolicySection,
  BotUpkeepSection,
} from "./BotIntelligenceSections";
import { useSettingsEnvironmentFilter } from "./settings-environment-filter";
import {
  INITIAL_BOT_SEND_ATTEMPT,
  beginBotSendAttempt,
  botHomeFileSaveState,
  isBotRevisionConflict,
  resetBotSendAttempt,
  selectBotThreadGroupsForEnvironment,
  type BotSendAttemptState,
} from "./botsSettings.logic";

const SEND_MODES = [
  "auto",
  "steer",
  "queue",
  "restart",
] as const satisfies ReadonlyArray<BotSendMode>;

const SEND_MODE_LABELS: Record<BotSendMode, string> = {
  auto: msg("Auto", { $context: "bot send mode" }),
  queue: msg("Queue", { $context: "bot send mode" }),
  steer: msg("Steer", { $context: "bot send mode" }),
  restart: msg("Restart", { $context: "bot send mode" }),
};

const SEND_DELIVERY_LABELS: Record<BotSendResult["delivery"], string> = {
  started: msg("Started", { $context: "bot send delivery" }),
  queued: msg("Queued", { $context: "bot send delivery" }),
  steered: msg("Steered", { $context: "bot send delivery" }),
  restarted: msg("Restarted", { $context: "bot send delivery" }),
};

const FILE_TITLES: Record<BotHomeFileKind, string> = {
  soul: msg("Soul (soul.md)"),
  memory: msg("Memory (memory.md)"),
};

const REVISION_SOURCE_LABELS: Record<BotHomeFileRevision["source"], string> = {
  user: msg("User", { $context: "bot home file revision source" }),
  agent: msg("Agent", { $context: "bot home file revision source" }),
};

const MAX_SHOWN_REVISIONS = 10;

type BotHomeTab = "chat" | "home" | "automations" | "chats" | "files";

const BOT_HOME_TABS: ReadonlyArray<BotHomeTab> = ["chat", "home", "automations", "chats", "files"];

const BOT_HOME_TAB_LABELS: Record<BotHomeTab, string> = {
  chat: msg("Chat", { $context: "bot home tab" }),
  home: msg("Home", { $context: "bot home tab" }),
  automations: msg("Automations", { $context: "bot home tab" }),
  chats: msg("Chats", { $context: "bot home tab" }),
  files: msg("Files", { $context: "bot home tab" }),
};

export function BotHomeRouteScreen({
  route,
}: StaticScreenProps<{
  readonly environmentId: string;
  readonly botId: string;
  readonly itemId?: string;
  readonly tab?: BotHomeTab;
}>) {
  const environmentId = EnvironmentId.make(route.params.environmentId);
  const botId = BotId.make(route.params.botId);
  return (
    <BotHome
      key={`${environmentId}:${botId}`}
      environmentId={environmentId}
      botId={botId}
      focusedItemId={route.params.itemId}
      focusedTab={route.params.tab}
      presentation="workspace"
    />
  );
}

export function SettingsBotHomeRouteScreen({
  route,
}: StaticScreenProps<{
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
  readonly itemId?: string;
  readonly tab?: BotHomeTab;
}>) {
  const { environmentId, botId, itemId, tab } = route.params;
  return (
    <BotHome
      key={`${environmentId}:${botId}`}
      environmentId={environmentId}
      botId={botId}
      focusedItemId={itemId}
      focusedTab={tab}
      presentation="settings"
    />
  );
}

function BotHome({
  environmentId,
  botId,
  focusedItemId,
  focusedTab,
  presentation,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
  readonly focusedItemId?: string | undefined;
  readonly focusedTab?: BotHomeTab | undefined;
  readonly presentation: "workspace" | "settings";
}) {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const goBack = useWorkspaceBackNavigation();
  const selectDetail = useSelectWorkspaceDetail();
  const { availableTargets } = useSettingsEnvironmentFilter();
  const workspaceEnvironments = useWorkspaceEnvironments();
  const environmentAvailable =
    availableTargets.some((target) => target.environmentId === environmentId) ||
    workspaceEnvironments.some(
      (entry) => entry.environmentId === environmentId && entry.connectionState === "connected",
    );
  const botQuery = useEnvironmentQuery(
    serverEnvironment.botGet({ environmentId, input: { botId } }),
  );
  const itemsQuery = useEnvironmentQuery(
    serverEnvironment.botItemsLive({ environmentId, input: { botId } }),
  );
  const runsQuery = useEnvironmentQuery(
    serverEnvironment.botRunsLive({ environmentId, input: { botId, limit: 20 } }),
  );
  const suggestionsQuery = useEnvironmentQuery(
    serverEnvironment.botsSuggestionsSubscribe({ environmentId, input: { botId } }),
  );
  const tasksQuery = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({
      environmentId,
      input: { capabilities: SCHEDULED_TASK_CLIENT_CAPABILITIES },
    }),
  );
  const projects = useProjects();
  const routeIntentKey =
    focusedItemId !== undefined || focusedTab !== undefined
      ? `${focusedItemId ?? ""}:${focusedTab ?? ""}`
      : null;
  const [appliedRouteIntentKey, setAppliedRouteIntentKey] = useState<string | null>(routeIntentKey);
  const [activeTab, setActiveTab] = useState<BotHomeTab>(
    focusedItemId ? "home" : (focusedTab ?? "chat"),
  );
  const [selectedItemId, setSelectedItemId] = useState<string | null>(focusedItemId ?? null);
  const [selectedFileId, setSelectedFileId] = useState<BotFolderEntryId>("soul");
  const [rotatingSession, setRotatingSession] = useState(false);
  const [rotateNotice, setRotateNotice] = useState<string | null>(null);
  const [rotateError, setRotateError] = useState<string | null>(null);
  const canRotateHomeSession = useAtomValue(
    serverEnvironment.rotateBotHomeSession.permissionAtom(environmentId),
  );
  const rotateBotHomeSession = useAtomCommand(serverEnvironment.rotateBotHomeSession, {
    label: "bot rotate home session",
    reportFailure: false,
  });

  if (routeIntentKey !== appliedRouteIntentKey) {
    setAppliedRouteIntentKey(routeIntentKey);
    if (focusedItemId !== undefined) {
      setSelectedItemId(focusedItemId);
      setActiveTab("home");
    } else if (focusedTab !== undefined) {
      setActiveTab(focusedTab);
      if (focusedTab !== "home") {
        setSelectedItemId(null);
      }
    }
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Clear consumed one-shot route params (itemId / tab) from React Navigation after applying them.
  useEffect(() => {
    if (focusedItemId === undefined && focusedTab === undefined) {
      return;
    }
    (
      navigation as {
        setParams?: (params: { readonly itemId?: undefined; readonly tab?: undefined }) => void;
      }
    ).setParams?.({ itemId: undefined, tab: undefined });
  }, [focusedItemId, focusedTab, navigation]);

  const data = botQuery.data;
  const bot = data?.bot ?? null;
  const items = itemsQuery.data?.items ?? [];
  const replies = itemsQuery.data?.replies ?? [];
  const handoffs = itemsQuery.data?.handoffs ?? [];
  const project = bot
    ? projects.find(
        (entry) => entry.environmentId === environmentId && entry.id === bot.homeProjectId,
      )
    : undefined;
  const title = bot ? bot.name : gt("Bot home");
  const avatar = readBotAvatar(bot);
  const slug = readBotSlug(bot);
  const workSummary = data
    ? deriveBotHomeWorkSummary({
        bot: data.bot,
        associations: data.threads,
        items,
        runs: runsQuery.data?.runs ?? [],
        suggestions: suggestionsQuery.data?.suggestions ?? [],
        tasks: tasksQuery.data?.tasks ?? [],
      })
    : null;

  const openThread = (threadId: ThreadId) => {
    selectDetail({
      name: "Thread",
      params: {
        environmentId: String(environmentId),
        threadId: String(threadId),
      },
    });
  };

  const openEditor = () => {
    navigation.navigate("BotEditor", {
      environmentId: String(environmentId),
      botId: String(botId),
    });
  };

  const handleRotateHomeSession = async () => {
    if (
      rotatingSession ||
      !canRotateHomeSession ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    setRotatingSession(true);
    setRotateError(null);
    setRotateNotice(null);
    const response = await rotateBotHomeSession({
      environmentId,
      input: {
        botId,
        clientRequestId: uuidv4(),
        distillMemory: true,
      },
    });
    setRotatingSession(false);
    if (response._tag === "Failure") {
      if (!isAtomCommandInterrupted(response)) {
        setRotateError(errorDisplayMessage(squashAtomCommandFailure(response), m));
      }
      return;
    }
    setRotateNotice(gt("Started a fresh Home session. Previous chat is saved in Chats."));
    botQuery.refresh();
  };

  const body = (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentInsetAdjustmentBehavior="automatic"
      className="flex-1"
      contentContainerClassName="gap-5 px-5 pt-4"
      contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 24 }}
    >
      {!environmentAvailable ? (
        <Text className="px-2 text-base text-foreground-muted">
          <T>This environment is disconnected. Reconnect to view this bot.</T>
        </Text>
      ) : botQuery.error ? (
        <Text className="px-2 text-base text-danger-foreground">{botQuery.error}</Text>
      ) : !data || !workSummary ? (
        <Text className="px-2 text-base text-foreground-muted">
          <T>Loading bot…</T>
        </Text>
      ) : (
        <>
          <BotWorkHeaderCard
            bot={data.bot}
            avatar={avatar}
            slug={slug}
            projectTitle={project?.title ?? null}
            homeThreadId={workSummary.homeThreadId}
            canRotateHomeSession={canRotateHomeSession}
            rotatingSession={rotatingSession}
            rotateNotice={rotateNotice}
            rotateError={rotateError}
            onOpenChat={() => {
              if (workSummary.homeThreadId) openThread(workSummary.homeThreadId);
              else setActiveTab("chat");
            }}
            onRotateHomeSession={() => void handleRotateHomeSession()}
            onEdit={openEditor}
          />

          <SegmentedControl
            variant="card"
            size="compact"
            options={BOT_HOME_TABS.map((tab) => ({
              value: tab,
              label:
                tab === "home" && workSummary.needsYou > 0
                  ? `${m(BOT_HOME_TAB_LABELS[tab])} (${workSummary.needsYou})`
                  : m(BOT_HOME_TAB_LABELS[tab]),
            }))}
            selected={activeTab}
            onSelect={(value) => setActiveTab(value as BotHomeTab)}
          />

          {activeTab === "chat" ? (
            <>
              <BotActiveDispatchStrip
                environmentId={environmentId}
                bot={data.bot}
                onOpenItem={(itemId) => {
                  setSelectedItemId(itemId);
                  setActiveTab("home");
                }}
                onOpenThread={openThread}
              />
              <BotHomeChatSection
                environmentId={environmentId}
                bot={data.bot}
                projectTitle={project?.title ?? null}
                homeThreadId={workSummary.homeThreadId}
                firstJobOnboarding={workSummary.homeThreadId === null}
                onOpenThread={openThread}
                onSent={botQuery.refresh}
              />
            </>
          ) : null}

          {activeTab === "home" ? (
            <>
              <BotItemsSection
                environmentId={environmentId}
                botId={botId}
                bot={data.bot}
                selectedItemId={selectedItemId}
                onSelectItem={(itemId) => setSelectedItemId(itemId)}
                onCloseItem={() => setSelectedItemId(null)}
                onOpenThread={openThread}
              />
              {selectedItemId === null ? (
                <BotSuggestionsSection environmentId={environmentId} botId={botId} />
              ) : null}
            </>
          ) : null}

          {activeTab === "automations" ? (
            <>
              <BotAutomationsSection environmentId={environmentId} botId={botId} />
              <BotLookAroundSection environmentId={environmentId} botId={botId} />
              <BotUpkeepSection environmentId={environmentId} botId={botId} />
            </>
          ) : null}

          {activeTab === "chats" ? (
            <BotChatsTab environmentId={environmentId} botId={botId} associations={data.threads} />
          ) : null}

          {activeTab === "files" ? (
            <BotFilesTab
              environmentId={environmentId}
              bot={data.bot}
              soul={data.soul ?? null}
              memory={data.memory ?? null}
              selectedFileId={selectedFileId}
              decisionCount={replies.length + handoffs.length}
              onSelectFile={setSelectedFileId}
              onBotChanged={botQuery.refresh}
              onOpenThread={openThread}
              onEditBot={openEditor}
              onImport={() => navigation.navigate("SettingsBotImport")}
            />
          ) : null}
        </>
      )}
    </ScrollView>
  );

  if (presentation === "workspace") {
    return (
      <View className="flex-1 bg-screen">
        <AppBar
          title={title}
          subtitle={
            bot
              ? [
                  slug ? `@${slug}` : null,
                  project?.title ?? null,
                  botRuntimeModeLabel(bot.runtimeMode, m),
                ]
                  .filter(Boolean)
                  .join(" · ")
              : undefined
          }
          onBackToList={goBack}
          actions={
            bot
              ? [
                  ...(workSummary?.homeThreadId
                    ? [
                        {
                          accessibilityLabel: gt("Open chat"),
                          icon: "text.bubble" as const,
                          onPress: () => openThread(workSummary.homeThreadId!),
                        },
                      ]
                    : []),
                  {
                    accessibilityLabel: gt("Edit bot"),
                    icon: "pencil" as const,
                    onPress: openEditor,
                  },
                ]
              : []
          }
        />
        {body}
      </View>
    );
  }

  return (
    <SettingsScreen
      title={data ? gt("Bot home · {name}", { name: data.bot.name }) : gt("Bot home")}
    >
      {body}
    </SettingsScreen>
  );
}

function BotWorkHeaderCard(props: {
  readonly bot: Bot;
  readonly avatar: string | null;
  readonly slug: string | null;
  readonly projectTitle: string | null;
  readonly homeThreadId: ThreadId | null;
  readonly canRotateHomeSession: boolean;
  readonly rotatingSession: boolean;
  readonly rotateNotice: string | null;
  readonly rotateError: string | null;
  readonly onOpenChat: () => void;
  readonly onRotateHomeSession: () => void;
  readonly onEdit: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const followUp = resolveMobileBotFollowUpPolicy(props.bot);
  const extraProjectCount = (props.bot.managedProjectIds ?? []).filter(
    (projectId) => projectId !== props.bot.homeProjectId,
  ).length;
  return (
    <SettingsSection>
      <View className="gap-3 px-4 py-3.5">
        <View className="flex-row items-start gap-3">
          <BotAvatarBadge bot={props.bot} avatar={props.avatar} size="lg" />
          <View className="min-w-0 flex-1 gap-1">
            <View className="flex-row flex-wrap items-center gap-1.5">
              <Text className="text-lg font-t3-semibold text-foreground">{props.bot.name}</Text>
              {props.slug ? (
                <Text className="text-sm text-foreground-muted">{`@${props.slug}`}</Text>
              ) : null}
            </View>
            {props.bot.purpose.trim().length > 0 ? (
              <Text className="text-sm text-foreground-secondary">{props.bot.purpose.trim()}</Text>
            ) : (
              <Text className="text-sm text-foreground-muted">
                <T>No purpose set yet.</T>
              </Text>
            )}
          </View>
        </View>

        <View className="flex-row flex-wrap gap-1.5">
          <View className="rounded-full bg-subtle px-2.5 py-1">
            <Text className="text-xs text-foreground-secondary">
              {props.projectTitle ?? gt("Unknown project")}
            </Text>
          </View>
          {props.bot.allProjects === true ? (
            <View className="rounded-full bg-primary/15 px-2.5 py-1">
              <Text className="text-xs font-t3-medium text-primary">
                <T>All projects</T>
              </Text>
            </View>
          ) : extraProjectCount > 0 ? (
            <View className="rounded-full bg-subtle px-2.5 py-1">
              <Text className="text-xs text-foreground-secondary">
                {gt("+{count} projects", { count: extraProjectCount })}
              </Text>
            </View>
          ) : null}
          <View className="rounded-full bg-subtle px-2.5 py-1">
            <Text className="text-xs text-foreground-secondary">
              {botWorkspaceStrategyLabel(props.bot.workspaceStrategy, m)}
            </Text>
          </View>
          <View className="rounded-full bg-subtle px-2.5 py-1">
            <Text className="text-xs text-foreground-secondary">
              {botRuntimeModeLabel(props.bot.runtimeMode, m)}
            </Text>
          </View>
          <View className="rounded-full bg-subtle px-2.5 py-1">
            <Text className="text-xs text-foreground-secondary">
              {`${props.bot.modelSelection.instanceId} / ${props.bot.modelSelection.model}`}
            </Text>
          </View>
          <View className="rounded-full bg-subtle px-2.5 py-1">
            <Text className="text-xs text-foreground-secondary">
              {followUp === "steer" ? gt("Busy: Steer") : gt("Busy: Queue")}
            </Text>
          </View>
        </View>

        <Text className="text-xs text-foreground-muted">{botWorkspaceBoundaryHint(m)}</Text>

        <View className="flex-row flex-wrap gap-2">
          {props.homeThreadId ? (
            <Button
              size="compact"
              tone="primary"
              label={gt("Open native chat")}
              onPress={props.onOpenChat}
            />
          ) : null}
          {props.homeThreadId && props.canRotateHomeSession ? (
            <Button
              size="compact"
              label={gt("New session")}
              disabled={props.rotatingSession}
              onPress={props.onRotateHomeSession}
            />
          ) : null}
          <Button size="compact" label={gt("Edit bot")} onPress={props.onEdit} />
        </View>
        {props.rotateNotice ? <Notice message={props.rotateNotice} /> : null}
        {props.rotateError ? <Notice tone="danger" message={props.rotateError} /> : null}
      </View>
    </SettingsSection>
  );
}

function BotHomeChatSection({
  environmentId,
  bot,
  projectTitle,
  homeThreadId,
  firstJobOnboarding = false,
  onOpenThread,
  onSent,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly projectTitle: string | null;
  readonly homeThreadId: ThreadId | null;
  readonly firstJobOnboarding?: boolean | undefined;
  readonly onOpenThread: (threadId: ThreadId) => void;
  readonly onSent: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const canSend = useAtomValue(serverEnvironment.sendBotMessage.permissionAtom(environmentId));
  const send = useAtomCommand(serverEnvironment.sendBotMessage, {
    label: "bot send",
    reportFailure: false,
  });
  const [text, setText] = useState("");
  const [mode, setMode] = useState<BotSendMode>("auto");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BotSendResult | null>(null);
  const attempt = useRef<BotSendAttemptState>(INITIAL_BOT_SEND_ATTEMPT);
  const isFirstChat = homeThreadId === null;
  const starterPrompts = isFirstChat ? buildBotFirstChatPrompts(bot, projectTitle, m) : [];
  const defaultPolicy = resolveMobileBotFollowUpPolicy(bot);

  const submit = async (overrideText?: string) => {
    const trimmed = (overrideText ?? text).trim();
    if (
      sending ||
      !canSend ||
      trimmed.length === 0 ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    const next = beginBotSendAttempt(attempt.current, uuidv4);
    attempt.current = next.attempt;
    setSending(true);
    setError(null);
    const response = await send({
      environmentId,
      input: { botId: bot.id, text: trimmed, mode, clientRequestId: next.requestId },
    });
    setSending(false);
    if (response._tag === "Failure") {
      if (!isAtomCommandInterrupted(response)) {
        const cause = squashAtomCommandFailure(response);
        setError(
          cause instanceof Error ? (errorDisplayMessage(cause, m) ?? cause.message) : String(cause),
        );
      }
      return;
    }
    attempt.current = resetBotSendAttempt();
    setResult(response.value);
    setText("");
    onSent();
  };

  return (
    <>
      <SettingsSection
        title={
          firstJobOnboarding
            ? gt("Give it a first job")
            : isFirstChat
              ? gt("Start first conversation")
              : gt("Send a message")
        }
        footer={
          isFirstChat
            ? gt(
                "Starts {name}'s home thread with its soul, memory, and default model. Busy follow-ups default to {policy}.",
                {
                  name: bot.name,
                  policy: defaultPolicy === "steer" ? gt("Steer") : gt("Queue"),
                },
              )
            : undefined
        }
      >
        {isFirstChat ? (
          <View className="gap-2 px-4 pt-3">
            <Text className="text-xs font-t3-medium text-foreground-muted">
              <T>Try a starter prompt</T>
            </Text>
            <View className="gap-2">
              {starterPrompts.map((prompt) => {
                const disabled = !canSend || sending;
                return (
                  <Pressable
                    key={prompt}
                    accessibilityRole="button"
                    accessibilityLabel={prompt}
                    accessibilityState={{ disabled }}
                    disabled={disabled}
                    onPress={() => {
                      attempt.current = resetBotSendAttempt();
                      setText(prompt);
                    }}
                    className={
                      disabled
                        ? "w-full rounded-xl bg-subtle-strong px-3.5 py-2.5 active:opacity-70"
                        : "w-full rounded-xl bg-secondary px-3.5 py-2.5 active:opacity-70"
                    }
                  >
                    <Text
                      className={
                        disabled
                          ? "text-sm font-t3-medium text-foreground-muted"
                          : "text-sm font-t3-medium text-secondary-foreground"
                      }
                    >
                      {prompt}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}
        <View className="gap-2 px-4 py-3">
          <Text className="text-sm text-foreground-muted">
            <T>Message</T>
          </Text>
          <AppTextInput
            accessibilityLabel={gt("Message")}
            value={text}
            editable={canSend && !sending}
            onChangeText={(value) => {
              attempt.current = resetBotSendAttempt();
              setText(value);
            }}
            multiline
            textAlignVertical="top"
            placeholder={
              isFirstChat
                ? gt("Say hello and tell {name} what to focus on…", { name: bot.name })
                : gt("Send a message to this bot's home thread…")
            }
            className="min-h-24"
          />
        </View>
        <View className="gap-2 border-t border-border-subtle px-4 py-3">
          <Text className="text-sm text-foreground-muted">
            <T>Send mode</T>
          </Text>
          <SegmentedControl
            variant="card"
            options={SEND_MODES.map((option) => ({
              value: option,
              label: m(SEND_MODE_LABELS[option]),
            }))}
            selected={mode}
            onSelect={(value) => {
              attempt.current = resetBotSendAttempt();
              setMode(value);
            }}
          />
        </View>
        {!canSend ? (
          <Text className="border-t border-border-subtle px-4 py-3 text-sm text-foreground-muted">
            <T>You don't have permission to send messages in this environment.</T>
          </Text>
        ) : null}
        <View className="border-t border-border-subtle px-4 py-3">
          <Button
            tone="primary"
            fullWidth
            label={sending ? gt("Sending…") : isFirstChat ? gt("Start chat") : gt("Send")}
            loading={sending}
            disabled={!canSend || text.trim().length === 0}
            onPress={() => void submit()}
          />
        </View>
      </SettingsSection>
      {error ? <Notice tone="danger" message={error} /> : null}
      {result ? (
        <SettingsSection title={gt("Message sent")}>
          <View className="gap-3 px-4 py-3">
            <Text className="text-base text-foreground">
              {m(SEND_DELIVERY_LABELS[result.delivery])}
            </Text>
            <Button label={gt("Open thread")} onPress={() => onOpenThread(result.threadId)} />
          </View>
        </SettingsSection>
      ) : null}
    </>
  );
}

function BotChatsTab({
  environmentId,
  botId,
  associations,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
  readonly associations: ReadonlyArray<BotThreadAssociation>;
}) {
  const gt = useGT();
  const threads = useThreadShells();
  const [query, setQuery] = useState("");
  const groups = selectBotThreadGroupsForEnvironment(botId, environmentId, associations, threads);
  const normalizedQuery = query.trim().toLowerCase();

  const matchesQuery = (title: string | undefined, branch: string | null | undefined) => {
    if (normalizedQuery.length === 0) return true;
    return (
      (title ?? "").toLowerCase().includes(normalizedQuery) ||
      (branch ?? "").toLowerCase().includes(normalizedQuery)
    );
  };

  const homeEntries = groups.home.filter((entry) =>
    matchesQuery(entry.thread?.title, entry.thread?.branch),
  );
  const workerEntries = groups.workers.filter(
    (entry) =>
      entry.association.kind !== "scheduled" &&
      matchesQuery(entry.thread?.title, entry.thread?.branch),
  );
  const scheduledEntries = groups.workers.filter(
    (entry) =>
      entry.association.kind === "scheduled" &&
      matchesQuery(entry.thread?.title, entry.thread?.branch),
  );

  return (
    <>
      <SettingsSection>
        <View className="px-4 py-3">
          <AppTextInput
            accessibilityLabel={gt("Filter chats")}
            value={query}
            onChangeText={setQuery}
            placeholder={gt("Filter chats…")}
          />
        </View>
      </SettingsSection>
      <BotThreadGroup
        environmentId={environmentId}
        title={gt("Home chat")}
        empty={gt("No home thread yet. Send a message to start one.")}
        entries={homeEntries}
      />
      <BotThreadGroup
        environmentId={environmentId}
        title={gt("Workers & mentions")}
        empty={gt("No worker threads yet.")}
        entries={workerEntries}
      />
      {scheduledEntries.length > 0 ? (
        <BotThreadGroup
          environmentId={environmentId}
          title={gt("Scheduled runs")}
          empty={gt("No scheduled runs yet.")}
          entries={scheduledEntries}
        />
      ) : null}
      <BotRunHistorySection environmentId={environmentId} botId={botId} />
    </>
  );
}

function BotFilesTab({
  environmentId,
  bot,
  soul,
  memory,
  selectedFileId,
  decisionCount,
  onSelectFile,
  onBotChanged,
  onOpenThread,
  onEditBot,
  onImport,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly soul: BotHomeFile | null;
  readonly memory: BotHomeFile | null;
  readonly selectedFileId: BotFolderEntryId;
  readonly decisionCount: number;
  readonly onSelectFile: (fileId: BotFolderEntryId) => void;
  readonly onBotChanged: () => void;
  readonly onOpenThread: (threadId: ThreadId) => void;
  readonly onEditBot: () => void;
  readonly onImport: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const skillsQuery = useEnvironmentQuery(
    serverEnvironment.botsSkillsList({ environmentId, input: { botId: bot.id } }),
  );
  const skills = skillsQuery.data?.skills ?? [];
  const folderEntries = buildBotFolderEntries({
    soul,
    memory,
    skills: skills.map((skill) => ({ name: skill.name, sizeBytes: skill.bytes })),
    decisionCount,
    resolve: m,
  });
  const slug = readBotSlug(bot);
  const folderPath = `bots/${slug ?? bot.id}/`;

  return (
    <>
      <SettingsSection title={gt("Bot folder")} footer={folderPath}>
        {folderEntries.map((entry, index) => (
          <View
            key={entry.id}
            className={index === 0 ? undefined : "border-t border-border-subtle"}
          >
            <ListRow
              label={entry.title}
              detail={
                entry.revision !== undefined
                  ? gt("Rev {revision}", { revision: entry.revision })
                  : entry.count !== undefined && entry.count > 0
                    ? String(entry.count)
                    : undefined
              }
              selected={entry.id === selectedFileId}
              onPress={() => onSelectFile(entry.id)}
            />
          </View>
        ))}
      </SettingsSection>

      {selectedFileId === "soul" || selectedFileId === "memory" ? (
        <BotHomeFileReadFirstViewer
          key={selectedFileId}
          environmentId={environmentId}
          botId={bot.id}
          kind={selectedFileId}
          onSaved={onBotChanged}
        />
      ) : selectedFileId.startsWith("skill:") ? (
        <BotSkillReadFirstViewer
          key={selectedFileId}
          environmentId={environmentId}
          botId={bot.id}
          skillName={selectedFileId.slice("skill:".length)}
          skills={skills}
          skillsLoaded={skillsQuery.data !== null}
          skillsError={skillsQuery.error}
          onSkillsChanged={() => skillsQuery.refresh()}
          onSelectSoul={() => onSelectFile("soul")}
          onDeleted={() => {
            skillsQuery.refresh();
            onSelectFile("soul");
          }}
        />
      ) : selectedFileId === "decisions" ? (
        <BotDecisionTimelineSection
          environmentId={environmentId}
          botId={bot.id}
          onOpenThread={onOpenThread}
        />
      ) : (
        <>
          <BotAgentSection environmentId={environmentId} bot={bot} onChanged={onBotChanged} />
          <BotFollowUpSection environmentId={environmentId} bot={bot} onChanged={onBotChanged} />
          <BotSkillsSection environmentId={environmentId} botId={bot.id} />
          <BotToolPolicySection environmentId={environmentId} botId={bot.id} />
          <SettingsSection title={gt("Edit & import")}>
            <ListRow
              icon="pencil"
              label={gt("Edit bot settings")}
              description={gt("Rename, change project access, workspace, or delete this bot.")}
              onPress={onEditBot}
            />
            <View className="border-t border-border-subtle">
              <ListRow
                icon="folder"
                label={gt("Import bot folder")}
                description={gt("Import another bot configuration into this environment.")}
                onPress={onImport}
              />
            </View>
          </SettingsSection>
        </>
      )}
    </>
  );
}

function BotHomeFileReadFirstViewer({
  environmentId,
  botId,
  kind,
  onSaved,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
  readonly kind: BotHomeFileKind;
  readonly onSaved?: (() => void) | undefined;
}) {
  const gt = useGT();
  const locale = useLocale();
  const markdownStyles = useMarkdownPreviewStyles();
  const [viewMode, setViewMode] = useState<"read" | "edit" | "history">("read");
  const [showSource, setShowSource] = useState(false);
  const fileQuery = useEnvironmentQuery(
    serverEnvironment.botHomeFile({ environmentId, input: { botId, kind } }),
  );
  const file = fileQuery.data;
  const filename = kind === "soul" ? "SOUL.md" : "MEMORY.md";
  const numberFormat = new Intl.NumberFormat(locale);
  const hasContent = file !== null && file.content.trim().length > 0;

  if (viewMode !== "read") {
    return (
      <BotHomeFileEditor
        environmentId={environmentId}
        botId={botId}
        kind={kind}
        mode={viewMode}
        onSwitchMode={(next) => setViewMode(next)}
        onDone={() => setViewMode("read")}
        onSaved={onSaved}
      />
    );
  }

  return (
    <SettingsSection title={filename}>
      <View className="gap-3 px-4 py-3">
        <View className="flex-row flex-wrap items-center justify-between gap-2">
          <Text className="text-xs text-foreground-muted">
            {file
              ? `${gt("Rev {revision}", { revision: file.revision })} · ${gt("{count} chars", {
                  count: numberFormat.format(botHomeFileCharCount(file.content)),
                })}`
              : gt("Loading file…")}
          </Text>
          <View className="flex-row gap-2">
            {hasContent ? (
              <Button
                size="compact"
                label={
                  showSource
                    ? gt("Preview", { $context: "file view mode" })
                    : gt("Source", { $context: "file view mode, raw source text" })
                }
                onPress={() => setShowSource((current) => !current)}
              />
            ) : null}
            <Button size="compact" label={gt("Edit")} onPress={() => setViewMode("edit")} />
            <Button size="compact" label={gt("History")} onPress={() => setViewMode("history")} />
          </View>
        </View>
        {fileQuery.error ? (
          <Text className="text-sm text-danger-foreground">{fileQuery.error}</Text>
        ) : !file ? (
          <Text className="text-sm text-foreground-muted">
            <T>Loading file…</T>
          </Text>
        ) : file.content.trim().length === 0 ? (
          <Text className="text-sm text-foreground-muted">
            <T>Empty. Tap Edit to define this file.</T>
          </Text>
        ) : showSource ? (
          <Text className="font-mono text-xs text-foreground">{file.content}</Text>
        ) : (
          <SelectableMarkdownText
            markdown={maskMarkdownFrontmatter(file.content)}
            textStyle={markdownStyles.nativeTextStyle}
          />
        )}
      </View>
    </SettingsSection>
  );
}

function BotSkillReadFirstViewer({
  environmentId,
  botId,
  skillName,
  skills,
  skillsLoaded,
  skillsError,
  onSkillsChanged,
  onSelectSoul,
  onDeleted,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
  readonly skillName: string;
  readonly skills: ReadonlyArray<BotSkillSummary>;
  readonly skillsLoaded: boolean;
  readonly skillsError: string | null;
  readonly onSkillsChanged: () => void;
  readonly onSelectSoul: () => void;
  readonly onDeleted: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const markdownStyles = useMarkdownPreviewStyles();
  const canWrite = useAtomValue(serverEnvironment.botsSkillWrite.permissionAtom(environmentId));
  const canDelete = useAtomValue(serverEnvironment.botsSkillDelete.permissionAtom(environmentId));
  const writeSkill = useAtomCommand(serverEnvironment.botsSkillWrite, {
    label: "bot skill write",
    reportFailure: false,
  });
  const deleteSkill = useAtomCommand(serverEnvironment.botsSkillDelete, {
    label: "bot skill delete",
    reportFailure: false,
  });
  const [editing, setEditing] = useState(false);
  const [showSource, setShowSource] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const summary = skills.find((entry) => entry.name === skillName) ?? null;
  const skillQuery = useEnvironmentQuery(
    summary !== null
      ? serverEnvironment.botsSkillRead({ environmentId, input: { botId, name: skillName } })
      : null,
  );
  const skill = skillQuery.data;

  const startEditing = () => {
    setDraft(skill?.content ?? "");
    setError(null);
    setEditing(true);
  };

  const saveSkill = async () => {
    if (busy || !canWrite || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
      return;
    }
    setBusy(true);
    setError(null);
    const result = await writeSkill({
      environmentId,
      input: { botId, name: skillName, content: draft },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const cause = squashAtomCommandFailure(result);
        setError(
          cause instanceof Error ? (errorDisplayMessage(cause, m) ?? cause.message) : String(cause),
        );
      }
      return;
    }
    setEditing(false);
    skillQuery.refresh();
    onSkillsChanged();
  };

  const handleDelete = () => {
    if (busy || !canDelete || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
      return;
    }
    Dialog.confirm({
      title: gt('Delete skill "{name}"?', { name: skillName }),
      message: gt("This cannot be undone."),
      confirmText: gt("Delete"),
      destructive: true,
      onConfirm: () => {
        void (async () => {
          setBusy(true);
          setError(null);
          const result = await deleteSkill({
            environmentId,
            input: { botId, name: skillName },
          });
          setBusy(false);
          if (result._tag === "Failure") {
            if (!isAtomCommandInterrupted(result)) {
              const cause = squashAtomCommandFailure(result);
              setError(
                cause instanceof Error
                  ? (errorDisplayMessage(cause, m) ?? cause.message)
                  : String(cause),
              );
            }
            return;
          }
          onDeleted();
        })();
      },
    });
  };

  const skillPath = `skills/${skillName}/SKILL.md`;

  if (skillsError) {
    return (
      <SettingsSection title={skillPath}>
        <View className="gap-3 px-4 py-3">
          <Notice tone="danger" message={skillsError} />
        </View>
      </SettingsSection>
    );
  }

  if (!summary) {
    return (
      <SettingsSection title={skillPath}>
        <View className="gap-3 px-4 py-3">
          {!skillsLoaded ? (
            <Text className="text-sm text-foreground-muted">
              <T>Loading skill…</T>
            </Text>
          ) : (
            <>
              <Text className="text-sm text-foreground-muted">
                <T>This skill is no longer available.</T>
              </Text>
              <View className="flex-row">
                <Button size="compact" label={m(FILE_TITLES.soul)} onPress={onSelectSoul} />
              </View>
            </>
          )}
        </View>
      </SettingsSection>
    );
  }

  return (
    <SettingsSection title={skillPath}>
      <View className="gap-3 px-4 py-3">
        {editing ? (
          <>
            <AppTextInput
              accessibilityLabel={gt("Skill content")}
              value={draft}
              editable={canWrite && !busy}
              onChangeText={setDraft}
              multiline
              textAlignVertical="top"
              className="min-h-40"
            />
            <View className="flex-row flex-wrap gap-2">
              <Button
                size="compact"
                tone="primary"
                label={busy ? gt("Saving…") : gt("Save")}
                loading={busy}
                disabled={!canWrite || busy}
                onPress={() => void saveSkill()}
              />
              <Button
                size="compact"
                label={gt("Done")}
                disabled={busy}
                onPress={() => setEditing(false)}
              />
            </View>
          </>
        ) : (
          <>
            <View className="flex-row flex-wrap items-center justify-between gap-2">
              {summary?.description ? (
                <Text className="min-w-0 flex-1 text-xs text-foreground-muted">
                  {summary.description}
                </Text>
              ) : (
                <View />
              )}
              <View className="flex-row gap-2">
                {skill && skill.content.trim().length > 0 ? (
                  <Button
                    size="compact"
                    label={
                      showSource
                        ? gt("Preview", { $context: "file view mode" })
                        : gt("Source", { $context: "file view mode, raw source text" })
                    }
                    onPress={() => setShowSource((current) => !current)}
                  />
                ) : null}
                <Button
                  size="compact"
                  label={gt("Edit")}
                  disabled={!canWrite || !skill || busy}
                  onPress={startEditing}
                />
                <Button
                  size="compact"
                  tone="danger"
                  label={gt("Delete")}
                  disabled={!canDelete || busy}
                  onPress={handleDelete}
                />
              </View>
            </View>
            {skillQuery.error ? (
              <Text className="text-sm text-danger-foreground">{skillQuery.error}</Text>
            ) : !skill ? (
              <Text className="text-sm text-foreground-muted">
                <T>Loading skill…</T>
              </Text>
            ) : skill.content.trim().length === 0 ? (
              <Text className="text-sm text-foreground-muted">
                <T>Empty skill file.</T>
              </Text>
            ) : showSource ? (
              <Text className="font-mono text-xs text-foreground">{skill.content}</Text>
            ) : (
              <SelectableMarkdownText
                markdown={maskMarkdownFrontmatter(skill.content)}
                textStyle={markdownStyles.nativeTextStyle}
              />
            )}
          </>
        )}
        {error ? <Notice tone="danger" message={error} /> : null}
      </View>
    </SettingsSection>
  );
}

function BotThreadGroup({
  environmentId,
  title,
  empty,
  entries,
}: {
  readonly environmentId: EnvironmentId;
  readonly title: string;
  readonly empty: string;
  readonly entries: ReadonlyArray<{
    readonly association: BotThreadAssociation;
    readonly thread: { readonly title: string } | null;
  }>;
}) {
  const gt = useGT();
  const selectDetail = useSelectWorkspaceDetail();
  return (
    <SettingsSection title={title} footer={entries.length === 0 ? empty : undefined}>
      {entries.map(({ association, thread }, index) => (
        <View
          key={association.threadId}
          className={index === 0 ? undefined : "border-t border-border-subtle"}
        >
          <ListRow
            label={thread?.title.trim() || gt("Untitled thread")}
            meta={
              association.kind === "scheduled" ? (
                <View className="self-start rounded-full border border-border-subtle px-2 py-0.5">
                  <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
                    {gt("Scheduled")}
                  </Text>
                </View>
              ) : undefined
            }
            onPress={() =>
              selectDetail({
                name: "Thread",
                params: {
                  environmentId: String(environmentId),
                  threadId: String(association.threadId),
                },
              })
            }
          />
        </View>
      ))}
    </SettingsSection>
  );
}

function BotHomeFileEditor({
  environmentId,
  botId,
  kind,
  mode = "edit",
  onSwitchMode,
  onDone,
  onSaved,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
  readonly kind: BotHomeFileKind;
  readonly mode?: "edit" | "history" | undefined;
  readonly onSwitchMode?: ((mode: "edit" | "history") => void) | undefined;
  readonly onDone?: (() => void) | undefined;
  readonly onSaved?: (() => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const fileQuery = useEnvironmentQuery(
    serverEnvironment.botHomeFile({ environmentId, input: { botId, kind } }),
  );
  const revisionsQuery = useEnvironmentQuery(
    serverEnvironment.botHomeFileRevisions({ environmentId, input: { botId, kind } }),
  );
  const file = fileQuery.data;
  return (
    <SettingsSection title={m(FILE_TITLES[kind])}>
      {onDone ? (
        <View className="flex-row justify-end gap-2 border-b border-border-subtle px-4 py-2">
          {onSwitchMode ? (
            mode === "edit" ? (
              <Button
                size="compact"
                label={gt("History")}
                onPress={() => onSwitchMode("history")}
              />
            ) : (
              <Button size="compact" label={gt("Edit")} onPress={() => onSwitchMode("edit")} />
            )
          ) : null}
          <Button size="compact" label={gt("Done")} onPress={onDone} />
        </View>
      ) : null}
      {fileQuery.error ? (
        <Text className="p-4 text-base text-danger-foreground">{fileQuery.error}</Text>
      ) : !file ? (
        <Text className="p-4 text-base text-foreground-muted">
          <T>Loading file…</T>
        </Text>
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
    </SettingsSection>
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
  readonly botId: BotId;
  readonly kind: BotHomeFileKind;
  readonly mode: "edit" | "history";
  readonly file: BotHomeFile;
  readonly revisions: ReadonlyArray<BotHomeFileRevision> | undefined;
  readonly revisionsError: string | null;
  readonly onRefresh: () => void;
  readonly onSaved?: (() => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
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
  const saveState = botHomeFileSaveState(kind, file.content, draft, { busy, canWrite });
  const numberFormat = new Intl.NumberFormat(locale);
  const dateFormat = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });

  const describeFailure = (cause: unknown) => {
    if (isBotRevisionConflict(cause)) {
      setConflict(true);
      return gt("{file} changed since you loaded it. Reload the latest version before saving.", {
        file: m(FILE_TITLES[kind]),
      });
    }
    return cause instanceof Error
      ? (errorDisplayMessage(cause, m) ?? cause.message)
      : String(cause);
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

  const revisionsToShow = revisions?.slice(0, MAX_SHOWN_REVISIONS) ?? [];

  return (
    <>
      {mode === "edit" ? (
        <>
          <View className="gap-2 px-4 py-3">
            <Text className="self-end text-sm text-foreground-muted">
              {`${numberFormat.format(saveState.count)} / ${numberFormat.format(saveState.limit)}`}
            </Text>
            <AppTextInput
              accessibilityLabel={m(FILE_TITLES[kind])}
              value={draft}
              editable={canWrite && !busy}
              onChangeText={setDraft}
              multiline
              textAlignVertical="top"
              className="min-h-40"
            />
            {saveState.overLimit ? (
              <Text className="text-sm text-danger-foreground">
                {gt("This file is over its {limit}-character limit.", {
                  limit: numberFormat.format(saveState.limit),
                })}
              </Text>
            ) : null}
            {!canWrite ? (
              <Text className="text-sm text-foreground-muted">
                <T>You don't have permission to edit this file.</T>
              </Text>
            ) : null}
          </View>
          <View className="flex-row items-center justify-between gap-3 border-t border-border-subtle px-4 py-3">
            <Text className="text-sm text-foreground-muted">
              {gt("Revision {revision}", { revision: file.revision })}
            </Text>
            <Button
              size="compact"
              tone="primary"
              label={busy ? gt("Saving…") : gt("Save")}
              loading={busy}
              disabled={!saveState.canSave}
              onPress={() => void writeContent(draft)}
            />
          </View>
        </>
      ) : null}
      {error ? (
        <View className="gap-2 border-t border-border-subtle px-4 py-3">
          <Text className="text-sm text-danger-foreground">{error}</Text>
          {conflict ? (
            <Button
              size="compact"
              label={gt("Reload latest version")}
              disabled={busy}
              onPress={() => {
                setError(null);
                setConflict(false);
                onRefresh();
              }}
            />
          ) : null}
        </View>
      ) : null}
      {mode === "history" ? (
        <View className="gap-3 border-t border-border-subtle px-4 py-3">
          <Text className="text-sm text-foreground-muted">
            <T>Revision history</T>
          </Text>
          {revisionsError ? (
            <Text className="text-sm text-danger-foreground">{revisionsError}</Text>
          ) : revisions === undefined ? (
            <Text className="text-sm text-foreground-muted">
              <T>Loading revisions…</T>
            </Text>
          ) : revisionsToShow.length === 0 ? (
            <Text className="text-sm text-foreground-muted">
              <T>No saved revisions yet.</T>
            </Text>
          ) : (
            revisionsToShow.map((revision) => {
              const isCurrent = revision.revision === file.revision;
              return (
                <View
                  key={revision.revision}
                  className="flex-row items-center justify-between gap-3"
                >
                  <View className="min-w-0 flex-1 gap-0.5">
                    <Text className="text-base text-foreground">
                      {gt("Revision {revision}", { revision: revision.revision })}
                      {isCurrent ? ` · ${gt("Current")}` : ""}
                    </Text>
                    <Text className="text-sm text-foreground-muted">
                      {`${m(REVISION_SOURCE_LABELS[revision.source])} · ${dateFormat.format(new Date(revision.createdAt))}`}
                    </Text>
                  </View>
                  <Button
                    size="compact"
                    label={gt("Restore")}
                    disabled={busy || !canWrite || isCurrent}
                    onPress={() => void writeContent(revision.content)}
                  />
                </View>
              );
            })
          )}
        </View>
      ) : null}
    </>
  );
}
