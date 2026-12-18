import type { BotGroupId, EnvironmentId } from "@t3tools/contracts";

export type BotGroupRoutes = {
  SettingsBotGroups: undefined;
  SettingsBotGroupEdit: {
    readonly environmentId: EnvironmentId;
    readonly groupId?: BotGroupId;
  };
  SettingsBotGroupWorkspace: {
    readonly environmentId: EnvironmentId;
    readonly groupId: BotGroupId;
    readonly itemId?: string;
  };
};
