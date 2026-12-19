import type { BotAvatarColor, BotAvatarPalette, BotAvatarSvgShape } from "./botAvatars.ts";

export const BOT_AVATAR_THEME_IDS = [
  "gba-trainers",
  "pixel-rpg",
  "mascots",
  "minimal-geo",
] as const;

export type BotAvatarThemeId = (typeof BOT_AVATAR_THEME_IDS)[number];

export type BotThemedAvatarThemeId = Exclude<BotAvatarThemeId, "mascots">;

const BOT_THEMED_AVATAR_THEME_IDS = [
  "gba-trainers",
  "pixel-rpg",
  "minimal-geo",
] as const satisfies ReadonlyArray<BotThemedAvatarThemeId>;

export const DEFAULT_BOT_AVATAR_THEME: BotAvatarThemeId = "gba-trainers";

export interface BotThemedAvatarCharacter {
  readonly id: string;
  readonly themeId: BotThemedAvatarThemeId;
  readonly defaultColor: BotAvatarColor;
  readonly pixelated: boolean;
  readonly render: (palette: BotAvatarPalette) => ReadonlyArray<BotAvatarSvgShape>;
}

const PIXEL_CELL = 4; // 16x16 grid -> 64x64 viewBox

/** Compile a 16x16 ASCII pixel grid into horizontally run-length merged SVG rects. */
function compilePixelGrid(
  rows: ReadonlyArray<string>,
  palette: Readonly<Record<string, string>>,
): ReadonlyArray<BotAvatarSvgShape> {
  const shapes: Array<BotAvatarSvgShape> = [];
  for (let y = 0; y < rows.length; y += 1) {
    const row = rows[y]!;
    let x = 0;
    while (x < row.length) {
      const ch = row[x]!;
      if (ch === "." || ch === " ") {
        x += 1;
        continue;
      }
      const fill = palette[ch];
      if (fill === undefined) {
        x += 1;
        continue;
      }
      let end = x + 1;
      while (end < row.length && row[end] === ch) {
        end += 1;
      }
      shapes.push({
        tag: "rect",
        x: x * PIXEL_CELL,
        y: y * PIXEL_CELL,
        width: (end - x) * PIXEL_CELL,
        height: PIXEL_CELL,
        fill,
      });
      x = end;
    }
  }
  return shapes;
}

const BASE_SKIN = {
  k: "#1c1b29",
  s: "#f7cfa8",
  d: "#d99f72",
  w: "#ffffff",
  e: "#1e2238",
  p: "#f29ca3",
} as const;

