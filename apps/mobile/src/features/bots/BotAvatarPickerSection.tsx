import {
  BOT_AVATAR_COLORS,
  BOT_AVATAR_COLOR_IDS,
  BOT_AVATAR_THEME_IDS,
  BOT_MASCOTS,
  BOT_MASCOT_ACCESSORIES,
  BOT_MASCOT_ACCESSORY_IDS,
  BOT_MASCOT_IDS,
  deriveDefaultBotAvatarSpec,
  deriveDefaultBotMascotSpec,
  formatBotAvatar,
  getBotAvatarPalette,
  getBotAvatarThemeCharacters,
  parseBotAvatar,
  type BotAvatarColor,
  type BotAvatarThemeId,
  type BotMascotAccessory,
  type BotMascotId,
} from "@t3tools/client-runtime/bot-avatars";
import { msg, T, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, useColorScheme, View } from "react-native";

import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";
import {
  BotAvatarBadge,
  BotGroupAvatarBadge,
  BotMascotSvg,
  BotThemedAvatarSvg,
  type BotAvatarBadgeBotLike,
  type BotGroupAvatarMember,
} from "./BotAvatarBadge";
import { useBotAvatarTheme } from "./botAvatarThemeContext";
import { BOT_AVATAR_PRESETS } from "./botPresentation";

const THEME_LABELS: Readonly<Record<BotAvatarThemeId, string>> = {
  "gba-trainers": msg("GBA Trainers", { $context: "bot avatar theme profile" }),
  "pixel-rpg": msg("16-Bit RPG", { $context: "bot avatar theme profile" }),
  mascots: msg("Vector Mascots", { $context: "bot avatar theme profile" }),
  "minimal-geo": msg("Minimal Geo", { $context: "bot avatar theme profile" }),
};

const THEMED_CHARACTER_LABELS: Readonly<Record<string, string>> = {
  red: msg("Red", { $context: "gba trainer avatar" }),
  blue: msg("Blue", { $context: "gba trainer avatar" }),
  leaf: msg("Leaf", { $context: "gba trainer avatar" }),
  misty: msg("Misty", { $context: "gba trainer avatar" }),
  brock: msg("Brock", { $context: "gba trainer avatar" }),
  ethan: msg("Ethan", { $context: "gba trainer avatar" }),
  brendan: msg("Brendan", { $context: "gba trainer avatar" }),
  may: msg("May", { $context: "gba trainer avatar" }),
  steven: msg("Steven", { $context: "gba trainer avatar" }),
  cynthia: msg("Cynthia", { $context: "gba trainer avatar" }),
  dawn: msg("Dawn", { $context: "gba trainer avatar" }),
  n: msg("N", { $context: "gba trainer avatar" }),
  lillie: msg("Lillie", { $context: "gba trainer avatar" }),
  lance: msg("Lance", { $context: "gba trainer avatar" }),
  oak: msg("Prof. Oak", { $context: "gba trainer avatar" }),
  rocket: msg("Rocket", { $context: "gba trainer avatar" }),
  knight: msg("Knight", { $context: "pixel rpg avatar" }),
  mage: msg("Mage", { $context: "pixel rpg avatar" }),
  ranger: msg("Ranger", { $context: "pixel rpg avatar" }),
  rogue: msg("Rogue", { $context: "pixel rpg avatar" }),
  alchemist: msg("Alchemist", { $context: "pixel rpg avatar" }),
  cleric: msg("Cleric", { $context: "pixel rpg avatar" }),
  bard: msg("Bard", { $context: "pixel rpg avatar" }),
  smith: msg("Smith", { $context: "pixel rpg avatar" }),
  scholar: msg("Scholar", { $context: "pixel rpg avatar" }),
  paladin: msg("Paladin", { $context: "pixel rpg avatar" }),
  summoner: msg("Summoner", { $context: "pixel rpg avatar" }),
  pilot: msg("Pilot", { $context: "pixel rpg avatar" }),
  prism: msg("Prism", { $context: "minimal geo avatar" }),
  orbit: msg("Orbit", { $context: "minimal geo avatar" }),
  horizon: msg("Horizon", { $context: "minimal geo avatar" }),
  diamond: msg("Diamond", { $context: "minimal geo avatar" }),
  compass: msg("Compass", { $context: "minimal geo avatar" }),
  arch: msg("Arch", { $context: "minimal geo avatar" }),
  grid: msg("Grid", { $context: "minimal geo avatar" }),
  crescent: msg("Crescent", { $context: "minimal geo avatar" }),
  chevron: msg("Chevron", { $context: "minimal geo avatar" }),
  monolith: msg("Monolith", { $context: "minimal geo avatar" }),
  pulse: msg("Pulse", { $context: "minimal geo avatar" }),
  knot: msg("Knot", { $context: "minimal geo avatar" }),
};

