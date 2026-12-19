import {
  BOT_AVATAR_THEME_IDS,
  BOT_THEMED_AVATARS,
  BUILT_IN_TEMPLATE_AVATAR_THEME_MAP,
  DEFAULT_BOT_AVATAR_THEME,
  getBotAvatarThemeCharacters,
  getBotThemedAvatarDefinition,
  getBotThemedAvatarRenderData,
  isBotThemedAvatarThemeId,
  type BotAvatarThemeId,
  type BotThemedAvatarCharacter,
  type BotThemedAvatarThemeId,
} from "./botAvatarThemes.ts";

export {
  BOT_AVATAR_THEME_IDS,
  BOT_THEMED_AVATARS,
  BUILT_IN_TEMPLATE_AVATAR_THEME_MAP,
  DEFAULT_BOT_AVATAR_THEME,
  getBotAvatarThemeCharacters,
  type BotAvatarThemeId,
  type BotThemedAvatarCharacter,
  type BotThemedAvatarThemeId,
};

export const BOT_AVATAR_VIEWBOX = "0 0 64 64";

export type BotAvatarSvgShape =
  | {
      readonly tag: "circle";
      readonly cx: number;
      readonly cy: number;
      readonly r: number;
      readonly fill?: string;
      readonly stroke?: string;
      readonly strokeWidth?: number;
      readonly opacity?: number;
    }
  | {
      readonly tag: "ellipse";
      readonly cx: number;
      readonly cy: number;
      readonly rx: number;
      readonly ry: number;
      readonly fill?: string;
      readonly stroke?: string;
      readonly strokeWidth?: number;
      readonly opacity?: number;
    }
  | {
      readonly tag: "rect";
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
      readonly rx?: number;
      readonly ry?: number;
      readonly fill?: string;
      readonly stroke?: string;
      readonly strokeWidth?: number;
      readonly opacity?: number;
    }
  | {
      readonly tag: "path";
      readonly d: string;
      readonly fill?: string;
      readonly stroke?: string;
      readonly strokeWidth?: number;
      readonly strokeLinecap?: "round" | "butt" | "square";
      readonly strokeLinejoin?: "round" | "miter" | "bevel";
      readonly opacity?: number;
    };

export const BOT_AVATAR_COLOR_IDS = [
  "sky",
  "indigo",
  "violet",
  "rose",
  "amber",
  "emerald",
  "teal",
  "orange",
  "cyan",
  "lime",
  "fuchsia",
  "slate",
] as const;

export type BotAvatarColor = (typeof BOT_AVATAR_COLOR_IDS)[number];

export interface BotAvatarPalette {
  readonly id: BotAvatarColor;
  readonly tileBgLight: string;
  readonly tileBgDark: string;
  readonly tileBorderLight: string;
  readonly tileBorderDark: string;
  readonly bodyPrimary: string;
  readonly bodySecondary: string;
  readonly faceBg: string;
  readonly eyeColor: string;
  readonly accentColor: string;
}

export const BOT_AVATAR_COLORS: Readonly<Record<BotAvatarColor, BotAvatarPalette>> = {
  sky: {
    id: "sky",
    tileBgLight: "#e0f2fe",
    tileBgDark: "#0c2d48",
    tileBorderLight: "#bae6fd",
    tileBorderDark: "#1d4e78",
    bodyPrimary: "#38bdf8",
    bodySecondary: "#0284c7",
    faceBg: "#f0f9ff",
    eyeColor: "#0f172a",
    accentColor: "#f472b6",
  },
  indigo: {
    id: "indigo",
    tileBgLight: "#e0e7ff",
    tileBgDark: "#1e1b4b",
    tileBorderLight: "#c7d2fe",
    tileBorderDark: "#3730a3",
    bodyPrimary: "#6366f1",
    bodySecondary: "#4338ca",
    faceBg: "#eef2ff",
    eyeColor: "#0f172a",
    accentColor: "#fbbf24",
  },
  violet: {
    id: "violet",
    tileBgLight: "#ede9fe",
    tileBgDark: "#2e1065",
    tileBorderLight: "#ddd6fe",
    tileBorderDark: "#5b21b6",
    bodyPrimary: "#8b5cf6",
    bodySecondary: "#6d28d9",
    faceBg: "#f5f3ff",
    eyeColor: "#1e1b4b",
    accentColor: "#f472b6",
  },
  rose: {
    id: "rose",
    tileBgLight: "#ffe4e6",
    tileBgDark: "#4c0519",
    tileBorderLight: "#fecdd3",
    tileBorderDark: "#9f1239",
    bodyPrimary: "#fb7185",
    bodySecondary: "#e11d48",
    faceBg: "#fff1f2",
    eyeColor: "#1f1224",
    accentColor: "#fbbf24",
  },
  amber: {
    id: "amber",
    tileBgLight: "#fef3c7",
    tileBgDark: "#451a03",
    tileBorderLight: "#fde68a",
    tileBorderDark: "#92400e",
    bodyPrimary: "#f59e0b",
    bodySecondary: "#d97706",
    faceBg: "#fffbeb",
    eyeColor: "#1c1917",
    accentColor: "#fb7185",
  },
  emerald: {
    id: "emerald",
    tileBgLight: "#d1fae5",
    tileBgDark: "#022c22",
    tileBorderLight: "#a7f3d0",
    tileBorderDark: "#065f46",
    bodyPrimary: "#34d399",
    bodySecondary: "#059669",
    faceBg: "#ecfdf5",
    eyeColor: "#062c22",
    accentColor: "#fb923c",
  },
  teal: {
    id: "teal",
    tileBgLight: "#ccfbf1",
    tileBgDark: "#042f2e",
    tileBorderLight: "#99f6e4",
    tileBorderDark: "#115e59",
    bodyPrimary: "#2dd4bf",
    bodySecondary: "#0d9488",
    faceBg: "#f0fdfa",
    eyeColor: "#0f172a",
    accentColor: "#f59e0b",
  },
  orange: {
    id: "orange",
    tileBgLight: "#ffedd5",
    tileBgDark: "#431407",
    tileBorderLight: "#fed7aa",
    tileBorderDark: "#9a3412",
    bodyPrimary: "#fb923c",
    bodySecondary: "#ea580c",
    faceBg: "#fff7ed",
    eyeColor: "#1c1917",
    accentColor: "#38bdf8",
  },
  cyan: {
    id: "cyan",
    tileBgLight: "#cffafe",
    tileBgDark: "#083344",
    tileBorderLight: "#a5f3fc",
    tileBorderDark: "#155e75",
    bodyPrimary: "#22d3ee",
    bodySecondary: "#0891b2",
    faceBg: "#ecfeff",
    eyeColor: "#0f172a",
    accentColor: "#f43f5e",
  },
  lime: {
    id: "lime",
    tileBgLight: "#ecfccb",
    tileBgDark: "#1a2e05",
    tileBorderLight: "#d9f99d",
    tileBorderDark: "#3f6212",
    bodyPrimary: "#a3e635",
    bodySecondary: "#65a30d",
    faceBg: "#f7fee7",
    eyeColor: "#1a2e05",
    accentColor: "#fb7185",
  },
  fuchsia: {
    id: "fuchsia",
    tileBgLight: "#fae8ff",
    tileBgDark: "#4a044e",
    tileBorderLight: "#f5d0fe",
    tileBorderDark: "#86198f",
    bodyPrimary: "#e879f9",
    bodySecondary: "#c026d3",
    faceBg: "#fdf4ff",
    eyeColor: "#2e1065",
    accentColor: "#fbbf24",
  },
  slate: {
    id: "slate",
    tileBgLight: "#e2e8f0",
    tileBgDark: "#1e293b",
    tileBorderLight: "#cbd5e1",
    tileBorderDark: "#475569",
    bodyPrimary: "#64748b",
    bodySecondary: "#475569",
    faceBg: "#f8fafc",
    eyeColor: "#0f172a",
    accentColor: "#38bdf8",
  },
};

