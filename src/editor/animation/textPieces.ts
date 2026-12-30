import type { CalqoLayer, LocaleCode, RevealSplit, TextLayer } from '@/lib/schema';
import { listRowLayout } from '@/editor/i18n-content/translationPipeline';
import {
  layoutRichText,
  runsFor,
  type TextMetricsProvider,
} from '@/editor/typography/richText';
import { layerTextValue } from '@/editor/typography/textEffectsRender';
import { glyphBounds, layoutShapedText } from '@/editor/typography/textWarp';
import { trackingOf, withTracking } from './tracking';
import type { FragmentPart, GlyphRange } from './types';

/**
 * Cuts laid-out text into the lines, words or letters that a text reveal shows
 * one after the other. The pieces come from the layouts that draw styled and
 * curved text, so they keep emphasis, kerning, wrapping and curves, and they
 * settle exactly into the finished text.
 */

export interface TextPiece {
  /** Reading order, from 0. */
  index: number;
  /** Place in an evenly timed reveal. For letters, the space or line break
   * between two words takes a turn too, so words do not run into each other. */
  tick: number;
  /** Line within the row. */
  line: number;
  part: Extract<FragmentPart, { kind: 'glyphs' }>;
  text: string;
  /** Box relative to the layer. */
  x: number;
  y: number;
  w: number;
  h: number;
}

/** One block of text of a layer: a text layer has one, a list one per row. */
export interface TextRow {
  layer: TextLayer;
  x: number;
  y: number;
}

/** A text layer whose layout reports where every character is. */
function measurable(layer: TextLayer): TextLayer {
  return layer.textEffects?.shape || trackingOf(layer) !== undefined
    ? layer
    : withTracking(layer, 0);
}

export function textRows(layer: CalqoLayer, locale: LocaleCode): TextRow[] {
  if (layer.type === 'text')
    return [{ layer: measurable(layer), x: 0, y: 0 }];
  if (layer.type !== 'list') return [];
  const { rowHeights, markerWidth, rowTextWidth, totalHeight } = listRowLayout(
    layer,
    locale,
  );
  const { style, id, name } = layer;
  const free = Math.max(0, layer.h - totalHeight);
  let y =
    style.verticalAlign === 'middle'
      ? free / 2
      : style.verticalAlign === 'bottom'
        ? free
        : 0;
  return layer.items.map((item, i) => {
    const row: TextRow = {
      x: markerWidth + layer.markerGap,
      y,
      layer: measurable({
        type: 'text',
        id,
        name,
        x: 0,
        y: 0,
        w: rowTextWidth,
        h: rowHeights[i] + 1,
        rotation: 0,
        opacity: 1,
        visible: true,
        locked: false,
        text: item.text,
        style: { ...style, verticalAlign: 'top' },
      } as TextLayer),
    };
    y += rowHeights[i];
    return row;
  });
}

/** One character as drawn, with its box relative to its row. */
interface Letter {
  text: string;
  run: number;
  from: number;
  to: number;
  line: number;
  /** A space sits before it. */
  gap: boolean;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Lengths of the user-visible characters of a string, in code points: an accent
 * or emoji sequence stays in one piece. */
function characterLengths(text: string): number[] {
  if (typeof Intl === 'undefined' || !('Segmenter' in Intl))
    return Array.from(text, () => 1);
  return Array.from(
    new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text),
    (part) => Array.from(part.segment).length,
  );
}

function lettersOf(
  layer: TextLayer,
  locale: LocaleCode,
  metrics: TextMetricsProvider,
): Letter[] {
  const value = layerTextValue(layer, locale);
  const letters: Letter[] = [];
  if (layer.textEffects?.shape) {
    const layout = layoutShapedText(layer, value, (text, font) =>
      metrics.width(text, font),
    );
    let last: { line: number; at: number } | null = null;
    layout?.glyphs.forEach((glyph, i) => {
      if (!glyph.text.trim()) return;
      const box = glyphBounds([glyph], layout.fontSize);
      letters.push({
        text: glyph.text,
        run: 0,
        from: i,
        to: i + 1,
        line: glyph.line,
        gap: !!last && last.line === glyph.line && glyph.at > last.at + 1,
        left: box.x,
        top: box.y,
        right: box.x + box.width,
        bottom: box.y + box.height,
      });
      last = glyph;
    });
    return letters;
  }
  const layout = layoutRichText(layer, value, runsFor(layer, locale), {
    metrics,
  });
  let gap = false;
  let line = 0;
  layout.runs.forEach((run, index) => {
    if (run.line !== line) gap = false;
    line = run.line;
    const chars = Array.from(run.text);
    const offsets = run.offsets ?? [];
    const top = layout.lines[run.line].y;
    let from = 0;
    for (const length of characterLengths(run.text)) {
      const to = from + length;
      const text = chars.slice(from, to).join('');
      if (text.trim())
        letters.push({
          text,
          run: index,
          from,
          to,
          line: run.line,
          gap,
          left: run.x + offsets[from],
          top,
          right: run.x + (to < chars.length ? offsets[to] : run.width),
          bottom: top + layout.lineHeightPx,
        });
      gap = !text.trim();
      from = to;
    }
  });
  return letters;
}

/** Cut a text or list layer into pieces, in reading order. */
export function textPieces(
  layer: CalqoLayer,
  locale: LocaleCode,
  split: RevealSplit,
  metrics: TextMetricsProvider,
): TextPiece[] {
  const pieces: TextPiece[] = [];
  let tick = 0;
  textRows(layer, locale).forEach((source, row) => {
    let previous: Letter | null = null;
    for (const letter of lettersOf(source.layer, locale, metrics)) {
      const newLine = !previous || previous.line !== letter.line;
      const joins =
        !newLine &&
        (split === 'line' || (split === 'word' && !letter.gap)) &&
        pieces.length > 0;
      if (joins) {
        const piece = pieces[pieces.length - 1];
        const { ranges } = piece.part;
        const range = ranges[ranges.length - 1];
        // A line keeps its spaces: an underline runs across them.
        if (range.run === letter.run) range.to = letter.to;
        else ranges.push(rangeOf(letter));
        piece.text += (letter.gap ? ' ' : '') + letter.text;
        const right = Math.max(piece.x + piece.w, source.x + letter.right);
        const bottom = Math.max(piece.y + piece.h, source.y + letter.bottom);
        piece.x = Math.min(piece.x, source.x + letter.left);
        piece.y = Math.min(piece.y, source.y + letter.top);
        piece.w = right - piece.x;
        piece.h = bottom - piece.y;
      } else {
        if (pieces.length) {
          tick += 1;
          if (split === 'letter' && (newLine || letter.gap)) tick += 1;
        }
        pieces.push({
          index: pieces.length,
          tick,
          line: letter.line,
          part: { kind: 'glyphs', row, ranges: [rangeOf(letter)] },
          text: letter.text,
          x: source.x + letter.left,
          y: source.y + letter.top,
          w: letter.right - letter.left,
          h: letter.bottom - letter.top,
        });
      }
      previous = letter;
    }
  });
  return pieces;
}

function rangeOf({ run, from, to }: Letter): GlyphRange {
  return { run, from, to };
}
