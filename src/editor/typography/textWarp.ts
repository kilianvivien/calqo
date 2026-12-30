import { Path } from 'konva/lib/shapes/Path';
import { pathData, transformNodes } from '@/editor/paths/geometry';
import type { TextLayer, TextShape, TextStyle } from '@/lib/schema';

/** Glyph layout for curved, path and warped text (1.0 B7).
 *
 * Every non-straight text shape reduces to baseline paths in layer-local
 * coordinates plus per-glyph tweaks. The canvas, raster and SVG renderers all
 * read this layout, so placement stays identical. Arc, circle and path text is
 * one line: newlines become spaces. Warps wrap like straight text and bend
 * each line. A run longer than its path shrinks to fit, so a longer
 * translation still reads without manual repositioning. */

export interface WarpGlyph {
  text: string;
  /** Glyph centre on the baseline, layer-local. */
  x: number;
  y: number;
  /** Radians. */
  rotation: number;
  width: number;
  scaleY: number;
  /** Line, and place in it counting spaces. */
  line: number;
  at: number;
}

export interface WarpLayout {
  glyphs: WarpGlyph[];
  font: string;
  fontSize: number;
  /** Shrink applied to fit the run on its path (1 = natural size). */
  scale: number;
  /** Warps keep line breaks; other shapes carry one line. */
  lineCount: number;
  /** Baseline in layer-local coordinates (also the SVG `<textPath>`). */
  d: string;
  pathLength: number;
  /** Distance along the path where the run starts. */
  startOffset: number;
  /** Glyph extent, layer-local. */
  bounds: { x: number; y: number; width: number; height: number };
}

/** Advance width of a string in the given canvas font. */
export type GlyphMeasurer = (text: string, font: string) => number;

/** Below this fit scale a locale counts as overflowing its curve. */
export const CURVE_FIT_WARNING = 0.85;
/** Closed baselines keep a small gap so the run's ends never touch. */
const CLOSED_GAP = 0.96;

/** Same shorthand as the patched Konva text font, so weights match. */
export function textFont(style: TextStyle, fontSize = style.fontSize): string {
  return `${style.fontStyle} ${style.fontWeight} ${fontSize}px ${style.fontFamily}`;
}

/** One-line text for a shaped run. */
export function shapedText(value: string): string {
  return value.replace(/\s*\n\s*/g, ' ').trim();
}

const fixed = (n: number) => Number(n.toFixed(3));

function circlePath(
  cx: number,
  cy: number,
  r: number,
  from: number,
  sweep: 0 | 1,
) {
  // `from` is degrees clockwise from 12 o'clock.
  const point = (deg: number) => {
    const a = (deg * Math.PI) / 180;
    return `${fixed(cx + r * Math.sin(a))} ${fixed(cy - r * Math.cos(a))}`;
  };
  const opposite = from + 180;
  return `M${point(from)}A${fixed(r)} ${fixed(r)} 0 1 ${sweep} ${point(opposite)}A${fixed(r)} ${fixed(r)} 0 1 ${sweep} ${point(from)}`;
}

function sinePath(w: number, midY: number, amplitude: number, periods: number) {
  const steps = Math.max(24, Math.round(32 * periods));
  let d = '';
  for (let i = 0; i <= steps; i++) {
    const x = (w * i) / steps;
    const y = midY - amplitude * Math.sin((2 * Math.PI * periods * i) / steps);
    d += `${i ? 'L' : 'M'}${fixed(x)} ${fixed(y)}`;
  }
  return d;
}

/** Baseline path for a text shape, and whether the run centres on the path
 * midpoint (closed circles) or follows the text alignment. Warps take the
 * vertical centre of the line they carry. */