const GBA_TRAINER_CHARACTERS: ReadonlyArray<BotThemedAvatarCharacter> = [
  {
    id: "red",
    themeId: "gba-trainers",
    defaultColor: "rose",
    pixelated: true,
    render: () =>
      compilePixelGrid(
        [
          ".....kkkkkk.....",
          "...kkrrrrrrkk...",
          "..krrwwwwwwrrk..",
          "..krrwwrrwwrrk..",
          ".krrrrrrrrrrrrk.",
          ".kwwkkkkkkkkwwk.",
          "..kkhhkhhkhhkk..",
          "..khsssssssssk..",
          "..khswessweshk..",
          "..khseesseeshk..",
          "...ksspssspsk...",
          "....kddddddk....",
          "..kkwkkkkkkwkk..",
          ".krrrwrrrrwrrrk.",
          ".krrrwrrrrwrrrk.",
          ".krrrwrrrrwrrrk.",
        ],
        {
          ...BASE_SKIN,
          r: "#dc2626",
          h: "#262837",
        },
      ),
  },
  {
    id: "blue",
    themeId: "gba-trainers",
    defaultColor: "emerald",
    pixelated: true,
    render: () =>
      compilePixelGrid(
        [
          "..k...kkkk...k..",
          "..khkkhhhhkkhk..",
          ".khhHHhhhhHHhhk.",
          ".khHHhhhhhhHHhk.",
          "..khhkhhhhkhhk..",
          "..khskhshshkhk..",
          "..khsssssssssk..",
          "..khswessweshk..",
          "..khseesseeshk..",
          "...ksspssspsk...",
          "....kddddddk....",
          "...kktkggktkk...",
          "..ktttkgkgtttk..",
          ".kttttkkkkttttk.",
          ".kttttttttttttk.",
          ".kTTttttttttTTk.",
        ],
        {
          ...BASE_SKIN,
          h: "#854d27",
          H: "#b46936",
          t: "#4338ca",
          T: "#312e81",
          g: "#facc15",
        },
      ),
  },
  {
    id: "leaf",
    themeId: "gba-trainers",
    defaultColor: "teal",
    pixelated: true,
    render: () =>
      compilePixelGrid(
        [
          "....kkkkkkkk....",
          "..kkwwwwwwwwkk..",
          ".kwwwwwrrwwwwwk.",
          ".kwwwwrrrrwwwwk.",
          "kwwwwwwwwwwwwwwk",
          ".kkhhkhshhkhhkk.",
          ".khhsssssssshhk.",
          ".khhswessweshhk.",
          ".khhseesseeshhk.",
          ".khhsspssspshhk.",
          "..khhddddddhhk..",
          "...kkckkkckk....",
          "..kccccwwcccck..",
          ".kcccccrcccccCk.",
          ".kcccccccccccCk.",
          ".kCCccccccccCCk.",
        ],
        {
          ...BASE_SKIN,
          h: "#7c4a2d",
          r: "#ef4444",
          c: "#14b8a6",
          C: "#0f766e",
        },
      ),
  },
  {
    id: "misty",
    themeId: "gba-trainers",
    defaultColor: "amber",
    pixelated: true,
    render: () =>
      compilePixelGrid(
        [
          ".....kkkkkk..kk.",
          "...kkooooookoOk.",
          "..kooOOooOokoOk.",
          "..koOOooooOkook.",
          "..kookyooookok..",
          "..koskhshhskk...",
          "..kossssssssk...",
          "..koswesswesok..",
          "..koseesseesok..",
          "...ksspssspsk...",
          "....kddddddk....",
          "...kryyyyyyrk...",
          "..krrkyyyykrkk..",
          ".kssryyyyyyrssk.",
          ".kssryyyyyyrssk.",
          ".kssryyyyyyrssk.",
        ],
        {
          ...BASE_SKIN,
          o: "#ea580c",
          O: "#fb923c",
          y: "#facc15",
          r: "#dc2626",
        },
      ),
  },
  {
    id: "brock",
    themeId: "gba-trainers",
    defaultColor: "orange",
    pixelated: true,
    render: () =>
      compilePixelGrid(
        [
          "..k..k.kk.k..k..",
          ".khkkhhkkhhkkhk.",
          ".khhhhhhhhhhhhk.",
          "khhHhhhhhhhhHhhk",
          ".khhHhhhhhhHhhk.",
          "..khddddddddhk..",
          "..kdddddssdddk..",
          "..kddkksskkddk..",
          "..kddssssssddk..",
          "...kddssssddk...",
          "....kddddddk....",
          "..kggkooookggk..",
          ".kggGkoOOokGggk.",
          ".kggGkOOOOkgGgk.",
          ".kggGkoOOokgGgk.",
          ".kggGkOOOOkgGgk.",
        ],
        {
          ...BASE_SKIN,
          s: "#c68b59",
          d: "#a1683a",
          h: "#4b2e19",
          H: "#6b4226",
          g: "#657d3b",
          G: "#4c5f2b",
          o: "#f97316",
          O: "#fb923c",
        },
      ),
  },
  {
    id: "ethan",
    themeId: "gba-trainers",
    defaultColor: "amber",
    pixelated: true,
    render: () =>
      compilePixelGrid(
        [
          "....kkkkkkkk....",
          "..kkggggggggkk..",
          ".kggkkkkggggggk.",
          ".kgkWWWWkgggggk.",
          ".kgkkkkkggggggkk",
          ".khhkkkkkkkkhkk.",
          ".khhsssssssshhk.",
          ".khhswessweshhk.",
          ".khhseesseeshhk.",
          "..ksspssspsk....",
          "...kddddddk.....",
          "..krrkkkkrrk....",
          ".krrrkkkkrrrk...",
          ".krggkrrkgggrk..",
          ".krrrkrrkrrrrk..",
          ".kRRrkRRkrrRRk..",
        ],
        {
          ...BASE_SKIN,
          g: "#facc15",
          W: "#fef9c3",
          h: "#1e293b",
          r: "#dc2626",
          R: "#991b1b",
        },
      ),
  },
  {
    id: "brendan",
    themeId: "gba-trainers",
    defaultColor: "rose",
    pixelated: true,
    render: () =>
      compilePixelGrid(
        [
          "....kkkkkkkk....",
          "..kkwwwwwwwwkk..",
          ".kwwwwwwwwwwwwk.",
          ".kggwwggggwwggk.",
          ".kggggggggggggk.",
          "..khhkkkkkkhhk..",
          "..khsssssssssk..",
          "..khswessweshk..",
          "..khseesseeshk..",
          "..khsspssspshk..",
          "...kkddddddkk...",
          "..krrkkkkkkrrk..",
          ".krrrkBBBBkrrrk.",
          ".krrrkBrrBkrrrk.",
          ".krrrkBrrBkrrrk.",
          ".kRRrkBBBBkRRRk.",
        ],
        {
          ...BASE_SKIN,
          g: "#16a34a",
          h: "#27272a",
          r: "#ef4444",
          R: "#b91c1c",
          B: "#1e293b",
        },
      ),
  },
  {
    id: "may",
    themeId: "gba-trainers",
    defaultColor: "orange",
    pixelated: true,
    render: () =>
      compilePixelGrid(
        [
          "...kk.kkkk.kk...",
          "..krrkrrrrkrrk..",
          "..krrrrrrrrrrk..",
          "..krrwwwwwwrrk..",
          "..krrrrwwrrrrk..",
          ".khhkhshshkhhk..",
          ".khhsssssssshhk.",
          ".khhswessweshhk.",
          ".khhseesseeshhk.",
          "..khhsspssphhk..",
          "...kkddddddkk...",
          "..krrkwwwwkrrk..",
          ".krrrkwbbwkrrrk.",
          ".krrrkwbbwkrrrk.",
          ".kRRrkwwwwkRRRk.",
          ".kRRrkkkkkkrRRk.",
        ],
        {
          ...BASE_SKIN,
          r: "#ef4444",
          R: "#b91c1c",
          h: "#78350f",
          b: "#2563eb",
        },
      ),
  },
  {
    id: "steven",
    themeId: "gba-trainers",
    defaultColor: "sky",
    pixelated: true,
    render: () =>
      compilePixelGrid(
        [
          "....kkkkkkkk....",
          "..kkSSSSSSSSkk..",
          ".kSSccccccccSSk.",
          ".kSccSSccSSccSk.",
          ".kccSssccssScck.",
          ".kccsssssssscck.",
          "..kcswesswesck..",
          "..kcseesseesck..",
          "...kssssssssk...",
          "....kddddddk....",
          "...kNwkkkkwNk...",
          "..kNNwkrwrwNNk..",
          ".kNNNwkrkrwNNNk.",
          ".kNNNNkrrkNNNNk.",
          ".kNNNNkwwkNNNNk.",
          ".kNNNkkkkkkNNNk.",
        ],
        {
          ...BASE_SKIN,
          c: "#94a3b8",
          S: "#e2e8f0",
          N: "#1e3a5f",
          r: "#dc2626",
        },
      ),
  },
  {
    id: "cynthia",
    themeId: "gba-trainers",
    defaultColor: "indigo",
    pixelated: true,
    render: () =>
      compilePixelGrid(
        [
          "....kkkkkkkk....",
          "..kkyyyyyyyyyk..",
          ".kykkgyyyygkkyk.",
          ".kykyYYYYYYykyk.",
          ".kyyyYYYYYYyyyk.",
          ".kyyyhshsshyyyk.",
          ".kyyyssssssyyyk.",
          ".kyyswesswesyyk.",
          ".kyyseesseesyyk.",
          ".kyyysspsssyyyk.",
          ".kyyyddddddyyyk.",
          ".kykBBkwwkBBkyk.",
          ".kyBBBBkkBBBByk.",
          ".kBBBBBBBBBBBBk.",
          ".kBBgBBBBBBgBBk.",
          ".kBBBBBBBBBBBBk.",
        ],
        {
          ...BASE_SKIN,
          y: "#eab308",
          Y: "#fde047",
          g: "#f59e0b",
          h: "#ca8a04",
          B: "#1f2433",
        },
      ),
  },
  {
    id: "dawn",
    themeId: "gba-trainers",
    defaultColor: "fuchsia",
    pixelated: true,
    render: () =>
      compilePixelGrid(
        [
          ".....kkkkkk.....",
          "...kkwwwwwwkk...",
          "..kwwwwppwwwwk..",
          "..kwwwppppwwwk..",
          "..kwwwwppwwwwk..",
          ".kbbkgkkkkkgkbbk",
          ".kbkssssssssskbk",
          ".kbkswesswesskbk",
          ".kbkseesseesskbk",
          ".kbksspssspsskbk",
          "..kkbddddddbbkk.",
          "..kppppppppppk..",
          ".kBBBppppppBBBk.",
          ".kBBBBppppBBBBk.",
          ".kBBBBBBBBBBBBk.",
          ".kBBBBBBBBBBBBk.",
        ],
        {
          ...BASE_SKIN,
          b: "#1d4ed8",
          g: "#facc15",
          p: "#ec4899",
          B: "#1e293b",
        },
      ),
  },
  {
    id: "n",
    themeId: "gba-trainers",
    defaultColor: "emerald",
    pixelated: true,
    render: () =>
      compilePixelGrid(
        [
          "....kkkkkkkk....",
          "..kkwwwwwwwwkk..",
          ".kwwkkkkkkkkwwk.",
          ".kwwkBBBBBBkwwk.",
          ".kggkkkkkkkkggkk",
          ".kgggssssssgggk.",
          ".kggswesswesggk.",
          ".kggseesseesggk.",
          ".kgggssssssgggk.",
          ".kgggddddddgggk.",
          ".kggkwwwwwwkggk.",
          ".kgkwwcwwcwwkgk.",
          ".kgkwwkggkwwkgk.",
          "..kkwwwkkwwwkk..",
          "..kwwwwwwwwwwk..",
          "..kBBBBBBBBBBk..",
        ],
        {
          ...BASE_SKIN,
          g: "#10b981",
          B: "#1f2937",
          c: "#94a3b8",
        },
      ),
  },
  {
    id: "lillie",
    themeId: "gba-trainers",
    defaultColor: "cyan",
    pixelated: true,
    render: () =>
      compilePixelGrid(
        [
          "....kkkkkkkk....",
          "..kkwwwwwwwwkk..",
          ".kwwccccccccwwk.",
          ".kwwwwwwwwwwwwk.",
          "kwwwwwwwwwwwwwwk",
          ".kYYyssssssyYYk.",
          ".kYYswesswesYYk.",
          ".kYYseesseesYYk.",
          ".kYYsspssspsYYk.",
          ".kYYyddddddyYYk.",
          "..kYYwwwwwwYYk..",
          "..kYYwccccwYYk..",
          ".kYYwwwwwwwwYYk.",
          ".kYwwwwwwwwwwYk.",
          ".kYwwwwwwwwwwYk.",
          ".kYwwwccccwwwYk.",
        ],
        {
          ...BASE_SKIN,
          c: "#38bdf8",
          Y: "#fef08a",
          y: "#fde047",
        },
      ),
  },
  {
    id: "lance",
    themeId: "gba-trainers",
    defaultColor: "rose",
    pixelated: true,
    render: () =>
      compilePixelGrid(
        [
          ".k...kk..kk...k.",
          ".krkkrrkkrrkkrk.",
          ".krrRRrrrrRRrrk.",
          "..krrrrrrrrrrk..",
          "..krrkrssrkrrk..",
          "..krrssssssrrk..",
          "..krswesswesrk..",
          "..krseesseesrk..",
          "...kssddddssk...",
          "..krkkddddkkrk..",
          ".krrkBkkkkBkrrk.",
          ".krrkBByyBBkrrk.",
          ".krrkBBBBBBkrrk.",
          ".kRRkBBggBBkRRk.",
          ".kRRkBBBBBBkRRk.",
          ".kRRkBBBBBBkRRk.",
        ],
        {
          ...BASE_SKIN,
          r: "#dc2626",
          R: "#991b1b",
          B: "#1e3a5f",
          y: "#facc15",
          g: "#f59e0b",
        },
      ),
  },
  {
    id: "oak",
    themeId: "gba-trainers",
    defaultColor: "slate",
    pixelated: true,
    render: () =>
      compilePixelGrid(
        [
          "...kkkkkkkkkk...",
          "..kggggggggggk..",
          ".kggGGggggGGggk.",
          ".kggGggggggGggk.",
          "..kggggggggggk..",
          "..kgdssssssdgk..",
          "..kgskekkkekgk..",
          "..kgssssssssgk..",
          "..kgssddddssgk..",
          "...ksdssssdsk...",
          "....kddddddk....",
          "..kwwkmmmmkwwk..",
          ".kwwwkmmmmkwwwk.",
          ".kwwwkwwwwkwwwk.",
          ".kwwwkwwwwkwwwk.",
          ".kWWwkwwwwkwWWk.",
        ],
        {
          ...BASE_SKIN,
          g: "#9ca3af",
          G: "#d1d5db",
          W: "#e2e8f0",
          m: "#9f1239",
        },
      ),
  },
  {
    id: "rocket",
    themeId: "gba-trainers",
    defaultColor: "violet",
    pixelated: true,
    render: () =>
      compilePixelGrid(
        [
          "....kkkkkkkk....",
          "..kkBBBBBBBBkk..",
          ".kBBBBBBBBBBBBk.",
          ".kBBrrrrrrrrBBk.",
          "kBBBBBBBBBBBBBBk",
          ".kBkkkkkkkkkkBk.",
          "..kksssssssskk..",
          "..ksswesswessk..",
          "..ksseesseessk..",
          "...kssddddssk...",
          "....kddddddk....",
          "..kBBBBrrBBBBk..",
          ".kBBBBrBBrBBBBk.",
          ".kBBBBrrrBBBBBk.",
          ".kBBBBrBrBBBBBk.",
          ".kBBBBrBBrBBBBk.",
        ],
        {
          ...BASE_SKIN,
          B: "#262837",
          r: "#ef4444",
        },
      ),
  },
];

