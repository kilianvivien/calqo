import { trackingOf } from '@/editor/animation/tracking';
import type { TextLayer, TextRun, TextStyle } from '@/lib/schema';

/** Typographic text layout (1.2): mixed styles, range tracking, per-pair
 * kerning, paragraph spacing, balanced wrapping and optical alignment.
 *
 * Plain text layers keep Konva's own layout. A layer switches to this engine
 * only when it uses one of the features above, so existing designs never
 * move. The canvas, raster, SVG, HTML and PDF renderers all draw the runs this
 * module places, so line breaks agree across formats. Like Konva's legacy
 * renderer, `y` on a glyph run is the middle baseline of its line. */

export interface InkMetrics {
  /** `actualBoundingBoxLeft`: positive when ink starts left of the origin. */
  left: number;
  /** `actualBoundingBoxRight`: where the ink ends, from the origin. */
  right: number;
}

export interface TextMetricsProvider {
  width(text: string, font: string): number;
  ink?(text: string, font: string): InkMetrics;
}

export interface RichGlyphRun {
  text: string;
  /** Left edge, layer-local. */
  x: number;
  /** Middle baseline, layer-local. */
  y: number;
  font: string;
  fontSize: number;
  width: number;
  /** Run colour; absent means the layer paint. */
  color?: string;
  underline: boolean;
  /** Per-character offsets from `x` when spacing differs from the font's. */
  charX?: number[];
  /** Where each character starts, from `x`. Set when an animation splits or
   * spreads the text, whatever the spacing. */
  offsets?: number[];
  line: number;
  /** CSS-facing style, for SVG and HTML. */
  style: ResolvedRunStyle;
}

export interface RichLine {
  text: string;
  /** UTF-16 range in the source string. */
  start: number;
  end: number;
  /** Left edge and top of the line box, layer-local. */
  x: number;
  y: number;
  width: number;
}

export interface RichLayout {
  lines: RichLine[];
  runs: RichGlyphRun[];
  lineHeightPx: number;
  /** Height of every line, unclipped, including paragraph spacing. */
  contentHeight: number;
  /** Widest line. */
  contentWidth: number;
  /** Lines that did not fit the box height and are not drawn. */
  hiddenLines: number;
}

export interface ResolvedRunStyle {
  fontFamily: string;
  fontWeight: number | string;
  fontStyle: 'normal' | 'italic';
  textDecoration: 'none' | 'underline';
  color?: string;
  letterSpacing: number;
}

type LayoutSource = Pick<TextLayer, 'w' | 'h' | 'runs'> & { style: TextStyle };

/** Whether a layer needs the typographic engine instead of Konva's layout. */
export function isRichText(
  layer: Pick<TextLayer, 'runs'> & { style: TextStyle },
): boolean {
  const s = layer.style;
  return Boolean(
    trackingOf(layer) !== undefined ||
      (s.paragraphSpacing ?? 0) > 0 ||
      s.kerningPairs?.length ||
      s.textWrap === 'balance' ||
      s.opticalAlign ||
      (layer.runs && Object.values(layer.runs).some((runs) => runs.length > 0)),
  );
}

export function runsFor(
  layer: Pick<TextLayer, 'runs' | 'text'>,
  locale: string,
): TextRun[] {
  if (!layer.runs) return [];
  if (layer.runs[locale]) return layer.runs[locale];
  // Mirror the text fallback: a missing locale renders the first string.
  if (layer.text[locale] !== undefined) return [];
  const first = Object.keys(layer.text)[0];
  return (first && layer.runs[first]) || [];
}

export function runFont(style: ResolvedRunStyle, fontSize: number): string {
  return `${style.fontStyle} ${style.fontWeight} ${fontSize}px ${style.fontFamily}`;
}

// --- Measurement ---------------------------------------------------------

const widthCache = new Map<string, number>();
const inkCache = new Map<string, InkMetrics>();
let measureContext: CanvasRenderingContext2D | null | undefined;
let fontListener = false;

function clearCaches() {
  widthCache.clear();
  inkCache.clear();
}

function context(): CanvasRenderingContext2D | null {
  if (measureContext === undefined) {
    try {
      measureContext =
        typeof document === 'undefined'
          ? null
          : document.createElement('canvas').getContext('2d');
    } catch {
      measureContext = null;
    }
    if (!fontListener && typeof document !== 'undefined' && document.fonts) {
      fontListener = true;
      // Metrics measured against a fallback face are stale once it loads.
      document.fonts.addEventListener?.('loadingdone', clearCaches);
    }
  }
  return measureContext;
}

function fontSizeOf(font: string): number {
  const match = /(\d+(?:\.\d+)?)px/.exec(font);
  return match ? Number(match[1]) : 16;
}

