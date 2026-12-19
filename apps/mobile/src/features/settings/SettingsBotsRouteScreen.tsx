import { useAtomValue } from "@effect/atom-react";
import { BOT_AVATAR_THEME_IDS } from "@t3tools/client-runtime/bot-avatars";
import { DEFAULT_BOT_AVATAR_THEME, type BotAvatarTheme } from "@t3tools/contracts/settings";
import { AsyncResult } from "effect/reactivity";
import { msg, T, useGT, useMessages } from "gt-react-native";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useProjects } from "../../state/entities";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import {
  AuthSettingsWriteScope,
  resolveEnvironmentMachineKind,
  type BotId,
  type EnvironmentId,
  type ProjectId,
} from "@t3tools/contracts";
import { Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { ListRow } from "../../components/ui/ListRow";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { AppText as Text } from "../../components/ui/AppText";
import { useSettingsEnvironmentMenu } from "./components/SettingsEnvironmentFilterHeader";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { botProjectIdsForGroup, filterBotsByProject } from "./botsSettings.logic";
import { BotAvatarBadge } from "../bots/BotAvatarBadge";
import { cn } from "../../lib/cn";
import { readBotAvatar, readBotSlug } from "../bots/botPresentation";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useSettingsEnvironmentFilter, type SettingsTarget } from "./settings-environment-filter";
import { settingsTargetsForProject } from "./settings-environment-filter.logic";

type SettingsBotRoutes = {
  SettingsBots: undefined;
  SettingsBotHome: {
    readonly environmentId: EnvironmentId;
    readonly botId: BotId;
  };
  BotEditor: {
    readonly environmentId?: string;
    readonly botId?: string;
  };
  SettingsBotTemplates: undefined;
  SettingsBotImport: undefined;
  SettingsBotGroups: undefined;
};

const BOT_AVATAR_THEME_LABELS: Readonly<Record<BotAvatarTheme, string>> = {
  "gba-trainers": msg("GBA Trainers", { $context: "bot avatar theme profile" }),
  "pixel-rpg": msg("16-Bit RPG", { $context: "bot avatar theme profile" }),
  mascots: msg("Vector Mascots", { $context: "bot avatar theme profile" }),
  "minimal-geo": msg("Minimal Geo", { $context: "bot avatar theme profile" }),
};