export const BOT_MASCOT_IDS = [
  "orb-bot",
  "owl-scout",
  "fox-coder",
  "cat-pilot",
  "astro-pup",
  "octo-ops",
  "frog-sage",
  "bear-guard",
  "bunny-spark",
  "penguin-capt",
  "koala-calm",
  "dragon-forge",
  "dino-build",
  "axolotl-glow",
  "raccoon-sleuth",
  "bee-worker",
  "ghost-whisper",
  "whale-nav",
  "shiba-butler",
  "chameleon-lens",
] as const;

export type BotMascotId = (typeof BOT_MASCOT_IDS)[number];

export interface BotMascotDefinition {
  readonly id: BotMascotId;
  readonly defaultColor: BotAvatarColor;
  readonly render: (palette: BotAvatarPalette) => ReadonlyArray<BotAvatarSvgShape>;
}

const WHITE = "#ffffff";
const CHEEK_PINK = "#fda4af";

function expressiveEyes(
  leftX: number,
  rightX: number,
  y: number,
  r: number,
  eyeColor: string,
): ReadonlyArray<BotAvatarSvgShape> {
  const catchR = Math.max(1, r * 0.36);
  const catchDx = r * 0.28;
  const catchDy = -r * 0.28;
  return [
    { tag: "circle", cx: leftX, cy: y, r, fill: eyeColor },
    { tag: "circle", cx: rightX, cy: y, r, fill: eyeColor },
    { tag: "circle", cx: leftX + catchDx, cy: y + catchDy, r: catchR, fill: WHITE },
    { tag: "circle", cx: rightX + catchDx, cy: y + catchDy, r: catchR, fill: WHITE },
  ];
}

function rosyCheeks(
  leftX: number,
  rightX: number,
  y: number,
  fill: string = CHEEK_PINK,
  opacity = 0.55,
): ReadonlyArray<BotAvatarSvgShape> {
  return [
    { tag: "ellipse", cx: leftX, cy: y, rx: 3.6, ry: 2.1, fill, opacity },
    { tag: "ellipse", cx: rightX, cy: y, rx: 3.6, ry: 2.1, fill, opacity },
  ];
}