const ACCESSORY_LABELS: Readonly<Record<BotMascotAccessory, string>> = {
  none: msg("None", { $context: "bot mascot accessory" }),
  glasses: msg("Glasses", { $context: "bot mascot accessory" }),
  hardhat: msg("Hardhat", { $context: "bot mascot accessory" }),
  bowtie: msg("Bow tie", { $context: "bot mascot accessory" }),
  headset: msg("Headset", { $context: "bot mascot accessory" }),
  crown: msg("Crown", { $context: "bot mascot accessory" }),
  shield: msg("Shield", { $context: "bot mascot accessory" }),
  visor: msg("Visor", { $context: "bot mascot accessory" }),
  sprout: msg("Sprout", { $context: "bot mascot accessory" }),
  wrench: msg("Wrench", { $context: "bot mascot accessory" }),
};

const MASCOT_LABELS: Readonly<Record<BotMascotId, string>> = {
  "orb-bot": msg("Orb Bot", { $context: "bot mascot character" }),
  "owl-scout": msg("Owl Scout", { $context: "bot mascot character" }),
  "fox-coder": msg("Fox Coder", { $context: "bot mascot character" }),
  "cat-pilot": msg("Cat Pilot", { $context: "bot mascot character" }),
  "astro-pup": msg("Astro Pup", { $context: "bot mascot character" }),
  "octo-ops": msg("Octo Ops", { $context: "bot mascot character" }),
  "frog-sage": msg("Frog Sage", { $context: "bot mascot character" }),
  "bear-guard": msg("Bear Guard", { $context: "bot mascot character" }),
  "bunny-spark": msg("Bunny Spark", { $context: "bot mascot character" }),
  "penguin-capt": msg("Penguin Captain", { $context: "bot mascot character" }),
  "koala-calm": msg("Koala Calm", { $context: "bot mascot character" }),
  "dragon-forge": msg("Dragon Forge", { $context: "bot mascot character" }),
  "dino-build": msg("Dino Build", { $context: "bot mascot character" }),
  "axolotl-glow": msg("Axolotl Glow", { $context: "bot mascot character" }),
  "raccoon-sleuth": msg("Raccoon Sleuth", { $context: "bot mascot character" }),
  "bee-worker": msg("Bee Worker", { $context: "bot mascot character" }),
  "ghost-whisper": msg("Ghost Whisper", { $context: "bot mascot character" }),
  "whale-nav": msg("Whale Nav", { $context: "bot mascot character" }),
  "shiba-butler": msg("Shiba Butler", { $context: "bot mascot character" }),
  "chameleon-lens": msg("Chameleon Lens", { $context: "bot mascot character" }),
};

const COLOR_LABELS: Readonly<Record<BotAvatarColor, string>> = {
  sky: msg("Sky", { $context: "bot avatar color" }),
  indigo: msg("Indigo", { $context: "bot avatar color" }),
  violet: msg("Violet", { $context: "bot avatar color" }),
  rose: msg("Rose", { $context: "bot avatar color" }),
  amber: msg("Amber", { $context: "bot avatar color" }),
  emerald: msg("Emerald", { $context: "bot avatar color" }),
  teal: msg("Teal", { $context: "bot avatar color" }),
  orange: msg("Orange", { $context: "bot avatar color" }),
  cyan: msg("Cyan", { $context: "bot avatar color" }),
  lime: msg("Lime", { $context: "bot avatar color" }),
  fuchsia: msg("Fuchsia", { $context: "bot avatar color" }),
  slate: msg("Slate", { $context: "bot avatar color" }),
};

function randomItem<T>(items: ReadonlyArray<T>): T {
  return items[Math.floor(Math.random() * items.length)]!;
}