export function shapeBaseline(
  shape: TextShape,
  w: number,
  h: number,
  midY = h / 2,
): { d: string; closed: boolean } {
  switch (shape.kind) {
    case 'arc': {
      const r = shape.radius;
      // The path starts opposite the apex, so the midpoint is the apex.
      return shape.direction === 'up'
        ? { d: circlePath(w / 2, midY + r, r, 180, 1), closed: true }
        : { d: circlePath(w / 2, midY - r, r, 0, 0), closed: true };
    }
    case 'circle': {
      const r = shape.radius;
      const sweep = shape.direction === 'clockwise' ? 1 : 0;
      return {
        d: circlePath(w / 2, midY, r, shape.startAngle + 180, sweep),
        closed: true,
      };
    }
    case 'path':
      return {
        d: pathData(transformNodes(shape.segments, w, h)),
        closed: false,
      };
    case 'warp': {
      const a = shape.bend * h;
      if (shape.preset === 'arch') {
        const lift = a * 0.25;
        return {
          d: `M0 ${fixed(midY + lift)}Q${fixed(w / 2)} ${fixed(midY - 3 * lift)} ${fixed(w)} ${fixed(midY + lift)}`,
          closed: false,
        };
      }
      if (shape.preset === 'rise') {
        const lift = a * 0.25;
        return {
          d: `M0 ${fixed(midY + lift)}C${fixed(w / 2)} ${fixed(midY + lift)} ${fixed(w / 2)} ${fixed(midY - lift)} ${fixed(w)} ${fixed(midY - lift)}`,
          closed: false,
        };
      }
      if (shape.preset === 'wave')
        return { d: sinePath(w, midY, a * 0.2, 1), closed: false };
      if (shape.preset === 'flag')
        return { d: sinePath(w, midY, a * 0.15, 1.5), closed: false };
      return {
        d: `M0 ${fixed(midY)}L${fixed(w)} ${fixed(midY)}`,
        closed: false,
      };
    }
  }
}

function split(text: string): string[] {
  // Keep surrogate pairs and combining marks with their base character.
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const segmenter = new Intl.Segmenter(undefined, {
      granularity: 'grapheme',
    });
    return Array.from(segmenter.segment(text), (part) => part.segment);
  }
  return Array.from(text);
}

/** Prefix widths keep the browser's kerning between neighbouring glyphs. */
function advancesOf(chars: string[], font: string, measure: GlyphMeasurer) {
  const advances: number[] = [];
  let previous = 0;
  let prefix = '';
  for (const char of chars) {
    prefix += char;
    const width = measure(prefix, font);
    advances.push(Math.max(0, width - previous));
    previous = width;
  }
  return advances;
}

/** Greedy word wrap at the box width, like straight text. Explicit newlines
 * always break. A word wider than the box stays whole and drives the fit. */
export function wrapShapedLines(
  value: string,
  width: number,
  font: string,
  spacing: number,
  measure: GlyphMeasurer,
): string[] {
  const lineWidth = (text: string) =>
    measure(text, font) + spacing * split(text).length;
  const lines: string[] = [];
  for (const paragraph of value.split('\n')) {
    const words = paragraph.split(/ +/).filter(Boolean);
    let line = '';
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (line && lineWidth(next) > width) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    lines.push(line);
  }
  while (lines.length > 1 && !lines[lines.length - 1]) lines.pop();
  return lines;
}

/** Lay out a text layer's active string on its shaped baseline. Returns null
 * for straight text. Arcs, circles and paths carry one line. Warps keep the
 * text's line breaks and bend every line alike. */
