import { Image, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { isBotAvatarImageUrl } from "./botPresentation";

export function BotAvatarBadge(props: {
  readonly avatar: string | null;
  readonly size?: "sm" | "md" | "lg";
  readonly className?: string;
}) {
  const size = props.size ?? "md";
  const boxClassName =
    size === "sm"
      ? "h-6 w-6 rounded-full"
      : size === "lg"
        ? "h-11 w-11 rounded-2xl"
        : "h-8 w-8 rounded-full";
  const iconSize = size === "sm" ? 13 : size === "lg" ? 22 : 16;
  const textClassName = size === "sm" ? "text-xs" : size === "lg" ? "text-xl" : "text-sm";
  const avatar = props.avatar?.trim() || null;

  if (avatar && isBotAvatarImageUrl(avatar)) {
    return (
      <View
        className={cn(
          "shrink-0 items-center justify-center overflow-hidden bg-subtle",
          boxClassName,
          props.className,
        )}
      >
        <Image source={{ uri: avatar }} className="h-full w-full" resizeMode="cover" />
      </View>
    );
  }

  return (
    <View
      className={cn(
        "shrink-0 items-center justify-center bg-subtle",
        boxClassName,
        props.className,
      )}
    >
      {avatar ? (
        <Text className={cn("font-t3-semibold text-foreground", textClassName)} numberOfLines={1}>
          {Array.from(avatar).slice(0, 2).join("")}
        </Text>
      ) : (
        <SymbolView
          name="robot"
          size={iconSize}
          tintColorClassName="accent-foreground-muted"
          type="monochrome"
        />
      )}
    </View>
  );
}