export const BOT_MASCOTS: ReadonlyArray<BotMascotDefinition> = [
  {
    id: "orb-bot",
    defaultColor: "sky",
    render: (p) => [
      // Antennas
      {
        tag: "path",
        d: "M24 18 L21 11 M40 18 L43 11",
        stroke: p.bodySecondary,
        strokeWidth: 2.6,
        strokeLinecap: "round",
      },
      { tag: "circle", cx: 20.5, cy: 10, r: 2.6, fill: p.accentColor },
      { tag: "circle", cx: 43.5, cy: 10, r: 2.6, fill: p.accentColor },
      // Side ear pods
      { tag: "rect", x: 9, y: 28, width: 6, height: 12, rx: 3, fill: p.bodySecondary },
      { tag: "rect", x: 49, y: 28, width: 6, height: 12, rx: 3, fill: p.bodySecondary },
      // Rounded chassis
      { tag: "rect", x: 13, y: 16, width: 38, height: 34, rx: 14, fill: p.bodyPrimary },
      // Specular crown highlight
      { tag: "ellipse", cx: 27, cy: 21, rx: 8, ry: 2.5, fill: WHITE, opacity: 0.28 },
      // Glowing faceplate screen
      { tag: "rect", x: 18, y: 24, width: 28, height: 19, rx: 8, fill: p.faceBg },
      ...expressiveEyes(26, 38, 32.5, 3.1, p.eyeColor),
      ...rosyCheeks(21.5, 42.5, 36.5, p.accentColor, 0.42),
      // Happy smile
      {
        tag: "path",
        d: "M28.5 37.5 Q32 40.8 35.5 37.5",
        fill: "none",
        stroke: p.eyeColor,
        strokeWidth: 2,
        strokeLinecap: "round",
      },
      // Chin badge
      { tag: "rect", x: 26, y: 46, width: 12, height: 2.4, rx: 1.2, fill: p.bodySecondary },
    ],
  },
  {
    id: "owl-scout",
    defaultColor: "indigo",
    render: (p) => [
      // Feathered ear tufts
      { tag: "path", d: "M16 23 L14 11 L26 17 Z", fill: p.bodySecondary },
      { tag: "path", d: "M48 23 L50 11 L38 17 Z", fill: p.bodySecondary },
      // Round owl body/head
      { tag: "ellipse", cx: 32, cy: 34, rx: 20, ry: 19, fill: p.bodyPrimary },
      // Subtle wing arcs
      {
        tag: "path",
        d: "M12 34 Q15 44 20 48",
        fill: "none",
        stroke: p.bodySecondary,
        strokeWidth: 2.5,
        strokeLinecap: "round",
      },
      {
        tag: "path",
        d: "M52 34 Q49 44 44 48",
        fill: "none",
        stroke: p.bodySecondary,
        strokeWidth: 2.5,
        strokeLinecap: "round",
      },
      // Twin facial discs
      { tag: "circle", cx: 24.5, cy: 31, r: 9.2, fill: p.faceBg },
      { tag: "circle", cx: 39.5, cy: 31, r: 9.2, fill: p.faceBg },
      ...expressiveEyes(24.5, 39.5, 31, 3.6, p.eyeColor),
      // Cute golden beak
      { tag: "path", d: "M29 35.5 L35 35.5 L32 41 Z", fill: p.accentColor },
      // Belly feather scallops
      {
        tag: "path",
        d: "M25 46 Q28.5 48.5 32 46 Q35.5 48.5 39 46",
        fill: "none",
        stroke: p.faceBg,
        strokeWidth: 2,
        strokeLinecap: "round",
        opacity: 0.75,
      },
    ],
  },
  {
    id: "fox-coder",
    defaultColor: "orange",
    render: (p) => [
      // Tall pointed fox ears
      { tag: "path", d: "M15 30 L13 11 L28 20 Z", fill: p.bodySecondary },
      { tag: "path", d: "M49 30 L51 11 L36 20 Z", fill: p.bodySecondary },
      { tag: "path", d: "M16.5 26 L16 15.5 L24.5 21 Z", fill: p.faceBg },
      { tag: "path", d: "M47.5 26 L48 15.5 L39.5 21 Z", fill: p.faceBg },
      // Rounded fox head
      { tag: "ellipse", cx: 32, cy: 35, rx: 20, ry: 17, fill: p.bodyPrimary },
      // Cream lower cheek mask
      {
        tag: "path",
        d: "M12.5 36 Q21 31 32 41 Q43 31 51.5 36 Q48 51 32 52 Q16 51 12.5 36 Z",
        fill: p.faceBg,
      },
      ...expressiveEyes(24, 40, 32, 3.1, p.eyeColor),
      ...rosyCheeks(19, 45, 38.5),
      // Snout nose & smile
      { tag: "ellipse", cx: 32, cy: 39.5, rx: 3, ry: 2.2, fill: p.eyeColor },
      {
        tag: "path",
        d: "M28.5 43.2 Q32 46 35.5 43.2",
        fill: "none",
        stroke: p.eyeColor,
        strokeWidth: 1.9,
        strokeLinecap: "round",
      },
    ],
  },
  {
    id: "cat-pilot",
    defaultColor: "violet",
    render: (p) => [
      // Perky cat ears
      { tag: "path", d: "M14 29 L15 12 L28 20 Z", fill: p.bodyPrimary },
      { tag: "path", d: "M50 29 L49 12 L36 20 Z", fill: p.bodyPrimary },
      { tag: "path", d: "M17 25 L17.5 16 L24.5 20.5 Z", fill: p.accentColor, opacity: 0.75 },
      { tag: "path", d: "M47 25 L46.5 16 L39.5 20.5 Z", fill: p.accentColor, opacity: 0.75 },
      // Head
      { tag: "ellipse", cx: 32, cy: 36, rx: 20, ry: 17, fill: p.bodyPrimary },
      // Forehead tabby stripes
      {
        tag: "path",
        d: "M32 19.5 L32 24 M27.5 20.5 L28.5 24 M36.5 20.5 L35.5 24",
        stroke: p.bodySecondary,
        strokeWidth: 2.2,
        strokeLinecap: "round",
      },
      // Soft muzzle oval
      { tag: "ellipse", cx: 32, cy: 40.5, rx: 9.5, ry: 6.5, fill: p.faceBg },
      ...expressiveEyes(24, 40, 33, 3.2, p.eyeColor),
      ...rosyCheeks(18.5, 45.5, 38),
      // Pink triangle nose & "w" cat mouth
      { tag: "path", d: "M30 37.8 L34 37.8 L32 40.2 Z", fill: p.accentColor },
      {
        tag: "path",
        d: "M27.5 42.2 Q29.8 44.5 32 42 Q34.2 44.5 36.5 42.2",
        fill: "none",
        stroke: p.eyeColor,
        strokeWidth: 1.8,
        strokeLinecap: "round",
      },
      // Whiskers
      {
        tag: "path",
        d: "M10 36 L16 37.5 M10 41 L16 40.5 M54 36 L48 37.5 M54 41 L48 40.5",
        stroke: p.bodySecondary,
        strokeWidth: 1.6,
        strokeLinecap: "round",
      },
    ],
  },
  {
    id: "astro-pup",
    defaultColor: "amber",
    render: (p) => [
      // Floppy puppy ears
      { tag: "ellipse", cx: 14, cy: 34, rx: 6.5, ry: 12.5, fill: p.bodySecondary },
      { tag: "ellipse", cx: 50, cy: 34, rx: 6.5, ry: 12.5, fill: p.bodySecondary },
      // Head
      { tag: "ellipse", cx: 32, cy: 34, rx: 18.5, ry: 17.5, fill: p.bodyPrimary },
      // Cute eye patch
      { tag: "ellipse", cx: 24, cy: 31, rx: 7, ry: 6, fill: p.bodySecondary, opacity: 0.45 },
      // Muzzle
      { tag: "ellipse", cx: 32, cy: 40.5, rx: 10.5, ry: 7.5, fill: p.faceBg },
      ...expressiveEyes(24.5, 39.5, 31.5, 3.1, p.eyeColor),
      ...rosyCheeks(19, 45, 38),
      // Puppy nose & cheerful tongue/smile
      { tag: "ellipse", cx: 32, cy: 37.8, rx: 3.4, ry: 2.3, fill: p.eyeColor },
      {
        tag: "path",
        d: "M27.5 42 Q32 45.8 36.5 42",
        fill: "none",
        stroke: p.eyeColor,
        strokeWidth: 1.9,
        strokeLinecap: "round",
      },
      { tag: "ellipse", cx: 32, cy: 45, rx: 2.3, ry: 2.6, fill: p.accentColor },
    ],
  },
  {
    id: "octo-ops",
    defaultColor: "teal",
    render: (p) => [
      // Tentacles
      {
        tag: "path",
        d: "M15 44 Q11 53 17 55 Q21 55 21 48 M25 46 Q24 56 29 56 M39 46 Q40 56 35 56 M49 44 Q53 53 47 55 Q43 55 43 48",
        fill: "none",
        stroke: p.bodySecondary,
        strokeWidth: 4.5,
        strokeLinecap: "round",
      },
      // Domed octopus head
      { tag: "ellipse", cx: 32, cy: 30, rx: 19.5, ry: 18.5, fill: p.bodyPrimary },
      // Specular highlight
      { tag: "ellipse", cx: 24, cy: 20, rx: 6, ry: 3, fill: WHITE, opacity: 0.3 },
      // Soft lower face highlight
      { tag: "ellipse", cx: 32, cy: 37, rx: 13, ry: 8.5, fill: p.faceBg, opacity: 0.85 },
      ...expressiveEyes(24.5, 39.5, 32.5, 3.3, p.eyeColor),
      ...rosyCheeks(18.5, 45.5, 37.5, p.accentColor, 0.45),
      // Smile
      {
        tag: "path",
        d: "M28.5 38.8 Q32 42 35.5 38.8",
        fill: "none",
        stroke: p.eyeColor,
        strokeWidth: 2,
        strokeLinecap: "round",
      },
    ],
  },
  {
    id: "frog-sage",
    defaultColor: "emerald",
    render: (p) => [
      // High twin eye domes
      { tag: "circle", cx: 21, cy: 20, r: 8.5, fill: p.bodyPrimary },
      { tag: "circle", cx: 43, cy: 20, r: 8.5, fill: p.bodyPrimary },
      // Wide frog head
      { tag: "ellipse", cx: 32, cy: 36, rx: 22, ry: 16, fill: p.bodyPrimary },
      // Soft chin/belly crescent
      { tag: "ellipse", cx: 32, cy: 43.5, rx: 15.5, ry: 7.5, fill: p.faceBg },
      // Eye whites inside domes
      { tag: "circle", cx: 21, cy: 20, r: 5.5, fill: p.faceBg },
      { tag: "circle", cx: 43, cy: 20, r: 5.5, fill: p.faceBg },
      ...expressiveEyes(21, 43, 20, 3.1, p.eyeColor),
      ...rosyCheeks(16.5, 47.5, 36.5),
      // Wide serene frog smile
      {
        tag: "path",
        d: "M21 37 Q32 44.5 43 37",
        fill: "none",
        stroke: p.eyeColor,
        strokeWidth: 2.2,
        strokeLinecap: "round",
      },
    ],
  },
  {
    id: "bear-guard",
    defaultColor: "rose",
    render: (p) => [
      // Round bear ears
      { tag: "circle", cx: 16.5, cy: 19, r: 7.2, fill: p.bodySecondary },
      { tag: "circle", cx: 47.5, cy: 19, r: 7.2, fill: p.bodySecondary },
      { tag: "circle", cx: 16.5, cy: 19, r: 4, fill: p.faceBg },
      { tag: "circle", cx: 47.5, cy: 19, r: 4, fill: p.faceBg },
      // Sturdy bear head
      { tag: "ellipse", cx: 32, cy: 35, rx: 20, ry: 18, fill: p.bodyPrimary },
      // Muzzle
      { tag: "ellipse", cx: 32, cy: 40, rx: 9.8, ry: 7.6, fill: p.faceBg },
      ...expressiveEyes(23.5, 40.5, 31.5, 3.1, p.eyeColor),
      ...rosyCheeks(18, 46, 37.5),
      // Snout & smile
      { tag: "ellipse", cx: 32, cy: 37.5, rx: 3.6, ry: 2.5, fill: p.eyeColor },
      {
        tag: "path",
        d: "M32 40 L32 42.5 M28.2 43.2 Q32 46 35.8 43.2",
        fill: "none",
        stroke: p.eyeColor,
        strokeWidth: 1.9,
        strokeLinecap: "round",
      },
    ],
  },
  {
    id: "bunny-spark",
    defaultColor: "fuchsia",
    render: (p) => [
      // Tall soft bunny ears
      { tag: "ellipse", cx: 23, cy: 17, rx: 5.4, ry: 12.5, fill: p.bodyPrimary },
      { tag: "ellipse", cx: 41, cy: 17, rx: 5.4, ry: 12.5, fill: p.bodyPrimary },
      { tag: "ellipse", cx: 23, cy: 17.5, rx: 2.6, ry: 8.5, fill: p.faceBg },
      { tag: "ellipse", cx: 41, cy: 17.5, rx: 2.6, ry: 8.5, fill: p.faceBg },
      // Round bunny head
      { tag: "ellipse", cx: 32, cy: 39, rx: 18.5, ry: 15.5, fill: p.bodyPrimary },
      // Soft face highlight
      { tag: "ellipse", cx: 32, cy: 42.5, rx: 11.5, ry: 8.5, fill: p.faceBg },
      ...expressiveEyes(24.5, 39.5, 36.5, 3.1, p.eyeColor),
      ...rosyCheeks(18.5, 45.5, 41.5),
      // Button nose & smile
      { tag: "ellipse", cx: 32, cy: 40.5, rx: 2.5, ry: 1.8, fill: p.accentColor },
      {
        tag: "path",
        d: "M28.5 44 Q30.5 46.2 32 44 Q33.5 46.2 35.5 44",
        fill: "none",
        stroke: p.eyeColor,
        strokeWidth: 1.8,
        strokeLinecap: "round",
      },
    ],
  },
  {
    id: "penguin-capt",
    defaultColor: "slate",
    render: (p) => [
      // Side flippers
      { tag: "ellipse", cx: 12, cy: 42, rx: 4.5, ry: 8.5, fill: p.bodySecondary },
      { tag: "ellipse", cx: 52, cy: 42, rx: 4.5, ry: 8.5, fill: p.bodySecondary },
      // Sleek penguin head/body
      { tag: "ellipse", cx: 32, cy: 35, rx: 19.5, ry: 19.5, fill: p.bodySecondary },
      // Heart-shaped white face mask
      {
        tag: "path",
        d: "M17 34 C17 24 27 22 32 28 C37 22 47 24 47 34 C47 45 40 51 32 51 C24 51 17 45 17 34 Z",
        fill: p.faceBg,
      },
      ...expressiveEyes(24.5, 39.5, 33, 3.1, p.eyeColor),
      ...rosyCheeks(19.5, 44.5, 38),
      // Cheerful beak
      { tag: "path", d: "M27.5 37.5 Q32 35 36.5 37.5 L32 43 Z", fill: p.accentColor },
    ],
  },
  {
    id: "koala-calm",
    defaultColor: "cyan",
    render: (p) => [
      // Big fluffy round koala ears
      { tag: "circle", cx: 13.5, cy: 29, r: 9.5, fill: p.bodySecondary },
      { tag: "circle", cx: 50.5, cy: 29, r: 9.5, fill: p.bodySecondary },
      { tag: "circle", cx: 13.5, cy: 29, r: 5.5, fill: p.faceBg },
      { tag: "circle", cx: 50.5, cy: 29, r: 5.5, fill: p.faceBg },
      // Head
      { tag: "ellipse", cx: 32, cy: 35, rx: 18, ry: 17.5, fill: p.bodyPrimary },
      // Soft cheek highlight
      { tag: "ellipse", cx: 32, cy: 42, rx: 11.5, ry: 7.5, fill: p.faceBg, opacity: 0.7 },
      ...expressiveEyes(23.5, 40.5, 32, 2.9, p.eyeColor),
      ...rosyCheeks(19, 45, 38.5),
      // Signature big oval koala nose
      { tag: "ellipse", cx: 32, cy: 36.5, rx: 4.2, ry: 5.6, fill: p.bodySecondary },
      { tag: "ellipse", cx: 31, cy: 34.5, rx: 1.4, ry: 1.8, fill: WHITE, opacity: 0.35 },
      // Calm smile
      {
        tag: "path",
        d: "M28.5 44 Q32 46.5 35.5 44",
        fill: "none",
        stroke: p.eyeColor,
        strokeWidth: 1.8,
        strokeLinecap: "round",
      },
    ],
  },
  {
    id: "dragon-forge",
    defaultColor: "amber",
    render: (p) => [
      // Curved dragon horns
      { tag: "path", d: "M21 21 Q16 11 23 10 Q25 14 26 19 Z", fill: p.accentColor },
      { tag: "path", d: "M43 21 Q48 11 41 10 Q39 14 38 19 Z", fill: p.accentColor },
      // Side ear fins
      { tag: "path", d: "M14 29 L8 25 L13 35 Z", fill: p.bodySecondary },
      { tag: "path", d: "M50 29 L56 25 L51 35 Z", fill: p.bodySecondary },
      // Dragon head
      { tag: "ellipse", cx: 32, cy: 35, rx: 19.5, ry: 17.5, fill: p.bodyPrimary },
      // Cream jaw/snout pad
      { tag: "ellipse", cx: 32, cy: 42, rx: 13.5, ry: 8.2, fill: p.faceBg },
      ...expressiveEyes(24, 40, 31.5, 3.2, p.eyeColor),
      ...rosyCheeks(17.5, 46.5, 37.5, p.accentColor, 0.45),
      // Cute snout nostrils
      { tag: "circle", cx: 29, cy: 38.5, r: 1.3, fill: p.bodySecondary },
      { tag: "circle", cx: 35, cy: 38.5, r: 1.3, fill: p.bodySecondary },
      // Confident grin
      {
        tag: "path",
        d: "M26.5 43.5 Q32 47 37.5 43.5",
        fill: "none",
        stroke: p.eyeColor,
        strokeWidth: 2,
        strokeLinecap: "round",
      },
    ],
  },
  {
    id: "dino-build",
    defaultColor: "lime",
    render: (p) => [
      // Crown crest spikes
      { tag: "circle", cx: 25, cy: 15, r: 4, fill: p.bodySecondary },
      { tag: "circle", cx: 32, cy: 13, r: 4.5, fill: p.bodySecondary },
      { tag: "circle", cx: 39, cy: 15, r: 4, fill: p.bodySecondary },
      // Friendly rounded dino head
      { tag: "rect", x: 13, y: 18, width: 38, height: 34, rx: 16, fill: p.bodyPrimary },
      // Soft belly/chin patch
      { tag: "ellipse", cx: 32, cy: 44, rx: 14, ry: 7.5, fill: p.faceBg },
      // Specular spot
      { tag: "circle", cx: 21, cy: 24, r: 2.2, fill: p.bodySecondary, opacity: 0.35 },
      { tag: "circle", cx: 43, cy: 24, r: 2.2, fill: p.bodySecondary, opacity: 0.35 },
      ...expressiveEyes(24.5, 39.5, 31.5, 3.2, p.eyeColor),
      ...rosyCheeks(18, 46, 37.5),
      // Big friendly dino smile
      {
        tag: "path",
        d: "M24 39.5 Q32 45 40 39.5",
        fill: "none",
        stroke: p.eyeColor,
        strokeWidth: 2.1,
        strokeLinecap: "round",
      },
    ],
  },
  {
    id: "axolotl-glow",
    defaultColor: "rose",
    render: (p) => [
      // Left 3 feathery gill frills
      {
        tag: "path",
        d: "M15 27 L7 22 M14 34 L6 34 M16 41 L8 45",
        stroke: p.bodySecondary,
        strokeWidth: 4.2,
        strokeLinecap: "round",
      },
      // Right 3 feathery gill frills
      {
        tag: "path",
        d: "M49 27 L57 22 M50 34 L58 34 M48 41 L56 45",
        stroke: p.bodySecondary,
        strokeWidth: 4.2,
        strokeLinecap: "round",
      },
      // Soft round head
      { tag: "ellipse", cx: 32, cy: 35, rx: 18.5, ry: 16.5, fill: p.bodyPrimary },
      // Inner face glow
      { tag: "ellipse", cx: 32, cy: 37, rx: 14.5, ry: 12, fill: p.faceBg, opacity: 0.65 },
      ...expressiveEyes(23.5, 40.5, 33, 3.1, p.eyeColor),
      ...rosyCheeks(18.5, 45.5, 38.5, p.bodySecondary, 0.4),
      // Signature wide joyful axolotl smile
      {
        tag: "path",
        d: "M24.5 39.5 Q32 44.5 39.5 39.5",
        fill: "none",
        stroke: p.eyeColor,
        strokeWidth: 2,
        strokeLinecap: "round",
      },
    ],
  },
  {
    id: "raccoon-sleuth",
    defaultColor: "sky",
    render: (p) => [
      // Round ears with light tips
      { tag: "circle", cx: 16.5, cy: 19, r: 6.5, fill: p.bodySecondary },
      { tag: "circle", cx: 47.5, cy: 19, r: 6.5, fill: p.bodySecondary },
      { tag: "circle", cx: 16.5, cy: 19, r: 3.4, fill: p.faceBg },
      { tag: "circle", cx: 47.5, cy: 19, r: 3.4, fill: p.faceBg },
      // Raccoon head
      { tag: "ellipse", cx: 32, cy: 35, rx: 20, ry: 17, fill: p.bodyPrimary },
      // Bandit eye mask
      {
        tag: "path",
        d: "M13 33 Q20 26 30 31 Q32 32.5 34 31 Q44 26 51 33 Q47 40 37 38 Q32 36.5 27 38 Q17 40 13 33 Z",
        fill: p.bodySecondary,
      },
      // Snout & cheeks
      { tag: "ellipse", cx: 32, cy: 42, rx: 10, ry: 7, fill: p.faceBg },
      // Bright eyes inside mask
      { tag: "circle", cx: 23.5, cy: 33, r: 3.4, fill: WHITE },
      { tag: "circle", cx: 40.5, cy: 33, r: 3.4, fill: WHITE },
      ...expressiveEyes(23.5, 40.5, 33, 2.3, p.eyeColor),
      // Button nose & smile
      { tag: "ellipse", cx: 32, cy: 39.2, rx: 3.1, ry: 2.2, fill: p.eyeColor },
      {
        tag: "path",
        d: "M28.5 43.2 Q32 45.8 35.5 43.2",
        fill: "none",
        stroke: p.eyeColor,
        strokeWidth: 1.8,
        strokeLinecap: "round",
      },
    ],
  },
  {
    id: "bee-worker",
    defaultColor: "emerald",
    render: (p) => [
      // Tiny translucent side wings
      { tag: "ellipse", cx: 12.5, cy: 29, rx: 6.5, ry: 4.5, fill: p.faceBg, opacity: 0.9 },
      { tag: "ellipse", cx: 51.5, cy: 29, rx: 6.5, ry: 4.5, fill: p.faceBg, opacity: 0.9 },
      // Bobble antennas
      {
        tag: "path",
        d: "M26 19 Q23 12 20 11 M38 19 Q41 12 44 11",
        fill: "none",
        stroke: p.eyeColor,
        strokeWidth: 2.2,
        strokeLinecap: "round",
      },
      { tag: "circle", cx: 19.5, cy: 11, r: 2.5, fill: p.bodySecondary },
      { tag: "circle", cx: 44.5, cy: 11, r: 2.5, fill: p.bodySecondary },
      // Round bee body/head
      { tag: "ellipse", cx: 32, cy: 36, rx: 18.5, ry: 17.5, fill: p.bodyPrimary },
      // Crisp bee stripes on crown
      {
        tag: "path",
        d: "M19 25 Q32 21 45 25",
        fill: "none",
        stroke: p.bodySecondary,
        strokeWidth: 3.5,
        strokeLinecap: "round",
      },
      // Soft face area
      { tag: "ellipse", cx: 32, cy: 38.5, rx: 13.5, ry: 10.5, fill: p.faceBg },
      ...expressiveEyes(25, 39, 36.5, 3.1, p.eyeColor),
      ...rosyCheeks(19.5, 44.5, 41),
      // Cheerful smile
      {
        tag: "path",
        d: "M28.5 42.5 Q32 45.8 35.5 42.5",
        fill: "none",
        stroke: p.eyeColor,
        strokeWidth: 1.9,
        strokeLinecap: "round",
      },
    ],
  },
  {
    id: "ghost-whisper",
    defaultColor: "violet",
    render: (p) => [
      // Billowing ghost silhouette
      {
        tag: "path",
        d: "M14 35 C14 21 22 13 32 13 C42 13 50 21 50 35 L50 51 Q45.5 46.5 41 51 Q36.5 46.5 32 51 Q27.5 46.5 23 51 Q18.5 46.5 14 51 Z",
        fill: p.faceBg,
        stroke: p.bodyPrimary,
        strokeWidth: 2.2,
        strokeLinejoin: "round",
      },
      // Inner soft tint
      { tag: "ellipse", cx: 32, cy: 29, rx: 13, ry: 11, fill: p.bodyPrimary, opacity: 0.16 },
      ...expressiveEyes(25, 39, 31, 3.4, p.eyeColor),
      ...rosyCheeks(19.5, 44.5, 36.5, p.accentColor, 0.5),
      // Playful smile
      {
        tag: "path",
        d: "M28.5 38 Q32 41.2 35.5 38",
        fill: "none",
        stroke: p.eyeColor,
        strokeWidth: 2,
        strokeLinecap: "round",
      },
    ],
  },
  {
    id: "whale-nav",
    defaultColor: "sky",
    render: (p) => [
      // Water spout droplets
      {
        tag: "path",
        d: "M32 18 L32 11 M32 12 Q27 8 24 11 M32 12 Q37 8 40 11",
        fill: "none",
        stroke: p.bodySecondary,
        strokeWidth: 2.2,
        strokeLinecap: "round",
      },
      // Side pectoral fins
      { tag: "ellipse", cx: 11, cy: 40, rx: 5, ry: 3.5, fill: p.bodySecondary },
      { tag: "ellipse", cx: 53, cy: 40, rx: 5, ry: 3.5, fill: p.bodySecondary },
      // Sleek whale dome
      { tag: "ellipse", cx: 32, cy: 36, rx: 20, ry: 17.5, fill: p.bodyPrimary },
      // Soft belly patch
      {
        tag: "path",
        d: "M15 41 Q32 36 49 41 Q45 53 32 53.5 Q19 53 15 41 Z",
        fill: p.faceBg,
      },
      // Specular forehead shine
      { tag: "ellipse", cx: 25, cy: 24, rx: 6, ry: 2.3, fill: WHITE, opacity: 0.3 },
      ...expressiveEyes(22, 42, 34, 3, p.eyeColor),
      ...rosyCheeks(18, 46, 38.5),
      // Gentle whale smile
      {
        tag: "path",
        d: "M27 42 Q32 45.5 37 42",
        fill: "none",
        stroke: p.eyeColor,
        strokeWidth: 2,
        strokeLinecap: "round",
      },
    ],
  },
  {
    id: "shiba-butler",
    defaultColor: "orange",
    render: (p) => [
      // Crisp triangular shiba ears
      { tag: "path", d: "M15 28 L15 12 L27 20 Z", fill: p.bodyPrimary },
      { tag: "path", d: "M49 28 L49 12 L37 20 Z", fill: p.bodyPrimary },
      { tag: "path", d: "M17.5 25 L17.5 16.5 L24 20.5 Z", fill: p.faceBg },
      { tag: "path", d: "M46.5 25 L46.5 16.5 L40 20.5 Z", fill: p.faceBg },
      // Round shiba head
      { tag: "ellipse", cx: 32, cy: 36, rx: 20, ry: 17, fill: p.bodyPrimary },
      // Signature cream shiba cheek mask
      {
        tag: "path",
        d: "M14 39 Q21 31 32 37 Q43 31 50 39 Q47 52 32 52.5 Q17 52 14 39 Z",
        fill: p.faceBg,
      },
      // Iconic shiba eyebrow dots
      { tag: "ellipse", cx: 24.5, cy: 26.5, rx: 2.4, ry: 1.5, fill: p.faceBg },
      { tag: "ellipse", cx: 39.5, cy: 26.5, rx: 2.4, ry: 1.5, fill: p.faceBg },
      ...expressiveEyes(24, 40, 32.5, 3, p.eyeColor),
      ...rosyCheeks(18.5, 45.5, 39),
      // Nose & smile
      { tag: "ellipse", cx: 32, cy: 38.2, rx: 3.1, ry: 2.2, fill: p.eyeColor },
      {
        tag: "path",
        d: "M28 42.5 Q30 44.8 32 42.5 Q34 44.8 36 42.5",
        fill: "none",
        stroke: p.eyeColor,
        strokeWidth: 1.8,
        strokeLinecap: "round",
      },
    ],
  },
  {
    id: "chameleon-lens",
    defaultColor: "lime",
    render: (p) => [
      // Casque crest
      { tag: "path", d: "M22 20 Q32 8 42 20 Z", fill: p.bodySecondary },
      // Head
      { tag: "ellipse", cx: 32, cy: 35, rx: 19.5, ry: 17, fill: p.bodyPrimary },
      // Soft jaw highlight
      { tag: "ellipse", cx: 32, cy: 44, rx: 13.5, ry: 6.5, fill: p.faceBg, opacity: 0.8 },
      // Signature ringed turret eyes
      { tag: "circle", cx: 22.5, cy: 31.5, r: 7.5, fill: p.bodySecondary },
      { tag: "circle", cx: 41.5, cy: 31.5, r: 7.5, fill: p.bodySecondary },
      { tag: "circle", cx: 22.5, cy: 31.5, r: 5.2, fill: p.faceBg },
      { tag: "circle", cx: 41.5, cy: 31.5, r: 5.2, fill: p.faceBg },
      ...expressiveEyes(22.5, 41.5, 31.5, 2.9, p.eyeColor),
      ...rosyCheeks(17.5, 46.5, 40, p.accentColor, 0.4),
      // Curious smile
      {
        tag: "path",
        d: "M26.5 42.5 Q32 45.8 37.5 42.5",
        fill: "none",
        stroke: p.eyeColor,
        strokeWidth: 2,
        strokeLinecap: "round",
      },
    ],
  },
];

