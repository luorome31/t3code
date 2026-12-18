import {
  groupBotItems,
  resolveBotFollowUpPolicy,
  selectBotThreads,
} from "@t3tools/client-runtime/bots";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  isBotError,
  type Bot,
  type BotItemId,
  type EnvironmentId,
  type ModelSelection,
  type ServerProviderSkill,
  type ThreadId,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { msg, T, useGT, useMessages } from "gt-react";
import {
  AlertCircleIcon,
  ArrowUpIcon,
  ArrowUpRightIcon,
  BotIcon,
  FolderGit2Icon,
  ShieldIcon,
  XIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import { composerSubmissionIntentForKey } from "../../composer-logic";
import { useClientSettings, useEnvironmentSettings } from "../../hooks/useSettings";
import { m } from "../../i18n/messages";
import { randomUUID } from "../../lib/utils";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { useProjects, useQuietThreadShell, useThreadShells } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import {
  EMPTY_SERVER_PROVIDERS,
  primaryServerKeybindingsAtom,
  serverEnvironment,
} from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import ChatView from "../ChatView";
import {
  ComposerPromptEditorTiptap,
  type ComposerPromptEditorHandle,
} from "../ComposerPromptEditorTiptap";
import { EMPTY_COMPOSER_CONTEXT_RECORDS } from "../composerContextPresentation";
import { ComposerSurface, composerMainSurfaceClassName } from "../chat/ComposerSurface";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { runtimeModeConfig } from "../chat/runtimeModeConfig";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { BotAvatar } from "./BotAvatar";
import {
  buildBotStarterTasks,
  describeBotWorkspace,
  resolveBotHomeThreadState,
} from "./botHomePage.logic";
import { botHandleLabel } from "./botIdentity";
import { BOT_FOLLOW_UP_POLICY_LABELS } from "./botPanelLabels";

const EMPTY_SKILLS: ReadonlyArray<ServerProviderSkill> = [];

const INTERACTION_MODE_LABELS = {
  default: msg("Default", { $context: "bot interaction mode" }),
  plan: msg("Plan", { $context: "bot interaction mode" }),
} as const;

const LONG_HOME_SESSION_ITEM_THRESHOLD = 24;

export function BotHomeChatPane({
  environmentId,
  bot,
  onBotChanged,
  onOpenConfig,
  onSelectItem,
  onChatStarted,
  onRotateHomeSession,
  rotatingSession = false,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly onBotChanged: () => void;
  readonly onOpenConfig: () => void;
  readonly onSelectItem?: ((itemId: BotItemId) => void) | undefined;
  readonly onChatStarted?: (() => void) | undefined;
  readonly onRotateHomeSession?:
    | ((options: { readonly distillMemory: boolean }) => void | Promise<void>)
    | undefined;
  readonly rotatingSession?: boolean | undefined;
}) {
  const gt = useGT();
  const [createdHomeThreadId, setCreatedHomeThreadId] = useState<ThreadId | null>(null);
  const [dismissedHygieneThreadId, setDismissedHygieneThreadId] = useState<ThreadId | null>(null);
  const candidateThreadId = createdHomeThreadId ?? bot.homeThreadId ?? null;
  const homeThreadShell = useQuietThreadShell(
    candidateThreadId ? scopeThreadRef(environmentId, candidateThreadId) : null,
  );
  const { activeHomeThreadId } = resolveBotHomeThreadState({
    bot,
    createdHomeThreadId,
    threadShell: homeThreadShell,
  });
  const homeActivityCount = homeThreadShell?.visibleItemCount ?? homeThreadShell?.itemCount ?? 0;
  const showContextHygieneBanner =
    activeHomeThreadId !== null &&
    homeActivityCount >= LONG_HOME_SESSION_ITEM_THRESHOLD &&
    dismissedHygieneThreadId !== activeHomeThreadId &&
    onRotateHomeSession !== undefined;

  if (activeHomeThreadId !== null) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <BotHomeActiveDispatchStrip
          environmentId={environmentId}
          bot={bot}
          onSelectItem={onSelectItem}
        />
        {showContextHygieneBanner ? (
          <div
            data-testid="bot-home-context-hygiene-banner"
            className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-muted/30 px-4 py-2 text-xs text-muted-foreground"
          >
            <span className="min-w-0 flex-1">
              <T>
                Long Home session: distill lasting notes to MEMORY.md and start fresh to prevent
                context rot.
              </T>
            </span>
            <div className="flex shrink-0 items-center gap-1.5">
              <Button
                size="xs"
                variant="outline"
                disabled={rotatingSession}
                onClick={() => void onRotateHomeSession({ distillMemory: true })}
              >
                <T>Distill & start fresh</T>
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt("Dismiss session hygiene hint")}
                onClick={() => setDismissedHygieneThreadId(activeHomeThreadId)}
              >
                <XIcon className="size-3.5" />
              </Button>
            </div>
          </div>
        ) : null}
        <ChatView
          key={`${environmentId}:${activeHomeThreadId}`}
          environmentId={environmentId}
          threadId={activeHomeThreadId}
          routeKind="server"
          hideHeader
          botHomeContext={{ bot, onBotChanged }}
        />
      </div>
    );
  }

  return (
    <BotHomeFirstChatComposer
      environmentId={environmentId}
      bot={bot}
      onCreated={(threadId) => {
        setCreatedHomeThreadId(threadId);
        onBotChanged();
        onChatStarted?.();
      }}
      onBotChanged={onBotChanged}
      onOpenConfig={onOpenConfig}
    />
  );
}

