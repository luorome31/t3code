import type { Bot, BotUpsertInput } from "@t3tools/contracts";

/**
 * Forward-compatible optional identity fields (`slug`, `avatar`) aligned with Phase 4A contracts.
 * Read defensively so web compiles cleanly before and after the contract fields land.
 */
export interface BotOptionalIdentityFields {
  readonly slug?: string | undefined;
  readonly avatar?: string | undefined;
}

export type BotWithOptionalIdentity = Bot & BotOptionalIdentityFields;

export type BotUpsertInputWithOptionalIdentity = BotUpsertInput & BotOptionalIdentityFields;

export function readBotSlug(bot: Pick<Bot, "id" | "name"> & BotOptionalIdentityFields): string {
  return typeof bot.slug === "string" ? bot.slug.trim() : "";
}

export function readBotAvatar(bot: Pick<Bot, "id" | "name"> & BotOptionalIdentityFields): string {
  return typeof bot.avatar === "string" ? bot.avatar.trim() : "";
}

/** Normalizes user input or a bot name into a lowercase kebab-case slug. */
export function normalizeBotSlug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^@+/, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

const BOT_AVATAR_DATA_IMAGE_URL_PATTERN =
  /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=\s]+$/i;

export function isBotAvatarImageUrl(avatar: string): boolean {
  const trimmed = avatar.trim();
  if (trimmed.length === 0) return false;
  return (
    /^https?:\/\//i.test(trimmed) ||
    (trimmed.startsWith("/") && !trimmed.startsWith("//")) ||
    BOT_AVATAR_DATA_IMAGE_URL_PATTERN.test(trimmed)
  );
}

export function botHandleLabel(bot: Pick<Bot, "id" | "name"> & BotOptionalIdentityFields): string {
  const slug = readBotSlug(bot);
  return slug.length > 0 ? `@${slug}` : "";
}
