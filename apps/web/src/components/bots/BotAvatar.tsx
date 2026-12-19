import {
  BOT_AVATAR_VIEWBOX,
  deriveDefaultBotAvatarSpec,
  getBotAvatarPalette,
  getBotMascotShapes,
  getBotThemedAvatarShapes,
  resolveBotAvatarSpec,
  type BotAvatarColor,
  type BotAvatarSvgShape,
  type BotMascotAccessory,
  type BotMascotId,
  type BotThemedAvatarThemeId,
} from "@t3tools/client-runtime/bot-avatars";
import type { Bot, BotAvatarTheme } from "@t3tools/contracts";
import { createElement, useState, type CSSProperties } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { useTheme } from "../../hooks/useTheme";
import { lucideIconByName } from "../../lib/lucideIconByName";
import { cn } from "../../lib/utils";
import { readBotAvatar, readBotSlug, type BotOptionalIdentityFields } from "./botIdentity";

export type BotAvatarSize = "xs" | "sm" | "md" | "lg" | "xl";

export type BotAvatarStatus = "running" | "needs_you" | "failed" | null;

export interface BotAvatarSeed {
  readonly id?: string | undefined;
  readonly slug?: string | undefined;
  readonly name?: string | undefined;
}

const SIZE_CLASSES: Record<
  BotAvatarSize,
  {
    readonly box: string;
    readonly icon: string;
    readonly emoji: string;
    readonly monogram: string;
    readonly statusDot: string;
  }
> = {
  xs: {
    box: "size-5 rounded-md",
    icon: "size-3",
    emoji: "text-[11px]",
    monogram: "text-[9px]",
    statusDot: "size-2 -right-0.5 -bottom-0.5 ring-[1.5px]",
  },
  sm: {
    box: "size-6 rounded-md",
    icon: "size-3.5",
    emoji: "text-xs",
    monogram: "text-[10px]",
    statusDot: "size-2 -right-0.5 -bottom-0.5 ring-[1.5px]",
  },
  md: {
    box: "size-8 rounded-lg",
    icon: "size-4",
    emoji: "text-sm",
    monogram: "text-xs",
    statusDot: "size-2.5 -right-0.5 -bottom-0.5 ring-2",
  },
  lg: {
    box: "size-11 rounded-xl",
    icon: "size-5",
    emoji: "text-lg",
    monogram: "text-sm",
    statusDot: "size-3 -right-0.5 -bottom-0.5 ring-2",
  },
  xl: {
    box: "size-14 rounded-2xl",
    icon: "size-6",
    emoji: "text-2xl",
    monogram: "text-lg",
    statusDot: "size-3.5 -right-0.5 -bottom-0.5 ring-2",
  },
};

const STATUS_DOT_CLASSES: Record<Exclude<BotAvatarStatus, null>, string> = {
  running: "bg-info",
  needs_you: "bg-warning",
  failed: "bg-destructive",
};

function botAvatarTileStyle(color: BotAvatarColor, isDark: boolean): CSSProperties {
  const palette = getBotAvatarPalette(color);
  return {
    backgroundColor: isDark ? palette.tileBgDark : palette.tileBgLight,
    borderColor: isDark ? palette.tileBorderDark : palette.tileBorderLight,
  };
}

function renderSvgShape(shape: BotAvatarSvgShape, index: number) {
  switch (shape.tag) {
    case "circle":
      return (
        <circle
          key={index}
          cx={shape.cx}
          cy={shape.cy}
          r={shape.r}
          fill={shape.fill}
          stroke={shape.stroke}
          strokeWidth={shape.strokeWidth}
          opacity={shape.opacity}
        />
      );
    case "ellipse":
      return (
        <ellipse
          key={index}
          cx={shape.cx}
          cy={shape.cy}
          rx={shape.rx}
          ry={shape.ry}
          fill={shape.fill}
          stroke={shape.stroke}
          strokeWidth={shape.strokeWidth}
          opacity={shape.opacity}
        />
      );
    case "rect":
      return (
        <rect
          key={index}
          x={shape.x}
          y={shape.y}
          width={shape.width}
          height={shape.height}
          rx={shape.rx}
          ry={shape.ry}
          fill={shape.fill}
          stroke={shape.stroke}
          strokeWidth={shape.strokeWidth}
          opacity={shape.opacity}
        />
      );
    case "path":
      return (
        <path
          key={index}
          d={shape.d}
          fill={shape.fill}
          stroke={shape.stroke}
          strokeWidth={shape.strokeWidth}
          strokeLinecap={shape.strokeLinecap}
          strokeLinejoin={shape.strokeLinejoin}
          opacity={shape.opacity}
        />
      );
  }
}

export function BotMascotSvg({
  mascotId,
  color,
  accessory = "none",
  className,
}: {
  readonly mascotId: BotMascotId;
  readonly color: BotAvatarColor;
  readonly accessory?: BotMascotAccessory;
  readonly className?: string;
}) {
  const shapes = getBotMascotShapes(mascotId, color, accessory);
  return (
    <svg
      viewBox={BOT_AVATAR_VIEWBOX}
      className={cn("size-full", className)}
      aria-hidden="true"
      focusable="false"
    >
      {shapes.map(renderSvgShape)}
    </svg>
  );
}

export function BotThemedAvatarSvg({
  themeId,
  characterId,
  color,
  className,
}: {
  readonly themeId: BotThemedAvatarThemeId;
  readonly characterId: string;
  readonly color: BotAvatarColor;
  readonly className?: string | undefined;
}) {
  const { shapes, pixelated } = getBotThemedAvatarShapes(themeId, characterId, color);
  return (
    <svg
      viewBox={BOT_AVATAR_VIEWBOX}
      shapeRendering={pixelated ? "crispEdges" : undefined}
      className={cn("size-full", className)}
      aria-hidden="true"
      focusable="false"
    >
      {shapes.map(renderSvgShape)}
    </svg>
  );
}

