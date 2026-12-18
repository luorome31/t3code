import { botCoversProject, matchBotMentionCandidates } from "@t3tools/client-runtime/bots";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  EnvironmentId,
  ProjectId,
  ThreadId,
  type BotId,
  type BotMentionResult,
} from "@t3tools/contracts";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { msg, T, useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListRow } from "../../components/ui/ListRow";
import { Notice } from "../../components/ui/Notice";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { uuidv4 } from "../../lib/uuid";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { BotAvatarBadge } from "../bots/BotAvatarBadge";
import { readBotAvatar } from "../bots/botPresentation";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { SettingsSection } from "../settings/components/SettingsSection";

const DELIVERY_LABELS: Record<BotMentionResult["delivery"], string> = {
  started: msg("Started", { $context: "bot mention delivery" }),
  queued: msg("Queued", { $context: "bot mention delivery" }),
  steered: msg("Steered", { $context: "bot mention delivery" }),
  restarted: msg("Restarted", { $context: "bot mention delivery" }),
};

export function ThreadBotMentionRouteScreen({
  route,
}: StaticScreenProps<{
  readonly environmentId: string;
  readonly threadId: string;
  readonly projectId?: string | null;
}>) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const selectDetail = useSelectWorkspaceDetail();
  const environmentId = EnvironmentId.make(route.params.environmentId);
  const threadId = ThreadId.make(route.params.threadId);
  const projectId = route.params.projectId ? ProjectId.make(route.params.projectId) : null;
  const canMention = useAtomValue(serverEnvironment.mentionBot.permissionAtom(environmentId));
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const botsQuery = useEnvironmentQuery(serverEnvironment.botsLive({ environmentId, input: {} }));
  const mention = useAtomCommand(serverEnvironment.mentionBot, {
    label: "bot mention",
    reportFailure: false,
  });
  const [query, setQuery] = useState("");
  const [selectedBotId, setSelectedBotId] = useState<BotId | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BotMentionResult | null>(null);
  const requestIdRef = useRef<string | null>(null);
  const projectBots = (botsQuery.data?.bots ?? []).filter(
    (bot) => projectId === null || botCoversProject(bot, projectId),
  );
  const candidates = matchBotMentionCandidates(projectBots, query);

  const submit = async () => {
    const trimmed = text.trim();
    if (
      busy ||
      !canMention ||
      !canOperate ||
      selectedBotId === null ||
      trimmed.length === 0 ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    if (requestIdRef.current === null) requestIdRef.current = uuidv4();
    const response = await mention({
      environmentId,
      input: {
        targetBotId: selectedBotId,
        sourceThreadId: threadId,
        text: trimmed,
        clientRequestId: requestIdRef.current,
      },
    });
    setBusy(false);
    if (response._tag === "Failure") {
      if (!isAtomCommandInterrupted(response)) {
        const cause = squashAtomCommandFailure(response);
        setError(
          cause instanceof Error ? (errorDisplayMessage(cause, m) ?? cause.message) : String(cause),
        );
      }
      return;
    }
    requestIdRef.current = null;
    setResult(response.value);
    setText("");
  };

  return (
    <View className="flex-1 bg-screen">
      <AppBar title={gt("Mention a bot")} onBack={() => navigation.goBack()} />
      <ScrollView
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentInsetAdjustmentBehavior="automatic"
        className="flex-1"
        contentContainerClassName="gap-4 px-5 pt-4 pb-16"
      >
        {result !== null ? (
          <SettingsSection title={gt("Mention sent")}>
            <View className="gap-3 px-4 py-3">
              <Text className="text-base text-foreground">
                {m(DELIVERY_LABELS[result.delivery])}
              </Text>
              <Button
                label={gt("Open bot thread")}
                onPress={() => {
                  selectDetail({
                    name: "Thread",
                    params: {
                      environmentId: String(environmentId),
                      threadId: String(result.threadId),
                    },
                  });
                }}
              />
            </View>
          </SettingsSection>
        ) : (
          <SettingsSection
            title={gt("Bot")}
            footer={gt(
              "The bot works in its own thread with its own home and memory. This does not start a turn in the current conversation.",
            )}
          >
            <View className="gap-2 px-4 py-3">
              <Text className="text-sm text-foreground-muted">
                <T>Search bots</T>
              </Text>
              <AppTextInput
                accessibilityLabel={gt("Search bots")}
                value={query}
                editable={!busy}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder={gt("Search bots")}
                onChangeText={setQuery}
              />
            </View>
            {botsQuery.error ? (
              <Text className="border-t border-border-subtle px-4 py-3 text-sm text-danger-foreground">
                {botsQuery.error}
              </Text>
            ) : botsQuery.data === null ? (
              <Text className="border-t border-border-subtle px-4 py-3 text-sm text-foreground-muted">
                <T>Loading bots…</T>
              </Text>
            ) : projectBots.length === 0 ? (
              <Text className="border-t border-border-subtle px-4 py-3 text-sm text-foreground-muted">
                <T>No bots in this project yet. Create one in Settings → Bots.</T>
              </Text>
            ) : candidates.length === 0 ? (
              <Text className="border-t border-border-subtle px-4 py-3 text-sm text-foreground-muted">
                <T>No matching bots.</T>
              </Text>
            ) : (
              candidates.map((bot) => {
                const extraProjectCount = (bot.managedProjectIds ?? []).filter(
                  (id) => id !== bot.homeProjectId,
                ).length;
                const scopeSuffix =
                  bot.allProjects === true
                    ? gt("All projects")
                    : extraProjectCount > 0
                      ? gt("+{count} projects", { count: extraProjectCount })
                      : null;
                return (
                  <View key={bot.id} className="border-t border-border-subtle">
                    <ListRow
                      leading={<BotAvatarBadge bot={bot} avatar={readBotAvatar(bot)} size="sm" />}
                      label={scopeSuffix ? `${bot.name} · ${scopeSuffix}` : bot.name}
                      description={bot.purpose}
                      selected={selectedBotId === bot.id}
                      disabled={busy}
                      onPress={() => {
                        if (bot.id !== selectedBotId) requestIdRef.current = null;
                        setSelectedBotId(bot.id);
                      }}
                    />
                  </View>
                );
              })
            )}
            <View className="gap-2 border-t border-border-subtle px-4 py-3">
              <Text className="text-sm text-foreground-muted">
                <T>Message</T>
              </Text>
              <AppTextInput
                accessibilityLabel={gt("Message")}
                value={text}
                editable={!busy}
                multiline
                textAlignVertical="top"
                placeholder={gt("What should this bot look into?")}
                onChangeText={(value) => {
                  requestIdRef.current = null;
                  setText(value);
                }}
                className="min-h-24"
              />
            </View>
            <View className="border-t border-border-subtle px-4 py-3">
              <Button
                tone="primary"
                fullWidth
                label={busy ? gt("Sending…") : gt("Mention bot")}
                loading={busy}
                disabled={
                  !canMention || !canOperate || selectedBotId === null || text.trim().length === 0
                }
                onPress={() => void submit()}
              />
            </View>
          </SettingsSection>
        )}
        {error ? <Notice tone="danger" message={error} /> : null}
      </ScrollView>
    </View>
  );
}