const MAX_DISPATCH_CHIPS = 4;

function BotHomeActiveDispatchStrip({
  environmentId,
  bot,
  onSelectItem,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly onSelectItem?: ((itemId: BotItemId) => void) | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const itemsQuery = useEnvironmentQuery(
    serverEnvironment.botItemsLive({ environmentId, input: { botId: bot.id } }),
    messages,
  );
  const botsQuery = useEnvironmentQuery(
    serverEnvironment.botsLive({ environmentId, input: {} }),
    messages,
  );
  const threads = useThreadShells();

  const grouped = groupBotItems(itemsQuery.data?.items ?? []);
  const activeItems = [...grouped.needsYou, ...grouped.inProgress, ...grouped.waiting];
  const envThreads = threads.filter((thread) => thread.environmentId === environmentId);
  const botThreads = selectBotThreads(bot.id, botsQuery.data?.threads ?? [], envThreads);
  const runningWorkers = botThreads.workers.filter(
    (entry) => entry.thread?.runtime?.status === "running",
  );

  if (activeItems.length === 0 && runningWorkers.length === 0) {
    return null;
  }

  const visibleItems = activeItems.slice(0, MAX_DISPATCH_CHIPS);
  const linkedThreadIds = new Set<ThreadId>();
  for (const item of visibleItems) {
    if (item.workerThreadId) linkedThreadIds.add(item.workerThreadId);
    if (item.runtimeRequestThreadId) linkedThreadIds.add(item.runtimeRequestThreadId);
  }
  const visibleWorkers = runningWorkers
    .filter((entry) => !linkedThreadIds.has(entry.association.threadId))
    .slice(0, Math.max(0, MAX_DISPATCH_CHIPS - visibleItems.length));

  return (
    <div
      data-testid="bot-chat-dispatch-strip"
      className="flex flex-wrap items-center gap-2 border-b border-border/60 bg-muted/20 px-4 py-2"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        {grouped.needsYou.length > 0 ? (
          <Badge variant="warning" size="sm">
            {gt("{count} needs you", { count: grouped.needsYou.length })}
          </Badge>
        ) : null}
        {grouped.inProgress.length > 0 ? (
          <Badge variant="info" size="sm">
            {gt("{count} in progress", { count: grouped.inProgress.length })}
          </Badge>
        ) : null}
        {grouped.waiting.length > 0 ? (
          <Badge variant="outline" size="sm">
            {gt("{count} waiting", { count: grouped.waiting.length })}
          </Badge>
        ) : null}
        {runningWorkers.length > 0 && grouped.inProgress.length === 0 ? (
          <Badge variant="info" size="sm">
            {gt("{count} running", { count: runningWorkers.length })}
          </Badge>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {visibleItems.map((item) => (
          <Button key={item.id} size="xs" variant="outline" onClick={() => onSelectItem?.(item.id)}>
            {item.status === "needs_you" ? (
              <AlertCircleIcon className="size-3 text-warning" />
            ) : null}
            <span className="max-w-44 truncate">{item.title}</span>
          </Button>
        ))}
        {visibleWorkers.map((entry) => (
          <Button
            key={entry.association.threadId}
            size="xs"
            variant="outline"
            render={
              <Link
                to="/$environmentId/$threadId"
                params={buildThreadRouteParams(
                  scopeThreadRef(environmentId, entry.association.threadId),
                )}
              />
            }
          >
            <ArrowUpRightIcon className="size-3" />
            <span className="max-w-44 truncate">
              {entry.thread?.title.trim() ||
                (entry.association.kind === "scheduled"
                  ? gt("Scheduled run")
                  : gt("Worker thread"))}
            </span>
          </Button>
        ))}
      </div>
    </div>
  );
}

function BotHomeFirstChatComposer({
  environmentId,
  bot,
  onCreated,
  onBotChanged,
  onOpenConfig,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly onCreated: (threadId: ThreadId) => void;
  readonly onBotChanged: () => void;
  readonly onOpenConfig: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const projects = useProjects();
  const clientSettings = useClientSettings();
  const settings = useEnvironmentSettings(environmentId);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const canSend = useAtomValue(serverEnvironment.sendBotMessage.permissionAtom(environmentId));
  const canSwitch = useAtomValue(serverEnvironment.switchBotAgent.permissionAtom(environmentId));
  const sendBotMessage = useAtomCommand(serverEnvironment.sendBotMessage, {
    label: "bot home first send",
    reportFailure: false,
  });
  const switchBotAgent = useAtomCommand(serverEnvironment.switchBotAgent, {
    label: "bot home switch agent",
    reportFailure: false,
  });

  const [prompt, setPrompt] = useState("");
  const [cursor, setCursor] = useState(0);
  const [sending, setSending] = useState(false);
  const [switchingModel, setSwitchingModel] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef<string | null>(null);
  const editorRef = useRef<ComposerPromptEditorHandle | null>(null);

  const project =
    projects.find(
      (entry) => entry.environmentId === environmentId && entry.id === bot.homeProjectId,
    ) ?? null;
  const workspace = describeBotWorkspace(bot.workspaceStrategy, project);
  const handle = botHandleLabel(bot);
  const followUpPolicy = resolveBotFollowUpPolicy(bot);
  const runtimeInfo = runtimeModeConfig[bot.runtimeMode];
  const starterTasks = buildBotStarterTasks({
    botName: bot.name,
    purpose: bot.purpose,
    projectTitle: project?.title ?? null,
  });

  const instanceEntries = providerInstanceEntriesFor(providers, settings, bot.homeProjectId);
  const activeInstanceId = bot.modelSelection.instanceId;
  const activeModel = bot.modelSelection.model;
  const modelOptionsByInstance = getCustomModelOptionsByInstance(
    settings,
    providers,
    activeInstanceId,
    activeModel,
  );

  const submitFirstMessage = async (overrideText?: string) => {
    const trimmed = (overrideText ?? prompt).trim();
    if (
      sending ||
      !canSend ||
      trimmed.length === 0 ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    if (requestIdRef.current === null) requestIdRef.current = randomUUID();
    setSending(true);
    setError(null);
    const response = await sendBotMessage({
      environmentId,
      input: {
        botId: bot.id,
        text: trimmed,
        mode: "auto",
        clientRequestId: requestIdRef.current,
      },
    });
    setSending(false);
    if (response._tag === "Failure") {
      if (!isAtomCommandInterrupted(response)) {
        const cause = squashAtomCommandFailure(response);
        setError(
          cause instanceof Error ? (thrownErrorMessage(cause, m) ?? cause.message) : String(cause),
        );
      }
      return;
    }
    requestIdRef.current = null;
    setPrompt("");
    setCursor(0);
    onCreated(response.value.threadId);
  };

  const handleModelSwitch = async (selection: ModelSelection) => {
    if (
      switchingModel ||
      !canSwitch ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    setSwitchingModel(true);
    setError(null);
    const result = await switchBotAgent({
      environmentId,
      input: {
        botId: bot.id,
        modelSelection: selection,
        clientRequestId: randomUUID(),
      },
    });
    setSwitchingModel(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const cause = squashAtomCommandFailure(result);
        setError(
          isBotError(cause) && cause.reason === "mode_ceiling"
            ? gt("This connection limits the mode this bot can use.")
            : cause instanceof Error
              ? (thrownErrorMessage(cause, m) ?? cause.message)
              : String(cause),
        );
      }
      return;
    }
    onBotChanged();
  };

  const handleCommandKeyDown = (key: string, event: KeyboardEvent) => {
    if (key !== "Enter") return false;
    const intent = composerSubmissionIntentForKey({
      event,
      keybindings,
      context: { composerFocus: true, draftThreadRoute: true },
      isSoftwareKeyboardOpen: false,
      isDraftThread: true,
      sendShortcut: clientSettings.sendShortcut,
      prompt,
    });
    if (intent === null) return false;
    event.preventDefault();
    void submitFirstMessage();
    return true;
  };

  const workspaceLabel =
    workspace.mode === "worktree"
      ? gt("New worktree from {baseRef}", { baseRef: workspace.detail ?? "main" })
      : workspace.mode === "existing_worktree"
        ? gt("Specific checkout")
        : gt("Project checkout");

  return (
    <div className="scrollbar-gutter-both flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-6 sm:px-6">
      <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-1 flex-col justify-center gap-6">
        <div className="space-y-4">
          <div className="flex items-start gap-3">
            <BotAvatar bot={bot} size="lg" />
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate text-lg font-semibold text-foreground">{bot.name}</h2>
                {handle ? (
                  <span className="text-xs font-medium text-muted-foreground">{handle}</span>
                ) : null}
                <Badge variant="outline" size="sm">
                  <T>First conversation</T>
                </Badge>
              </div>
              <p className="text-sm text-muted-foreground">
                {bot.purpose.trim().length > 0 ? (
                  bot.purpose
                ) : (
                  <T>
                    Start the home conversation to define this bot's responsibilities and first
                    task.
                  </T>
                )}
              </p>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-border/70 bg-card/60 p-3.5">
              <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                <FolderGit2Icon className="size-3.5 shrink-0" />
                <T>Execution workspace</T>
              </div>
              <p className="mt-1.5 truncate text-sm font-medium text-foreground">
                {workspace.projectTitle ?? gt("Unknown project")}
              </p>
              <p className="mt-0.5 truncate text-xs text-muted-foreground">{workspaceLabel}</p>
              {workspace.detail && workspace.mode !== "worktree" ? (
                <p className="mt-0.5 truncate font-mono text-2xs text-muted-foreground/80">
                  {workspace.detail}
                </p>
              ) : null}
            </div>

            <div className="rounded-xl border border-border/70 bg-card/60 p-3.5">
              <div className="flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
                <span className="flex items-center gap-2">
                  <ShieldIcon className="size-3.5 shrink-0" />
                  <T>Permissions &amp; behavior</T>
                </span>
                <Button size="xs" variant="ghost" onClick={onOpenConfig}>
                  <T>Configure</T>
                </Button>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <Badge variant="outline" size="sm">
                  {messages(runtimeInfo.label)}
                </Badge>
                <Badge variant="outline" size="sm">
                  {messages(INTERACTION_MODE_LABELS[bot.interactionMode])}
                </Badge>
                <Badge variant="secondary" size="sm">
                  {gt("While busy: {policy}", {
                    policy: messages(BOT_FOLLOW_UP_POLICY_LABELS[followUpPolicy]),
                  })}
                </Badge>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {messages(runtimeInfo.description)}
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <BotIcon className="size-3.5 shrink-0" />
              <T>Suggested first tasks</T>
            </div>
            <div className="flex flex-wrap gap-2">
              {starterTasks.map((task) => (
                <button
                  key={task}
                  type="button"
                  disabled={sending || !canSend}
                  onClick={() => {
                    requestIdRef.current = null;
                    setPrompt(task);
                    setCursor(task.length);
                    window.requestAnimationFrame(() => editorRef.current?.focusAtEnd());
                  }}
                  className="max-w-full rounded-lg border border-border/70 bg-card/50 px-3 py-1.5 text-left text-xs text-foreground transition-colors hover:bg-accent disabled:opacity-50"
                >
                  <span className="line-clamp-2">{task}</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submitFirstMessage();
          }}
          className="w-full min-w-0"
          data-chat-composer-form="true"
        >
          <ComposerSurface.Shell>
            <ComposerSurface.Host>
              <div
                data-chat-composer-main-surface="true"
                className={composerMainSurfaceClassName()}
              >
                <div className="px-4 pt-3.5 pb-2">
                  <ComposerPromptEditorTiptap
                    draftKey={`bot-home-first:${environmentId}:${bot.id}`}
                    ariaLabel={gt("Message {name}", { name: bot.name })}
                    editorRef={editorRef}
                    richTextEnabled={clientSettings.composerRichTextEnabled}
                    value={prompt}
                    cursor={cursor}
                    contextRecords={EMPTY_COMPOSER_CONTEXT_RECORDS}
                    skills={EMPTY_SKILLS}
                    disabled={sending || !canSend}
                    placeholder={gt("Message {name} to start its home conversation…", {
                      name: bot.name,
                    })}
                    onChange={(nextValue, nextCursor) => {
                      requestIdRef.current = null;
                      setPrompt(nextValue);
                      setCursor(nextCursor);
                    }}
                    onCommandKeyDown={handleCommandKeyDown}
                    onPaste={() => {}}
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 pb-2.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <ProviderModelPicker
                      environmentId={environmentId}
                      disabled={sending || switchingModel || !canSwitch}
                      activeInstanceId={activeInstanceId}
                      model={activeModel}
                      lockedProvider={null}
                      instanceEntries={instanceEntries}
                      modelOptionsByInstance={modelOptionsByInstance}
                      isComposerOwned={false}
                      onInstanceModelChange={(instanceId, model) => {
                        const selection =
                          instanceId === activeInstanceId && model === activeModel
                            ? bot.modelSelection
                            : { instanceId, model };
                        void handleModelSwitch(selection);
                      }}
                    />
                  </div>
                  <Button
                    type="submit"
                    size="sm"
                    disabled={sending || !canSend || prompt.trim().length === 0}
                  >
                    <ArrowUpIcon className="size-4" />
                    {sending ? gt("Starting…") : gt("Start chat")}
                  </Button>
                </div>
              </div>
            </ComposerSurface.Host>
          </ComposerSurface.Shell>
          {error ? (
            <p className="mt-2 text-sm text-destructive" role="alert">
              {error}
            </p>
          ) : null}
        </form>
      </div>
    </div>
  );
}
