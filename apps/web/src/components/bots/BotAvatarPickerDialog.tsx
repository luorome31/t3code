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
import { msg, T, useGT, useMessages } from "gt-react";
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

const CURATED_BOT_EMOJIS: ReadonlyArray<{ readonly emoji: string; readonly label: string }> = [
  { emoji: "🤖", label: msg("Robot", { $context: "bot avatar emoji" }) },
  { emoji: "🦉", label: msg("Owl", { $context: "bot avatar emoji" }) },
  { emoji: "🦊", label: msg("Fox", { $context: "bot avatar emoji" }) },
  { emoji: "🐙", label: msg("Octopus", { $context: "bot avatar emoji" }) },
  { emoji: "🐝", label: msg("Bee", { $context: "bot avatar emoji" }) },
  { emoji: "🦝", label: msg("Raccoon", { $context: "bot avatar emoji" }) },
  { emoji: "🐧", label: msg("Penguin", { $context: "bot avatar emoji" }) },
  { emoji: "🐻", label: msg("Bear", { $context: "bot avatar emoji" }) },
  { emoji: "🐱", label: msg("Cat", { $context: "bot avatar emoji" }) },
  { emoji: "🐶", label: msg("Dog", { $context: "bot avatar emoji" }) },
  { emoji: "🐸", label: msg("Frog", { $context: "bot avatar emoji" }) },
  { emoji: "🐉", label: msg("Dragon", { $context: "bot avatar emoji" }) },
  { emoji: "🦕", label: msg("Dinosaur", { $context: "bot avatar emoji" }) },
  { emoji: "🐳", label: msg("Whale", { $context: "bot avatar emoji" }) },
  { emoji: "👻", label: msg("Ghost", { $context: "bot avatar emoji" }) },
  { emoji: "🧠", label: msg("Brain", { $context: "bot avatar emoji" }) },
  { emoji: "🛠️", label: msg("Tools", { $context: "bot avatar emoji" }) },
  { emoji: "🚀", label: msg("Rocket", { $context: "bot avatar emoji" }) },
  { emoji: "🛡️", label: msg("Shield", { $context: "bot avatar emoji" }) },
  { emoji: "🔍", label: msg("Search", { $context: "bot avatar emoji" }) },
  { emoji: "⚡", label: msg("Lightning", { $context: "bot avatar emoji" }) },
  { emoji: "🧪", label: msg("Lab", { $context: "bot avatar emoji" }) },
  { emoji: "📦", label: msg("Package", { $context: "bot avatar emoji" }) },
  { emoji: "🌱", label: msg("Sprout", { $context: "bot avatar emoji" }) },
  { emoji: "🎯", label: msg("Target", { $context: "bot avatar emoji" }) },
  { emoji: "⚙️", label: msg("Gear", { $context: "bot avatar emoji" }) },
  { emoji: "📚", label: msg("Books", { $context: "bot avatar emoji" }) },
  { emoji: "🔥", label: msg("Fire", { $context: "bot avatar emoji" }) },
  { emoji: "🧭", label: msg("Compass", { $context: "bot avatar emoji" }) },
  { emoji: "🛰️", label: msg("Satellite", { $context: "bot avatar emoji" }) },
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
        error instanceof Error ? error.message : gt("Could not process the selected image."),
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
        <DialogTitle>{title ?? gt("Choose avatar")}</DialogTitle>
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
                  : gt("Avatar preview")}
              </p>
              <p className="text-xs text-muted-foreground">
                {cleared
                  ? allowCompositeReset
                    ? gt("Using member composite")
                    : gt("Using default character")
                  : mode === "mascot"
                    ? activeTheme === "mascots"
                      ? messages(MASCOT_LABELS[mascotId])
                      : THEMED_CHARACTER_LABELS[themedCharacterId]
                        ? messages(THEMED_CHARACTER_LABELS[themedCharacterId])
                        : themedCharacterId
                    : mode === "image"
                      ? gt("Custom picture")
                      : mode === "lucide"
                        ? iconLabel(iconName)
                        : gt("Emoji avatar")}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              type="button"
              size="xs"
              variant="outline"
              aria-label={gt("Randomize avatar")}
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
          aria-label={gt("Avatar mode")}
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
              aria-label={gt("Avatar theme profile")}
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
              <div className="flex flex-wrap gap-1.5" role="group" aria-label={gt("Avatar color")}>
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
                  aria-label={gt("Character accessory")}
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
                    setImageError(gt("Enter a valid http:// or https:// image URL."));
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
              <div className="flex flex-wrap gap-1.5" role="group" aria-label={gt("Icon color")}>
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
              aria-label={gt("Search Lucide icons")}
              placeholder={gt("Search icons…")}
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
                aria-label={gt("Custom emoji")}
                placeholder={gt("Paste an emoji")}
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
              <div className="flex flex-wrap gap-1.5" role="group" aria-label={gt("Tile tint")}>
                <button
                  type="button"
                  aria-label={gt("No tint")}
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
        aria-label={ariaLabel ?? gt("Change avatar")}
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
