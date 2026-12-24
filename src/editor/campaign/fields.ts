import type {
  CalqoArtboard,
  CalqoLayer,
  Campaign,
  LayerRole,
  LocaleCode,
} from '@/lib/schema';
import { flattenLayers } from '@/editor/utils/layers';

/** Which layers a table can fill, and a first guess at how (1.3). */

export type FieldKind = 'text' | 'list' | 'image' | 'qr';
export interface FieldTarget {
  id: string;
  name: string;
  kind: FieldKind;
  /** What it shows in the template. */
  sample: string;
}

export function fieldKind(layer: CalqoLayer): FieldKind | null {
  if (layer.type === 'text' || layer.type === 'list') return layer.type;
  if (layer.type === 'image') return 'image';
  if (layer.type === 'shape' && layer.fill.type === 'image') return 'image';
  if (layer.type === 'svg' && layer.qr) return 'qr';
  return null;
}

const firstText = (text: Record<string, string>) =>
  Object.values(text).find((value) => value.trim()) ?? '';

export function fieldTargets(board: CalqoArtboard): FieldTarget[] {
  return flattenLayers(board.layers).flatMap((layer) => {
    const kind = fieldKind(layer);
    if (!kind) return [];
    const sample =
      layer.type === 'text'
        ? firstText(layer.text)
        : layer.type === 'list'
          ? layer.items.map((item) => firstText(item.text)).join(', ')
          : '';
    return [{ id: layer.id, name: layer.name, kind, sample }];
  });
}

const plain = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** Languages people put in a column name, by code or in full. */
const LANGUAGES: Record<string, string> = {
  english: 'en',
  anglais: 'en',
  french: 'fr',
  francais: 'fr',
  german: 'de',
  allemand: 'de',
  deutsch: 'de',
  spanish: 'es',
  espagnol: 'es',
  espanol: 'es',
  italian: 'it',
  italien: 'it',
  italiano: 'it',
  portuguese: 'pt',
  portugais: 'pt',
  dutch: 'nl',
  neerlandais: 'nl',
  japanese: 'ja',
  japonais: 'ja',
  chinese: 'zh',
  chinois: 'zh',
  korean: 'ko',
  coreen: 'ko',
  arabic: 'ar',
  arabe: 'ar',
  polish: 'pl',
  polonais: 'pl',
};
const CODES = new Set([
  ...Object.values(LANGUAGES),
  'sv',
  'da',
  'fi',
  'no',
  'cs',
  'tr',
  'uk',
  'ru',
  'he',
  'el',
  'hu',
  'ro',
]);

/** `Title (FR)`, `title_fr` and `Titre français` split into name and language.
 * `known` wins, so a project that uses `pt-BR` keeps it. */
export function columnLocale(
  column: string,
  known: readonly LocaleCode[],
): { name: string; locale?: LocaleCode } {
  const words = plain(column).split(' ');
  const last = words.at(-1) ?? '';
  const pair = words.slice(-2).join('-');
  const exact = known.find((code) => code.toLowerCase() === pair);
  if (exact && words.length > 2)
    return { name: words.slice(0, -2).join(' '), locale: exact };
  if (words.length < 2) return { name: words.join(' ') };
  const code = LANGUAGES[last] ?? (CODES.has(last) ? last : undefined);
  const match =
    known.find((item) => item.toLowerCase() === last) ??
    known.find((item) => code && item.toLowerCase().split('-')[0] === code) ??
    code;
  return match
    ? { name: words.slice(0, -1).join(' '), locale: match }
    : { name: words.join(' ') };
}

/** Common column names, the role they stand for, and how such a layer is often
 * called. */
const MEANINGS: {
  kind: FieldKind;
  column: RegExp;
  role?: LayerRole;
  layer: RegExp;
}[] = [
  {
    kind: 'text',
    column: /^(title|titre|headline|name|nom|product|produit)/,
    role: 'headline',
    layer: /title|titre|headline|heading|name|nom/,
  },
  {
    kind: 'text',
    column: /^(description|subtitle|sous titre|body|text|texte|copy)/,
    role: 'supporting',
    layer: /description|subtitle|sous titre|body|text|copy|support/,
  },
  {
    kind: 'text',
    column: /^(cta|button|bouton|action)/,
    role: 'button',
    layer: /cta|button|bouton|action/,
  },
  { kind: 'text', column: /^(price|prix|tarif)/, layer: /price|prix|tarif/ },
  { kind: 'qr', column: /^(link|url|lien|qr|website|site)/, layer: /./ },
];

/** Pair columns with layers by name, then by role, then by kind. */
export function guessFields(
  board: CalqoArtboard,
  columns: Campaign['columns'],
  locales: readonly LocaleCode[],
  values: (column: string) => string[] = () => [],
): Campaign['fields'] {
  const layers = flattenLayers(board.layers);
  const targets = fieldTargets(board);
  const fields: Campaign['fields'] = [];
  /** The same column name in several languages fills one layer. */
  const claimed = new Map<string, string>();
  const taken = new Set<string>();
  for (const column of columns) {
    const { name, locale } = columnLocale(column.name, locales);
    const files = values(column.id).filter(Boolean);
    const fileLike =
      files.length > 0 &&
      files.every((value) => /\.(png|jpe?g|webp|gif|avif|bmp)$/i.test(value));
    const free = targets.filter(
      ({ id, kind }) => !taken.has(id) && fileLike === (kind === 'image'),
    );
    const layer = (id: string) => layers.find((item) => item.id === id)!;
    const id =
      claimed.get(name) ??
      (
        free.find((target) => plain(target.name) === name) ??
        free.find((target) =>
          MEANINGS.some(
            ({ kind, column: word, role }) =>
              role &&
              kind === target.kind &&
              word.test(name) &&
              layer(target.id).role === role,
          ),
        ) ??
        free.find((target) =>
          MEANINGS.some(
            ({ kind, column: word, layer: called }) =>
              kind === target.kind &&
              word.test(name) &&
              called.test(plain(target.name)),
          ),
        ) ??
        (fileLike && free.length === 1 ? free[0] : undefined)
      )?.id;
    if (!id) continue;
    const kind = targets.find((target) => target.id === id)!.kind;
    taken.add(id);
    claimed.set(name, id);
    const worded = kind === 'text' || kind === 'list';
    if (!worded && fields.some((field) => field.layer === id)) continue;
    fields.push({
      layer: id,
      column: column.id,
      ...(worded && locale ? { locale } : {}),
    });
  }
  return fields;
}