const BOT_MASCOT_MAP: ReadonlyMap<BotMascotId, BotMascotDefinition> = new Map(
  BOT_MASCOTS.map((mascot) => [mascot.id, mascot] as const),
);

export const BOT_MASCOT_ACCESSORY_IDS = [
  "none",
  "glasses",
  "hardhat",
  "bowtie",
  "headset",
  "crown",
  "shield",
  "visor",
  "sprout",
  "wrench",
] as const;

export type BotMascotAccessory = (typeof BOT_MASCOT_ACCESSORY_IDS)[number];

export interface BotMascotAccessoryDefinition {
  readonly id: BotMascotAccessory;
  readonly render: (palette: BotAvatarPalette) => ReadonlyArray<BotAvatarSvgShape>;
}

export const BOT_MASCOT_ACCESSORIES: ReadonlyArray<BotMascotAccessoryDefinition> = [
  {
    id: "none",
    render: () => [],
  },
  {
    id: "glasses",
    render: (p) => [
      {
        tag: "rect",
        x: 16.5,
        y: 26.5,
        width: 12.5,
        height: 10.5,
        rx: 4.5,
        fill: WHITE,
        opacity: 0.22,
        stroke: p.eyeColor,
        strokeWidth: 2.1,
      },
      {
        tag: "rect",
        x: 35,
        y: 26.5,
        width: 12.5,
        height: 10.5,
        rx: 4.5,
        fill: WHITE,
        opacity: 0.22,
        stroke: p.eyeColor,
        strokeWidth: 2.1,
      },
      {
        tag: "path",
        d: "M29 31.5 L35 31.5",
        stroke: p.eyeColor,
        strokeWidth: 2.1,
        strokeLinecap: "round",
      },
    ],
  },
  {
    id: "hardhat",
    render: () => [
      { tag: "path", d: "M16 20 C16 11 23 7 32 7 C41 7 48 11 48 20 Z", fill: "#facc15" },
      { tag: "rect", x: 29.5, y: 7.5, width: 5, height: 11, rx: 2, fill: "#eab308" },
      { tag: "rect", x: 13, y: 18.5, width: 38, height: 4.2, rx: 2.1, fill: "#eab308" },
    ],
  },
  {
    id: "bowtie",
    render: (p) => [
      { tag: "path", d: "M21 51 L31 55.5 L21 60 Z", fill: p.accentColor },
      { tag: "path", d: "M43 51 L33 55.5 L43 60 Z", fill: p.accentColor },
      { tag: "circle", cx: 32, cy: 55.5, r: 2.6, fill: p.bodySecondary },
    ],
  },
  {
    id: "headset",
    render: (p) => [
      {
        tag: "path",
        d: "M13 31 C13 15 22 10 32 10 C42 10 51 15 51 31",
        fill: "none",
        stroke: p.eyeColor,
        strokeWidth: 2.6,
        strokeLinecap: "round",
      },
      { tag: "rect", x: 9.5, y: 27, width: 5.5, height: 11, rx: 2.75, fill: p.eyeColor },
      { tag: "rect", x: 49, y: 27, width: 5.5, height: 11, rx: 2.75, fill: p.eyeColor },
      {
        tag: "path",
        d: "M51 38 Q48 45 38 45",
        fill: "none",
        stroke: p.eyeColor,
        strokeWidth: 2,
        strokeLinecap: "round",
      },
      { tag: "circle", cx: 37.5, cy: 45, r: 2.2, fill: p.accentColor },
    ],
  },
  {
    id: "crown",
    render: () => [
      {
        tag: "path",
        d: "M20 19 L18 9 L26 14 L32 7 L38 14 L46 9 L44 19 Z",
        fill: "#fbbf24",
        stroke: "#d97706",
        strokeWidth: 1.4,
        strokeLinejoin: "round",
      },
      { tag: "circle", cx: 32, cy: 14.5, r: 1.6, fill: "#f43f5e" },
      { tag: "circle", cx: 24.5, cy: 15.5, r: 1.3, fill: "#38bdf8" },
      { tag: "circle", cx: 39.5, cy: 15.5, r: 1.3, fill: "#38bdf8" },
    ],
  },
  {
    id: "shield",
    render: (p) => [
      {
        tag: "path",
        d: "M46 44 L53 41.5 L60 44 L60 51.5 C60 56 56.5 59.2 53 60.8 C49.5 59.2 46 56 46 51.5 Z",
        fill: p.bodySecondary,
        stroke: WHITE,
        strokeWidth: 1.5,
        strokeLinejoin: "round",
      },
      {
        tag: "path",
        d: "M50 51.5 L52.3 53.8 L56.5 49",
        fill: "none",
        stroke: WHITE,
        strokeWidth: 1.9,
        strokeLinecap: "round",
        strokeLinejoin: "round",
      },
    ],
  },
  {
    id: "visor",
    render: (p) => [
      {
        tag: "rect",
        x: 15,
        y: 26,
        width: 34,
        height: 11,
        rx: 5.5,
        fill: p.eyeColor,
        opacity: 0.78,
        stroke: p.accentColor,
        strokeWidth: 1.6,
      },
      {
        tag: "path",
        d: "M20 29.5 L28 29.5",
        stroke: WHITE,
        strokeWidth: 2,
        strokeLinecap: "round",
        opacity: 0.7,
      },
    ],
  },
  {
    id: "sprout",
    render: () => [
      {
        tag: "path",
        d: "M32 18 L32 10",
        stroke: "#16a34a",
        strokeWidth: 2.4,
        strokeLinecap: "round",
      },
      {
        tag: "path",
        d: "M32 12 C25 11 23 6 28 5 C31 5 32 8 32 12 Z",
        fill: "#4ade80",
      },
      {
        tag: "path",
        d: "M32 12 C39 11 41 6 36 5 C33 5 32 8 32 12 Z",
        fill: "#22c55e",
      },
    ],
  },
  {
    id: "wrench",
    render: (p) => [
      {
        tag: "circle",
        cx: 52.5,
        cy: 52.5,
        r: 8.5,
        fill: p.bodySecondary,
        stroke: WHITE,
        strokeWidth: 1.5,
      },
      {
        tag: "path",
        d: "M48.5 56.5 L53.5 51.5 M53.5 51.5 A3 3 0 1 1 56.5 48.5 L54.5 50.5 L55.5 51.5 L57.5 49.5",
        fill: "none",
        stroke: WHITE,
        strokeWidth: 2,
        strokeLinecap: "round",
        strokeLinejoin: "round",
      },
    ],
  },
];

