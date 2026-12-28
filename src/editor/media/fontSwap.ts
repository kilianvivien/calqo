import type { Draft } from 'immer';
import { fonts } from '@/lib/adapters';
import type {
  CalqoArtboard,
  CalqoLayer,
  CalqoProject,
  LocaleCode,
  TextLayer,
} from '@/lib/schema';
import {
  loadCanvasFontFaces,
  type CanvasFontFace,
} from '@/editor/canvas/canvasFonts';
import {
  detectListOverflow,
  detectTextOverflow,
  listRowTextWidth,
  resolveLocaleValue,
} from '@/editor/i18n-content/translationPipeline';
import {
  isRichText,
  layoutRichText,
  runsFor,
} from '@/editor/typography/richText';
import { layoutTextLines } from '@/editor/typography/textLines';
import { flattenLayers } from '@/editor/utils/layers';

/** Replacing a font everywhere, with what it does to line breaks first (1.3). */

export interface FontUse {
  family: string;
  /** Whether this app can draw it here. */
  available: boolean;
  boards: { id: string; name: string }[];
}

/** Set every `fontFamily` below a value. */
function rewrite(value: unknown, swaps: Map<string, string>): void {
  if (Array.isArray(value))
    return value.forEach((item) => rewrite(item, swaps));
  if (!value || typeof value !== 'object') return;
  const fields = value as Record<string, unknown>;
  for (const [name, field] of Object.entries(fields)) {
    if (name === 'fontFamily' && typeof field === 'string') {
      const next = swaps.get(field);
      if (next) fields[name] = next;
    } else rewrite(field, swaps);
  }
}

/** Change fonts in every layer, component and text style. */
export function swapFonts(
  draft: Draft<CalqoProject> | CalqoProject,
  swaps: Map<string, string>,
): void {
  rewrite(draft.artboards, swaps);
  rewrite(draft.components, swaps);
  rewrite(draft.typographyStyles, swaps);
}

function families(layers: CalqoLayer[]): Set<string> {
  const out = new Set<string>();
  for (const layer of flattenLayers(layers)) {
    if (
      layer.type !== 'text' &&
      layer.type !== 'list' &&
      layer.type !== 'chart'
    )
      continue;
    out.add(layer.style.fontFamily);
    if (layer.type === 'text')
      for (const run of Object.values(layer.runs ?? {}).flat())
        if (run.fontFamily) out.add(run.fontFamily);
  }
  return out;
}

export async function listFontUse(project: CalqoProject): Promise<FontUse[]> {
  const known = new Set((await fonts.listFonts()).map(({ family }) => family));
  const uses = new Map<string, FontUse>();
  const entryFor = (family: string) => {
    const entry = uses.get(family) ?? {
      family,
      available: known.has(family),
      boards: [],
    };
    uses.set(family, entry);
    return entry;
  };
  for (const board of project.artboards)
    for (const family of families(board.layers))
      entryFor(family).boards.push({ id: board.id, name: board.name });
  for (const component of project.components ?? [])
    families(component.children).forEach(entryFor);
  for (const { style } of project.typographyStyles ?? [])
    entryFor(style.fontFamily);
  return [...uses.values()].sort(
    (a, b) =>
      Number(a.available) - Number(b.available) ||
      a.family.localeCompare(b.family),
  );
}

function linesOf(layer: CalqoLayer, locale: LocaleCode): string[] {
  if (layer.type === 'list')
    return layer.items.flatMap((item) =>
      layoutTextLines(
        { w: listRowTextWidth(layer), h: 100_000, style: layer.style },
        resolveLocaleValue(item.text, locale),
      ).lines.map(({ text }) => text.trim()),
    );
  if (layer.type !== 'text') return [];
  const value = resolveLocaleValue(layer.text, locale);
  if (!value.trim()) return [];
  const tall: TextLayer = { ...layer, h: 100_000 };
  const lines = isRichText(layer)
    ? layoutRichText(tall, value, runsFor(layer, locale), { height: null })
        .lines
    : layoutTextLines(tall, value).lines;
  return lines.map(({ text }) => text.trim());
}

const overflows = (layer: CalqoLayer, locale: LocaleCode) =>
  layer.type === 'text'
    ? !!detectTextOverflow(layer, locale)
    : layer.type === 'list'
      ? !!detectListOverflow(layer, locale)
      : false;

export interface LineChange {
  board: Pick<CalqoArtboard, 'id' | 'name'>;
  layerId: string;
  layer: string;
  locale: LocaleCode;
  before: string[];
  after: string[];
  /** It fitted its box before and no longer does. */
  overflow: boolean;
}

/** Every text whose lines would break elsewhere, without changing anything. */
export async function previewFontSwap(
  project: CalqoProject,
  swaps: Map<string, string>,
): Promise<LineChange[]> {
  const next = structuredClone(project);
  swapFonts(next, swaps);
  const faces: CanvasFontFace[] = [];
  for (const board of [...project.artboards, ...next.artboards])
    for (const layer of flattenLayers(board.layers))
      if (layer.type === 'text' || layer.type === 'list')
        faces.push({
          family: layer.style.fontFamily,
          weight: layer.style.fontWeight,
          style: layer.style.fontStyle,
        });
  await loadCanvasFontFaces(faces);
  const out: LineChange[] = [];
  project.artboards.forEach((board, i) => {
    const after = flattenLayers(next.artboards[i].layers);
    flattenLayers(board.layers).forEach((layer, j) => {
      if (layer.type !== 'text' && layer.type !== 'list') return;
      const changed = after[j];
      if (JSON.stringify(layer) === JSON.stringify(changed)) return;
      for (const locale of project.contentLocales) {
        const old = linesOf(layer, locale);
        const now = linesOf(changed, locale);
        const overflow =
          !overflows(layer, locale) && overflows(changed, locale);
        if (!overflow && old.join('\n') === now.join('\n')) continue;
        out.push({
          board: { id: board.id, name: board.name },
          layerId: layer.id,
          layer: layer.name,
          locale,
          before: old,
          after: now,
          overflow,
        });
      }
    });
  });
  return out;
}
