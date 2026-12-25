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
  type BotAvatarSpec,
  type BotAvatarThemeId,
  type BotMascotAccessory,
  type BotMascotId,
} from "@t3tools/client-runtime/bot-avatars";
import type { Bot, BotGroup } from "@t3tools/contracts";
import { msg, T, useGT, useMessages, type Msg } from "gt-react";
import { CameraIcon, ImagePlusIcon, RotateCcwIcon, ShuffleIcon, XIcon } from "lucide-react";
import { createElement, useRef, useState } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { useTheme } from "../../hooks/useTheme";
import { lucideIconByName } from "../../lib/lucideIconByName";
import { cn } from "../../lib/utils";
import { filterProjectIconNames, firstEmoji } from "../../projectIconOptions";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { ScrollArea } from "../ui/scroll-area";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import {
  BotAvatar,
  BotMascotSvg,
  BotThemedAvatarSvg,
  type BotAvatarSeed,
  type BotAvatarSize,
} from "./BotAvatar";
import { BotGroupAvatar, type BotGroupAvatarMember } from "./BotGroupAvatar";
import { cropImageFileToAvatarDataUrl } from "./botAvatarImageCrop";
import type { BotOptionalIdentityFields } from "./botIdentity";

type PickerMode = "mascot" | "image" | "lucide" | "emoji";

const DEFAULT_LUCIDE_ICON = "bot";
const DEFAULT_EMOJI = "🤖";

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

const CURATED_BOT_EMOJIS: ReadonlyArray<{ readonly emoji: string; readonly label: string | Msg }> = [
  { emoji: "🤖", label: msg({ context: "bot avatar emoji" })`Robot` },
  { emoji: "🦉", label: msg({ context: "bot avatar emoji" })`Owl` },
  { emoji: "🦊", label: msg({ context: "bot avatar emoji" })`Fox` },
  { emoji: "🐙", label: msg({ context: "bot avatar emoji" })`Octopus` },
  { emoji: "🐝", label: msg({ context: "bot avatar emoji" })`Bee` },
  { emoji: "🦝", label: msg({ context: "bot avatar emoji" })`Raccoon` },
  { emoji: "🐧", label: msg({ context: "bot avatar emoji" })`Penguin` },
  { emoji: "🐻", label: msg({ context: "bot avatar emoji" })`Bear` },
  { emoji: "🐱", label: msg({ context: "bot avatar emoji" })`Cat` },
  { emoji: "🐶", label: msg({ context: "bot avatar emoji" })`Dog` },
  { emoji: "🐸", label: msg({ context: "bot avatar emoji" })`Frog` },
  { emoji: "🐉", label: msg({ context: "bot avatar emoji" })`Dragon` },
  { emoji: "🦕", label: msg({ context: "bot avatar emoji" })`Dinosaur` },
  { emoji: "🐳", label: msg({ context: "bot avatar emoji" })`Whale` },
  { emoji: "👻", label: msg({ context: "bot avatar emoji" })`Ghost` },
  { emoji: "🧠", label: msg({ context: "bot avatar emoji" })`Brain` },
  { emoji: "🛠️", label: msg({ context: "bot avatar emoji" })`Tools` },
  { emoji: "🚀", label: msg({ context: "bot avatar emoji" })`Rocket` },
  { emoji: "🛡️", label: msg({ context: "bot avatar emoji" })`Shield` },
  { emoji: "🔍", label: msg({ context: "bot avatar emoji" })`Search` },
  { emoji: "⚡", label: msg({ context: "bot avatar emoji" })`Lightning` },
  { emoji: "🧪", label: msg({ context: "bot avatar emoji" })`Lab` },
  { emoji: "📦", label: msg({ context: "bot avatar emoji" })`Package` },
  { emoji: "🌱", label: msg({ context: "bot avatar emoji" })`Sprout` },
  { emoji: "🎯", label: msg({ context: "bot avatar emoji" })`Target` },
  { emoji: "⚙️", label: msg({ context: "bot avatar emoji" })`Gear` },
  { emoji: "📚", label: msg({ context: "bot avatar emoji" })`Books` },
  { emoji: "🔥", label: msg({ context: "bot avatar emoji" })`Fire` },
  { emoji: "🧭", label: msg({ context: "bot avatar emoji" })`Compass` },
  { emoji: "🛰️", label: msg({ context: "bot avatar emoji" })`Satellite` },
];