const PIXEL_RPG_CHARACTERS: ReadonlyArray<BotThemedAvatarCharacter> = [
  {
    id: "knight",
    themeId: "pixel-rpg",
    defaultColor: "slate",
    pixelated: true,
    render: () =>
      compilePixelGrid(
        [
          ".....kkkkkk.....",
          "....krrrrrrk....",
          "...krrkkkkrrk...",
          "..kssSSssssSSk..",
          "..kSssssssssSk..",
          "..kSkkkkkkkkSk..",
          "..kSkeeSSeeSk...",
          "..kSkkkkkkkkSk..",
          "..kSssssssssSk..",
          "...kssSSssSSk...",
          "..ksskkkkkkssk..",
          ".kssSSsggssSSsk.",
          ".kssSSggggsSSsk.",
          ".kssSSsggssSSsk.",
          ".kSSssssssssSSk.",
          ".kSSssssssssSSk.",
        ],
        {
          k: "#1c1b29",
          s: "#94a3b8",
          S: "#e2e8f0",
          r: "#ef4444",
          e: "#38bdf8",
          g: "#facc15",
        },
      ),
  },
  {
    id: "mage",
    themeId: "pixel-rpg",
    defaultColor: "violet",
    pixelated: true,
    render: () =>
      compilePixelGrid(
        [
          ".......kk.......",
          "......kvvk......",
          ".....kvVVvk.....",
          "....kvvvvvvk....",
          "...kvvvggvvvk...",
          ".kkvvvvvvvvvvkk.",
          "kvvvvvvvvvvvvvvk",
          ".khhksssssskhhk.",
          "..khswessweshk..",
          "..khseesseeshk..",
          "...kssddddssk...",
          "..kvvkggggkvvk..",
          ".kvvvvkvvkvvvvk.",
          ".kvvvvkggkvvvvk.",
          ".kVVvvkvvkvvVVk.",
          ".kVVvvkvvkvvVVk.",
        ],
        {
          ...BASE_SKIN,
          v: "#6d28d9",
          V: "#a78bfa",
          g: "#facc15",
          h: "#312e81",
        },
      ),
  },
  {
    id: "ranger",
    themeId: "pixel-rpg",
    defaultColor: "emerald",
    pixelated: true,
    render: () =>
      compilePixelGrid(
        [
          "....kkkkkkkk....",
          "..kkggggggggkk..",
          ".kggGGggggGGggk.",
          ".kggGggyyggGggk.",
          ".kggggggggggggk.",
          "..kghsssssshgk..",
          "..khswessweshk..",
          "..khseesseeshk..",
          "...ksspssspsk...",
          "...kddddddddk...",
          "..kggkbbbbkggk..",
          ".kggGkbggbkGggk.",
          ".kggGkbggbkGggk.",
          ".kGGgkbggbkGGgk.",
          ".kGGgkkkkkkGGgk.",
          ".kGGggggggggGGk.",
        ],
        {
          ...BASE_SKIN,
          g: "#15803d",
          G: "#4ade80",
          y: "#facc15",
          b: "#78350f",
          h: "#92400e",
        },
      ),
  },
  {
    id: "rogue",
    themeId: "pixel-rpg",
    defaultColor: "indigo",
    pixelated: true,
    render: () =>
      compilePixelGrid(
        [
          "....kkkkkkkk....",
          "..kkBBBBBBBBkk..",
          ".kBBBBccccBBBBk.",
          ".kBBccccccccBBk.",
          ".kBBcBBBBBBcBBk.",
          ".kBBssssssssBBk.",
          ".kBBswesswesBBk.",
          ".kBBseesseesBBk.",
          ".kBBttttttttBBk.",
          ".kBBtTTTTTTtBBk.",
          "..kkttttttttkk..",
          ".kBBBtTTTTtBBBk.",
          ".kBBBBtTTtBBBBk.",
          ".kBBBBrrrrBBBBk.",
          ".kBBBBBBBBBBBBk.",
          ".kBBBBBBBBBBBBk.",
        ],
        {
          ...BASE_SKIN,
          B: "#1e293b",
          c: "#475569",
          t: "#4338ca",
          T: "#6366f1",
          r: "#ef4444",
        },
      ),
  },
  {
    id: "alchemist",
    themeId: "pixel-rpg",
    defaultColor: "lime",
    pixelated: true,
    render: () =>
      compilePixelGrid(
        [
          "....kkkkkkkk....",
          "..kkbbbbbbbbkk..",
          ".kbbkkggkkggbbk.",
          ".kbkgckkcgkggbk.",
          ".kbbkkggkkggbbk.",
          "..khhsssssshhk..",
          "..khswessweshk..",
          "..khseesseeshk..",
          "...ksspssspsk...",
          "....kddddddk....",
          "..kbbkwwwwkbbk..",
          ".kbbbkLkkLkbbbk.",
          ".kbbbkkLLkkbbbk.",
          ".kbbbklLLlkbbbk.",
          ".kbbbkLLLLkbbbk.",
          ".kbbbkkkkkkbbbk.",
        ],
        {
          ...BASE_SKIN,
          b: "#78350f",
          g: "#facc15",
          c: "#38bdf8",
          h: "#d97706",
          L: "#84cc16",
          l: "#bef264",
        },
      ),
  },
  {
    id: "cleric",
    themeId: "pixel-rpg",
    defaultColor: "amber",
    pixelated: true,
    render: () =>
      compilePixelGrid(
        [
          "....kkgkkgkk....",
          "...kggggggggk...",
          "..kwwggwwggwwk..",
          "..kwwwwwwwwwwk..",
          ".kyykhshhhskyyk.",
          ".kyyssssssssyyk.",
          ".kyyswesswesyyk.",
          ".kyyseesseesyyk.",
          ".kyysspssspsyyk.",
          "..kyyddddddyyk..",
          "..kwwkggggkwwk..",
          ".kwwwkwwgwkwwwk.",
          ".kwwwkwgggkwwwk.",
          ".kwwwkwwgwkwwwk.",
          ".kWWwkwwwwkwWWk.",
          ".kWWwkwwwwkwWWk.",
        ],
        {
          ...BASE_SKIN,
          W: "#e2e8f0",
          g: "#facc15",
          y: "#f59e0b",
          h: "#d97706",
        },
      ),
  },
  {
    id: "bard",
    themeId: "pixel-rpg",
    defaultColor: "rose",
    pixelated: true,
    render: () =>
      compilePixelGrid(
        [
          "..........kkkk..",
          "....kkkkkkwwwwk.",
          "..kkrrrrrrkwwk..",
          ".krrRRrrrrrkk...",
          ".krrrrrrrrrrk...",
          "..khhsssssshhk..",
          "..khswessweshk..",
          "..khseesseeshk..",
          "...ksspssspsk...",
          "....kddddddk....",
          "..krrkggggkrrk..",
          ".krrrkwwwwkrrrk.",
          ".krggkwwwwkggrk.",
          ".krrrkwwwwkrrrk.",
          ".kRRrkwwwwkRRRk.",
          ".kRRrkkkkkkrRRk.",
        ],
        {
          ...BASE_SKIN,
          r: "#e11d48",
          R: "#9f1239",
          h: "#92400e",
          g: "#facc15",
        },
      ),
  },
  {
    id: "smith",
    themeId: "pixel-rpg",
    defaultColor: "orange",
    pixelated: true,
    render: () =>
      compilePixelGrid(
        [
          "...kkkkkkkkkk...",
          "..khhhhhhhhhhk..",
          ".khhHHhhhhHHhhk.",
          ".krrrrkkkkrrrrk.",
          ".khhsssssssshhk.",
          "..khswessweshk..",
          "..khseesseeshk..",
          "..khhhhhhhhhhk..",
          "..khhHhhhhHhhk..",
          "...khhhhhhhhk...",
          "..kbbksssskbbk..",
          ".kbbbksssskbbbk.",
          ".kbboksssskobbbk",
          ".kbbokkkkkkobbbk",
          ".kbbokooooobbbk.",
          ".kbbokkkkkkbbbk.",
        ],
        {
          ...BASE_SKIN,
          h: "#5c2d0c",
          H: "#9a3412",
          r: "#ea580c",
          b: "#78350f",
          o: "#fb923c",
        },
      ),
  },
  {
    id: "scholar",
    themeId: "pixel-rpg",
    defaultColor: "sky",
    pixelated: true,
    render: () =>
      compilePixelGrid(
        [
          "....kkkkkkkk....",
          "..kkbbbbbbbbkk..",
          ".kbbBBbbbbBBbbk.",
          ".kbbggggggggbbk.",
          "..khhsssssshhk..",
          ".khhkkkkkkkkhhk.",
          ".khkswessweskhk.",
          ".khkseesseeskhk.",
          ".khksssssssshhk.",
          "..kkhddddddhkk..",
          "..kbbkwwwwkbbk..",
          ".kbbbkwrwkkbbbk.",
          ".kbbbkwrrwkbbbk.",
          ".kbbbkwrwwkbbbk.",
          ".kBBbkwwwwkBBBk.",
          ".kBBbkkkkkkBBBk.",
        ],
        {
          ...BASE_SKIN,
          b: "#0284c7",
          B: "#38bdf8",
          g: "#facc15",
          h: "#475569",
          r: "#dc2626",
        },
      ),
  },
  {
    id: "paladin",
    themeId: "pixel-rpg",
    defaultColor: "cyan",
    pixelated: true,
    render: () =>
      compilePixelGrid(
        [
          ".....kkkkkk.....",
          "...kkggggggkk...",
          "..kggSSggSSggk..",
          "..kSSggggggSSk..",
          "..kSSssssssSSk..",
          "..kSskekkkekSk..",
          "..kSssssssssSk..",
          "..kSsddddddss...",
          "...kSccccccSk...",
          "..kcckggggkcck..",
          ".kccckwggwkccck.",
          ".kcSSkgwwgkSSck.",
          ".kcSSkggggkSSck.",
          ".kcSSkwwwwkSSck.",
          ".kCCckwwwwkCCCk.",
          ".kCCckkkkkkCCCk.",
        ],
        {
          ...BASE_SKIN,
          g: "#facc15",
          S: "#e2e8f0",
          c: "#0891b2",
          C: "#155e75",
        },
      ),
  },
  {
    id: "summoner",
    themeId: "pixel-rpg",
    defaultColor: "fuchsia",
    pixelated: true,
    render: () =>
      compilePixelGrid(
        [
          "..kk........kk..",
          ".kggk.kkkk.kggk.",
          ".kggkffffffkggk.",
          "..kkffFFFFffkk..",
          "..kfffssssfffk..",
          "..kfswesswesfk..",
          "..kfseesseesfk..",
          "...kffssssffk...",
          "...kffddddffk...",
          "..kffkwwwwkffk..",
          ".kfffkggggkfffk.",
          ".kFFfkwwwwkfFFk.",
          ".kFFfkcccckfFFk.",
          ".kFFfkkkkkkfFFk.",
          ".kFFffffffffFFk.",
          ".kFFffffffffFFk.",
        ],
        {
          ...BASE_SKIN,
          f: "#a21caf",
          F: "#e879f9",
          g: "#facc15",
          c: "#22d3ee",
        },
      ),
  },
  {
    id: "pilot",
    themeId: "pixel-rpg",
    defaultColor: "teal",
    pixelated: true,
    render: () =>
      compilePixelGrid(
        [
          "....kkkkkkkk....",
          "..kkbbbbbbbbkk..",
          ".kbbkcckkcckbbk.",
          ".kbkcWWkckWWckk.",
          ".kbbkcckkcckbbk.",
          "..kbbssssssbbk..",
          "..kbswesswesbk..",
          "..kbseesseesbk..",
          "...ksspssspsk...",
          "..kkttttttttkk..",
          ".ktttTTTTTTtttk.",
          ".kbbbtTTTTtbbbk.",
          ".kbbbtTTtttbbbk.",
          ".kbbbkttttkbbbk.",
          ".kBBbkkkkkkBBBk.",
          ".kBBbbbbbbbbBBk.",
        ],
        {
          ...BASE_SKIN,
          b: "#78350f",
          B: "#451a03",
          c: "#38bdf8",
          W: "#e0f2fe",
          t: "#0d9488",
          T: "#5eead4",
        },
      ),
  },
];