/** Fixed-advance estimate for environments without a canvas (jsdom). */
export const approximateMetrics: TextMetricsProvider = {
  width: (text, font) => Array.from(text).length * fontSizeOf(font) * 0.55,
};

/** Canvas-backed metrics, falling back to an estimate without a canvas. */
export function canvasTextMetrics(): TextMetricsProvider {
  const ctx = context();
  if (!ctx) return approximateMetrics;
  return {
    width(text, font) {
      const key = font + '\u0000' + text;
      let value = widthCache.get(key);
      if (value === undefined) {
        ctx.font = font;
        value = ctx.measureText(text).width;
        if (widthCache.size > 20_000) widthCache.clear();
        widthCache.set(key, value);
      }
      return value;
    },
    ink(text, font) {
      const key = font + '\u0000' + text;
      let value = inkCache.get(key);
      if (!value) {
        ctx.font = font;
        const m = ctx.measureText(text);
        value = {
          left: Number.isFinite(m.actualBoundingBoxLeft) ? m.actualBoundingBoxLeft : 0,
          right: Number.isFinite(m.actualBoundingBoxRight)
            ? m.actualBoundingBoxRight
            : m.width,
        };
        if (inkCache.size > 5_000) inkCache.clear();
        inkCache.set(key, value);
      }
      return value;
    },
  };
}

// --- Layout --------------------------------------------------------------

interface Char {
  ch: string;
  /** UTF-16 offset in the source. */
  i: number;
  style: number;
  adv: number;
}

const LEFT_HANG = new Set(['"', "'", '“', '‘', '„', '‚', '«', '‹', '-', '–', '—', '•', '*']);
const RIGHT_HANG = new Set(['"', "'", '”', '’', '»', '›', '.', ',', ':', ';', '-', '–', '—']);
const EPS = 0.01;

export function resolveRunStyle(style: TextStyle, runs: TextRun[], at: number): ResolvedRunStyle {
  const out: ResolvedRunStyle = {
    fontFamily: style.fontFamily,
    fontWeight: style.fontWeight,
    fontStyle: style.fontStyle,
    textDecoration: style.textDecoration,
    letterSpacing: style.letterSpacing,
  };
  for (const run of runs) {
    if (at < run.start || at >= run.end) continue;
    if (run.fontFamily !== undefined) out.fontFamily = run.fontFamily;
    if (run.fontWeight !== undefined) out.fontWeight = run.fontWeight;
    if (run.fontStyle !== undefined) out.fontStyle = run.fontStyle;
    if (run.textDecoration !== undefined) out.textDecoration = run.textDecoration;
    if (run.color !== undefined) out.color = run.color;
    if (run.letterSpacing !== undefined) out.letterSpacing = run.letterSpacing;
  }
  return out;
}

function styleKey(s: ResolvedRunStyle) {
  return `${s.fontFamily}|${s.fontWeight}|${s.fontStyle}|${s.textDecoration}|${s.color ?? ''}|${s.letterSpacing}`;
}

/** Break a paragraph into segments: a word, then the spaces after it. Hyphens
 * end a segment too, as in Konva's word wrap. */
function segments(chars: Char[]): { from: number; wordEnd: number; to: number }[] {
  const out: { from: number; wordEnd: number; to: number }[] = [];
  let k = 0;
  while (k < chars.length) {
    const from = k;
    while (k < chars.length && chars[k].ch !== ' ' && chars[k].ch !== '-') k++;
    if (k < chars.length && chars[k].ch === '-') k++;
    const wordEnd = k;
    while (k < chars.length && chars[k].ch === ' ') k++;
    out.push({ from, wordEnd, to: k });
  }
  return out;
}

/** Greedy word wrap. Returns [from, to) character ranges per line, with
 * trailing spaces dropped at soft breaks. */
function wrap(
  chars: Char[],
  advance: (k: number) => number,
  maxWidth: number,
): [number, number][] {
  if (!chars.length) return [[0, 0]];
  const span = (a: number, b: number) => {
    let w = 0;
    for (let k = a; k < b; k++) w += advance(k);
    return w;
  };
  const lines: [number, number][] = [];
  let start = -1;
  let width = 0;
  let end = 0;
  const flush = () => {
    if (start >= 0) lines.push([start, end]);
    start = -1;
    width = 0;
  };
  for (const seg of segments(chars)) {
    const word = span(seg.from, seg.wordEnd);
    const spaces = span(seg.wordEnd, seg.to);
    if (start >= 0 && width + word <= maxWidth + EPS) {
      width += word + spaces;
      end = seg.wordEnd;
      continue;
    }
    flush();
    let from = seg.from;
    // A word wider than the box breaks between characters.
    if (word > maxWidth + EPS) {
      let w = 0;
      let k = from;
      for (; k < seg.wordEnd; k++) {
        const a = advance(k);
        if (w + a > maxWidth + EPS && k > from) {
          lines.push([from, k]);
          from = k;
          w = 0;
        }
        w += a;
      }
      start = from;
      end = seg.wordEnd;
      width = w + spaces;
      continue;
    }
    start = from;
    end = seg.wordEnd;
    width = word + spaces;
  }
  flush();
  return lines;
}

