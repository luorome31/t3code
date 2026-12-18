import {
  BOT_AVATAR_MAX_CHARS,
  type Bot,
  type BotFollowUpPolicy,
  type BotSettings,
  type RuntimeMode,
} from "@t3tools/contracts";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";

export { BOT_AVATAR_MAX_CHARS };

export const MOBILE_DEFAULT_BOT_FOLLOW_UP_POLICY: BotFollowUpPolicy = "steer";

export const BOT_SLUG_MAX_CHARS = 64;

const BOT_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

export const BOT_AVATAR_PRESETS = ["🤖", "🛠️", "🔍", "🚀", "📋", "🛡️", "✨", "⚡"] as const;

type BotWithOptionalMetadata = Pick<Bot, "settings"> & {
  readonly avatar?: string | null | undefined;
  readonly slug?: string | null | undefined;
};

/**
 * Resolves a bot's busy follow-up policy on mobile.
 *
 * Phase 4B defaults unset bots to `"steer"` (matching Orca and bots-design-v4 §2.6).
 * Explicit `"queue"` or `"steer"` values from the server are always preserved.
 */
export function resolveMobileBotFollowUpPolicy(
  bot: Pick<Bot, "followUpPolicy"> | null | undefined,
): BotFollowUpPolicy {
  return bot?.followUpPolicy ?? MOBILE_DEFAULT_BOT_FOLLOW_UP_POLICY;
}

function readOptionalStringSetting(settings: BotSettings | undefined, key: string): string | null {
  const value = settings?.[key];
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Reads optional avatar from top-level `Bot.avatar` (future contract) or `bot.settings.avatar`. */
export function readBotAvatar(bot: BotWithOptionalMetadata | null | undefined): string | null {
  if (!bot) return null;
  if (typeof bot.avatar === "string" && bot.avatar.trim().length > 0) {
    return bot.avatar.trim();
  }
  return readOptionalStringSetting(bot.settings, "avatar");
}

/** Reads optional slug from top-level `Bot.slug` (future contract) or `bot.settings.slug`. */
export function readBotSlug(bot: BotWithOptionalMetadata | null | undefined): string | null {
  if (!bot) return null;
  if (typeof bot.slug === "string" && bot.slug.trim().length > 0) {
    return bot.slug.trim().toLowerCase();
  }
  const fromSettings = readOptionalStringSetting(bot.settings, "slug");
  return fromSettings ? fromSettings.toLowerCase() : null;
}

/** Normalizes user input into a lowercase slug candidate without stripping invalid characters silently. */
export function normalizeBotSlugInput(value: string): string {
  return value.trim().toLowerCase().replace(/^@+/, "");
}

/** Suggests a valid URL/mention-safe slug from a bot name. */
export function suggestBotSlug(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, BOT_SLUG_MAX_CHARS)
    .replace(/-+$/g, "");
}

export type BotSlugValidationIssue = "too_long" | "invalid_format";

/** Validates an optional slug; empty input is valid because slug is optional. */
export function validateBotSlug(value: string): BotSlugValidationIssue | null {
  const normalized = normalizeBotSlugInput(value);
  if (normalized.length === 0) return null;
  if (normalized.length > BOT_SLUG_MAX_CHARS) return "too_long";
  if (!BOT_SLUG_PATTERN.test(normalized)) return "invalid_format";
  return null;
}

export function botSlugValidationMessage(
  issue: BotSlugValidationIssue,
  resolve: MessageResolver = m,
): string {
  return issue === "too_long"
    ? resolve(
        msg("Slug must be {max} characters or fewer.", {
          max: BOT_SLUG_MAX_CHARS,
        }),
      )
    : resolve(
        msg(
          "Use lowercase letters, numbers, and hyphens, starting and ending with a letter or number.",
        ),
      );
}

/** Merges optional avatar and slug into `BotSettings` while preserving unrelated settings keys. */
export function mergeBotIdentityIntoSettings(
  existingSettings: BotSettings | undefined,
  identity: {
    readonly avatar: string;
    readonly slug: string;
  },
): BotSettings | undefined {
  const next: Record<string, BotSettings[string]> = { ...existingSettings };
  const avatar = identity.avatar.trim();
  const slug = normalizeBotSlugInput(identity.slug);
  if (avatar.length > 0) next.avatar = avatar.slice(0, BOT_AVATAR_MAX_CHARS);
  else delete next.avatar;
  if (slug.length > 0) next.slug = slug;
  else delete next.slug;
  return Object.keys(next).length > 0 ? next : undefined;
}

const BOT_AVATAR_DATA_IMAGE_URL_PATTERN =
  /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=\s]+$/i;

export function isBotAvatarImageUrl(avatar: string | null): boolean {
  if (!avatar) return false;
  const trimmed = avatar.trim();
  if (trimmed.length === 0) return false;
  return (
    /^https?:\/\//i.test(trimmed) ||
    (trimmed.startsWith("/") && !trimmed.startsWith("//")) ||
    BOT_AVATAR_DATA_IMAGE_URL_PATTERN.test(trimmed)
  );
}

export function botWorkspaceStrategyLabel(
  strategy: Bot["workspaceStrategy"],
  resolve: MessageResolver = m,
): string {
  switch (strategy.type) {
    case "root":
      return resolve(msg("Project checkout"));
    case "worktree":
      return strategy.baseRef
        ? resolve(msg("New worktree ({branch})", { branch: strategy.baseRef }))
        : resolve(msg("New worktree"));
    case "existing_worktree":
      return resolve(msg("Specific checkout"));
  }
}

export function botRuntimeModeLabel(
  runtimeMode: RuntimeMode,
  resolve: MessageResolver = m,
): string {
  switch (runtimeMode) {
    case "approval-required":
      return resolve(msg("Approval required"));
    case "auto-accept-edits":
      return resolve(msg("Auto-accept edits"));
    case "auto":
      return resolve(msg("Auto"));
    case "full-access":
      return resolve(msg("Full access"));
  }
}

export function botRuntimeModeDescription(
  runtimeMode: RuntimeMode,
  resolve: MessageResolver = m,
): string {
  switch (runtimeMode) {
    case "approval-required":
      return resolve(msg("Asks before running commands or editing outside approved paths."));
    case "auto-accept-edits":
      return resolve(msg("Applies file edits automatically and asks before running commands."));
    case "auto":
      return resolve(
        msg("Runs routine workspace actions automatically and asks for riskier steps."),
      );
    case "full-access":
      return resolve(msg("Runs commands without approval prompts. Not a sandbox."));
  }
}

export function botWorkspaceBoundaryHint(resolve: MessageResolver = m): string {
  return resolve(
    msg(
      "Worktrees and runtime modes are not sandboxes. Commands run with this environment's local permissions.",
    ),
  );
}
