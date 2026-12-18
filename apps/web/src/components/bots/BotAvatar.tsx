import type { Bot } from "@t3tools/contracts";
import { BotIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "../../lib/utils";
import { isBotAvatarImageUrl, readBotAvatar, type BotOptionalIdentityFields } from "./botIdentity";

type BotAvatarSize = "xs" | "sm" | "md" | "lg";

const SIZE_CLASSES: Record<
  BotAvatarSize,
  { readonly box: string; readonly icon: string; readonly text: string }
> = {
  xs: { box: "size-5 rounded-md", icon: "size-3", text: "text-[11px]" },
  sm: { box: "size-6 rounded-md", icon: "size-3.5", text: "text-xs" },
  md: { box: "size-8 rounded-lg", icon: "size-4", text: "text-sm" },
  lg: { box: "size-11 rounded-xl", icon: "size-5", text: "text-lg" },
};

export function BotAvatar({
  bot,
  avatar: avatarOverride,
  size = "sm",
  className,
}: {
  readonly bot?: (Pick<Bot, "id" | "name"> & BotOptionalIdentityFields) | null;
  readonly avatar?: string | undefined;
  readonly size?: BotAvatarSize;
  readonly className?: string;
}) {
  const avatar = (avatarOverride ?? (bot ? readBotAvatar(bot) : "")).trim();
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const styles = SIZE_CLASSES[size];
  const showImage = isBotAvatarImageUrl(avatar) && failedUrl !== avatar;

  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center overflow-hidden border border-border/60 bg-muted/60 text-muted-foreground select-none",
        styles.box,
        className,
      )}
    >
      {showImage ? (
        <img
          src={avatar}
          alt=""
          className="size-full object-cover"
          onError={() => setFailedUrl(avatar)}
        />
      ) : avatar.length > 0 && !isBotAvatarImageUrl(avatar) ? (
        <span className={cn("leading-none font-medium text-foreground", styles.text)}>
          {Array.from(avatar).slice(0, 2).join("")}
        </span>
      ) : (
        <BotIcon className={styles.icon} />
      )}
    </span>
  );
}
