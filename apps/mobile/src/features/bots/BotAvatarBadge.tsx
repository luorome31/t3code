import {
  BOT_AVATAR_COLORS,
  BOT_AVATAR_VIEWBOX,
  deriveDefaultBotAvatarSpec,
  deriveDefaultBotMascotSpec,
  getBotAvatarPalette,
  getBotMascotShapes,
  getBotThemedAvatarShapes,
  parseBotAvatar,
  resolveBotAvatarSpec,
  type BotAvatarColor,
  type BotAvatarSvgShape,
  type BotMascotAccessory,
  type BotMascotId,
  type BotThemedAvatarThemeId,
} from "@t3tools/client-runtime/bot-avatars";
import type { BotAvatarTheme } from "@t3tools/contracts/settings";
import { useState } from "react";
import { Image, useColorScheme, View } from "react-native";
import { Circle, Ellipse, Path, Rect, Svg } from "react-native-svg";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { useBotAvatarTheme } from "./botAvatarThemeContext";

export type BotAvatarBadgeSize = "xs" | "sm" | "md" | "lg";

export type BotAvatarBadgeStatus = "running" | "needs_you" | "failed" | null;

export interface BotAvatarBadgeBotLike {
  readonly id?: string | undefined;
  readonly name?: string | undefined;
  readonly slug?: string | null | undefined;
  readonly avatar?: string | null | undefined;
}

export interface BotGroupAvatarMember {
  readonly id?: string | undefined;
  readonly botId?: string | undefined;
  readonly name: string;
  readonly slug?: string | null | undefined;
  readonly avatar?: string | null | undefined;
}

const SIZE_STYLES: Readonly<
  Record<
    BotAvatarBadgeSize,
    {
      readonly box: string;
      readonly iconSize: number;
      readonly emojiText: string;
      readonly monogramText: string;
      readonly overflowText: string;
      readonly statusDot: string;
      readonly miniRadius: string;
    }
  >
> = {
  xs: {
    box: "h-5 w-5 rounded-md",
    iconSize: 11,
    emojiText: "text-[11px]",
    monogramText: "text-[9px]",
    overflowText: "text-[7px]",
    statusDot: "h-2 w-2 -right-0.5 -bottom-0.5",
    miniRadius: "rounded-[3px]",
  },
  sm: {
    box: "h-6 w-6 rounded-lg",
    iconSize: 13,
    emojiText: "text-xs",
    monogramText: "text-[10px]",
    overflowText: "text-[8px]",
    statusDot: "h-2 w-2 -right-0.5 -bottom-0.5",
    miniRadius: "rounded-[4px]",
  },
  md: {
    box: "h-8 w-8 rounded-xl",
    iconSize: 16,
    emojiText: "text-sm",
    monogramText: "text-xs",
    overflowText: "text-[9px]",
    statusDot: "h-2.5 w-2.5 -right-0.5 -bottom-0.5",
    miniRadius: "rounded-[5px]",
  },
  lg: {
    box: "h-11 w-11 rounded-2xl",
    iconSize: 22,
    emojiText: "text-xl",
    monogramText: "text-sm",
    overflowText: "text-[10px]",
    statusDot: "h-3 w-3 -right-0.5 -bottom-0.5",
    miniRadius: "rounded-md",
  },
};

const STATUS_DOT_CLASSES: Readonly<Record<Exclude<BotAvatarBadgeStatus, null>, string>> = {
  running: "bg-info",
  needs_you: "bg-warning",
  failed: "bg-danger",
};

