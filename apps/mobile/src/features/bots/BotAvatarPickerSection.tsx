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
import { msg, T, useGT, useMessages, type Msg } from "gt-react-native";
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

const THEME_LABELS: Readonly<Record<BotAvatarThemeId, string | Msg>> = {
  "gba-trainers": msg({ context: "bot avatar theme profile" })`GBA Trainers`,
  "pixel-rpg": msg({ context: "bot avatar theme profile" })`16-Bit RPG`,
  mascots: msg({ context: "bot avatar theme profile" })`Vector Mascots`,
  "minimal-geo": msg({ context: "bot avatar theme profile" })`Minimal Geo`,
};

const THEMED_CHARACTER_LABELS: Readonly<Record<string, string | Msg>> = {
  red: msg({ context: "gba trainer avatar" })`Red`,
  blue: msg({ context: "gba trainer avatar" })`Blue`,
  leaf: msg({ context: "gba trainer avatar" })`Leaf`,
  misty: msg({ context: "gba trainer avatar" })`Misty`,
  brock: msg({ context: "gba trainer avatar" })`Brock`,
  ethan: msg({ context: "gba trainer avatar" })`Ethan`,
  brendan: msg({ context: "gba trainer avatar" })`Brendan`,
  may: msg({ context: "gba trainer avatar" })`May`,
  steven: msg({ context: "gba trainer avatar" })`Steven`,
  cynthia: msg({ context: "gba trainer avatar" })`Cynthia`,
  dawn: msg({ context: "gba trainer avatar" })`Dawn`,
  n: msg({ context: "gba trainer avatar" })`N`,
  lillie: msg({ context: "gba trainer avatar" })`Lillie`,
  lance: msg({ context: "gba trainer avatar" })`Lance`,
  oak: msg({ context: "gba trainer avatar" })`Prof. Oak`,
  rocket: msg({ context: "gba trainer avatar" })`Rocket`,
  knight: msg({ context: "pixel rpg avatar" })`Knight`,
  mage: msg({ context: "pixel rpg avatar" })`Mage`,
  ranger: msg({ context: "pixel rpg avatar" })`Ranger`,
  rogue: msg({ context: "pixel rpg avatar" })`Rogue`,
  alchemist: msg({ context: "pixel rpg avatar" })`Alchemist`,
  cleric: msg({ context: "pixel rpg avatar" })`Cleric`,
  bard: msg({ context: "pixel rpg avatar" })`Bard`,
  smith: msg({ context: "pixel rpg avatar" })`Smith`,
  scholar: msg({ context: "pixel rpg avatar" })`Scholar`,
  paladin: msg({ context: "pixel rpg avatar" })`Paladin`,
  summoner: msg({ context: "pixel rpg avatar" })`Summoner`,
  pilot: msg({ context: "pixel rpg avatar" })`Pilot`,
  prism: msg({ context: "minimal geo avatar" })`Prism`,
  orbit: msg({ context: "minimal geo avatar" })`Orbit`,
  horizon: msg({ context: "minimal geo avatar" })`Horizon`,
  diamond: msg({ context: "minimal geo avatar" })`Diamond`,
  compass: msg({ context: "minimal geo avatar" })`Compass`,
  arch: msg({ context: "minimal geo avatar" })`Arch`,
  grid: msg({ context: "minimal geo avatar" })`Grid`,
  crescent: msg({ context: "minimal geo avatar" })`Crescent`,
  chevron: msg({ context: "minimal geo avatar" })`Chevron`,
  monolith: msg({ context: "minimal geo avatar" })`Monolith`,
  pulse: msg({ context: "minimal geo avatar" })`Pulse`,
  knot: msg({ context: "minimal geo avatar" })`Knot`,
};

const ACCESSORY_LABELS: Readonly<Record<BotMascotAccessory, string | Msg>> = {
  none: msg({ context: "bot mascot accessory" })`None`,
  glasses: msg({ context: "bot mascot accessory" })`Glasses`,
  hardhat: msg({ context: "bot mascot accessory" })`Hardhat`,
  bowtie: msg({ context: "bot mascot accessory" })`Bow tie`,
  headset: msg({ context: "bot mascot accessory" })`Headset`,
  crown: msg({ context: "bot mascot accessory" })`Crown`,
  shield: msg({ context: "bot mascot accessory" })`Shield`,
  visor: msg({ context: "bot mascot accessory" })`Visor`,
  sprout: msg({ context: "bot mascot accessory" })`Sprout`,
  wrench: msg({ context: "bot mascot accessory" })`Wrench`,
};

