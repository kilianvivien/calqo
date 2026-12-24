import { z } from 'zod';
import type { TextStyle } from '@/lib/schema';
import { blend, contrastRatio, parseColor, toHex } from '../preflight/color';

/** Design themes (1.3): named colors, type styles, corners, strokes, effects
 * and a background treatment, each with a light and a dark variant. */

export const THEME_SLOTS = [
  'background',
  'surface',
  'text',
  'muted',
  'accent',
  'onAccent',
  'accent2',
] as const;
export type ThemeSlot = (typeof THEME_SLOTS)[number];

const hex = z.string().regex(/^#[0-9a-f]{6}$/i);
const colorsSchema = z.object({
  background: hex,
  surface: hex,
  text: hex,
  muted: hex,
  accent: hex,
  onAccent: hex,
  accent2: hex,
});
export type ThemeColors = z.infer<typeof colorsSchema>;

const typeSchema = z.object({
  fontFamily: z.string().trim().min(1).max(100),
  fontWeight: z.number().int().min(100).max(900),
  fontStyle: z.enum(['normal', 'italic']).default('normal'),
  lineHeight: z.number().min(0.7).max(2.5),
  /** Share of the font size. */
  letterSpacing: z.number().min(-0.2).max(0.5).default(0),
});
export type ThemeType = z.infer<typeof typeSchema>;

export const THEME_EFFECTS = ['none', 'soft', 'hard', 'glow'] as const;

/** Lengths are for a board whose short side is 1080 px. */
export const designThemeSchema = z.object({
  id: z.string().min(1).max(128),
  name: z.string().trim().min(1).max(64),
  light: colorsSchema,
  dark: colorsSchema,
  type: z.object({
    headline: typeSchema,
    supporting: typeSchema,
    button: typeSchema,
  }),
  /** Gap between items of an auto-layout group. */
  spacing: z.number().min(0).max(200),
  corners: z.number().min(0).max(200),
  /** Buttons are fully rounded. */
  pill: z.boolean().default(false),
  stroke: z.number().min(0).max(40),
  effect: z.enum(THEME_EFFECTS),
  background: z.enum(['solid', 'gradient']),
});
export type DesignTheme = z.infer<typeof designThemeSchema>;
export type ThemeVariant = 'light' | 'dark';

/** Contrast that every variant and every shuffle has to reach. */
export const THEME_CONTRAST: [ThemeSlot, ThemeSlot, number][] = [
  ['text', 'background', 4.5],
  ['text', 'surface', 4.5],
  ['muted', 'background', 4.5],
  ['muted', 'surface', 4.5],
  ['onAccent', 'accent', 4.5],
  ['accent', 'background', 2],
];

export function contrast(a: string, b: string): number {
  const [x, y] = [parseColor(a), parseColor(b)];
  return x && y ? contrastRatio(x, y) : 1;
}

export function mixColors(a: string, b: string, share: number): string {
  const [x, y] = [parseColor(a), parseColor(b)];
  return x && y ? toHex(blend({ ...x, a: 1 - share }, y)) : a;
}

const readable = (colors: ThemeColors) =>
  THEME_CONTRAST.every(
    ([a, b, least]) => contrast(colors[a], colors[b]) >= least,
  );

/** The most readable of the theme's own colors, then black or white. */
function inkOn(ground: string, choices: string[]): string {
  const best = [...choices].sort(
    (a, b) => contrast(b, ground) - contrast(a, ground),
  )[0];
  if (contrast(best, ground) >= 4.5) return best;
  return contrast('#000000', ground) > contrast('#FFFFFF', ground)
    ? '#000000'
    : '#FFFFFF';
}

/** Rearrangements of a theme's own colors that stay readable. The first is
 * the theme as designed. */
export function arrangements(colors: ThemeColors): ThemeColors[] {
  const inks = [colors.text, colors.background, colors.surface];
  const on = (
    background: string,
    accent: string,
    accent2: string,
    surface: string,
  ): ThemeColors => {
    const text = inkOn(background, inks);
    let muted = text;
    for (const share of [0.35, 0.25, 0.15, 0.08]) {
      const softer = mixColors(text, background, share);
      if (
        contrast(softer, background) >= 4.5 &&
        contrast(softer, surface) >= 4.5
      ) {
        muted = softer;
        break;
      }
    }
    return {
      background,
      surface,
      text,
      muted,
      accent,
      onAccent: inkOn(accent, inks),
      accent2,
    };
  };
  const { background, surface, text, accent, accent2 } = colors;
  const tint = (ground: string, share: number) =>
    mixColors(ground, accent2, share);
  const all = [
    colors,
    on(background, accent2, accent, surface),
    on(surface, accent, accent2, background),
    on(accent, text, accent2, mixColors(accent, background, 0.12)),
    on(accent, background, accent2, mixColors(accent, text, 0.12)),
    on(accent2, text, accent, mixColors(accent2, background, 0.15)),
    on(tint(background, 0.14), accent, accent2, background),
    on(surface, accent2, accent, background),
    on(tint(background, 0.14), accent2, accent, surface),
  ];
  const seen = new Set<string>();
  return all.filter((option) => {
    const key = JSON.stringify(option).toLowerCase();
    if (seen.has(key) || !readable(option)) return false;
    seen.add(key);
    return true;
  });
}

export function themeColors(
  theme: DesignTheme,
  variant: ThemeVariant,
  shuffle = 0,
): ThemeColors {
  const options = arrangements(theme[variant]);
  return options.length ? options[shuffle % options.length] : theme[variant];
}

/** Text settings of a type style at one size. */
export function typeStyle(type: ThemeType, fontSize: number) {
  return {
    fontFamily: type.fontFamily,
    fontSize,
    fontWeight: type.fontWeight,
    fontStyle: type.fontStyle,
    lineHeight: type.lineHeight,
    letterSpacing: Math.round(type.letterSpacing * fontSize * 100) / 100,
  } satisfies Partial<TextStyle>;
}

/** Faces to load before measuring text. */
export const themeFaces = (theme: DesignTheme) =>
  Object.values(theme.type).map((type) => ({
    family: type.fontFamily,
    weight: type.fontWeight,
    style: type.fontStyle,
  }));