const BOT_MASCOT_ACCESSORY_MAP: ReadonlyMap<BotMascotAccessory, BotMascotAccessoryDefinition> =
  new Map(BOT_MASCOT_ACCESSORIES.map((accessory) => [accessory.id, accessory] as const));

function isBotAvatarColor(value: string): value is BotAvatarColor {
  return Object.prototype.hasOwnProperty.call(BOT_AVATAR_COLORS, value);
}

function isBotMascotId(value: string): value is BotMascotId {
  return BOT_MASCOT_MAP.has(value as BotMascotId);
}

function isBotMascotAccessory(value: string): value is BotMascotAccessory {
  return BOT_MASCOT_ACCESSORY_MAP.has(value as BotMascotAccessory);
}

export function getBotAvatarPalette(color: BotAvatarColor): BotAvatarPalette {
  return BOT_AVATAR_COLORS[color] ?? BOT_AVATAR_COLORS.sky;
}

export function getBotMascotDefinition(mascotId: BotMascotId): BotMascotDefinition {
  return BOT_MASCOT_MAP.get(mascotId) ?? BOT_MASCOTS[0]!;
}

export function getBotMascotAccessoryDefinition(
  accessory: BotMascotAccessory,
): BotMascotAccessoryDefinition {
  return BOT_MASCOT_ACCESSORY_MAP.get(accessory) ?? BOT_MASCOT_ACCESSORIES[0]!;
}