const MASCOT_LABELS: Readonly<Record<BotMascotId, string | Msg>> = {
  "orb-bot": msg({ context: "bot mascot character" })`Orb Bot`,
  "owl-scout": msg({ context: "bot mascot character" })`Owl Scout`,
  "fox-coder": msg({ context: "bot mascot character" })`Fox Coder`,
  "cat-pilot": msg({ context: "bot mascot character" })`Cat Pilot`,
  "astro-pup": msg({ context: "bot mascot character" })`Astro Pup`,
  "octo-ops": msg({ context: "bot mascot character" })`Octo Ops`,
  "frog-sage": msg({ context: "bot mascot character" })`Frog Sage`,
  "bear-guard": msg({ context: "bot mascot character" })`Bear Guard`,
  "bunny-spark": msg({ context: "bot mascot character" })`Bunny Spark`,
  "penguin-capt": msg({ context: "bot mascot character" })`Penguin Captain`,
  "koala-calm": msg({ context: "bot mascot character" })`Koala Calm`,
  "dragon-forge": msg({ context: "bot mascot character" })`Dragon Forge`,
  "dino-build": msg({ context: "bot mascot character" })`Dino Build`,
  "axolotl-glow": msg({ context: "bot mascot character" })`Axolotl Glow`,
  "raccoon-sleuth": msg({ context: "bot mascot character" })`Raccoon Sleuth`,
  "bee-worker": msg({ context: "bot mascot character" })`Bee Worker`,
  "ghost-whisper": msg({ context: "bot mascot character" })`Ghost Whisper`,
  "whale-nav": msg({ context: "bot mascot character" })`Whale Nav`,
  "shiba-butler": msg({ context: "bot mascot character" })`Shiba Butler`,
  "chameleon-lens": msg({ context: "bot mascot character" })`Chameleon Lens`,
};

const COLOR_LABELS: Readonly<Record<BotAvatarColor, string | Msg>> = {
  sky: msg({ context: "bot avatar color" })`Sky`,
  indigo: msg({ context: "bot avatar color" })`Indigo`,
  violet: msg({ context: "bot avatar color" })`Violet`,
  rose: msg({ context: "bot avatar color" })`Rose`,
  amber: msg({ context: "bot avatar color" })`Amber`,
  emerald: msg({ context: "bot avatar color" })`Emerald`,
  teal: msg({ context: "bot avatar color" })`Teal`,
  orange: msg({ context: "bot avatar color" })`Orange`,
  cyan: msg({ context: "bot avatar color" })`Cyan`,
  lime: msg({ context: "bot avatar color" })`Lime`,
  fuchsia: msg({ context: "bot avatar color" })`Fuchsia`,
  slate: msg({ context: "bot avatar color" })`Slate`,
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
      ? gt`Using member composite`
      : gt`Using default character`
    : parsed?.kind === "mascot"
      ? m(MASCOT_LABELS[parsed.mascotId])
      : parsed?.kind === "themed"
        ? THEMED_CHARACTER_LABELS[parsed.characterId]
          ? m(THEMED_CHARACTER_LABELS[parsed.characterId])
          : parsed.characterId
        : parsed?.kind === "image"
          ? gt`Custom picture`
          : parsed?.kind === "emoji"
            ? gt`Emoji avatar`
            : gt`Custom avatar`;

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
            label={gt`Randomize`}
            accessibilityLabel={gt`Randomize avatar`}
            disabled={props.disabled}
            onPress={handleRandomize}
          />
          <Button
            size="compact"
            label={gt`Reset`}
            accessibilityLabel={gt`Reset avatar`}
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
                accessibilityLabel={gt`Avatar ${preset}`}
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
          accessibilityLabel={props.inputAccessibilityLabel ?? gt`Bot avatar`}
          value={props.value}
          editable={!props.disabled}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder={gt`Emoji or https:// image URL`}
          onChangeText={props.onChange}
        />
      </View>
    </View>
  );
}