function renderSvgShape(shape: BotAvatarSvgShape, index: number) {
  switch (shape.tag) {
    case "circle":
      return (
        <Circle
          key={index}
          cx={shape.cx}
          cy={shape.cy}
          r={shape.r}
          fill={shape.fill ?? "none"}
          stroke={shape.stroke}
          strokeWidth={shape.strokeWidth}
          opacity={shape.opacity}
        />
      );
    case "ellipse":
      return (
        <Ellipse
          key={index}
          cx={shape.cx}
          cy={shape.cy}
          rx={shape.rx}
          ry={shape.ry}
          fill={shape.fill ?? "none"}
          stroke={shape.stroke}
          strokeWidth={shape.strokeWidth}
          opacity={shape.opacity}
        />
      );
    case "rect":
      return (
        <Rect
          key={index}
          x={shape.x}
          y={shape.y}
          width={shape.width}
          height={shape.height}
          rx={shape.rx}
          ry={shape.ry}
          fill={shape.fill ?? "none"}
          stroke={shape.stroke}
          strokeWidth={shape.strokeWidth}
          opacity={shape.opacity}
        />
      );
    case "path":
      return (
        <Path
          key={index}
          d={shape.d}
          fill={shape.fill ?? "none"}
          stroke={shape.stroke}
          strokeWidth={shape.strokeWidth}
          strokeLinecap={shape.strokeLinecap}
          strokeLinejoin={shape.strokeLinejoin}
          opacity={shape.opacity}
        />
      );
  }
}

export function BotMascotSvg(props: {
  readonly mascotId: BotMascotId;
  readonly color: BotAvatarColor;
  readonly accessory?: BotMascotAccessory | undefined;
}) {
  const shapes = getBotMascotShapes(props.mascotId, props.color, props.accessory ?? "none");
  return (
    <Svg width="100%" height="100%" viewBox={BOT_AVATAR_VIEWBOX}>
      {shapes.map(renderSvgShape)}
    </Svg>
  );
}

export function BotThemedAvatarSvg(props: {
  readonly themeId: BotThemedAvatarThemeId;
  readonly characterId: string;
  readonly color: BotAvatarColor;
}) {
  const { shapes } = getBotThemedAvatarShapes(props.themeId, props.characterId, props.color);
  return (
    <Svg width="100%" height="100%" viewBox={BOT_AVATAR_VIEWBOX}>
      {shapes.map(renderSvgShape)}
    </Svg>
  );
}

function tileColors(color: BotAvatarColor, isDark: boolean) {
  const palette = BOT_AVATAR_COLORS[color];
  return {
    backgroundColor: isDark ? palette.tileBgDark : palette.tileBgLight,
    borderColor: isDark ? palette.tileBorderDark : palette.tileBorderLight,
    borderWidth: 1,
  };
}