export function getBotMascotShapes(
  mascotId: BotMascotId,
  color: BotAvatarColor,
  accessory: BotMascotAccessory = "none",
): ReadonlyArray<BotAvatarSvgShape> {
  const palette = getBotAvatarPalette(color);
  const mascotShapes = getBotMascotDefinition(mascotId).render(palette);
  if (accessory === "none") return mascotShapes;
  const accessoryShapes = getBotMascotAccessoryDefinition(accessory).render(palette);
  return [...mascotShapes, ...accessoryShapes];
}

export function getBotThemedAvatarShapes(
  themeId: BotThemedAvatarThemeId,
  characterId: string,
  color: BotAvatarColor,
): { readonly shapes: ReadonlyArray<BotAvatarSvgShape>; readonly pixelated: boolean } {
  return getBotThemedAvatarRenderData(themeId, characterId, getBotAvatarPalette(color));
}

export type BotAvatarSpec =
  | {
      readonly kind: "mascot";
      readonly mascotId: BotMascotId;
      readonly color: BotAvatarColor;
      readonly accessory: BotMascotAccessory;
    }
  | {
      readonly kind: "themed";
      readonly themeId: BotThemedAvatarThemeId;
      readonly characterId: string;
      readonly color: BotAvatarColor;
    }
  | {
      readonly kind: "image";
      readonly url: string;
    }
  | {
      readonly kind: "lucide";
      readonly iconName: string;
      readonly color: BotAvatarColor;
    }
  | {
      readonly kind: "emoji";
      readonly emoji: string;
      readonly color?: BotAvatarColor;
    }
  | {
      readonly kind: "monogram";
      readonly text: string;
      readonly color: BotAvatarColor;
    };