const WHITE = "#ffffff";

const MINIMAL_GEO_CHARACTERS: ReadonlyArray<BotThemedAvatarCharacter> = [
  {
    id: "prism",
    themeId: "minimal-geo",
    defaultColor: "indigo",
    pixelated: false,
    render: (p) => [
      { tag: "path", d: "M32 11 L53 47 L11 47 Z", fill: p.bodySecondary },
      { tag: "path", d: "M32 11 L53 47 L32 37 Z", fill: p.bodyPrimary },
      { tag: "path", d: "M32 11 L32 37 L11 47 Z", fill: p.faceBg, opacity: 0.72 },
      { tag: "circle", cx: 32, cy: 37, r: 4, fill: p.accentColor },
    ],
  },
  {
    id: "orbit",
    themeId: "minimal-geo",
    defaultColor: "sky",
    pixelated: false,
    render: (p) => [
      { tag: "circle", cx: 32, cy: 32, r: 13, fill: p.bodySecondary },
      { tag: "circle", cx: 29, cy: 29, r: 7, fill: p.bodyPrimary, opacity: 0.8 },
      {
        tag: "ellipse",
        cx: 32,
        cy: 32,
        rx: 22,
        ry: 8,
        fill: "none",
        stroke: p.eyeColor,
        strokeWidth: 3,
        opacity: 0.7,
      },
      { tag: "circle", cx: 51, cy: 29, r: 4.5, fill: p.accentColor },
    ],
  },
  {
    id: "horizon",
    themeId: "minimal-geo",
    defaultColor: "amber",
    pixelated: false,
    render: (p) => [
      { tag: "circle", cx: 32, cy: 34, r: 16, fill: p.bodyPrimary },
      { tag: "rect", x: 10, y: 36, width: 44, height: 4, rx: 2, fill: p.bodySecondary },
      {
        tag: "rect",
        x: 16,
        y: 44,
        width: 32,
        height: 4,
        rx: 2,
        fill: p.bodySecondary,
        opacity: 0.75,
      },
      { tag: "rect", x: 22, y: 51, width: 20, height: 3, rx: 1.5, fill: p.eyeColor, opacity: 0.45 },
      { tag: "circle", cx: 32, cy: 26, r: 5, fill: p.faceBg, opacity: 0.75 },
    ],
  },
  {
    id: "diamond",
    themeId: "minimal-geo",
    defaultColor: "emerald",
    pixelated: false,
    render: (p) => [
      { tag: "path", d: "M32 9 L55 32 L32 55 L9 32 Z", fill: p.bodySecondary },
      { tag: "path", d: "M32 16 L48 32 L32 48 L16 32 Z", fill: p.bodyPrimary },
      { tag: "path", d: "M32 23 L41 32 L32 41 L23 32 Z", fill: p.faceBg },
      { tag: "circle", cx: 32, cy: 32, r: 4, fill: p.accentColor },
    ],
  },
  {
    id: "compass",
    themeId: "minimal-geo",
    defaultColor: "rose",
    pixelated: false,
    render: (p) => [
      {
        tag: "circle",
        cx: 32,
        cy: 32,
        r: 20,
        fill: "none",
        stroke: p.bodySecondary,
        strokeWidth: 4,
      },
      { tag: "path", d: "M32 14 L38 32 L32 32 L26 32 Z", fill: p.bodyPrimary },
      { tag: "path", d: "M32 50 L38 32 L32 32 L26 32 Z", fill: p.eyeColor, opacity: 0.75 },
      { tag: "circle", cx: 32, cy: 32, r: 3.5, fill: WHITE },
    ],
  },
  {
    id: "arch",
    themeId: "minimal-geo",
    defaultColor: "teal",
    pixelated: false,
    render: (p) => [
      { tag: "path", d: "M12 52 L12 30 A20 20 0 0 1 52 30 L52 52 Z", fill: p.bodySecondary },
      { tag: "path", d: "M21 52 L21 32 A11 11 0 0 1 43 32 L43 52 Z", fill: p.faceBg },
      { tag: "circle", cx: 32, cy: 29, r: 5.5, fill: p.accentColor },
    ],
  },
  {
    id: "grid",
    themeId: "minimal-geo",
    defaultColor: "slate",
    pixelated: false,
    render: (p) => [
      { tag: "rect", x: 13, y: 13, width: 17, height: 17, rx: 4, fill: p.bodySecondary },
      { tag: "rect", x: 34, y: 13, width: 17, height: 17, rx: 4, fill: p.bodyPrimary },
      {
        tag: "rect",
        x: 13,
        y: 34,
        width: 17,
        height: 17,
        rx: 4,
        fill: p.bodyPrimary,
        opacity: 0.65,
      },
      { tag: "rect", x: 34, y: 34, width: 17, height: 17, rx: 8.5, fill: p.accentColor },
    ],
  },
  {
    id: "crescent",
    themeId: "minimal-geo",
    defaultColor: "violet",
    pixelated: false,
    render: (p) => [
      { tag: "circle", cx: 31, cy: 32, r: 19, fill: p.bodySecondary },
      { tag: "circle", cx: 39, cy: 27, r: 15, fill: p.faceBg },
      { tag: "circle", cx: 43, cy: 24, r: 4, fill: p.accentColor },
      { tag: "circle", cx: 49, cy: 35, r: 2.5, fill: p.bodyPrimary },
    ],
  },
  {
    id: "chevron",
    themeId: "minimal-geo",
    defaultColor: "orange",
    pixelated: false,
    render: (p) => [
      {
        tag: "path",
        d: "M15 24 L32 13 L49 24",
        fill: "none",
        stroke: p.bodySecondary,
        strokeWidth: 7,
        strokeLinecap: "round",
        strokeLinejoin: "round",
      },
      {
        tag: "path",
        d: "M15 39 L32 28 L49 39",
        fill: "none",
        stroke: p.bodyPrimary,
        strokeWidth: 7,
        strokeLinecap: "round",
        strokeLinejoin: "round",
      },
      {
        tag: "path",
        d: "M22 51 L32 44 L42 51",
        fill: "none",
        stroke: p.accentColor,
        strokeWidth: 5,
        strokeLinecap: "round",
        strokeLinejoin: "round",
      },
    ],
  },
  {
    id: "monolith",
    themeId: "minimal-geo",
    defaultColor: "cyan",
    pixelated: false,
    render: (p) => [
      { tag: "rect", x: 14, y: 20, width: 10, height: 32, rx: 3, fill: p.bodySecondary },
      { tag: "rect", x: 27, y: 12, width: 10, height: 40, rx: 3, fill: p.bodyPrimary },
      { tag: "rect", x: 40, y: 26, width: 10, height: 26, rx: 3, fill: p.accentColor },
    ],
  },
  {
    id: "pulse",
    themeId: "minimal-geo",
    defaultColor: "lime",
    pixelated: false,
    render: (p) => [
      { tag: "circle", cx: 32, cy: 32, r: 21, fill: p.bodySecondary, opacity: 0.25 },
      { tag: "circle", cx: 32, cy: 32, r: 14, fill: p.bodyPrimary, opacity: 0.55 },
      {
        tag: "path",
        d: "M11 33 L22 33 L27 21 L34 44 L40 28 L44 33 L53 33",
        fill: "none",
        stroke: p.eyeColor,
        strokeWidth: 4,
        strokeLinecap: "round",
        strokeLinejoin: "round",
      },
    ],
  },
  {
    id: "knot",
    themeId: "minimal-geo",
    defaultColor: "fuchsia",
    pixelated: false,
    render: (p) => [
      {
        tag: "circle",
        cx: 25,
        cy: 32,
        r: 13,
        fill: "none",
        stroke: p.bodySecondary,
        strokeWidth: 6,
      },
      {
        tag: "circle",
        cx: 39,
        cy: 32,
        r: 13,
        fill: "none",
        stroke: p.bodyPrimary,
        strokeWidth: 6,
      },
      { tag: "circle", cx: 32, cy: 32, r: 4.5, fill: p.accentColor },
    ],
  },
];