export function BotAvatarBadge(props: {
  readonly avatar?: string | null | undefined;
  readonly bot?: BotAvatarBadgeBotLike | null | undefined;
  readonly seed?: string | undefined;
  readonly theme?: BotAvatarTheme | undefined;
  readonly size?: BotAvatarBadgeSize | undefined;
  readonly status?: BotAvatarBadgeStatus | undefined;
  readonly className?: string | undefined;
}) {
  const colorScheme = useColorScheme();
  const contextTheme = useBotAvatarTheme();
  const effectiveTheme = props.theme ?? contextTheme;
  const isDark = colorScheme === "dark";
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  const size = props.size ?? "md";
  const styles = SIZE_STYLES[size];
  const rawAvatar = (props.avatar ?? props.bot?.avatar ?? "").trim();
  const effectiveSeed = {
    id: props.bot?.id ?? (props.seed?.trim() || undefined),
    slug: props.bot?.slug ?? undefined,
    name: props.bot?.name ?? (props.seed?.trim() || "new-bot"),
  };
  const spec = resolveBotAvatarSpec(
    {
      ...effectiveSeed,
      avatar: rawAvatar.length > 0 ? rawAvatar : undefined,
    },
    { theme: effectiveTheme },
  );
  const fallbackSpec = deriveDefaultBotAvatarSpec(effectiveSeed, effectiveTheme);

  let tileStyle:
    | {
        readonly backgroundColor: string;
        readonly borderColor: string;
        readonly borderWidth: number;
      }
    | undefined;
  let content: React.ReactNode;

  if (spec.kind === "image" && failedUrl !== spec.url) {
    content = (
      <Image
        source={{ uri: spec.url }}
        className="h-full w-full"
        resizeMode="cover"
        onError={() => setFailedUrl(spec.url)}
      />
    );
  } else if (spec.kind === "emoji") {
    if (spec.color !== undefined) {
      tileStyle = tileColors(spec.color, isDark);
    }
    content = (
      <Text className={cn("font-t3-semibold text-foreground", styles.emojiText)} numberOfLines={1}>
        {Array.from(spec.emoji).slice(0, 2).join("")}
      </Text>
    );
  } else if (spec.kind === "monogram") {
    const palette = getBotAvatarPalette(spec.color);
    tileStyle = tileColors(spec.color, isDark);
    content = (
      <Text
        className={cn("font-t3-bold", styles.monogramText)}
        style={{ color: isDark ? palette.bodyPrimary : palette.bodySecondary }}
        numberOfLines={1}
      >
        {Array.from(spec.text).slice(0, 2).join("")}
      </Text>
    );
  } else if (spec.kind === "themed") {
    tileStyle = tileColors(spec.color, isDark);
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
          : deriveDefaultBotMascotSpec(effectiveSeed);
    tileStyle = tileColors(mascotSpec.color, isDark);
    content = (
      <BotMascotSvg
        mascotId={mascotSpec.mascotId}
        color={mascotSpec.color}
        accessory={mascotSpec.accessory}
      />
    );
  }

  return (
    <View className={cn("relative shrink-0", styles.box, props.className)}>
      <View
        style={tileStyle}
        className={cn(
          "h-full w-full items-center justify-center overflow-hidden border border-border-subtle bg-subtle",
          styles.box,
        )}
      >
        {content}
      </View>
      {props.status ? (
        <View
          className={cn(
            "absolute rounded-full border border-grouped-card",
            styles.statusDot,
            STATUS_DOT_CLASSES[props.status],
          )}
        />
      ) : null}
    </View>
  );
}

function memberKey(member: BotGroupAvatarMember, index: number): string {
  return member.id ?? member.botId ?? `${member.name}:${index}`;
}

function memberToBotLike(member: BotGroupAvatarMember): BotAvatarBadgeBotLike {
  return {
    id: member.id ?? member.botId,
    name: member.name,
    slug: member.slug,
    avatar: member.avatar,
  };
}

