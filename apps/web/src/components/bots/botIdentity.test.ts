import { BotId, EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  botGroupsSearchFromUrl,
  botHomeSearchFromUrl,
  isBotGroupsRoutePathname,
  isBotHomeRoutePathname,
} from "../../botRoutes";
import {
  BOT_AVATAR_IMAGE_MAX_BYTES,
  computeSquareCropRect,
  validateAvatarImageFile,
} from "./botAvatarImageCrop";
import {
  botHandleLabel,
  isBotAvatarImageUrl,
  normalizeBotSlug,
  readBotAvatar,
  readBotSlug,
} from "./botIdentity";

describe("bot identity helpers", () => {
  it("normalizes slugs and reads optional identity fields safely", () => {
    expect(normalizeBotSlug("  @Issue Triage_2! ")).toBe("issue-triage-2");
    expect(normalizeBotSlug("   ")).toBe("");
    const bot = { id: BotId.make("bot-1"), name: "Triage", slug: " triage-bot ", avatar: " 🤖 " };
    expect(readBotSlug(bot)).toBe("triage-bot");
    expect(readBotAvatar(bot)).toBe("🤖");
    expect(botHandleLabel(bot)).toBe("@triage-bot");
    expect(botHandleLabel({ id: BotId.make("bot-2"), name: "Plain" })).toBe("");
  });

  it("distinguishes avatar URLs from emoji/text avatars", () => {
    expect(isBotAvatarImageUrl("https://example.com/bot.png")).toBe(true);
    expect(isBotAvatarImageUrl("/api/assets/avatar.png")).toBe(true);
    expect(isBotAvatarImageUrl("data:image/png;base64,abc")).toBe(true);
    expect(isBotAvatarImageUrl("//evil.example/avatar.png")).toBe(false);
    expect(isBotAvatarImageUrl("data:image/svg+xml;base64,PHN2Zz4=")).toBe(false);
    expect(isBotAvatarImageUrl("data:image/png,notbase64")).toBe(false);
    expect(isBotAvatarImageUrl("🤖")).toBe(false);
    expect(isBotAvatarImageUrl("")).toBe(false);
  });

  it("computes centered square crop bounds and validates uploaded avatar files", () => {
    expect(computeSquareCropRect(400, 200)).toEqual({ sx: 100, sy: 0, size: 200 });
    expect(computeSquareCropRect(200, 500)).toEqual({ sx: 0, sy: 150, size: 200 });
    expect(computeSquareCropRect(128, 128)).toEqual({ sx: 0, sy: 0, size: 128 });
    expect(validateAvatarImageFile({ type: "image/png", size: 1024 })).toBeNull();
    expect(
      validateAvatarImageFile({ type: "image/webp", size: BOT_AVATAR_IMAGE_MAX_BYTES }),
    ).toBeNull();
    expect(
      validateAvatarImageFile({ type: "image/png", size: BOT_AVATAR_IMAGE_MAX_BYTES + 1 }),
    ).toBe("too_large");
    expect(validateAvatarImageFile({ type: "image/svg+xml", size: 256 })).toBe("unsupported_type");
  });
});

describe("bot route helpers", () => {
  it("validates Bot Home and Bot Groups URL search params", () => {
    expect(botHomeSearchFromUrl({ view: "chat" })).toEqual({ view: "chat" });
    expect(botHomeSearchFromUrl({ view: "invalid" })).toEqual({});
    expect(botGroupsSearchFromUrl({ environmentId: "env-1", groupId: "grp-1" })).toEqual({
      environmentId: "env-1",
      groupId: "grp-1",
    });
    expect(botGroupsSearchFromUrl({ environmentId: " ", groupId: 123 })).toEqual({});
  });

  it("matches encoded Bot Home and Bot Groups pathnames", () => {
    const envId = EnvironmentId.make("env:local");
    const botId = BotId.make("bot.1");
    expect(isBotHomeRoutePathname("/bots/env%3Alocal/bot.1", envId, botId)).toBe(true);
    expect(isBotHomeRoutePathname("/bots/env%3Alocal/other", envId, botId)).toBe(false);
    expect(isBotGroupsRoutePathname("/bots/groups")).toBe(true);
    expect(isBotGroupsRoutePathname("/bots/groups/")).toBe(true);
    expect(isBotGroupsRoutePathname("/bots/env/1")).toBe(false);
  });
});