export function BotAvatarPickerSection(props: {
  readonly value: string;
  readonly onChange: (nextAvatar: string) => void;
  readonly bot?: BotAvatarBadgeBotLike | null | undefined;
  readonly seed?: string | undefined;
  readonly group?: {
    readonly id?: string | undefined;
    readonly name?: string | undefined;
    readonly avatar?: string | null | undefined;
  } | null;
  readonly groupMembers?: ReadonlyArray<BotGroupAvatarMember> | undefined;
  readonly allowCompositeReset?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  readonly inputAccessibilityLabel?: string | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const isDark = useColorScheme() === "dark";
  const defaultAvatarTheme = useBotAvatarTheme();
  const trimmed = props.value.trim();
  const parsed = parseBotAvatar(trimmed);
  const seed = {
    id: props.bot?.id ?? props.group?.id ?? (props.seed?.trim() || undefined),
    slug: props.bot?.slug ?? undefined,
    name: props.bot?.name ?? props.group?.name ?? (props.seed?.trim() || "new-bot"),
  };
  const automaticMascot = deriveDefaultBotMascotSpec(seed);
  const automaticThemed = deriveDefaultBotAvatarSpec(seed, defaultAvatarTheme);

  const [activeTheme, setActiveTheme] = useState<BotAvatarThemeId>(
    parsed?.kind === "themed"
      ? parsed.themeId
      : parsed?.kind === "mascot"
        ? "mascots"
        : defaultAvatarTheme,
  );

  const activeMascotId: BotMascotId =
    parsed?.kind === "mascot" ? parsed.mascotId : automaticMascot.mascotId;
  const activeThemedCharacterId: string =
    parsed?.kind === "themed" && parsed.themeId === activeTheme
      ? parsed.characterId
      : automaticThemed.kind === "themed" && automaticThemed.themeId === activeTheme
        ? automaticThemed.characterId
        : activeTheme === "mascots"
          ? "red"
          : getBotAvatarThemeCharacters(activeTheme)[0]!.id;
  const activeColor: BotAvatarColor =
    parsed?.kind === "mascot" ||
    parsed?.kind === "themed" ||
    parsed?.kind === "lucide" ||
    parsed?.kind === "monogram"
      ? parsed.color
      : parsed?.kind === "emoji" && parsed.color
        ? parsed.color
        : automaticThemed.kind === "themed"
          ? automaticThemed.color
          : automaticMascot.color;
  const activeAccessory: BotMascotAccessory = parsed?.kind === "mascot" ? parsed.accessory : "none";
  const activePalette = BOT_AVATAR_COLORS[activeColor];
  const hasCustomValue = trimmed.length > 0;

  const selectMascot = (
    mascotId: BotMascotId,
    color: BotAvatarColor,
    accessory: BotMascotAccessory,
  ) => {
    props.onChange(formatBotAvatar({ kind: "mascot", mascotId, color, accessory }));
  };

  const selectThemed = (
    themeId: Exclude<BotAvatarThemeId, "mascots">,
    characterId: string,
    color: BotAvatarColor,
  ) => {
    props.onChange(formatBotAvatar({ kind: "themed", themeId, characterId, color }));
  };

  const handleRandomize = () => {
    if (activeTheme === "mascots") {
      selectMascot(
        randomItem(BOT_MASCOT_IDS),
        randomItem(BOT_AVATAR_COLOR_IDS),
        randomItem(BOT_MASCOT_ACCESSORY_IDS),
      );
      return;
    }
    const pick = randomItem(getBotAvatarThemeCharacters(activeTheme));
    selectThemed(
      activeTheme,
      pick.id,
      activeTheme === "minimal-geo" ? randomItem(BOT_AVATAR_COLOR_IDS) : pick.defaultColor,
    );
  };

  const handleReset = () => {
    setActiveTheme(defaultAvatarTheme);
    props.onChange("");
  };

  const statusLabel = !hasCustomValue
    ? props.allowCompositeReset
      ? gt("Using member composite")
      : gt("Using default character")
    : parsed?.kind === "mascot"
      ? m(MASCOT_LABELS[parsed.mascotId])
      : parsed?.kind === "themed"
        ? THEMED_CHARACTER_LABELS[parsed.characterId]
          ? m(THEMED_CHARACTER_LABELS[parsed.characterId])
          : parsed.characterId
        : parsed?.kind === "image"
          ? gt("Custom picture")
          : parsed?.kind === "emoji"
            ? gt("Emoji avatar")
            : gt("Custom avatar");

  return (
    <View className="gap-3">
      <View className="flex-row items-center justify-between gap-2.5 rounded-xl border border-border-subtle bg-subtle/40 px-3 py-2.5">
        <View className="min-w-0 flex-1 flex-row items-center gap-2.5">
          {props.allowCompositeReset ? (
            <BotGroupAvatarBadge
              group={props.group}
              avatar={trimmed || null}
              members={props.groupMembers}
              size="lg"
            />
          ) : (
            <BotAvatarBadge bot={props.bot} seed={props.seed} avatar={trimmed || null} size="lg" />
          )}
          <View className="min-w-0 flex-1 gap-0.5">
            <Text className="text-sm font-t3-medium text-foreground" numberOfLines={1}>
              <T>Avatar</T>
            </Text>
            <Text className="text-xs text-foreground-muted" numberOfLines={1}>
              {statusLabel}
            </Text>
          </View>
        </View>
        <View className="flex-row items-center gap-1.5">
          <Button
            size="compact"
            label={gt("Randomize")}
            accessibilityLabel={gt("Randomize avatar")}
            disabled={props.disabled}
            onPress={handleRandomize}
          />
          <Button
            size="compact"
            label={gt("Reset")}
            accessibilityLabel={gt("Reset avatar")}
            disabled={props.disabled || !hasCustomValue}
            onPress={handleReset}
          />
        </View>
      </View>

      <View className="gap-1.5">
        <Text className="text-xs font-t3-medium text-foreground-muted">
          <T>Characters</T>
        </Text>
        <View className="flex-row flex-wrap gap-1.5">
          {BOT_AVATAR_THEME_IDS.map((themeId) => {
            const selected = activeTheme === themeId;
            return (
              <Pressable
                key={themeId}
                accessibilityRole="button"
                accessibilityLabel={m(THEME_LABELS[themeId])}
                accessibilityState={{ selected }}
                disabled={props.disabled}
                onPress={() => setActiveTheme(themeId)}
                className={cn(
                  "rounded-full border px-2.5 py-1 active:opacity-70",
                  selected ? "border-primary bg-primary/15" : "border-border-subtle bg-subtle",
                )}
              >
                <Text
                  className={cn(
                    "text-xs font-t3-medium",
                    selected ? "text-primary" : "text-foreground-secondary",
                  )}
                >
                  {m(THEME_LABELS[themeId])}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <View className="flex-row flex-wrap gap-1.5">
          {activeTheme === "mascots"
            ? BOT_MASCOTS.map((mascot) => {
                const selected = parsed?.kind === "mascot" && parsed.mascotId === mascot.id;
                return (
                  <Pressable
                    key={mascot.id}
                    accessibilityRole="button"
                    accessibilityLabel={m(MASCOT_LABELS[mascot.id])}
                    accessibilityState={{ selected }}
                    disabled={props.disabled}
                    onPress={() => selectMascot(mascot.id, activeColor, activeAccessory)}
                    className={cn(
                      "h-11 w-11 items-center justify-center rounded-xl border p-1 active:opacity-70",
                      selected
                        ? "border-primary bg-primary/10"
                        : "border-border-subtle bg-subtle/40",
                    )}
                  >
                    <View
                      style={{
                        backgroundColor: isDark
                          ? activePalette.tileBgDark
                          : activePalette.tileBgLight,
                        borderColor: isDark
                          ? activePalette.tileBorderDark
                          : activePalette.tileBorderLight,
                        borderWidth: 1,
                      }}
                      className="h-8 w-8 overflow-hidden rounded-lg"
                    >
                      <BotMascotSvg
                        mascotId={mascot.id}
                        color={activeColor}
                        accessory={activeAccessory}
                      />
                    </View>
                  </Pressable>
                );
              })
            : getBotAvatarThemeCharacters(activeTheme).map((character) => {
                const selected =
                  parsed?.kind === "themed" &&
                  parsed.themeId === activeTheme &&
                  parsed.characterId === character.id;
                const previewColor =
                  activeTheme === "minimal-geo" ? activeColor : character.defaultColor;
                const palette = getBotAvatarPalette(previewColor);
                const label = THEMED_CHARACTER_LABELS[character.id]
                  ? m(THEMED_CHARACTER_LABELS[character.id])
                  : character.id;
                return (
                  <Pressable
                    key={character.id}
                    accessibilityRole="button"
                    accessibilityLabel={label}
                    accessibilityState={{ selected }}
                    disabled={props.disabled}
                    onPress={() => selectThemed(activeTheme, character.id, previewColor)}
                    className={cn(
                      "h-11 w-11 items-center justify-center rounded-xl border p-1 active:opacity-70",
                      selected
                        ? "border-primary bg-primary/10"
                        : "border-border-subtle bg-subtle/40",
                    )}
                  >
                    <View
                      style={{
                        backgroundColor: isDark ? palette.tileBgDark : palette.tileBgLight,
                        borderColor: isDark ? palette.tileBorderDark : palette.tileBorderLight,
                        borderWidth: 1,
                      }}
                      className="h-8 w-8 overflow-hidden rounded-lg"
                    >
                      <BotThemedAvatarSvg
                        themeId={activeTheme}
                        characterId={character.id}
                        color={previewColor}
                      />
                    </View>
                  </Pressable>
                );
              })}
        </View>
      </View>

      <View className="gap-1.5">
        <Text className="text-xs font-t3-medium text-foreground-muted">
          <T>Color</T>
        </Text>
        <View className="flex-row flex-wrap gap-2">
          {BOT_AVATAR_COLOR_IDS.map((colorId) => {
            const palette = BOT_AVATAR_COLORS[colorId];
            const selected = activeColor === colorId;
            return (
              <Pressable
                key={colorId}
                accessibilityRole="button"
                accessibilityLabel={m(COLOR_LABELS[colorId])}
                accessibilityState={{ selected }}
                disabled={props.disabled}
                onPress={() => {
                  if (activeTheme === "mascots") {
                    selectMascot(activeMascotId, colorId, activeAccessory);
                  } else {
                    selectThemed(activeTheme, activeThemedCharacterId, colorId);
                  }
                }}
                className={cn(
                  "h-7 w-7 items-center justify-center rounded-full border active:opacity-70",
                  selected ? "border-foreground" : "border-transparent",
                )}
              >
                <View
                  style={{ backgroundColor: palette.bodyPrimary }}
                  className="h-5 w-5 rounded-full"
                />
              </Pressable>
            );
          })}
        </View>
      </View>

      {activeTheme === "mascots" ? (
        <View className="gap-1.5">
          <Text className="text-xs font-t3-medium text-foreground-muted">
            <T>Accessory</T>
          </Text>
          <View className="flex-row flex-wrap gap-1.5">
            {BOT_MASCOT_ACCESSORIES.map((item) => {
              const selected = activeAccessory === item.id;
              return (
                <Pressable
                  key={item.id}
                  accessibilityRole="button"
                  accessibilityLabel={m(ACCESSORY_LABELS[item.id])}
                  accessibilityState={{ selected }}
                  disabled={props.disabled}
                  onPress={() => selectMascot(activeMascotId, activeColor, item.id)}
                  className={cn(
                    "rounded-full border px-2.5 py-1 active:opacity-70",
                    selected ? "border-primary bg-primary/15" : "border-border-subtle bg-subtle",
                  )}
                >
                  <Text
                    className={cn(
                      "text-xs font-t3-medium",
                      selected ? "text-primary" : "text-foreground-secondary",
                    )}
                  >
                    {m(ACCESSORY_LABELS[item.id])}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}

      <View className="gap-2">
        <Text className="text-xs font-t3-medium text-foreground-muted">
          <T>Or choose an emoji / image URL</T>
        </Text>
        <View className="flex-row flex-wrap gap-1.5">
          {BOT_AVATAR_PRESETS.map((preset) => {
            const selected = trimmed === preset;
            return (
              <Pressable
                key={preset}
                accessibilityRole="button"
                accessibilityLabel={gt("Avatar {preset}", { preset })}
                accessibilityState={{ selected }}
                disabled={props.disabled}
                onPress={() => props.onChange(preset)}
                className={cn(
                  "h-9 w-9 items-center justify-center rounded-xl border active:opacity-70",
                  selected ? "border-primary bg-primary/10" : "border-border-subtle bg-subtle",
                )}
              >
                <Text className="text-base">{preset}</Text>
              </Pressable>
            );
          })}
        </View>
        <AppTextInput
          accessibilityLabel={props.inputAccessibilityLabel ?? gt("Bot avatar")}
          value={props.value}
          editable={!props.disabled}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder={gt("Emoji or https:// image URL")}
          onChangeText={props.onChange}
        />
      </View>
    </View>
  );
}
