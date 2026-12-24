import type { BrandProfileRecord } from '@/lib/adapters';
import { parseColor } from '@/editor/preflight/color';
import { DESIGN_THEMES } from './catalog';
import {
  contrast,
  mixColors,
  type DesignTheme,
  type ThemeColors,
} from './theme';

/** A theme made from a brand profile, to see a template in the brand's own
 * colors and fonts. What it styles counts as brand-linked, so a design theme
 * applied later leaves it alone. */
export const BRAND_THEME_PREFIX = 'brand-';

const HEX = /^#[0-9a-f]{6}$/i;

const chroma = (hex: string) => {
  const c = parseColor(hex)!;
  return Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b);
};

/** `color`, moved toward black or white until it stands out from `ground`. */
function until(color: string, grounds: string[], least: number): string {
  const toward =
    contrast('#000000', grounds[0]) > contrast('#FFFFFF', grounds[0])
      ? '#000000'
      : '#FFFFFF';
  for (let share = 0; share < 1; share += 0.05) {
    const next = share ? mixColors(color, toward, share) : color;
    if (grounds.every((ground) => contrast(next, ground) >= least)) return next;
  }
  return toward;
}

export function brandColors(palette: string[], dark: boolean): ThemeColors {
  const colors = palette.filter((color) => HEX.test(color));
  const byLight = [...colors].sort(
    (a, b) => contrast(b, '#000000') - contrast(a, '#000000'),
  );
  const [lightest = '#FFFFFF'] = byLight;
  const darkest = byLight.at(-1) ?? '#111827';
  const paper = contrast(lightest, '#000000') > 15 ? lightest : '#FFFFFF';
  const ink = contrast(darkest, '#FFFFFF') > 10 ? darkest : '#111827';
  const [background, base] = dark ? [ink, paper] : [paper, ink];
  const surface = mixColors(background, base, dark ? 0.1 : 0.05);
  const text = until(base, [background, surface], 7);
  const vivid = [...colors]
    .filter((color) => color !== background && color !== base)
    .sort((a, b) => chroma(b) - chroma(a));
  const accent = until(vivid[0] ?? text, [background], 2.2);
  const onAccent = [text, background, '#FFFFFF', '#000000'].sort(
    (a, b) => contrast(b, accent) - contrast(a, accent),
  )[0];
  return {
    background,
    surface,
    text,
    muted: until(mixColors(text, background, 0.3), [background, surface], 4.6),
    accent,
    onAccent,
    accent2: vivid[1] ?? mixColors(accent, text, 0.35),
  };
}

export function brandTheme(
  profile: Pick<
    BrandProfileRecord,
    'id' | 'name' | 'palette' | 'headingFont' | 'bodyFont'
  >,
): DesignTheme {
  const base = DESIGN_THEMES[0];
  const heading = profile.headingFont || base.type.headline.fontFamily;
  const body = profile.bodyFont || base.type.supporting.fontFamily;
  return {
    ...base,
    id: `${BRAND_THEME_PREFIX}${profile.id}`,
    name: profile.name.slice(0, 64) || 'Brand',
    light: brandColors(profile.palette, false),
    dark: brandColors(profile.palette, true),
    type: {
      headline: {
        ...base.type.headline,
        fontFamily: heading,
        letterSpacing: 0,
      },
      supporting: { ...base.type.supporting, fontFamily: body },
      button: { ...base.type.button, fontFamily: body },
    },
    corners: 16,
  };
}