export function layoutShapedText(
  layer: Pick<TextLayer, 'w' | 'h' | 'style' | 'textEffects'>,
  value: string,
  measure: GlyphMeasurer,
): WarpLayout | null {
  const shape = layer.textEffects?.shape;
  if (!shape) return null;
  const style = layer.style;
  const naturalFont = textFont(style);
  const spacing = style.letterSpacing;
  const texts =
    shape.kind === 'warp'
      ? wrapShapedLines(value, layer.w, naturalFont, spacing, measure)
      : [shapedText(value)];
  const lineHeight = style.fontSize * style.lineHeight;
  const vAlign = style.verticalAlign ?? 'top';
  const blockTop =
    vAlign === 'middle'
      ? (layer.h - texts.length * lineHeight) / 2
      : vAlign === 'bottom'
        ? layer.h - texts.length * lineHeight
        : 0;
  const lines = texts.map((text, n) => {
    // A single shaped line sits on the box middle, as the curve expects.
    const midY =
      texts.length > 1 ? blockTop + (n + 0.5) * lineHeight : layer.h / 2;
    const { d, closed } = shapeBaseline(shape, layer.w, layer.h, midY);
    const data = Path.parsePathData(d);
    const pathLength = Path.getPathLength(data);
    const chars = split(text);
    const advances = advancesOf(chars, naturalFont, measure);
    const natural = advances.reduce((sum, w) => sum + w + spacing, 0);
    // An arc stays on its upper (or lower) half so no glyph reads upside down.
    const available =
      shape.kind === 'arc'
        ? pathLength / 2
        : closed
          ? pathLength * CLOSED_GAP
          : pathLength;
    return { d, closed, data, pathLength, chars, advances, natural, available };
  });
  let scale = 1;
  for (const line of lines)
    if (line.natural > line.available && line.available > 0)
      scale = Math.min(scale, line.available / line.natural);
  scale = Math.max(0.05, scale);
  const fontSize = style.fontSize * scale;
  const upright = shape.kind === 'warp' && shape.preset === 'flag';
  const bulge =
    shape.kind === 'warp' && shape.preset === 'bulge' ? shape.bend : 0;
  const glyphs: WarpGlyph[] = [];
  const offsets: number[] = [];
  for (const [lineIndex, line] of lines.entries()) {
    const run = line.natural * scale;
    const startOffset =
      line.closed || style.align === 'center'
        ? (line.pathLength - run) / 2
        : style.align === 'right'
          ? line.pathLength - run
          : 0;
    offsets.push(startOffset);
    const pointAt = (s: number) =>
      Path.getPointAtLengthOfDataArray(
        Math.min(line.pathLength, Math.max(0, s)),
        line.data,
      ) ?? { x: 0, y: 0 };
    let cursor = startOffset;
    for (let i = 0; i < line.chars.length; i++) {
      const width = line.advances[i] * scale;
      const mid = cursor + width / 2;
      cursor += width + spacing * scale;
      // Spaces carry no ink, but an underline runs across them.
      if (!line.chars[i].trim() && style.textDecoration !== 'underline')
        continue;
      const p = pointAt(mid);
      const step = Math.max(0.5, width / 4);
      const a = pointAt(mid - step);
      const b = pointAt(mid + step);
      const rotation = upright ? 0 : Math.atan2(b.y - a.y, b.x - a.x);
      let scaleY = 1;
      if (bulge) {
        const u = layer.w > 0 ? (p.x - layer.w / 2) / (layer.w / 2) : 0;
        scaleY = Math.max(0.2, 1 + bulge * 0.8 * (1 - Math.min(1, u * u)));
      }
      glyphs.push({
        text: line.chars[i],
        x: p.x,
        y: p.y,
        rotation,
        width,
        scaleY,
        line: lineIndex,
        at: i,
      });
    }
  }
  return {
    glyphs,
    font: textFont(style, fontSize),
    fontSize,
    scale,
    lineCount: lines.length,
    d: lines[0].d,
    pathLength: lines[0].pathLength,
    startOffset: offsets[0],
    bounds: glyphBounds(glyphs, fontSize),
  };
}

export function glyphBounds(glyphs: WarpGlyph[], fontSize: number) {
  if (!glyphs.length) return { x: 0, y: 0, width: 0, height: 0 };
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const g of glyphs) {
    const cos = Math.cos(g.rotation),
      sin = Math.sin(g.rotation);
    const hw = g.width / 2,
      hh = (fontSize * g.scaleY) / 2;
    for (const [lx, ly] of [
      [-hw, -hh],
      [hw, -hh],
      [hw, hh],
      [-hw, hh],
    ]) {
      const x = g.x + lx * cos - ly * sin;
      const y = g.y + lx * sin + ly * cos;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

let measureContext: CanvasRenderingContext2D | null | undefined;

/** Canvas-backed measurer, or null without a 2D context (jsdom). */
export function canvasGlyphMeasurer(): GlyphMeasurer | null {
  if (measureContext === undefined) {
    try {
      measureContext =
        typeof document === 'undefined'
          ? null
          : document.createElement('canvas').getContext('2d');
    } catch {
      measureContext = null;
    }
  }
  const ctx = measureContext;
  if (!ctx) return null;
  return (text, font) => {
    ctx.font = font;
    return ctx.measureText(text).width;
  };
}