const SAFE_RASTER_DATA_IMAGE_PATTERN =
  /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;
const SAFE_HTTP_OR_RELATIVE_IMAGE_PATTERN = /^(?:https?:\/\/|\/)/i;
const UNSAFE_PROTOCOL_PATTERN = /^(?:javascript|vbscript|data):/i;

export function parseBotAvatar(avatar: string | undefined | null): BotAvatarSpec | null {
  if (avatar === undefined || avatar === null) return null;
  const trimmed = avatar.trim();
  if (trimmed.length === 0) return null;

  if (trimmed.startsWith("mascot:")) {
    const parts = trimmed.split(":");
    const rawMascot = parts[1] ?? "";
    const rawColor = parts[2] ?? "";
    const rawAccessory = parts[3] ?? "none";
    const mascotId: BotMascotId = isBotMascotId(rawMascot) ? rawMascot : "orb-bot";
    const color: BotAvatarColor = isBotAvatarColor(rawColor) ? rawColor : "sky";
    const accessory: BotMascotAccessory = isBotMascotAccessory(rawAccessory)
      ? rawAccessory
      : "none";
    return { kind: "mascot", mascotId, color, accessory };
  }

  if (trimmed.startsWith("theme:")) {
    const parts = trimmed.split(":");
    const rawTheme = parts[1] ?? "";
    const rawCharacter = parts[2] ?? "";
    const rawColor = parts[3] ?? "";
    const themeId: BotThemedAvatarThemeId = isBotThemedAvatarThemeId(rawTheme)
      ? rawTheme
      : "gba-trainers";
    const character = getBotThemedAvatarDefinition(themeId, rawCharacter);
    const color: BotAvatarColor = isBotAvatarColor(rawColor) ? rawColor : character.defaultColor;
    return { kind: "themed", themeId, characterId: character.id, color };
  }

  if (trimmed.startsWith("lucide:")) {
    const parts = trimmed.split(":");
    const iconName = (parts[1] ?? "").trim();
    if (iconName.length === 0) return null;
    const rawColor = parts[2] ?? "";
    const color: BotAvatarColor = isBotAvatarColor(rawColor) ? rawColor : "sky";
    return { kind: "lucide", iconName, color };
  }

  if (trimmed.startsWith("monogram:")) {
    const parts = trimmed.split(":");
    const text = (parts[1] ?? "").trim().slice(0, 3).toUpperCase();
    if (text.length === 0) return null;
    const rawColor = parts[2] ?? "";
    const color: BotAvatarColor = isBotAvatarColor(rawColor) ? rawColor : "sky";
    return { kind: "monogram", text, color };
  }

  if (trimmed.startsWith("emoji:")) {
    const rest = trimmed.slice("emoji:".length);
    const lastColon = rest.lastIndexOf(":");
    if (lastColon > 0) {
      const maybeColor = rest.slice(lastColon + 1);
      const maybeEmoji = rest.slice(0, lastColon).trim();
      if (isBotAvatarColor(maybeColor) && maybeEmoji.length > 0) {
        return { kind: "emoji", emoji: maybeEmoji, color: maybeColor };
      }
    }
    const emoji = rest.trim();
    if (emoji.length === 0) return null;
    return { kind: "emoji", emoji };
  }

  if (SAFE_RASTER_DATA_IMAGE_PATTERN.test(trimmed)) {
    return { kind: "image", url: trimmed };
  }

  if (SAFE_HTTP_OR_RELATIVE_IMAGE_PATTERN.test(trimmed)) {
    return { kind: "image", url: trimmed };
  }

  if (UNSAFE_PROTOCOL_PATTERN.test(trimmed)) {
    return null;
  }

  return { kind: "emoji", emoji: trimmed };
}