/** Lay out one locale string. `height: null` measures without clipping. */
export function layoutRichText(
  layer: LayoutSource,
  value: string,
  runs: TextRun[] = [],
  options: {
    metrics?: TextMetricsProvider;
    width?: number;
    height?: number | null;
  } = {},
): RichLayout {
  const metrics = options.metrics ?? canvasTextMetrics();
  const style = layer.style;
  /** Added after wrapping: animated spacing never moves a line break. */
  const extraSpacing = trackingOf(layer) ?? 0;
  const fontSize = style.fontSize;
  const boxW = options.width ?? layer.w;
  const boxH = options.height === undefined ? layer.h : options.height;
  const lineHeightPx = fontSize * style.lineHeight;
  const paragraphSpacing = style.paragraphSpacing ?? 0;
  const kerning = new Map<string, number>();
  for (const k of style.kerningPairs ?? []) kerning.set(k.pair, (k.value / 1000) * fontSize);

  // Resolve a style per character, deduplicated.
  const styles: ResolvedRunStyle[] = [];
  const fonts: string[] = [];
  const keys = new Map<string, number>();
  const paragraphs: Char[][] = [[]];
  const paragraphStarts = [0];
  let i = 0;
  for (const ch of Array.from(value)) {
    if (ch === '\n') {
      paragraphs.push([]);
      i += 1;
      paragraphStarts.push(i);
      continue;
    }
    const resolved = resolveRunStyle(style, runs, i);
    const key = styleKey(resolved);
    let index = keys.get(key);
    if (index === undefined) {
      index = styles.length;
      keys.set(key, index);
      styles.push(resolved);
      fonts.push(runFont(resolved, fontSize));
    }
    paragraphs[paragraphs.length - 1].push({ ch, i, style: index, adv: 0 });
    i += ch.length;
  }

  // Advances: prefix differences within same-style stretches keep the font's
  // own kerning and ligature widths.
  for (const chars of paragraphs) {
    let k = 0;
    while (k < chars.length) {
      const s = chars[k].style;
      let end = k;
      while (end < chars.length && chars[end].style === s) end++;
      let prefix = '';
      let before = 0;
      for (let n = k; n < end; n++) {
        prefix += chars[n].ch;
        const w = metrics.width(prefix, fonts[s]);
        chars[n].adv = w - before;
        before = w;
      }
      k = end;
    }
  }

  const kernAfter = (chars: Char[], k: number, lineEnd: number) =>
    k + 1 < lineEnd ? (kerning.get(chars[k].ch + chars[k + 1].ch) ?? 0) : 0;

  type Placed = { chars: Char[]; from: number; to: number; last: boolean; base: number };
  const placed: Placed[] = [];
  paragraphs.forEach((chars, p) => {
    const advance = (k: number) =>
      chars[k].adv + styles[chars[k].style].letterSpacing + kernAfter(chars, k, chars.length);
    let ranges = wrap(chars, advance, Math.max(1, boxW));
    if (style.textWrap === 'balance' && ranges.length > 1) {
      // Narrowest width that keeps the same number of lines.
      let lo = 1;
      let hi = boxW;
      for (let n = 0; n < 18 && hi - lo > 0.5; n++) {
        const mid = (lo + hi) / 2;
        if (wrap(chars, advance, mid).length <= ranges.length) hi = mid;
        else lo = mid;
      }
      ranges = wrap(chars, advance, hi);
    }
    ranges.forEach(([from, to], n) =>
      placed.push({ chars, from, to, last: n === ranges.length - 1, base: paragraphStarts[p] }),
    );
  });

  // Vertical placement, clipping lines that would leave the box like Konva.
  const tops: number[] = [];
  let cursor = 0;
  let visible = placed.length;
  placed.forEach((_, n) => {
    if (n > 0 && placed[n - 1].last) cursor += paragraphSpacing;
    if (boxH !== null && visible === placed.length && cursor + lineHeightPx > boxH + EPS)
      visible = n;
    tops.push(cursor);
    cursor += lineHeightPx;
  });
  const contentHeight = cursor;
  const shown = placed.slice(0, visible);
  const shownHeight = shown.length ? tops[shown.length - 1] + lineHeightPx : 0;
  const vAlign = style.verticalAlign ?? 'top';
  const boxHeight = boxH ?? shownHeight;
  const top =
    vAlign === 'middle'
      ? (boxHeight - shownHeight) / 2
      : vAlign === 'bottom'
        ? boxHeight - shownHeight
        : 0;

  const lines: RichLine[] = [];
  const glyphRuns: RichGlyphRun[] = [];
  let contentWidth = 0;
  const align = style.align;
  shown.forEach((line, n) => {
    const { chars, from } = line;
    let to = line.to;
    // Trailing spaces never count towards alignment.
    while (to > from && chars[to - 1].ch === ' ') to--;
    const adv = (k: number) =>
      chars[k].adv +
      styles[chars[k].style].letterSpacing +
      extraSpacing +
      kernAfter(chars, k, to);
    let width = 0;
    for (let k = from; k < to; k++) width += adv(k);
    contentWidth = Math.max(contentWidth, width);
    let spaces = 0;
    for (let k = from; k < to; k++) if (chars[k].ch === ' ') spaces++;
    const justify = align === 'justify' && !line.last && spaces > 0;
    const extra = justify ? Math.max(0, boxW - width) / spaces : 0;
    const lineWidth = justify ? boxW : width;
    let x =
      align === 'right' ? boxW - lineWidth : align === 'center' ? (boxW - lineWidth) / 2 : 0;
    if (style.opticalAlign && to > from) {
      const first = chars[from];
      const last = chars[to - 1];
      if (align === 'left' || align === 'justify') {
        if (LEFT_HANG.has(first.ch)) x -= first.adv;
        else if (metrics.ink) {
          const ink = metrics.ink(first.ch, fonts[first.style]);
          x += Math.max(-0.15 * fontSize, Math.min(0.15 * fontSize, ink.left));
        }
      } else if (align === 'right') {
        if (RIGHT_HANG.has(last.ch)) x += last.adv;
        else if (metrics.ink) {
          const ink = metrics.ink(last.ch, fonts[last.style]);
          const gap = last.adv - ink.right + styles[last.style].letterSpacing;
          x += Math.max(-0.15 * fontSize, Math.min(0.15 * fontSize, gap));
        }
      }
    }
    const y = top + tops[n];
    const startIndex = from < chars.length ? chars[from].i : line.base;
    const endIndex = to > from ? chars[to - 1].i + chars[to - 1].ch.length : startIndex;
    lines.push({
      text: chars.slice(from, to).map((c) => c.ch).join(''),
      start: startIndex,
      end: endIndex,
      x,
      y,
      width: lineWidth,
    });

    let pen = x;
    let k = from;
    while (k < to) {
      const s = chars[k].style;
      const resolved = styles[s];
      const runX = pen;
      const offsets: number[] = [];
      let text = '';
      let natural = true;
      let end = k;
      while (end < to && chars[end].style === s) {
        offsets.push(pen - runX);
        text += chars[end].ch;
        const kern = kernAfter(chars, end, to);
        const gap = chars[end].ch === ' ' ? extra : 0;
        if (kern || gap) natural = false;
        pen += chars[end].adv + resolved.letterSpacing + extraSpacing + kern + gap;
        end++;
      }
      if (resolved.letterSpacing + extraSpacing) natural = false;
      glyphRuns.push({
        text,
        x: runX,
        y: y + lineHeightPx / 2,
        font: fonts[s],
        fontSize,
        width: pen - runX,
        ...(resolved.color ? { color: resolved.color } : {}),
        underline: resolved.textDecoration === 'underline',
        ...(natural ? {} : { charX: offsets }),
        ...(trackingOf(layer) === undefined ? {} : { offsets }),
        line: n,
        style: extraSpacing
          ? { ...resolved, letterSpacing: resolved.letterSpacing + extraSpacing }
          : resolved,
      });
      k = end;
    }
  });

  return {
    lines,
    runs: glyphRuns,
    lineHeightPx,
    contentHeight,
    contentWidth,
    hiddenLines: placed.length - shown.length,
  };
}

/** Faces a rich layer draws with, beyond its base style. */
export function runFaces(
  layer: Pick<TextLayer, 'runs'> & { style: TextStyle },
): { family: string; weight: number | string; style: 'normal' | 'italic' }[] {
  const out: { family: string; weight: number | string; style: 'normal' | 'italic' }[] = [];
  for (const runs of Object.values(layer.runs ?? {})) {
    for (const run of runs) {
      if (run.fontFamily === undefined && run.fontWeight === undefined && run.fontStyle === undefined)
        continue;
      out.push({
        family: run.fontFamily ?? layer.style.fontFamily,
        weight: run.fontWeight ?? layer.style.fontWeight,
        style: run.fontStyle ?? layer.style.fontStyle,
      });
    }
  }
  return out;
}
