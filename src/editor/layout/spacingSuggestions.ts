import type { CalqoArtboard, CalqoLayer, TextLayer } from '@/lib/schema';
import {
  layoutRichText,
  runsFor,
  type TextMetricsProvider,
} from '@/editor/typography/richText';

/** Optional layout suggestions (1.2). Local and deterministic: they only
 * point at likely accidents and never change anything on their own. */

export type SpacingSuggestion =
  | {
      kind: 'widow';
      id: string;
      layerId: string;
      layerName: string;
      /** The lone word on the last line. */
      word: string;
    }
  | {
      kind: 'unevenGaps';
      id: string;
      layerIds: string[];
      layerNames: string[];
      gaps: number[];
      /** Equal gap that keeps the first and last layer in place. */
      target: number;
    };

/** Gaps within this many px count as equal. */
const GAP_TOLERANCE = 3;

function textValue(layer: TextLayer, locale: string) {
  return layer.text[locale] ?? Object.values(layer.text)[0] ?? '';
}

/** A paragraph whose last line holds one short word under a much longer
 * line. Balanced wrapping fixes it. */
export function findWidow(
  layer: TextLayer,
  locale: string,
  metrics?: TextMetricsProvider,
): string | null {
  if (layer.style.textWrap === 'balance' || layer.textEffects?.shape) return null;
  const value = textValue(layer, locale);
  if (!value.trim()) return null;
  const layout = layoutRichText(layer, value, runsFor(layer, locale), { metrics, height: null });
  const lines = layout.lines;
  for (let n = 1; n < lines.length; n++) {
    const line = lines[n];
    const prev = lines[n - 1];
    const endsParagraph = n === lines.length - 1 || value[line.end] === '\n';
    // Only soft breaks: the previous line must flow into this one.
    if (!endsParagraph || value[prev.end] === '\n' || value.slice(prev.end, line.start).includes('\n'))
      continue;
    const words = line.text.trim().split(/\s+/);
    if (words.length === 1 && line.width < prev.width * 0.35) return words[0];
  }
  return null;
}

const overlapX = (a: CalqoLayer, b: CalqoLayer) =>
  Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) >= Math.min(a.w, b.w) * 0.3;

/** Stacks of three or more layers whose vertical gaps are close but not
 * equal: probably meant to be even. */
export function findUnevenGaps(layers: readonly CalqoLayer[]): SpacingSuggestion[] {
  const pool = layers
    .filter((layer) => layer.visible && layer.rotation === 0 && layer.w > 0 && layer.h > 0)
    .sort((a, b) => a.y - b.y);
  const used = new Set<string>();
  const out: SpacingSuggestion[] = [];
  for (const first of pool) {
    if (used.has(first.id)) continue;
    const chain = [first];
    for (;;) {
      const last = chain[chain.length - 1];
      const bottom = last.y + last.h;
      const next = pool
        .filter(
          (candidate) =>
            !used.has(candidate.id) &&
            !chain.includes(candidate) &&
            candidate.y >= bottom - 0.5 &&
            overlapX(last, candidate),
        )
        .sort((a, b) => a.y - b.y)[0];
      // The next layer must be the closest thing below, not a far footer.
      if (!next || next.y - bottom > Math.max(200, last.h * 3)) break;
      chain.push(next);
    }
    if (chain.length < 3) continue;
    const gaps = chain.slice(1).map((layer, i) => layer.y - (chain[i].y + chain[i].h));
    const min = Math.min(...gaps);
    const max = Math.max(...gaps);
    if (max - min <= GAP_TOLERANCE || max > Math.max(min * 2.5, min + 48)) continue;
    const span = chain[chain.length - 1].y - (chain[0].y + chain[0].h);
    const heights = chain.slice(1, -1).reduce((sum, layer) => sum + layer.h, 0);
    const target = Math.max(0, (span - heights) / gaps.length);
    chain.forEach((layer) => used.add(layer.id));
    out.push({
      kind: 'unevenGaps',
      id: 'gaps:' + chain.map((l) => l.id).join(','),
      layerIds: chain.map((l) => l.id),
      layerNames: chain.map((l) => l.name),
      gaps: gaps.map((gap) => Math.round(gap)),
      target: Math.round(target * 10) / 10,
    });
  }
  return out;
}

export function spacingSuggestions(
  artboard: CalqoArtboard,
  locale: string,
  metrics?: TextMetricsProvider,
): SpacingSuggestion[] {
  const out: SpacingSuggestion[] = [];
  const visit = (layers: readonly CalqoLayer[]) => {
    for (const layer of layers) {
      if (!layer.visible) continue;
      if (layer.type === 'group') visit(layer.children);
      if (layer.type !== 'text') continue;
      const word = findWidow(layer, locale, metrics);
      if (word)
        out.push({ kind: 'widow', id: 'widow:' + layer.id, layerId: layer.id, layerName: layer.name, word });
    }
  };
  visit(artboard.layers);
  // Auto-layout groups already space their children evenly.
  out.push(...findUnevenGaps(artboard.layers));
  return out;
}

/** New top positions that make a stack's gaps equal. */
export function evenGapPositions(
  layers: readonly CalqoLayer[],
  target: number,
): Map<string, number> {
  const out = new Map<string, number>();
  let cursor = layers[0].y + layers[0].h;
  for (const layer of layers.slice(1)) {
    const y = cursor + target;
    out.set(layer.id, Math.round(y * 10) / 10);
    cursor = y + layer.h;
  }
  return out;
}