export function BotGroupAvatarBadge(props: {
  readonly group?: {
    readonly id?: string | undefined;
    readonly name?: string | undefined;
    readonly avatar?: string | null | undefined;
  } | null;
  readonly avatar?: string | null | undefined;
  readonly members?: ReadonlyArray<BotGroupAvatarMember> | undefined;
  readonly theme?: BotAvatarTheme | undefined;
  readonly size?: BotAvatarBadgeSize | undefined;
  readonly status?: "running" | "needs_you" | null | undefined;
  readonly className?: string | undefined;
}) {
  const colorScheme = useColorScheme();
  const isDark = colorScheme === "dark";
  const size = props.size ?? "md";
  const styles = SIZE_STYLES[size];
  const members = props.members ?? [];
  const effectiveAvatar = (props.avatar ?? props.group?.avatar ?? "").trim();

  if (parseBotAvatar(effectiveAvatar) !== null) {
    return (
      <BotAvatarBadge
        avatar={effectiveAvatar}
        seed={props.group?.id || props.group?.name || "bot-group"}
        theme={props.theme}
        size={size}
        status={props.status}
        className={props.className}
      />
    );
  }

  if (members.length === 1) {
    const solo = members[0]!;
    return (
      <BotAvatarBadge
        bot={memberToBotLike(solo)}
        avatar={solo.avatar ?? null}
        seed={solo.id ?? solo.botId ?? solo.name}
        size={size}
        status={props.status}
        className={props.className}
      />
    );
  }

  const statusBadge = props.status ? (
    <View
      className={cn(
        "absolute rounded-full border border-grouped-card",
        styles.statusDot,
        STATUS_DOT_CLASSES[props.status],
      )}
    />
  ) : null;

  if (members.length === 2) {
    const first = members[0]!;
    const second = members[1]!;
    return (
      <View className={cn("relative shrink-0", styles.box, props.className)}>
        <View
          className={cn(
            "relative h-full w-full overflow-hidden border border-border-subtle bg-subtle/60",
            styles.box,
          )}
        >
          <View className="absolute left-[5%] top-[5%] h-[62%] w-[62%]">
            <BotAvatarBadge
              bot={memberToBotLike(first)}
              avatar={first.avatar ?? null}
              size="xs"
              className={cn("h-full w-full", styles.miniRadius)}
            />
          </View>
          <View className="absolute bottom-[5%] right-[5%] h-[62%] w-[62%]">
            <BotAvatarBadge
              bot={memberToBotLike(second)}
              avatar={second.avatar ?? null}
              size="xs"
              className={cn("h-full w-full", styles.miniRadius)}
            />
          </View>
        </View>
        {statusBadge}
      </View>
    );
  }

  if (members.length >= 3) {
    const visibleCount = members.length > 4 ? 3 : members.length;
    const visibleMembers = members.slice(0, visibleCount);
    const overflowCount = members.length > 4 ? members.length - 3 : 0;
    const topRow = visibleMembers.slice(0, 2);
    const bottomRow = visibleMembers.slice(2);

    return (
      <View className={cn("relative shrink-0", styles.box, props.className)}>
        <View
          className={cn(
            "h-full w-full justify-between overflow-hidden border border-border-subtle bg-subtle/70 p-0.5",
            styles.box,
          )}
        >
          <View className="flex-1 flex-row gap-0.5">
            {topRow.map((member, index) => (
              <View key={memberKey(member, index)} className="flex-1">
                <BotAvatarBadge
                  bot={memberToBotLike(member)}
                  avatar={member.avatar ?? null}
                  size="xs"
                  className={cn("h-full w-full", styles.miniRadius)}
                />
              </View>
            ))}
          </View>
          <View className="mt-0.5 flex-1 flex-row justify-center gap-0.5">
            {bottomRow.map((member, index) => (
              <View
                key={memberKey(member, index + 2)}
                className={members.length === 3 ? "w-1/2" : "flex-1"}
              >
                <BotAvatarBadge
                  bot={memberToBotLike(member)}
                  avatar={member.avatar ?? null}
                  size="xs"
                  className={cn("h-full w-full", styles.miniRadius)}
                />
              </View>
            ))}
            {overflowCount > 0 ? (
              <View
                className={cn("flex-1 items-center justify-center bg-subtle", styles.miniRadius)}
              >
                <Text
                  className={cn("font-t3-semibold text-foreground-muted", styles.overflowText)}
                  numberOfLines={1}
                >
                  {`+${overflowCount}`}
                </Text>
              </View>
            ) : null}
          </View>
        </View>
        {statusBadge}
      </View>
    );
  }

  const fallback = deriveDefaultBotMascotSpec({
    id: props.group?.id,
    name: props.group?.name?.trim() || "bot-group",
  });
  const palette = getBotAvatarPalette(fallback.color);

  return (
    <View className={cn("relative shrink-0", styles.box, props.className)}>
      <View
        style={tileColors(fallback.color, isDark)}
        className={cn("h-full w-full items-center justify-center overflow-hidden", styles.box)}
      >
        <SymbolView
          name="person.2"
          size={styles.iconSize}
          tintColor={isDark ? palette.bodyPrimary : palette.bodySecondary}
          type="monochrome"
        />
      </View>
      {statusBadge}
    </View>
  );
}
