import { describe, expect, it } from 'vitest';
import { DESIGN_THEMES } from '@/editor/themes/catalog';
import {
  arrangements,
  contrast,
  designThemeSchema,
  THEME_CONTRAST,
} from '@/editor/themes/theme';

describe('theme catalog', () => {
  it('has 16 valid themes', () => {
    expect(new Set(DESIGN_THEMES.map((theme) => theme.id)).size).toBe(16);
    for (const theme of DESIGN_THEMES)
      expect(designThemeSchema.parse(theme)).toEqual(theme);
  });
  it.each(
    DESIGN_THEMES.flatMap((t) =>
      (['light', 'dark'] as const).map((v) => [t.id, v, t[v]] as const),
    ),
  )('%s %s is readable in every arrangement', (_id, _variant, colors) => {
    const low = THEME_CONTRAST.filter(
      ([a, b, least]) => contrast(colors[a], colors[b]) < least,
    ).map(([a, b]) => `${a}/${b} ${contrast(colors[a], colors[b]).toFixed(2)}`);
    expect(low).toEqual([]);
    expect(arrangements(colors).length).toBeGreaterThanOrEqual(3);
  });
});
