import { T, useGT } from "gt-react-native";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useProjects } from "../../state/entities";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import {
  resolveEnvironmentMachineKind,
  type BotId,
  type EnvironmentId,
  type ProjectId,
} from "@t3tools/contracts";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { ListRow } from "../../components/ui/ListRow";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { AppText as Text } from "../../components/ui/AppText";
import { useSettingsEnvironmentMenu } from "./components/SettingsEnvironmentFilterHeader";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { botProjectIdsForGroup, filterBotsByProject } from "./botsSettings.logic";
import { useSettingsEnvironmentFilter, type SettingsTarget } from "./settings-environment-filter";
import { settingsTargetsForProject } from "./settings-environment-filter.logic";

type SettingsBotRoutes = {
  SettingsBots: undefined;
  SettingsBotHome: {
    readonly environmentId: EnvironmentId;
    readonly botId: BotId;
  };
};

export function SettingsBotsRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<SettingsBotRoutes>>();
  const environmentMenu = useSettingsEnvironmentMenu();
  const { availableTargets, selectedTargets, selectedProjectKey, projectGroups } =
    useSettingsEnvironmentFilter();
  const selectedGroup = projectGroups.find((group) => group.key === selectedProjectKey);
  const visibleEnvironments = settingsTargetsForProject(
    selectedTargets,
    selectedProjectKey === null ? null : selectedGroup,
  );
  const projectFilter = selectedProjectKey === null ? null : selectedGroup;

  return (
    <SettingsScreen title={gt("Bots")} menus={[environmentMenu]}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-5 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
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
  const botsQuery = useEnvironmentQuery(serverEnvironment.botsLive({ environmentId, input: {} }));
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
      {botsQuery.error ? (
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
          return (
            <View
              key={bot.id}
              className={index === 0 ? undefined : "border-t border-border-subtle"}
            >
              <ListRow
                icon="robot"
                label={bot.name}
                description={purpose.length > 0 ? purpose : gt("No purpose set")}
                meta={
                  <View className="gap-0.5">
                    <Text className="text-sm text-foreground-muted" numberOfLines={1}>
                      {gt("Home: {project}", {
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