export function SettingsBotsRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<SettingsBotRoutes>>();
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const showBotsInSidebar =
    !AsyncResult.isSuccess(preferencesResult) ||
    preferencesResult.value.showBotsInSidebar !== false;
  const botAvatarTheme: BotAvatarTheme = AsyncResult.isSuccess(preferencesResult)
    ? (preferencesResult.value.botAvatarTheme ?? DEFAULT_BOT_AVATAR_THEME)
    : DEFAULT_BOT_AVATAR_THEME;
  const environmentMenu = useSettingsEnvironmentMenu();
  const { availableTargets, selectedTargets, selectedProjectKey, projectGroups } =
    useSettingsEnvironmentFilter();
  const selectedGroup = projectGroups.find((group) => group.key === selectedProjectKey);
  const visibleEnvironments = settingsTargetsForProject(
    selectedTargets,
    selectedProjectKey === null ? null : selectedGroup,
  );
  const projectFilter = selectedProjectKey === null ? null : selectedGroup;
  const canCreateBot = selectedTargets.length > 0 && visibleEnvironments.length > 0;
  const createEnvironmentId =
    visibleEnvironments.find((entry) => entry.serverConfig.settings.botsEnabled)?.environmentId ??
    visibleEnvironments[0]?.environmentId;

  return (
    <SettingsScreen
      title={gt("Bots")}
      menus={[
        environmentMenu,
        {
          title: gt("Add bot"),
          icon: "plus",
          items: [
            {
              id: "create",
              title: gt("New bot"),
              disabled: !canCreateBot,
              onPress: () => {
                if (canCreateBot) {
                  navigation.navigate(
                    "BotEditor",
                    createEnvironmentId ? { environmentId: String(createEnvironmentId) } : {},
                  );
                }
              },
            },
            {
              id: "template",
              title: gt("Create from template"),
              disabled: !canCreateBot,
              onPress: () => {
                if (canCreateBot) navigation.navigate("SettingsBotTemplates");
              },
            },
            {
              id: "import",
              title: gt("Import bot folder"),
              disabled: !canCreateBot,
              onPress: () => {
                if (canCreateBot) navigation.navigate("SettingsBotImport");
              },
            },
          ],
        },
      ]}
    >
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-5 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <SettingsSection>
          <SettingsSwitchRow
            label={gt("Show Bots in sidebar")}
            subtitle={gt("Show your Bots section above ordinary threads in the sidebar.")}
            value={showBotsInSidebar}
            onValueChange={(value) => {
              void savePreferences({ showBotsInSidebar: value });
            }}
          />
          <View className="gap-2.5 border-t border-border-subtle px-4 py-3">
            <View className="gap-0.5">
              <Text className="text-base font-t3-medium text-foreground">
                <T>Avatar theme</T>
              </Text>
              <Text className="text-sm text-foreground-muted">
                <T>Default avatar style for bots without a custom override.</T>
              </Text>
            </View>
            <View className="flex-row flex-wrap gap-2">
              {BOT_AVATAR_THEME_IDS.map((themeId) => {
                const selected = botAvatarTheme === themeId;
                return (
                  <Pressable
                    key={themeId}
                    accessibilityRole="button"
                    accessibilityLabel={m(BOT_AVATAR_THEME_LABELS[themeId])}
                    accessibilityState={{ selected }}
                    onPress={() => {
                      void savePreferences({ botAvatarTheme: themeId });
                    }}
                    className={cn(
                      "flex-row items-center gap-1.5 rounded-xl border px-2.5 py-2 active:opacity-70",
                      selected
                        ? "border-primary bg-primary/10"
                        : "border-border-subtle bg-subtle/40",
                    )}
                  >
                    <BotAvatarBadge
                      size="xs"
                      theme={themeId}
                      avatar="mascot:owl-scout:indigo:glasses"
                      seed="preview-1"
                    />
                    <Text
                      className={cn(
                        "text-xs font-t3-medium",
                        selected ? "text-primary" : "text-foreground-secondary",
                      )}
                    >
                      {m(BOT_AVATAR_THEME_LABELS[themeId])}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
          <View className="border-t border-border-subtle">
            <ListRow
              icon="robot"
              label={gt("Bot groups")}
              description={gt(
                "Run several local bots in shared rooms with shared items and automations.",
              )}
              onPress={() => navigation.navigate("SettingsBotGroups")}
            />
          </View>
        </SettingsSection>
        {visibleEnvironments.length > 0 ? (
          visibleEnvironments.map((environment) => (
            <EnvironmentBots
              key={environment.environmentId}
              environment={environment}
              projectIds={botProjectIdsForGroup(projectFilter, environment.environmentId)}
              onOpenBot={(botId) =>
                navigation.navigate("SettingsBotHome", {
                  environmentId: environment.environmentId,
                  botId,
                })
              }
            />
          ))
        ) : (
          <Text className="px-2 text-base text-foreground-muted">
            {availableTargets.length === 0
              ? gt("Connect an environment to view bots.")
              : gt("No environments match these filters. Change the filter above.")}
          </Text>
        )}
      </ScrollView>
    </SettingsScreen>
  );
}

function EnvironmentBots({
  environment,
  projectIds,
  onOpenBot,
}: {
  readonly environment: SettingsTarget;
  readonly projectIds: readonly ProjectId[] | null;
  readonly onOpenBot: (botId: BotId) => void;
}) {
  const gt = useGT();
  const environmentId = environment.environmentId;
  const botsEnabled = environment.serverConfig.settings.botsEnabled;
  const canUpdateSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "bot settings update",
  });
  const botsQuery = useEnvironmentQuery(
    botsEnabled ? serverEnvironment.botsLive({ environmentId, input: {} }) : null,
  );
  const projects = useProjects();
  const visibleBots = botsQuery.data ? filterBotsByProject(botsQuery.data.bots, projectIds) : null;

  return (
    <SettingsSection
      title={environment.label}
      titleIcon={
        <EnvironmentMachineSymbol
          kind={resolveEnvironmentMachineKind(environment.serverConfig)}
          size={16}
          tintColorClassName={
            Platform.OS === "android" ? "accent-primary" : "accent-foreground-muted"
          }
        />
      }
    >
      <SettingsSwitchRow
        label={gt("Enable bots")}
        subtitle={gt("Let bots in this environment receive messages and run automations.")}
        value={botsEnabled}
        disabled={!canUpdateSettings}
        onValueChange={(value) => {
          if (!canUpdateSettings || !readEnvironmentScope(environmentId, AuthSettingsWriteScope)) {
            return;
          }
          void updateSettings({
            environmentId,
            input: { patch: { botsEnabled: value } },
          });
        }}
      />
      {!botsEnabled ? (
        <Text className="p-4 text-base text-foreground-muted">
          {gt(
            "Turn on Enable bots to show and run them. Existing files, memory, chats, and items are kept.",
          )}
        </Text>
      ) : botsQuery.error ? (
        <Text className="p-4 text-base text-danger-foreground">{botsQuery.error}</Text>
      ) : visibleBots === null ? (
        <Text className="p-4 text-base text-foreground-muted">
          <T>Loading bots…</T>
        </Text>
      ) : visibleBots.length === 0 ? (
        <Text className="p-4 text-base text-foreground-muted">
          {projectIds === null ? gt("No bots yet.") : gt("No bots in this project.")}
        </Text>
      ) : (
        visibleBots.map((bot, index) => {
          const project = projects.find(
            (entry) => entry.environmentId === environmentId && entry.id === bot.homeProjectId,
          );
          const purpose = bot.purpose.trim();
          const slug = readBotSlug(bot);
          const extraProjectCount = (bot.managedProjectIds ?? []).filter(
            (projectId) => projectId !== bot.homeProjectId,
          ).length;
          return (
            <View
              key={bot.id}
              className={index === 0 ? undefined : "border-t border-border-subtle"}
            >
              <ListRow
                leading={<BotAvatarBadge bot={bot} avatar={readBotAvatar(bot)} size="sm" />}
                label={slug ? `${bot.name} (@${slug})` : bot.name}
                description={purpose.length > 0 ? purpose : gt("No purpose set")}
                meta={
                  <View className="gap-0.5">
                    <Text className="text-sm text-foreground-muted" numberOfLines={1}>
                      {bot.allProjects === true
                        ? gt("Home: {project} · All projects", {
                            project: project?.title ?? gt("Unknown project"),
                          })
                        : extraProjectCount > 0
                          ? gt("Home: {project} · +{count} projects", {
                              project: project?.title ?? gt("Unknown project"),
                              count: extraProjectCount,
                            })
                          : gt("Home: {project}", {
                              project: project?.title ?? gt("Unknown project"),
                            })}
                    </Text>
                    <Text className="text-sm text-foreground-muted" numberOfLines={1}>
                      {`${bot.modelSelection.instanceId} / ${bot.modelSelection.model}`}
                    </Text>
                  </View>
                }
                onPress={() => onOpenBot(bot.id)}
              />
            </View>
          );
        })
      )}
    </SettingsSection>
  );
}
