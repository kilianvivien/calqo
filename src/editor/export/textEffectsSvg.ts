import type { Fill, TextLayer } from '@/lib/schema';
import { fillProps } from '@/editor/canvas/shapeStyle';
import { placeTextLines } from '@/editor/typography/textLines';
import {
  extrusionOffsets,
  layerTextValue,
  richLayout,
  shapedLayout,
} from '@/editor/typography/textEffectsRender';
import type { RichGlyphRun } from '@/editor/typography/richText';
import type { GlyphMeasurer } from '@/editor/typography/textWarp';
import { EXPORT_WARNINGS } from './exportWarnings';
import { escapeMarkup as esc, round } from './styleConversions';

/** Image and pattern text fills have no portable SVG form, so the SVG export
 * embeds those layers as PNG. Everything else in B7 stays vector. */
export function textEffectsNeedRaster(layer: TextLayer): boolean {
  const fill = layer.textEffects?.fill;
  return fill?.type === 'image' || fill?.type === 'pattern';
}

let uid = 0;

type Stops = (number | string)[];
function stopTags(stops: Stops): string {
  let out = '';
  for (let i = 0; i < stops.length; i += 2)
    out += `<stop offset="${round(Number(stops[i]))}" stop-color="${esc(String(stops[i + 1]))}" />`;
  return out;
}

/** The definition of a gradient fill, with the geometry the canvas uses. */
export function gradientDef(
  fill: Extract<Fill, { type: 'linear' | 'radial' }>,
  w: number,
  h: number,
  id: string,
): string {
  const cfg = fillProps(fill, w, h);
  if (fill.type === 'linear') {
    const a = cfg.fillLinearGradientStartPoint as { x: number; y: number };
    const b = cfg.fillLinearGradientEndPoint as { x: number; y: number };
    return `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${round(a.x)}" y1="${round(a.y)}" x2="${round(b.x)}" y2="${round(b.y)}">${stopTags(cfg.fillLinearGradientColorStops as Stops)}</linearGradient>`;
  }
  const c = cfg.fillRadialGradientEndPoint as { x: number; y: number };
  return `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${round(c.x)}" cy="${round(c.y)}" r="${round(Number(cfg.fillRadialGradientEndRadius))}">${stopTags(cfg.fillRadialGradientColorStops as Stops)}</radialGradient>`;
}

/** Inner markup (layer-local) for a text layer with text effects. Paints the
 * same stack as the canvas: highlights, sticker, outlines, glyphs. */