export function BotAvatar({
  bot,
  seed,
  seedName,
  avatar: avatarOverride,
  theme: themeOverride,
  size = "sm",
  status = null,
  className,
}: {
  readonly bot?: (Pick<Bot, "id" | "name"> & BotOptionalIdentityFields) | null | undefined;
  readonly seed?: BotAvatarSeed | undefined;
  readonly seedName?: string | undefined;
  readonly avatar?: string | undefined;
  readonly theme?: BotAvatarTheme | undefined;
  readonly size?: BotAvatarSize | undefined;
  readonly status?: BotAvatarStatus | undefined;
  readonly className?: string | undefined;
}) {
  const { resolvedTheme } = useTheme();
  const clientAvatarTheme = useClientSettings((settings) => settings.botAvatarTheme);
  const effectiveTheme: BotAvatarTheme = themeOverride ?? clientAvatarTheme;
  const isDark = resolvedTheme === "dark";
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  const rawAvatar = (avatarOverride ?? (bot ? readBotAvatar(bot) : "")).trim();
  const effectiveSeed: BotAvatarSeed = {
    id: seed?.id ?? bot?.id,
    slug: seed?.slug ?? (bot ? readBotSlug(bot) : undefined),
    name: seed?.name ?? bot?.name ?? (seedName?.trim() || "new-bot"),
  };
  const spec = resolveBotAvatarSpec(
    {
      ...effectiveSeed,
      avatar: rawAvatar.length > 0 ? rawAvatar : undefined,
    },
    { theme: effectiveTheme },
  );
  const fallbackSpec = deriveDefaultBotAvatarSpec(effectiveSeed, effectiveTheme);
  const styles = SIZE_CLASSES[size];

  let tileStyle: CSSProperties | undefined;
  let content: React.ReactNode;

  if (spec.kind === "image" && failedUrl !== spec.url) {
    content = (
      <img
        src={spec.url}
        alt=""
        className="size-full object-cover"
        onError={() => setFailedUrl(spec.url)}
      />
    );
  } else if (spec.kind === "lucide") {
    const iconComponent = lucideIconByName(spec.iconName);
    if (iconComponent) {
      const palette = getBotAvatarPalette(spec.color);
      tileStyle = botAvatarTileStyle(spec.color, isDark);
      content = createElement(iconComponent, {
        className: styles.icon,
        style: { color: isDark ? palette.bodyPrimary : palette.bodySecondary },
      });
    } else if (fallbackSpec.kind === "themed") {
      tileStyle = botAvatarTileStyle(fallbackSpec.color, isDark);
      content = (
        <BotThemedAvatarSvg
          themeId={fallbackSpec.themeId}
          characterId={fallbackSpec.characterId}
          color={fallbackSpec.color}
        />
      );
    } else if (fallbackSpec.kind === "mascot") {
      tileStyle = botAvatarTileStyle(fallbackSpec.color, isDark);
      content = (
        <BotMascotSvg
          mascotId={fallbackSpec.mascotId}
          color={fallbackSpec.color}
          accessory={fallbackSpec.accessory}
        />
      );
    }
  } else if (spec.kind === "emoji") {
    if (spec.color !== undefined) {
      tileStyle = botAvatarTileStyle(spec.color, isDark);
    }
    content = (
      <span className={cn("leading-none", styles.emoji)}>
        {Array.from(spec.emoji).slice(0, 2).join("")}
      </span>
    );
  } else if (spec.kind === "monogram") {
    const palette = getBotAvatarPalette(spec.color);
    tileStyle = botAvatarTileStyle(spec.color, isDark);
    content = (
      <span
        className={cn("leading-none font-bold tracking-tight", styles.monogram)}
        style={{ color: isDark ? palette.bodyPrimary : palette.bodySecondary }}
      >
        {Array.from(spec.text).slice(0, 2).join("")}
      </span>
    );
  } else if (spec.kind === "themed") {
    tileStyle = botAvatarTileStyle(spec.color, isDark);
    content = (
      <BotThemedAvatarSvg
        themeId={spec.themeId}
        characterId={spec.characterId}
        color={spec.color}
      />
    );
  } else {
    const mascotSpec =
      spec.kind === "mascot"
        ? spec
        : fallbackSpec.kind === "mascot"
          ? fallbackSpec
          : {
              kind: "mascot" as const,
              mascotId: "orb-bot" as const,
              color: "sky" as const,
              accessory: "none" as const,
            };
    tileStyle = botAvatarTileStyle(mascotSpec.color, isDark);
    content = (
      <BotMascotSvg
        mascotId={mascotSpec.mascotId}
        color={mascotSpec.color}
        accessory={mascotSpec.accessory}
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      className={cn("relative inline-flex shrink-0 select-none", styles.box, className)}
    >
      <span
        style={tileStyle}
        className={cn(
          "inline-flex size-full items-center justify-center overflow-hidden rounded-[inherit] border border-black/[0.06] bg-muted/70 dark:border-white/[0.08]",
        )}
      >
        {content}
      </span>
      {status !== null ? (
        <span
          data-bot-avatar-status={status}
          className={cn(
            "pointer-events-none absolute rounded-full ring-background",
            styles.statusDot,
            STATUS_DOT_CLASSES[status],
          )}
        />
      ) : null}
    </span>
  );
}
