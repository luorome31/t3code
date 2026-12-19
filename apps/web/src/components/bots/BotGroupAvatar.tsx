import {
  deriveDefaultBotMascotSpec,
  getBotAvatarPalette,
  parseBotAvatar,
} from "@t3tools/client-runtime/bot-avatars";
import type { BotGroup } from "@t3tools/contracts";
import { UsersIcon } from "lucide-react";

import { useTheme } from "../../hooks/useTheme";
import { cn } from "../../lib/utils";
import { BotAvatar, type BotAvatarSize } from "./BotAvatar";

export interface BotGroupAvatarMember {
  readonly id?: string | undefined;
  readonly botId?: string | undefined;
  readonly name: string;
  readonly slug?: string | undefined;
  readonly avatar?: string | undefined;
}

const GROUP_SIZE_CLASSES: Record<
  BotAvatarSize,
  {
    readonly box: string;
    readonly emptyIcon: string;
    readonly overflowText: string;
    readonly statusDot: string;
    readonly miniRadius: string;
  }
> = {
  xs: {
    box: "size-5 rounded-md",
    emptyIcon: "size-3",
    overflowText: "text-[7px]",
    statusDot: "size-2 -right-0.5 -bottom-0.5 ring-[1.5px]",
    miniRadius: "rounded-[3px]",
  },
  sm: {
    box: "size-6 rounded-md",
    emptyIcon: "size-3.5",
    overflowText: "text-[8px]",
    statusDot: "size-2 -right-0.5 -bottom-0.5 ring-[1.5px]",
    miniRadius: "rounded-[4px]",
  },
  md: {
    box: "size-8 rounded-lg",
    emptyIcon: "size-4",
    overflowText: "text-[9px]",
    statusDot: "size-2.5 -right-0.5 -bottom-0.5 ring-2",
    miniRadius: "rounded-[5px]",
  },
  lg: {
    box: "size-11 rounded-xl",
    emptyIcon: "size-5",
    overflowText: "text-[10px]",
    statusDot: "size-3 -right-0.5 -bottom-0.5 ring-2",
    miniRadius: "rounded-md",
  },
  xl: {
    box: "size-14 rounded-2xl",
    emptyIcon: "size-6",
    overflowText: "text-xs",
    statusDot: "size-3.5 -right-0.5 -bottom-0.5 ring-2",
    miniRadius: "rounded-lg",
  },
};

const GROUP_STATUS_DOT_CLASSES: Record<"running" | "needs_you", string> = {
  running: "bg-info",
  needs_you: "bg-warning",
};

function memberKey(member: BotGroupAvatarMember, index: number): string {
  return member.id ?? member.botId ?? `${member.name}:${index}`;
}

function memberSeed(member: BotGroupAvatarMember) {
  return {
    id: member.id ?? member.botId,
    slug: member.slug,
    name: member.name,
  };
}

export function BotGroupAvatar({
  group,
  avatar: avatarOverride,
  members = [],
  size = "sm",
  status = null,
  className,
}: {
  readonly group?: Pick<BotGroup, "id" | "name" | "avatar"> | null | undefined;
  readonly avatar?: string | undefined;
  readonly members?: ReadonlyArray<BotGroupAvatarMember> | undefined;
  readonly size?: BotAvatarSize | undefined;
  readonly status?: "running" | "needs_you" | null | undefined;
  readonly className?: string | undefined;
}) {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === "dark";
  const effectiveAvatar = (avatarOverride ?? group?.avatar ?? "").trim();

  if (parseBotAvatar(effectiveAvatar) !== null) {
    return (
      <BotAvatar
        avatar={effectiveAvatar}
        seed={{ id: group?.id, name: group?.name ?? "bot-group" }}
        size={size}
        status={status}
        className={className}
      />
    );
  }

  const styles = GROUP_SIZE_CLASSES[size];

  if (members.length === 1) {
    const solo = members[0]!;
    return (
      <BotAvatar
        avatar={solo.avatar}
        seed={memberSeed(solo)}
        size={size}
        status={status}
        className={cn("ring-1 ring-border/70 ring-offset-1 ring-offset-background", className)}
      />
    );
  }

  const statusBadge =
    status !== null ? (
      <span
        data-bot-avatar-status={status}
        className={cn(
          "pointer-events-none absolute rounded-full ring-background",
          styles.statusDot,
          GROUP_STATUS_DOT_CLASSES[status],
        )}
      />
    ) : null;

  if (members.length === 2) {
    const first = members[0]!;
    const second = members[1]!;
    return (
      <span
        aria-hidden="true"
        className={cn("relative inline-flex shrink-0 select-none", styles.box, className)}
      >
        <span className="relative inline-flex size-full overflow-hidden rounded-[inherit] border border-black/[0.06] bg-muted/40 dark:border-white/[0.08]">
          <BotAvatar
            avatar={first.avatar}
            seed={memberSeed(first)}
            size="xs"
            className={cn("absolute top-[6%] left-[6%] h-[62%] w-[62%]", styles.miniRadius)}
          />
          <BotAvatar
            avatar={second.avatar}
            seed={memberSeed(second)}
            size="xs"
            className={cn(
              "absolute right-[6%] bottom-[6%] h-[62%] w-[62%] ring-1 ring-background",
              styles.miniRadius,
            )}
          />
        </span>
        {statusBadge}
      </span>
    );
  }

  if (members.length >= 3) {
    const visibleCount = members.length > 4 ? 3 : members.length;
    const visibleMembers = members.slice(0, visibleCount);
    const overflowCount = members.length > 4 ? members.length - 3 : 0;

    return (
      <span
        aria-hidden="true"
        className={cn("relative inline-flex shrink-0 select-none", styles.box, className)}
      >
        <span className="grid size-full grid-cols-2 grid-rows-2 gap-0.5 overflow-hidden rounded-[inherit] border border-black/[0.06] bg-muted/50 p-0.5 dark:border-white/[0.08]">
          {visibleMembers.map((member, index) => (
            <BotAvatar
              key={memberKey(member, index)}
              avatar={member.avatar}
              seed={memberSeed(member)}
              size="xs"
              className={cn(
                "size-full",
                styles.miniRadius,
                members.length === 3 && index === 2 && "col-span-2 w-1/2 justify-self-center",
              )}
            />
          ))}
          {overflowCount > 0 ? (
            <span
              className={cn(
                "inline-flex size-full items-center justify-center bg-muted font-semibold text-muted-foreground",
                styles.miniRadius,
                styles.overflowText,
              )}
            >
              +{overflowCount}
            </span>
          ) : null}
        </span>
        {statusBadge}
      </span>
    );
  }

  const fallback = deriveDefaultBotMascotSpec({
    id: group?.id,
    name: group?.name?.trim() || "bot-group",
  });
  const palette = getBotAvatarPalette(fallback.color);

  return (
    <span
      aria-hidden="true"
      className={cn("relative inline-flex shrink-0 select-none", styles.box, className)}
    >
      <span
        style={{
          backgroundColor: isDark ? palette.tileBgDark : palette.tileBgLight,
          borderColor: isDark ? palette.tileBorderDark : palette.tileBorderLight,
        }}
        className="inline-flex size-full items-center justify-center overflow-hidden rounded-[inherit] border"
      >
        <UsersIcon
          className={styles.emptyIcon}
          style={{ color: isDark ? palette.bodyPrimary : palette.bodySecondary }}
        />
      </span>
      {statusBadge}
    </span>
  );
}