function PickerLucideIcon({ name, color }: { readonly name: string; readonly color: string }) {
  const icon = lucideIconByName(name);
  return icon ? createElement(icon, { className: "size-5", style: { color } }) : null;
}

function iconLabel(name: string): string {
  return name
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function randomItem<T>(items: ReadonlyArray<T>): T {
  return items[Math.floor(Math.random() * items.length)]!;
}

export function BotAvatarPickerDialog({
  open,
  onOpenChange,
  value,
  onSelect,
  seed,
  seedName,
  group,
  groupMembers,
  allowCompositeReset = false,
  title,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly value: string;
  readonly onSelect: (nextAvatar: string) => void;
  readonly seed?: BotAvatarSeed | undefined;
  readonly seedName?: string | undefined;
  readonly group?: Pick<BotGroup, "id" | "name" | "avatar"> | null | undefined;
  readonly groupMembers?: ReadonlyArray<BotGroupAvatarMember> | undefined;
  readonly allowCompositeReset?: boolean | undefined;
  readonly title?: string | undefined;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="w-full sm:max-w-[34rem]">
        {/* The popup mounts per open, so the draft below starts from `value` each time. */}
        <BotAvatarPickerBody
          value={value}
          seed={seed}
          seedName={seedName}
          group={group}
          groupMembers={groupMembers}
          allowCompositeReset={allowCompositeReset}
          title={title}
          onClose={() => onOpenChange(false)}
          onSelect={onSelect}
        />
      </DialogPopup>
    </Dialog>
  );
}

function BotAvatarPickerBody({
  value,
  seed,
  seedName,
  group,
  groupMembers,
  allowCompositeReset,
  title,
  onClose,
  onSelect,
}: {
  readonly value: string;
  readonly seed?: BotAvatarSeed | undefined;
  readonly seedName?: string | undefined;
  readonly group?: Pick<BotGroup, "id" | "name" | "avatar"> | null | undefined;
  readonly groupMembers?: ReadonlyArray<BotGroupAvatarMember> | undefined;
  readonly allowCompositeReset: boolean;
  readonly title?: string | undefined;
  readonly onClose: () => void;
  readonly onSelect: (nextAvatar: string) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { resolvedTheme } = useTheme();
  const defaultAvatarTheme = useClientSettings((settings) => settings.botAvatarTheme);
  const isDark = resolvedTheme === "dark";

  const effectiveSeed: BotAvatarSeed = {
    id: seed?.id ?? group?.id,
    slug: seed?.slug,
    name: seed?.name ?? group?.name ?? (seedName?.trim() || "new-bot"),
  };
  const automaticMascot = deriveDefaultBotMascotSpec(effectiveSeed);
  const automaticThemed = deriveDefaultBotAvatarSpec(effectiveSeed, defaultAvatarTheme);
  const parsedInitial = parseBotAvatar(value);

  const initialMode: PickerMode =
    parsedInitial?.kind === "image"
      ? "image"
      : parsedInitial?.kind === "lucide"
        ? "lucide"
        : parsedInitial?.kind === "emoji"
          ? "emoji"
          : "mascot";

  const initialTheme: BotAvatarThemeId =
    parsedInitial?.kind === "themed"
      ? parsedInitial.themeId
      : parsedInitial?.kind === "mascot"
        ? "mascots"
        : defaultAvatarTheme;

  const [mode, setMode] = useState<PickerMode>(initialMode);
  const [activeTheme, setActiveTheme] = useState<BotAvatarThemeId>(initialTheme);
  const [cleared, setCleared] = useState(parsedInitial === null);
  const [mascotId, setMascotId] = useState<BotMascotId>(
    parsedInitial?.kind === "mascot" ? parsedInitial.mascotId : automaticMascot.mascotId,
  );
  const [themedCharacterId, setThemedCharacterId] = useState<string>(
    parsedInitial?.kind === "themed"
      ? parsedInitial.characterId
      : automaticThemed.kind === "themed"
        ? automaticThemed.characterId
        : "red",
  );
  const [color, setColor] = useState<BotAvatarColor>(
    parsedInitial?.kind === "mascot" ||
      parsedInitial?.kind === "themed" ||
      parsedInitial?.kind === "lucide" ||
      parsedInitial?.kind === "monogram"
      ? parsedInitial.color
      : parsedInitial?.kind === "emoji" && parsedInitial.color
        ? parsedInitial.color
        : automaticThemed.kind === "themed"
          ? automaticThemed.color
          : automaticMascot.color,
  );
  const [accessory, setAccessory] = useState<BotMascotAccessory>(
    parsedInitial?.kind === "mascot" ? parsedInitial.accessory : "none",
  );
  const [imageUrl, setImageUrl] = useState(
    parsedInitial?.kind === "image" ? parsedInitial.url : "",
  );
  const [imageUrlInput, setImageUrlInput] = useState(
    parsedInitial?.kind === "image" && /^https?:\/\//i.test(parsedInitial.url)
      ? parsedInitial.url
      : "",
  );
  const [imageError, setImageError] = useState<string | null>(null);
  const [processingImage, setProcessingImage] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const [iconName, setIconName] = useState(
    parsedInitial?.kind === "lucide" ? parsedInitial.iconName : DEFAULT_LUCIDE_ICON,
  );
  const [iconQuery, setIconQuery] = useState("");

  const [emoji, setEmoji] = useState(
    parsedInitial?.kind === "emoji" ? parsedInitial.emoji : DEFAULT_EMOJI,
  );
  const [emojiColor, setEmojiColor] = useState<BotAvatarColor | undefined>(
    parsedInitial?.kind === "emoji" ? parsedInitial.color : undefined,
  );
  const [customEmoji, setCustomEmoji] = useState("");

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const currentSpec: BotAvatarSpec | null = cleared
    ? null
    : mode === "mascot"
      ? activeTheme === "mascots"
        ? { kind: "mascot", mascotId, color, accessory }
        : { kind: "themed", themeId: activeTheme, characterId: themedCharacterId, color }
      : mode === "image"
        ? imageUrl.trim().length > 0
          ? { kind: "image", url: imageUrl.trim() }
          : null
        : mode === "lucide"
          ? { kind: "lucide", iconName, color }
          : { kind: "emoji", emoji, ...(emojiColor ? { color: emojiColor } : {}) };

  const previewAvatarString = currentSpec ? formatBotAvatar(currentSpec) : "";
  const canSave = cleared || mode !== "image" || imageUrl.trim().length > 0;
  const filteredIcons = filterProjectIconNames(iconQuery);
  const activePalette = getBotAvatarPalette(color);
  const activeIconColor = isDark ? activePalette.bodyPrimary : activePalette.bodySecondary;

  const handleImageFile = async (file: File | null | undefined) => {
    if (!file) return;
    setImageError(null);
    setProcessingImage(true);
    try {
      const dataUrl = await cropImageFileToAvatarDataUrl(file);
      setImageUrl(dataUrl);
      setImageUrlInput("");
      setMode("image");
      setCleared(false);
    } catch (error) {
      setImageError(
        error instanceof Error ? error.message : gt`Could not process the selected image.`,
      );
    }
    setProcessingImage(false);
  };

  const handlePaste = (event: React.ClipboardEvent<HTMLDivElement>) => {
    const items = event.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.kind === "file" && item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) {
          event.preventDefault();
          void handleImageFile(file);
          return;
        }
      }
    }
  };

  const handleRandomize = () => {
    if (activeTheme === "mascots") {
      setMascotId(randomItem(BOT_MASCOT_IDS));
      setColor(randomItem(BOT_AVATAR_COLOR_IDS));
      setAccessory(randomItem(BOT_MASCOT_ACCESSORY_IDS));
    } else {
      const pick = randomItem(getBotAvatarThemeCharacters(activeTheme));
      setThemedCharacterId(pick.id);
      setColor(
        activeTheme === "minimal-geo" ? randomItem(BOT_AVATAR_COLOR_IDS) : pick.defaultColor,
      );
    }
    setMode("mascot");
    setCleared(false);
  };

  const handleReset = () => {
    setCleared(true);
    setActiveTheme(defaultAvatarTheme);
    setMascotId(automaticMascot.mascotId);
    if (automaticThemed.kind === "themed") {
      setThemedCharacterId(automaticThemed.characterId);
      setColor(automaticThemed.color);
    } else {
      setColor(automaticMascot.color);
    }
    setAccessory("none");
    setImageUrl("");
    setImageUrlInput("");
    setImageError(null);
  };

  const handleSave = () => {
    if (!canSave) return;
    onSelect(cleared ? "" : previewAvatarString);
    onClose();
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{title ?? gt`Choose avatar`}</DialogTitle>
        <DialogDescription>
          <T>Pick a character, upload a picture, or choose an icon or emoji.</T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel className="flex min-h-0 flex-col" onPaste={handlePaste}>
        <div className="flex items-center justify-between gap-3 rounded-xl border border-border/60 bg-muted/30 px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-3">
            {allowCompositeReset ? (
              <BotGroupAvatar
                group={group}
                avatar={previewAvatarString || undefined}
                members={groupMembers}
                size="xl"
              />
            ) : (
              <BotAvatar seed={effectiveSeed} avatar={previewAvatarString || undefined} size="xl" />
            )}
            <div className="min-w-0 space-y-0.5">
              <p className="truncate text-sm font-medium text-foreground">
                {effectiveSeed.name && effectiveSeed.name !== "new-bot"
                  ? effectiveSeed.name
                  : gt`Avatar preview`}
              </p>
              <p className="text-xs text-muted-foreground">
                {cleared
                  ? allowCompositeReset
                    ? gt`Using member composite`
                    : gt`Using default character`
                  : mode === "mascot"
                    ? activeTheme === "mascots"
                      ? messages(MASCOT_LABELS[mascotId])
                      : THEMED_CHARACTER_LABELS[themedCharacterId]
                        ? messages(THEMED_CHARACTER_LABELS[themedCharacterId])
                        : themedCharacterId
                    : mode === "image"
                      ? gt`Custom picture`
                      : mode === "lucide"
                        ? iconLabel(iconName)
                        : gt`Emoji avatar`}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              type="button"
              size="xs"
              variant="outline"
              aria-label={gt`Randomize avatar`}
              onClick={handleRandomize}
            >
              <ShuffleIcon className="size-3.5" />
              <T>Randomize</T>
            </Button>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={cleared}
              onClick={handleReset}
            >
              <RotateCcwIcon className="size-3.5" />
              <T>Reset to default</T>
            </Button>
          </div>
        </div>

        <ToggleGroup
          aria-label={gt`Avatar mode`}
          variant="segmented"
          value={[mode]}
          onValueChange={(next) => {
            const value = next[0];
            if (
              value === "mascot" ||
              value === "image" ||
              value === "lucide" ||
              value === "emoji"
            ) {
              setMode(value);
            }
          }}
        >
          <Toggle value="mascot">
            <T>Characters</T>
          </Toggle>
          <Toggle value="image">
            <T>Upload</T>
          </Toggle>
          <Toggle value="lucide">
            <T>Icon</T>
          </Toggle>
          <Toggle value="emoji">
            <T>Emoji</T>
          </Toggle>
        </ToggleGroup>

        {mode === "mascot" ? (
          <div className="space-y-3.5">
            <div
              className="flex flex-wrap gap-1.5"
              role="group"
              aria-label={gt`Avatar theme profile`}
            >
              {BOT_AVATAR_THEME_IDS.map((themeId) => {
                const selected = activeTheme === themeId;
                return (
                  <Button
                    key={themeId}
                    type="button"
                    size="xs"
                    variant={selected ? "secondary" : "outline"}
                    aria-pressed={selected}
                    onClick={() => {
                      setActiveTheme(themeId);
                      if (themeId !== "mascots") {
                        const chars = getBotAvatarThemeCharacters(themeId);
                        const match = chars.find((entry) => entry.id === themedCharacterId);
                        const nextChar = match ?? chars[0]!;
                        setThemedCharacterId(nextChar.id);
                        if (!match && themeId !== "minimal-geo") {
                          setColor(nextChar.defaultColor);
                        }
                      }
                    }}
                  >
                    {messages(THEME_LABELS[themeId])}
                  </Button>
                );
              })}
            </div>

            <ScrollArea scrollFade className="max-h-52">
              <div className="grid grid-cols-5 gap-1.5 p-0.5 sm:grid-cols-5">
                {activeTheme === "mascots"
                  ? BOT_MASCOTS.map((mascot) => {
                      const selected = !cleared && mascotId === mascot.id;
                      const palette = getBotAvatarPalette(color);
                      return (
                        <button
                          key={mascot.id}
                          type="button"
                          aria-label={messages(MASCOT_LABELS[mascot.id])}
                          aria-pressed={selected}
                          onClick={() => {
                            setMascotId(mascot.id);
                            setCleared(false);
                          }}
                          className={cn(
                            "flex flex-col items-center gap-1 rounded-lg border p-1.5 text-center transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                            selected
                              ? "border-primary bg-accent/70"
                              : "border-transparent hover:border-border/70 hover:bg-accent/40",
                          )}
                        >
                          <span
                            style={{
                              backgroundColor: isDark ? palette.tileBgDark : palette.tileBgLight,
                              borderColor: isDark
                                ? palette.tileBorderDark
                                : palette.tileBorderLight,
                            }}
                            className="inline-flex size-10 items-center justify-center overflow-hidden rounded-lg border"
                          >
                            <BotMascotSvg
                              mascotId={mascot.id}
                              color={color}
                              accessory={accessory}
                            />
                          </span>
                          <span className="w-full truncate text-2xs text-muted-foreground">
                            {messages(MASCOT_LABELS[mascot.id])}
                          </span>
                        </button>
                      );
                    })
                  : getBotAvatarThemeCharacters(activeTheme).map((character) => {
                      const selected = !cleared && themedCharacterId === character.id;
                      const previewColor =
                        activeTheme === "minimal-geo" ? color : character.defaultColor;
                      const palette = getBotAvatarPalette(previewColor);
                      const label = THEMED_CHARACTER_LABELS[character.id]
                        ? messages(THEMED_CHARACTER_LABELS[character.id])
                        : character.id;
                      return (
                        <button
                          key={character.id}
                          type="button"
                          aria-label={label}
                          aria-pressed={selected}
                          onClick={() => {
                            setThemedCharacterId(character.id);
                            if (activeTheme !== "minimal-geo") {
                              setColor(character.defaultColor);
                            }
                            setCleared(false);
                          }}
                          className={cn(
                            "flex flex-col items-center gap-1 rounded-lg border p-1.5 text-center transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                            selected
                              ? "border-primary bg-accent/70"
                              : "border-transparent hover:border-border/70 hover:bg-accent/40",
                          )}
                        >
                          <span
                            style={{
                              backgroundColor: isDark ? palette.tileBgDark : palette.tileBgLight,
                              borderColor: isDark
                                ? palette.tileBorderDark
                                : palette.tileBorderLight,
                            }}
                            className="inline-flex size-10 items-center justify-center overflow-hidden rounded-lg border"
                          >
                            <BotThemedAvatarSvg
                              themeId={activeTheme}
                              characterId={character.id}
                              color={previewColor}
                            />
                          </span>
                          <span className="w-full truncate text-2xs text-muted-foreground">
                            {label}
                          </span>
                        </button>
                      );
                    })}
              </div>
            </ScrollArea>

            <div className="space-y-1.5">
              <div className="text-xs font-medium text-muted-foreground">
                <T>Color</T>
              </div>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label={gt`Avatar color`}>
                {BOT_AVATAR_COLOR_IDS.map((colorId) => {
                  const palette = BOT_AVATAR_COLORS[colorId];
                  const selected = color === colorId;
                  return (
                    <button
                      key={colorId}
                      type="button"
                      aria-label={messages(COLOR_LABELS[colorId])}
                      aria-pressed={selected}
                      onClick={() => {
                        setColor(colorId);
                        setCleared(false);
                      }}
                      className={cn(
                        "flex size-6 items-center justify-center rounded-full border border-transparent outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                        selected && "border-foreground/70",
                      )}
                    >
                      <span
                        style={{ backgroundColor: palette.bodyPrimary }}
                        className="size-4 rounded-full"
                      />
                    </button>
                  );
                })}
              </div>
            </div>

            {activeTheme === "mascots" ? (
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-muted-foreground">
                  <T>Accessory</T>
                </div>
                <div
                  className="flex flex-wrap gap-1.5"
                  role="group"
                  aria-label={gt`Character accessory`}
                >
                  {BOT_MASCOT_ACCESSORIES.map((item) => {
                    const selected = accessory === item.id;
                    return (
                      <Button
                        key={item.id}
                        type="button"
                        size="xs"
                        variant={selected ? "secondary" : "outline"}
                        aria-pressed={selected}
                        onClick={() => {
                          setAccessory(item.id);
                          setCleared(false);
                        }}
                      >
                        {messages(ACCESSORY_LABELS[item.id])}
                      </Button>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>
        ) : mode === "image" ? (
          <div className="space-y-3.5">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              className="sr-only"
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                void handleImageFile(file);
              }}
            />
            <div
              role="button"
              tabIndex={0}
              onClick={() => fileInputRef.current?.click()}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              onDragOver={(event) => {
                event.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDragOver(false);
                const file = event.dataTransfer.files?.[0];
                void handleImageFile(file);
              }}
              className={cn(
                "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-4 py-6 text-center transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                dragOver
                  ? "border-primary bg-accent/50"
                  : "border-border/70 bg-muted/20 hover:bg-muted/40",
              )}
            >
              <ImagePlusIcon className="size-6 text-muted-foreground" />
              <div className="space-y-0.5">
                <p className="text-sm font-medium text-foreground">
                  {processingImage ? (
                    <T>Processing image…</T>
                  ) : (
                    <T>Click to choose an image, drag & drop, or paste</T>
                  )}
                </p>
                <p className="text-xs text-muted-foreground">
                  <T>PNG, JPEG, WebP, or GIF up to 8 MB. Automatically center-cropped to square.</T>
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="bot-avatar-image-url"
                className="text-xs font-medium text-muted-foreground"
              >
                <T>Or paste an image URL</T>
              </label>
              <Input
                id="bot-avatar-image-url"
                type="url"
                value={imageUrlInput}
                placeholder="https://example.com/avatar.png"
                onChange={(event) => {
                  const next = event.currentTarget.value;
                  setImageUrlInput(next);
                  const trimmed = next.trim();
                  if (trimmed.length === 0) {
                    setImageUrl("");
                    setImageError(null);
                  } else if (/^https?:\/\//i.test(trimmed)) {
                    setImageUrl(trimmed);
                    setImageError(null);
                    setCleared(false);
                  } else {
                    setImageError(gt`Enter a valid http:// or https:// image URL.`);
                  }
                }}
              />
            </div>

            {imageError ? (
              <p className="text-xs text-destructive" role="alert">
                {imageError}
              </p>
            ) : null}
          </div>
        ) : mode === "lucide" ? (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <div className="text-xs font-medium text-muted-foreground">
                <T>Color</T>
              </div>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label={gt`Icon color`}>
                {BOT_AVATAR_COLOR_IDS.map((colorId) => {
                  const palette = BOT_AVATAR_COLORS[colorId];
                  const selected = color === colorId;
                  return (
                    <button
                      key={colorId}
                      type="button"
                      aria-label={messages(COLOR_LABELS[colorId])}
                      aria-pressed={selected}
                      onClick={() => {
                        setColor(colorId);
                        setCleared(false);
                      }}
                      className={cn(
                        "flex size-6 items-center justify-center rounded-full border border-transparent outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                        selected && "border-foreground/70",
                      )}
                    >
                      <span
                        style={{ backgroundColor: palette.bodyPrimary }}
                        className="size-4 rounded-full"
                      />
                    </button>
                  );
                })}
              </div>
            </div>

            <Input
              type="search"
              value={iconQuery}
              aria-label={gt`Search Lucide icons`}
              placeholder={gt`Search icons…`}
              onChange={(event) => setIconQuery(event.currentTarget.value)}
            />

            <ScrollArea scrollFade className="max-h-52">
              <div className="grid grid-cols-8 gap-1 p-0.5 sm:grid-cols-10">
                {filteredIcons.map((name) => {
                  const selected = !cleared && iconName === name;
                  return (
                    <button
                      key={name}
                      type="button"
                      aria-label={iconLabel(name)}
                      aria-pressed={selected}
                      onClick={() => {
                        setIconName(name);
                        setCleared(false);
                      }}
                      className={cn(
                        "flex aspect-square items-center justify-center rounded-md border border-transparent outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                        selected && "border-border bg-accent",
                      )}
                    >
                      <PickerLucideIcon name={name} color={activeIconColor} />
                    </button>
                  );
                })}
              </div>
            </ScrollArea>
            {filteredIcons.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                <T>No icons found.</T>
              </p>
            ) : null}
          </div>
        ) : (
          <div className="space-y-3">
            <ScrollArea scrollFade className="max-h-44">
              <div className="grid grid-cols-8 gap-1 p-0.5 sm:grid-cols-10">
                {CURATED_BOT_EMOJIS.map((option) => {
                  const selected = !cleared && emoji === option.emoji;
                  return (
                    <button
                      key={option.emoji}
                      type="button"
                      aria-label={messages(option.label)}
                      aria-pressed={selected}
                      onClick={() => {
                        setEmoji(option.emoji);
                        setCleared(false);
                      }}
                      className={cn(
                        "flex aspect-square items-center justify-center rounded-md border border-transparent text-xl outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                        selected && "border-border bg-accent",
                      )}
                    >
                      {option.emoji}
                    </button>
                  );
                })}
              </div>
            </ScrollArea>

            <div className="space-y-1.5">
              <label
                htmlFor="bot-avatar-custom-emoji"
                className="text-xs font-medium text-muted-foreground"
              >
                <T>Or paste any emoji</T>
              </label>
              <Input
                id="bot-avatar-custom-emoji"
                value={customEmoji}
                aria-label={gt`Custom emoji`}
                placeholder={gt`Paste an emoji`}
                onChange={(event) => {
                  const next = event.currentTarget.value;
                  setCustomEmoji(next);
                  const extracted = firstEmoji(next);
                  if (extracted) {
                    setEmoji(extracted);
                    setCleared(false);
                  }
                }}
              />
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-medium text-muted-foreground">
                <T>Tile tint (optional)</T>
              </div>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label={gt`Tile tint`}>
                <button
                  type="button"
                  aria-label={gt`No tint`}
                  aria-pressed={emojiColor === undefined}
                  onClick={() => {
                    setEmojiColor(undefined);
                    setCleared(false);
                  }}
                  className={cn(
                    "flex size-6 items-center justify-center rounded-full border border-border/70 bg-muted/60 text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    emojiColor === undefined && "border-foreground/70",
                  )}
                >
                  <XIcon className="size-3" />
                </button>
                {BOT_AVATAR_COLOR_IDS.map((colorId) => {
                  const palette = BOT_AVATAR_COLORS[colorId];
                  const selected = emojiColor === colorId;
                  return (
                    <button
                      key={colorId}
                      type="button"
                      aria-label={messages(COLOR_LABELS[colorId])}
                      aria-pressed={selected}
                      onClick={() => {
                        setEmojiColor(colorId);
                        setCleared(false);
                      }}
                      className={cn(
                        "flex size-6 items-center justify-center rounded-full border border-transparent outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                        selected && "border-foreground/70",
                      )}
                    >
                      <span
                        style={{ backgroundColor: palette.bodyPrimary }}
                        className="size-4 rounded-full"
                      />
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </DialogPanel>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          <T>Cancel</T>
        </Button>
        <Button type="button" disabled={!canSave || processingImage} onClick={handleSave}>
          <T>Save avatar</T>
        </Button>
      </DialogFooter>
    </>
  );
}

export function BotAvatarPickerButton({
  value,
  onChange,
  bot,
  seed,
  seedName,
  group,
  groupMembers,
  allowCompositeReset = false,
  size = "lg",
  showLabel = false,
  disabled = false,
  ariaLabel,
  dialogTitle,
}: {
  readonly value: string;
  readonly onChange: (nextAvatar: string) => void;
  readonly bot?: (Pick<Bot, "id" | "name"> & BotOptionalIdentityFields) | null | undefined;
  readonly seed?: BotAvatarSeed | undefined;
  readonly seedName?: string | undefined;
  readonly group?: Pick<BotGroup, "id" | "name" | "avatar"> | null | undefined;
  readonly groupMembers?: ReadonlyArray<BotGroupAvatarMember> | undefined;
  readonly allowCompositeReset?: boolean | undefined;
  readonly size?: BotAvatarSize | undefined;
  readonly showLabel?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  readonly ariaLabel?: string | undefined;
  readonly dialogTitle?: string | undefined;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);

  const resolvedSeed: BotAvatarSeed = {
    id: seed?.id ?? bot?.id ?? group?.id,
    slug: seed?.slug ?? bot?.slug,
    name: seed?.name ?? bot?.name ?? group?.name ?? (seedName?.trim() || "new-bot"),
  };

  return (
    <div className="inline-flex items-center gap-2.5">
      <button
        type="button"
        disabled={disabled}
        aria-label={ariaLabel ?? gt`Change avatar`}
        onClick={() => setOpen(true)}
        className="group relative inline-flex shrink-0 cursor-pointer rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
      >
        {allowCompositeReset ? (
          <BotGroupAvatar
            group={group}
            avatar={value || undefined}
            members={groupMembers}
            size={size}
          />
        ) : (
          <BotAvatar bot={bot} seed={resolvedSeed} avatar={value || undefined} size={size} />
        )}
        {!disabled ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -right-1 -bottom-1 inline-flex size-5 items-center justify-center rounded-full border border-border bg-background text-muted-foreground shadow-xs transition-colors group-hover:text-foreground"
          >
            <CameraIcon className="size-3" />
          </span>
        ) : null}
      </button>
      {showLabel ? (
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={disabled}
          onClick={() => setOpen(true)}
        >
          <T>Change avatar</T>
        </Button>
      ) : null}
      <BotAvatarPickerDialog
        open={open}
        onOpenChange={setOpen}
        value={value}
        seed={resolvedSeed}
        seedName={seedName}
        group={group}
        groupMembers={groupMembers}
        allowCompositeReset={allowCompositeReset}
        title={dialogTitle}
        onSelect={onChange}
      />
    </div>
  );
}