export function textEffectsSvg(
  layer: TextLayer,
  locale: string,
  warnings: string[],
  measure?: GlyphMeasurer | null,
): string {
  const fx = layer.textEffects ?? {};
  const style = layer.style;
  const value = layerTextValue(layer, locale);
  const id = `calqoText${++uid}`;
  const defs: string[] = [];

  let paint = esc(style.color);
  const fill = fx.fill;
  if (fill?.type === 'linear' || fill?.type === 'radial') {
    defs.push(gradientDef(fill, layer.w, layer.h, `${id}Fill`));
    paint = `url(#${id}Fill)`;
  } else if (fill && fill.type !== 'solid') {
    warnings.push(EXPORT_WARNINGS.gradientFill);
  } else if (fill?.type === 'solid') paint = esc(fill.color);

  const warp = shapedLayout(layer, locale, measure);
  const rich = warp ? null : richLayout(layer, locale);
  // WebKit ignores the central baseline on textPath. An alphabetic
  // baseline with an explicit offset matches the canvas middle baseline.
  const fontAttrs = (size: number, spacing: number, alongPath = false) =>
    `font-family="${esc(style.fontFamily)}" font-size="${round(size)}" font-weight="${style.fontWeight}"` +
    (style.fontStyle === 'italic' ? ' font-style="italic"' : '') +
    (style.textDecoration === 'underline'
      ? ' text-decoration="underline"'
      : '') +
    (spacing ? ` letter-spacing="${round(spacing)}"` : '') +
    (alongPath ? ' dominant-baseline="alphabetic" dy="0.3em"' : ' dominant-baseline="central"');

  let glyphs: (attrs: string, main?: boolean) => string;
  if (rich) {
    // Each run is a positioned tspan, with per-character x when tracking,
    // kerning or justification moves glyphs off the font's own advances.
    glyphs = (attrs, main = false) =>
      `<text ${fontAttrs(style.fontSize, 0)} xml:space="preserve"${attrs}>` +
      rich.runs.map((run) => runTspan(run, main, style)).join('') +
      '</text>';
  } else if (warp && fx.shape?.kind === 'warp') {
    // Warps bend single glyphs, which <textPath> cannot express. Each glyph is
    // its own positioned <text>, still vector and still readable.
    glyphs = (attrs) =>
      `<g ${fontAttrs(warp.fontSize, 0)} text-anchor="middle"${attrs}>` +
      warp.glyphs
        .map((g) => {
          const deg = (g.rotation * 180) / Math.PI;
          const scale = g.scaleY !== 1 ? ` scale(1 ${round(g.scaleY)})` : '';
          return `<text transform="translate(${round(g.x)} ${round(g.y)}) rotate(${round(deg)})${scale}"${g.text.trim() ? '' : ' xml:space="preserve"'}>${esc(g.text)}</text>`;
        })
        .join('') +
      '</g>';
  } else if (warp) {
    defs.push(`<path id="${id}Path" d="${warp.d}" fill="none" />`);
    const text = esc(value.replace(/\s*\n\s*/g, ' ').trim());
    glyphs = (attrs) =>
      `<text ${fontAttrs(warp.fontSize, style.letterSpacing * warp.scale, true)}${attrs}><textPath href="#${id}Path" startOffset="${round(warp.startOffset)}">${text}</textPath></text>`;
  } else {
    const { lines, lineHeightPx } = placeTextLines(layer, value);
    const anchor =
      style.align === 'right'
        ? 'end'
        : style.align === 'center'
          ? 'middle'
          : 'start';
    const lineX =
      style.align === 'right'
        ? layer.w
        : style.align === 'center'
          ? layer.w / 2
          : 0;
    const tspans = lines
      .map(
        (line) =>
          `<tspan x="${round(lineX)}" y="${round(line.y + lineHeightPx / 2)}">${esc(line.text)}</tspan>`,
      )
      .join('');
    glyphs = (attrs) =>
      `<text ${fontAttrs(style.fontSize, style.letterSpacing)} text-anchor="${anchor}"${attrs}>${tspans}</text>`;
  }

  const parts: string[] = [];
  if (fx.highlight && !warp) {
    const h = fx.highlight;
    const { lines, lineHeightPx } = rich ?? placeTextLines(layer, value);
    for (const line of lines) {
      if (!line.text.trim() || line.width <= 0) continue;
      parts.push(
        `<rect x="${round(line.x - h.padding)}" y="${round(line.y)}" width="${round(line.width + h.padding * 2)}" height="${round(lineHeightPx)}" rx="${round(h.radius)}" fill="${esc(h.color)}"${h.opacity < 1 ? ` opacity="${h.opacity}"` : ''} />`,
      );
    }
  }
  const ownStroke = style.stroke?.width ?? 0;
  const outlines = fx.outlines ?? [];
  const reaches: number[] = [];
  let reach = ownStroke / 2;
  for (const outline of outlines) reaches.push((reach += outline.width));
  const halo = (color: string, width: number) =>
    glyphs(
      ` fill="${esc(color)}" stroke="${esc(color)}" stroke-width="${round(width)}" stroke-linejoin="round" stroke-linecap="round"`,
    );
  const side = fx.extrusion;
  if (side) {
    const face = halo(side.color, reach * 2 + 0.5);
    for (const { x, y } of extrusionOffsets(side))
      parts.push(`<g transform="translate(${round(x)} ${round(y)})">${face}</g>`);
  }
  if (layer.sticker)
    parts.push(halo(layer.sticker.color, reach * 2 + layer.sticker.width * 2));
  for (let k = outlines.length - 1; k >= 0; k--)
    parts.push(halo(outlines[k].color, reaches[k] * 2));
  const stroke =
    style.stroke && ownStroke > 0
      ? ` stroke="${esc(style.stroke.color)}" stroke-width="${ownStroke}"`
      : '';
  parts.push(glyphs(` fill="${paint}"${stroke}`, true));
  if (style.shadow) warnings.push(EXPORT_WARNINGS.shadowBlur);
  return (defs.length ? `<defs>${defs.join('')}</defs>` : '') + parts.join('');
}

function runTspan(run: RichGlyphRun, main: boolean, base: TextLayer['style']): string {
  const s = run.style;
  let attrs = '';
  if (s.fontFamily !== base.fontFamily) attrs += ` font-family="${esc(s.fontFamily)}"`;
  if (String(s.fontWeight) !== String(base.fontWeight)) attrs += ` font-weight="${esc(String(s.fontWeight))}"`;
  if (s.fontStyle !== base.fontStyle) attrs += ` font-style="${s.fontStyle}"`;
  attrs += ` text-decoration="${s.textDecoration === 'underline' ? 'underline' : 'none'}"`;
  if (main && run.color) attrs += ` fill="${esc(run.color)}"`;
  const x = run.charX
    ? run.charX.map((dx) => round(run.x + dx)).join(' ')
    : String(round(run.x));
  return `<tspan x="${x}" y="${round(run.y)}"${attrs}>${esc(run.text)}</tspan>`;
}