export function formatBotAvatar(spec: BotAvatarSpec): string {
  switch (spec.kind) {
    case "mascot":
      return spec.accessory === "none"
        ? `mascot:${spec.mascotId}:${spec.color}`
        : `mascot:${spec.mascotId}:${spec.color}:${spec.accessory}`;
    case "themed":
      return `theme:${spec.themeId}:${spec.characterId}:${spec.color}`;
    case "image":
      return spec.url;
    case "lucide":
      return `lucide:${spec.iconName}:${spec.color}`;
    case "emoji":
      return spec.color === undefined ? `emoji:${spec.emoji}` : `emoji:${spec.emoji}:${spec.color}`;
    case "monogram":
      return `monogram:${spec.text.trim().slice(0, 3).toUpperCase()}:${spec.color}`;
  }
}

function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function resolveBotAvatarSeedKey(seed: {
  readonly id?: string | undefined;
  readonly slug?: string | undefined;
  readonly name?: string | undefined;
}): string {
  return (
    (seed.id && seed.id.trim().length > 0 ? seed.id.trim() : undefined) ??
    (seed.slug && seed.slug.trim().length > 0 ? seed.slug.trim() : undefined) ??
    (seed.name && seed.name.trim().length > 0 ? seed.name.trim() : undefined) ??
    "bot"
  );
}

export function deriveDefaultBotMascotSpec(seed: {
  readonly id?: string | undefined;
  readonly slug?: string | undefined;
  readonly name?: string | undefined;
}): Extract<BotAvatarSpec, { readonly kind: "mascot" }> {
  const key = resolveBotAvatarSeedKey(seed);
  const mascotHash = fnv1a32(key);
  const colorHash = fnv1a32(`${key}::palette`);
  const mascotId = BOT_MASCOT_IDS[mascotHash % BOT_MASCOT_IDS.length]!;
  const color = BOT_AVATAR_COLOR_IDS[colorHash % BOT_AVATAR_COLOR_IDS.length]!;
  return { kind: "mascot", mascotId, color, accessory: "none" };
}

export function deriveDefaultBotAvatarSpec(
  seed: {
    readonly id?: string | undefined;
    readonly slug?: string | undefined;
    readonly name?: string | undefined;
  },
  theme: BotAvatarThemeId = "mascots",
): BotAvatarSpec {
  if (theme === "mascots") {
    return deriveDefaultBotMascotSpec(seed);
  }
  const key = resolveBotAvatarSeedKey(seed);
  const characters = getBotAvatarThemeCharacters(theme);
  const character = characters[fnv1a32(key) % characters.length]!;
  if (theme === "minimal-geo") {
    const color = BOT_AVATAR_COLOR_IDS[fnv1a32(`${key}::palette`) % BOT_AVATAR_COLOR_IDS.length]!;
    return { kind: "themed", themeId: theme, characterId: character.id, color };
  }
  return {
    kind: "themed",
    themeId: theme,
    characterId: character.id,
    color: character.defaultColor,
  };
}

export interface ResolveBotAvatarOptions {
  readonly theme?: BotAvatarThemeId | undefined;
  readonly adaptTemplateDefaults?: boolean | undefined;
}

export function resolveBotAvatarSpec(
  bot: {
    readonly id?: string | undefined;
    readonly slug?: string | undefined;
    readonly name?: string | undefined;
    readonly avatar?: string | null | undefined;
  },
  options?: ResolveBotAvatarOptions,
): BotAvatarSpec {
  const theme = options?.theme;
  if (theme === undefined) {
    return parseBotAvatar(bot.avatar) ?? deriveDefaultBotMascotSpec(bot);
  }
  const trimmed = bot.avatar?.trim() ?? "";
  if (trimmed.length === 0) {
    return deriveDefaultBotAvatarSpec(bot, theme);
  }
  if (options?.adaptTemplateDefaults !== false && theme !== "mascots") {
    const mappedCharacterId = BUILT_IN_TEMPLATE_AVATAR_THEME_MAP[trimmed]?.[theme];
    if (mappedCharacterId !== undefined) {
      const character = getBotThemedAvatarDefinition(theme, mappedCharacterId);
      return {
        kind: "themed",
        themeId: theme,
        characterId: character.id,
        color: character.defaultColor,
      };
    }
  }
  return parseBotAvatar(trimmed) ?? deriveDefaultBotAvatarSpec(bot, theme);
}
