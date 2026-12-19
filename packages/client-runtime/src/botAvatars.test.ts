import { describe, expect, it } from "vite-plus/test";

import {
  BOT_AVATAR_COLOR_IDS,
  BOT_AVATAR_COLORS,
  BOT_AVATAR_THEME_IDS,
  BOT_AVATAR_VIEWBOX,
  BOT_MASCOT_ACCESSORIES,
  BOT_MASCOT_ACCESSORY_IDS,
  BOT_MASCOT_IDS,
  BOT_MASCOTS,
  BOT_THEMED_AVATARS,
  BUILT_IN_TEMPLATE_AVATAR_THEME_MAP,
  DEFAULT_BOT_AVATAR_THEME,
  deriveDefaultBotAvatarSpec,
  deriveDefaultBotMascotSpec,
  formatBotAvatar,
  getBotAvatarPalette,
  getBotMascotAccessoryDefinition,
  getBotMascotDefinition,
  getBotMascotShapes,
  getBotThemedAvatarShapes,
  parseBotAvatar,
  resolveBotAvatarSpec,
  type BotAvatarSpec,
} from "./botAvatars.ts";

describe("botAvatars", () => {
  it("defines 20 distinct mascots, 12 color palettes, and 10 accessories with valid SVG shapes", () => {
    expect(BOT_AVATAR_VIEWBOX).toBe("0 0 64 64");
    expect(BOT_MASCOT_IDS).toHaveLength(20);
    expect(BOT_MASCOTS).toHaveLength(20);
    expect(new Set(BOT_MASCOTS.map((m) => m.id)).size).toBe(20);

    expect(BOT_AVATAR_COLOR_IDS).toHaveLength(12);
    expect(Object.keys(BOT_AVATAR_COLORS)).toHaveLength(12);
    for (const color of BOT_AVATAR_COLOR_IDS) {
      const palette = getBotAvatarPalette(color);
      expect(palette.id).toBe(color);
      expect(palette.tileBgLight).toMatch(/^#[0-9a-f]{6}$/i);
      expect(palette.tileBgDark).toMatch(/^#[0-9a-f]{6}$/i);
      expect(palette.bodyPrimary).toMatch(/^#[0-9a-f]{6}$/i);
      expect(palette.bodySecondary).toMatch(/^#[0-9a-f]{6}$/i);
      expect(palette.faceBg).toMatch(/^#[0-9a-f]{6}$/i);
      expect(palette.eyeColor).toMatch(/^#[0-9a-f]{6}$/i);
      expect(palette.accentColor).toMatch(/^#[0-9a-f]{6}$/i);
    }

    expect(BOT_MASCOT_ACCESSORY_IDS).toHaveLength(10);
    expect(BOT_MASCOT_ACCESSORIES).toHaveLength(10);
    expect(new Set(BOT_MASCOT_ACCESSORIES.map((a) => a.id)).size).toBe(10);

    for (const mascotId of BOT_MASCOT_IDS) {
      const def = getBotMascotDefinition(mascotId);
      expect(def.id).toBe(mascotId);
      const baseShapes = getBotMascotShapes(mascotId, def.defaultColor, "none");
      expect(baseShapes.length).toBeGreaterThanOrEqual(5);
      for (const shape of baseShapes) {
        expect(["circle", "ellipse", "rect", "path"]).toContain(shape.tag);
      }
    }

    for (const accessory of BOT_MASCOT_ACCESSORY_IDS) {
      const def = getBotMascotAccessoryDefinition(accessory);
      expect(def.id).toBe(accessory);
      const baseShapes = getBotMascotShapes("orb-bot", "sky", "none");
      const withAccessory = getBotMascotShapes("orb-bot", "sky", accessory);
      if (accessory === "none") {
        expect(withAccessory.length).toBe(baseShapes.length);
      } else {
        expect(withAccessory.length).toBeGreaterThan(baseShapes.length);
      }
    }
  });

  it("round-trips structured avatar specs via formatBotAvatar and parseBotAvatar", () => {
    const specs: ReadonlyArray<BotAvatarSpec> = [
      { kind: "mascot", mascotId: "owl-scout", color: "indigo", accessory: "glasses" },
      { kind: "mascot", mascotId: "orb-bot", color: "sky", accessory: "none" },
      { kind: "image", url: "https://example.com/bot.png" },
      { kind: "image", url: "/api/assets/bot.webp" },
      { kind: "image", url: "data:image/webp;base64,UklGRh4AAABXRUJQ" },
      { kind: "lucide", iconName: "bot", color: "emerald" },
      { kind: "emoji", emoji: "🦉", color: "violet" },
      { kind: "emoji", emoji: "🔍" },
      { kind: "monogram", text: "QA", color: "amber" },
    ];

    for (const spec of specs) {
      const formatted = formatBotAvatar(spec);
      expect(parseBotAvatar(formatted)).toEqual(spec);
    }

    // Legacy plain emoji strings decode cleanly as emoji specs
    expect(parseBotAvatar("🧹")).toEqual({ kind: "emoji", emoji: "🧹" });
    // Unknown mascot/color/accessory values clamp to valid fallbacks
    expect(parseBotAvatar("mascot:unknown-animal:neon-pink:jetpack")).toEqual({
      kind: "mascot",
      mascotId: "orb-bot",
      color: "sky",
      accessory: "none",
    });
    // Unsafe protocols and empty strings return null
    expect(parseBotAvatar("")).toBeNull();
    expect(parseBotAvatar("   ")).toBeNull();
    expect(parseBotAvatar(null)).toBeNull();
    expect(parseBotAvatar(undefined)).toBeNull();
    expect(parseBotAvatar("javascript:alert(1)")).toBeNull();
    expect(parseBotAvatar("data:image/svg+xml;base64,PHN2Zz4=")).toBeNull();
  });

  it("deterministically derives a mascot fallback when avatar is unset and distributes across seeds", () => {
    const first = resolveBotAvatarSpec({ id: "bot-alpha", name: "Alpha" });
    const second = resolveBotAvatarSpec({ id: "bot-alpha", name: "Alpha" });
    expect(first).toEqual(second);
    expect(first.kind).toBe("mascot");
    if (first.kind === "mascot") {
      expect(BOT_MASCOT_IDS).toContain(first.mascotId);
      expect(BOT_AVATAR_COLOR_IDS).toContain(first.color);
      expect(first.accessory).toBe("none");
    }

    // Explicit avatar overrides deterministic fallback
    expect(
      resolveBotAvatarSpec({
        id: "bot-alpha",
        avatar: "mascot:fox-coder:violet:sprout",
      }),
    ).toEqual({
      kind: "mascot",
      mascotId: "fox-coder",
      color: "violet",
      accessory: "sprout",
    });

    // Across 50 distinct bot IDs, we get meaningful variety of both mascots and colors
    const mascots = new Set<string>();
    const colors = new Set<string>();
    for (let i = 0; i < 50; i += 1) {
      const derived = deriveDefaultBotMascotSpec({ id: `bot-seed-${i}` });
      mascots.add(derived.mascotId);
      colors.add(derived.color);
    }
    expect(mascots.size).toBeGreaterThanOrEqual(10);
    expect(colors.size).toBeGreaterThanOrEqual(8);
  });

  it("supports avatar theme profiles, GBA pixel portraits, and template default adaptation", () => {
    expect(DEFAULT_BOT_AVATAR_THEME).toBe("gba-trainers");
    expect(BOT_AVATAR_THEME_IDS).toEqual(["gba-trainers", "pixel-rpg", "mascots", "minimal-geo"]);
    expect(BOT_THEMED_AVATARS["gba-trainers"]).toHaveLength(16);
    expect(BOT_THEMED_AVATARS["pixel-rpg"]).toHaveLength(12);
    expect(BOT_THEMED_AVATARS["minimal-geo"]).toHaveLength(12);

    for (const themeId of ["gba-trainers", "pixel-rpg", "minimal-geo"] as const) {
      const characters = BOT_THEMED_AVATARS[themeId];
      expect(new Set(characters.map((c) => c.id)).size).toBe(characters.length);
      for (const character of characters) {
        const rendered = getBotThemedAvatarShapes(themeId, character.id, character.defaultColor);
        expect(rendered.pixelated).toBe(themeId !== "minimal-geo");
        expect(rendered.shapes.length).toBeGreaterThanOrEqual(3);
        for (const shape of rendered.shapes) {
          if (shape.tag === "rect") {
            expect(shape.x).toBeGreaterThanOrEqual(0);
            expect(shape.y).toBeGreaterThanOrEqual(0);
            expect(shape.x + shape.width).toBeLessThanOrEqual(64);
            expect(shape.y + shape.height).toBeLessThanOrEqual(64);
          }
        }
      }
    }

    const themedSpec: BotAvatarSpec = {
      kind: "themed",
      themeId: "gba-trainers",
      characterId: "cynthia",
      color: "indigo",
    };
    expect(parseBotAvatar(formatBotAvatar(themedSpec))).toEqual(themedSpec);
    expect(parseBotAvatar("theme:unknown:missing:neon")).toEqual({
      kind: "themed",
      themeId: "gba-trainers",
      characterId: "red",
      color: "rose",
    });

    const derived = deriveDefaultBotAvatarSpec({ id: "bot-alpha" }, "gba-trainers");
    expect(derived.kind).toBe("themed");
    expect(resolveBotAvatarSpec({ id: "bot-alpha" }, { theme: "pixel-rpg" })).toMatchObject({
      kind: "themed",
      themeId: "pixel-rpg",
    });

    // Built-in template default adapts to active theme; explicit custom avatar is preserved.
    const templateAvatar = "mascot:owl-scout:indigo:glasses";
    expect(BUILT_IN_TEMPLATE_AVATAR_THEME_MAP[templateAvatar]).toBeDefined();
    expect(
      resolveBotAvatarSpec({ id: "reviewer", avatar: templateAvatar }, { theme: "gba-trainers" }),
    ).toEqual({
      kind: "themed",
      themeId: "gba-trainers",
      characterId: "steven",
      color: "sky",
    });
    expect(
      resolveBotAvatarSpec({ id: "reviewer", avatar: templateAvatar }, { theme: "mascots" }),
    ).toEqual({
      kind: "mascot",
      mascotId: "owl-scout",
      color: "indigo",
      accessory: "glasses",
    });
    expect(
      resolveBotAvatarSpec(
        { id: "custom", avatar: "mascot:fox-coder:rose:crown" },
        { theme: "gba-trainers" },
      ),
    ).toEqual({
      kind: "mascot",
      mascotId: "fox-coder",
      color: "rose",
      accessory: "crown",
    });
  });
});
