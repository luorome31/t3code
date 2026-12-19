import { DEFAULT_BOT_AVATAR_THEME, type BotAvatarTheme } from "@t3tools/contracts/settings";
import { createContext, useContext } from "react";

export const BotAvatarThemeContext = createContext<BotAvatarTheme>(DEFAULT_BOT_AVATAR_THEME);

export function useBotAvatarTheme(): BotAvatarTheme {
  return useContext(BotAvatarThemeContext);
}
