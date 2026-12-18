import { BotId, ProjectId, ProviderInstanceId, type Bot } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  botRuntimeModeLabel,
  botWorkspaceStrategyLabel,
  isBotAvatarImageUrl,
  mergeBotIdentityIntoSettings,
  normalizeBotSlugInput,
  readBotAvatar,
  readBotSlug,
  resolveMobileBotFollowUpPolicy,
  suggestBotSlug,
  validateBotSlug,
} from "./botPresentation";
import {
  clearComposerBotMention,
  detectUnstructuredBotMention,
  ensureComposerBotMentionRequestId,
  getComposerBotMention,
  matchProjectBotMentionCandidates,
  setComposerBotMention,
} from "../../state/composer-bot-mention";

function sampleBot(overrides: Partial<Bot> = {}): Bot {
  return {
    id: BotId.make("bot-triage"),
    name: "Issue Triage",
    purpose: "Review incoming issues",
    homeProjectId: ProjectId.make("project-1"),
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "auto",
    interactionMode: "default",
    workspaceStrategy: { type: "root" },
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("botPresentation", () => {
  it("defaults busy follow-up policy to steer when unset and preserves explicit queue", () => {
    expect(resolveMobileBotFollowUpPolicy(sampleBot())).toBe("steer");
    expect(resolveMobileBotFollowUpPolicy(sampleBot({ followUpPolicy: "queue" }))).toBe("queue");
    expect(resolveMobileBotFollowUpPolicy(sampleBot({ followUpPolicy: "steer" }))).toBe("steer");
  });

  it("reads optional avatar and slug from top-level fields first and falls back to settings", () => {
    const withSettings = sampleBot({ settings: { avatar: "🔍", slug: "Issue-Triage" } });
    expect(readBotAvatar(withSettings)).toBe("🔍");
    expect(readBotSlug(withSettings)).toBe("issue-triage");

    const withTopLevel = { ...withSettings, avatar: "🚀", slug: "triage-pro" };
    expect(readBotAvatar(withTopLevel)).toBe("🚀");
    expect(readBotSlug(withTopLevel)).toBe("triage-pro");
  });

  it("normalizes, suggests, and validates optional bot slugs", () => {
    expect(normalizeBotSlugInput(" @Release-Bot ")).toBe("release-bot");
    expect(suggestBotSlug("Issue Triage (Main)!")).toBe("issue-triage-main");
    expect(validateBotSlug("")).toBeNull();
    expect(validateBotSlug("triage-2")).toBeNull();
    expect(validateBotSlug("-bad")).toBe("invalid_format");
    expect(validateBotSlug("bad slug")).toBe("invalid_format");
    expect(validateBotSlug("a".repeat(65))).toBe("too_long");
  });

  it("merges avatar and slug into settings without clobbering unrelated keys", () => {
    expect(
      mergeBotIdentityIntoSettings(
        { customFlag: true, avatar: "old" },
        { avatar: "⚡", slug: "@ops" },
      ),
    ).toEqual({ customFlag: true, avatar: "⚡", slug: "ops" });
    expect(
      mergeBotIdentityIntoSettings({ avatar: "⚡", slug: "ops" }, { avatar: "", slug: "" }),
    ).toBeUndefined();
  });

  it("formats workspace strategy and runtime mode hints", () => {
    expect(botWorkspaceStrategyLabel({ type: "root" })).toBe("Project checkout");
    expect(botWorkspaceStrategyLabel({ type: "worktree", baseRef: "main" })).toContain("main");
    expect(botRuntimeModeLabel("approval-required")).toBe("Approval required");
  });

  it("validates raster/safe bot avatar image URLs and rejects protocol-relative or SVG data URLs", () => {
    expect(isBotAvatarImageUrl("https://example.com/bot.png")).toBe(true);
    expect(isBotAvatarImageUrl("/api/assets/avatar.png")).toBe(true);
    expect(isBotAvatarImageUrl("data:image/webp;base64,UklGR")).toBe(true);
    expect(isBotAvatarImageUrl("//evil.example/bot.png")).toBe(false);
    expect(isBotAvatarImageUrl("data:image/svg+xml;base64,PHN2Zz4=")).toBe(false);
    expect(isBotAvatarImageUrl("data:image/png,raw")).toBe(false);
    expect(isBotAvatarImageUrl("🤖")).toBe(false);
    expect(isBotAvatarImageUrl(null)).toBe(false);
  });
});

describe("composer-bot-mention", () => {
  it("tracks structured bot mention targets and idempotent request ids per draft key", () => {
    const bot = sampleBot({ settings: { slug: "triage", avatar: "🔍" } });
    setComposerBotMention("env:thread-1", bot);
    expect(getComposerBotMention("env:thread-1")).toMatchObject({
      botId: bot.id,
      botName: "Issue Triage",
      botSlug: "triage",
      botAvatar: "🔍",
      clientRequestId: null,
    });
    expect(ensureComposerBotMentionRequestId("env:thread-1", () => "req-1")).toBe("req-1");
    expect(ensureComposerBotMentionRequestId("env:thread-1", () => "req-2")).toBe("req-1");
    clearComposerBotMention("env:thread-1");
    expect(getComposerBotMention("env:thread-1")).toBeNull();
  });

  it("detects manual @slug and @name prefixes to avoid accidentally sending to normal providers", () => {
    const triage = sampleBot({ settings: { slug: "triage" } });
    const triageFull = sampleBot({
      id: BotId.make("bot-triage-full"),
      name: "Triage Full",
      settings: { slug: "triage-full" },
    });
    expect(detectUnstructuredBotMention("@triage check flaky CI", [triage, triageFull])).toEqual({
      bot: triage,
      token: "@triage",
      prompt: "check flaky CI",
    });
    expect(detectUnstructuredBotMention("@triage-full check all", [triage, triageFull])).toEqual({
      bot: triageFull,
      token: "@triage-full",
      prompt: "check all",
    });
    expect(detectUnstructuredBotMention("@Issue Triage: look at #42", [triage])).toEqual({
      bot: triage,
      token: "@Issue Triage",
      prompt: "look at #42",
    });
    expect(
      detectUnstructuredBotMention("regular message mentioning @triage mid-line", [triage]),
    ).toBeNull();
  });

  it("ranks same-project bot mention candidates by slug, name, and id", () => {
    const ops = sampleBot({
      id: BotId.make("bot-ops"),
      name: "Release Ops",
      settings: { slug: "ops" },
    });
    const triage = sampleBot({ settings: { slug: "triage" } });
    expect(matchProjectBotMentionCandidates([triage, ops], "ops").map((b) => b.id)).toEqual([
      ops.id,
    ]);
  });
});
