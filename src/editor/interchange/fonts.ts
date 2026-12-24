import { fonts } from '@/lib/adapters';

/** Font names in files are often technical, such as `ABCDEF+Lato-SemiBoldItalic`. */
const WEIGHTS: [RegExp, number][] = [
  [/(extra|ultra)light|hairline|thin/, 200],
  [/(semi|demi)bold|demi(?!\w)/, 600],
  [/(extra|ultra)bold/, 800],
  [/black|heavy/, 900],
  [/light/, 300],
  [/medium/, 500],
  [/bold/, 700],
];

export function fontFace(
  raw: string,
  hints: { bold?: boolean; black?: boolean; italic?: boolean } = {},
) {
  const name = raw.replace(/^[A-Z]{6}\+/, '').replace(/^['"]|['"]$/g, '');
  const at = name.search(/[-,]/);
  const family = at > 0 ? name.slice(0, at) : name;
  const style =
    at > 0
      ? name
          .slice(at + 1)
          .toLowerCase()
          .replace(/[\s_-]/g, '')
      : '';
  return {
    family:
      family
        .replace(/(PS)?MT$/, '')
        // SourceSans → Source Sans
        .replace(/([a-z])([A-Z0-9])/g, '$1 $2')
        .trim() || name,
    weight:
      WEIGHTS.find(([pattern]) => pattern.test(style))?.[1] ??
      (hints.black ? 900 : hints.bold ? 700 : 400),
    italic: /italic|oblique/.test(style) || !!hints.italic,
  };
}

const plain = (name: string) => name.toLowerCase().replace(/[\s_-]/g, '');

/** Generic names, and fonts that are drawn the same on every system. */
const SAME: Record<string, string> = {
  sansserif: 'Inter',
  systemui: 'System',
  serif: 'Georgia',
  monospace: 'Courier',
  arial: 'Helvetica',
  helveticaneue: 'Helvetica',
  couriernew: 'Courier',
};

/** The app's own name for each font it can show. Fonts it cannot show are
 * absent. */
export async function matchFonts(
  families: Iterable<string>,
): Promise<Map<string, string>> {
  const known = new Map(
    (await fonts.listFonts()).map(({ family }) => [plain(family), family]),
  );
  const out = new Map<string, string>();
  for (const family of families) {
    const key = plain(family);
    const match = known.get(key) ?? (SAME[key] && known.get(plain(SAME[key])));
    if (match) out.set(family, match);
  }
  return out;
}
