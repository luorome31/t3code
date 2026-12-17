import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type BotHomeFile,
  type BotHomeFileKind,
  type BotHomeFileRevision,
  type BotId,
  type BotSendMode,
  type BotSendResult,
  type BotThreadAssociation,
  type EnvironmentId,
} from "@t3tools/contracts";
import type { StaticScreenProps } from "@react-navigation/native";
import { msg, T, useGT, useLocale, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListRow } from "../../components/ui/ListRow";
import { Notice } from "../../components/ui/Notice";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { uuidv4 } from "../../lib/uuid";
import { useThreadShells } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import {
  BotAgentSection,
  BotAutomationsSection,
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
  "queue",
  "steer",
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

export function SettingsBotHomeRouteScreen({
  route,
}: StaticScreenProps<{
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
}>) {
  const { environmentId, botId } = route.params;
  return <BotHome key={`${environmentId}:${botId}`} environmentId={environmentId} botId={botId} />;
}

function BotHome({
  environmentId,
  botId,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { availableTargets } = useSettingsEnvironmentFilter();
  const environmentAvailable = availableTargets.some(
    (target) => target.environmentId === environmentId,
  );
  const botQuery = useEnvironmentQuery(
    serverEnvironment.botGet({ environmentId, input: { botId } }),
  );
  const data = botQuery.data;
  const title = data ? gt("Bot home · {name}", { name: data.bot.name }) : gt("Bot home");

  return (
    <SettingsScreen title={title}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-5 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {!environmentAvailable ? (
          <Text className="px-2 text-base text-foreground-muted">
            <T>This environment is disconnected. Reconnect to view this bot.</T>
          </Text>
        ) : botQuery.error ? (
          <Text className="px-2 text-base text-danger-foreground">{botQuery.error}</Text>
        ) : !data ? (
          <Text className="px-2 text-base text-foreground-muted">
            <T>Loading bot…</T>
          </Text>
        ) : (
          <>
            {data.bot.purpose.trim().length > 0 ? (
              <Text className="px-1 text-base text-foreground-muted">{data.bot.purpose}</Text>
            ) : null}
            <BotItemsSection environmentId={environmentId} botId={botId} />
            <BotSendForm environmentId={environmentId} botId={botId} onSent={botQuery.refresh} />
            <BotAgentSection
              environmentId={environmentId}
              bot={data.bot}
              onChanged={botQuery.refresh}
            />
            <BotFollowUpSection
              environmentId={environmentId}
              bot={data.bot}
              onChanged={botQuery.refresh}
            />
            <BotAutomationsSection environmentId={environmentId} botId={botId} />
            <BotLookAroundSection environmentId={environmentId} botId={botId} />
            <BotSuggestionsSection environmentId={environmentId} botId={botId} />
            <BotUpkeepSection environmentId={environmentId} botId={botId} />
            <BotSkillsSection environmentId={environmentId} botId={botId} />
            <BotToolPolicySection environmentId={environmentId} botId={botId} />
            <BotRunHistorySection environmentId={environmentId} botId={botId} />
            <BotThreads environmentId={environmentId} botId={botId} associations={data.threads} />
            <BotHomeFileEditor environmentId={environmentId} botId={botId} kind="soul" />
            <BotHomeFileEditor environmentId={environmentId} botId={botId} kind="memory" />
          </>
        )}
      </ScrollView>
    </SettingsScreen>
  );
}

function BotSendForm({
  environmentId,
  botId,
  onSent,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
  readonly onSent: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const canSend = useAtomValue(serverEnvironment.sendBotMessage.permissionAtom(environmentId));
  const send = useAtomCommand(serverEnvironment.sendBotMessage, {
    label: "bot send",
    reportFailure: false,
  });
  const selectDetail = useSelectWorkspaceDetail();
  const [text, setText] = useState("");
  const [mode, setMode] = useState<BotSendMode>("auto");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BotSendResult | null>(null);
  const attempt = useRef<BotSendAttemptState>(INITIAL_BOT_SEND_ATTEMPT);

  const submit = async () => {
    const trimmed = text.trim();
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
      input: { botId, text: trimmed, mode, clientRequestId: next.requestId },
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
      <SettingsSection title={gt("Send a message")}>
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
            placeholder={gt("Send a message to this bot's home thread…")}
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
            label={sending ? gt("Sending…") : gt("Send")}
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
            <Button
              label={gt("Open thread")}
              onPress={() =>
                selectDetail({
                  name: "Thread",
                  params: {
                    environmentId: String(environmentId),
                    threadId: String(result.threadId),
                  },
                })
              }
            />
          </View>
        </SettingsSection>
      ) : null}
    </>
  );
}

function BotThreads({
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
  const groups = selectBotThreadGroupsForEnvironment(botId, environmentId, associations, threads);
  return (
    <>
      <BotThreadGroup
        environmentId={environmentId}
        title={gt("Home thread")}
        empty={gt("No home thread yet. Send a message to start one.")}
        entries={groups.home}
      />
      <BotThreadGroup
        environmentId={environmentId}
        title={gt("Worker threads")}
        empty={gt("No worker threads yet.")}
        entries={groups.workers}
      />
    </>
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
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
  readonly kind: BotHomeFileKind;
}) {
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
          file={file}
          revisions={revisionsQuery.data?.revisions}
          revisionsError={revisionsQuery.error}
          onRefresh={() => {
            fileQuery.refresh();
            revisionsQuery.refresh();
          }}
        />
      )}
    </SettingsSection>
  );
}

function BotHomeFileEditorBody({
  environmentId,
  botId,
  kind,
  file,
  revisions,
  revisionsError,
  onRefresh,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
  readonly kind: BotHomeFileKind;
  readonly file: BotHomeFile;
  readonly revisions: ReadonlyArray<BotHomeFileRevision> | undefined;
  readonly revisionsError: string | null;
  readonly onRefresh: () => void;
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
  };

  const revisionsToShow = revisions?.slice(0, MAX_SHOWN_REVISIONS) ?? [];

  return (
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
              <View key={revision.revision} className="flex-row items-center justify-between gap-3">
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
    </>
  );
}