export const BOT_THEMED_AVATARS: Readonly<
  Record<BotThemedAvatarThemeId, ReadonlyArray<BotThemedAvatarCharacter>>
> = {
  "gba-trainers": GBA_TRAINER_CHARACTERS,
  "pixel-rpg": PIXEL_RPG_CHARACTERS,
  "minimal-geo": MINIMAL_GEO_CHARACTERS,
};

const BOT_THEMED_AVATAR_MAPS: Readonly<
  Record<BotThemedAvatarThemeId, ReadonlyMap<string, BotThemedAvatarCharacter>>
> = {
  "gba-trainers": new Map(GBA_TRAINER_CHARACTERS.map((entry) => [entry.id, entry] as const)),
  "pixel-rpg": new Map(PIXEL_RPG_CHARACTERS.map((entry) => [entry.id, entry] as const)),
  "minimal-geo": new Map(MINIMAL_GEO_CHARACTERS.map((entry) => [entry.id, entry] as const)),
};

/** Maps the 12 built-in template default mascot strings onto curated characters per theme. */
export const BUILT_IN_TEMPLATE_AVATAR_THEME_MAP: Readonly<
  Record<string, Readonly<Record<BotThemedAvatarThemeId, string>>>
> = {
  "mascot:owl-scout:indigo:glasses": {
    "gba-trainers": "steven",
    "pixel-rpg": "scholar",
    "minimal-geo": "prism",
  },
  "mascot:penguin-capt:amber:crown": {
    "gba-trainers": "cynthia",
    "pixel-rpg": "paladin",
    "minimal-geo": "diamond",
  },
  "mascot:raccoon-sleuth:sky:headset": {
    "gba-trainers": "blue",
    "pixel-rpg": "rogue",
    "minimal-geo": "compass",
  },
  "mascot:fox-coder:violet:sprout": {
    "gba-trainers": "n",
    "pixel-rpg": "alchemist",
    "minimal-geo": "horizon",
  },
  "mascot:bee-worker:emerald:hardhat": {
    "gba-trainers": "brock",
    "pixel-rpg": "smith",
    "minimal-geo": "grid",
  },
  "mascot:bear-guard:rose:shield": {
    "gba-trainers": "red",
    "pixel-rpg": "knight",
    "minimal-geo": "arch",
  },
  "mascot:octo-ops:teal:wrench": {
    "gba-trainers": "ethan",
    "pixel-rpg": "pilot",
    "minimal-geo": "orbit",
  },
  "mascot:chameleon-lens:orange:visor": {
    "gba-trainers": "brendan",
    "pixel-rpg": "ranger",
    "minimal-geo": "chevron",
  },
  "mascot:dragon-forge:slate:shield": {
    "gba-trainers": "lance",
    "pixel-rpg": "mage",
    "minimal-geo": "monolith",
  },
  "mascot:dino-build:lime:wrench": {
    "gba-trainers": "may",
    "pixel-rpg": "bard",
    "minimal-geo": "pulse",
  },
  "mascot:frog-sage:cyan:glasses": {
    "gba-trainers": "oak",
    "pixel-rpg": "cleric",
    "minimal-geo": "crescent",
  },
  "mascot:shiba-butler:fuchsia:bowtie": {
    "gba-trainers": "lillie",
    "pixel-rpg": "summoner",
    "minimal-geo": "knot",
  },
};

export function isBotThemedAvatarThemeId(value: string): value is BotThemedAvatarThemeId {
  return (BOT_THEMED_AVATAR_THEME_IDS as ReadonlyArray<string>).includes(value);
}

export function getBotAvatarThemeCharacters(
  themeId: BotThemedAvatarThemeId,
): ReadonlyArray<BotThemedAvatarCharacter> {
  return BOT_THEMED_AVATARS[themeId];
}

export function getBotThemedAvatarDefinition(
  themeId: BotThemedAvatarThemeId,
  characterId: string,
): BotThemedAvatarCharacter {
  return BOT_THEMED_AVATAR_MAPS[themeId].get(characterId) ?? BOT_THEMED_AVATARS[themeId][0]!;
}

export function getBotThemedAvatarRenderData(
  themeId: BotThemedAvatarThemeId,
  characterId: string,
  palette: BotAvatarPalette,
): { readonly shapes: ReadonlyArray<BotAvatarSvgShape>; readonly pixelated: boolean } {
  const def = getBotThemedAvatarDefinition(themeId, characterId);
  return {
    shapes: def.render(palette),
    pixelated: def.pixelated,
  };
}
