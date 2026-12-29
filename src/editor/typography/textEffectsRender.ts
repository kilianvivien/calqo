import type Konva from 'konva';
import type { Fill, TextLayer } from '@/lib/schema';
import { fillProps, imageFillProps } from '@/editor/canvas/shapeStyle';
import { stickerStrokeConfig } from '@/editor/canvas/stickerOutline';
import type { WarpTextConfig } from '@/editor/canvas/warpText';
import type { RichTextConfig } from '@/editor/canvas/richTextNode';
import { placeTextLines } from './textLines';
import {
  isRichText,
  layoutRichText,
  runsFor,
  type RichLayout,
} from './richText';
import {
  canvasGlyphMeasurer,
  layoutShapedText,
  type GlyphMeasurer,
  type WarpLayout,
} from './textWarp';

/** Node specs for a text layer with text effects (1.0 B7), shared by the live
 * renderer and the raster export so both paint the same stack, back to front:
 * highlight boxes, sticker halo, outer outlines, then the glyphs. Coordinates
 * are layer-local. */
export type TextNodeSpec =
  | { kind: 'rect'; key: string; config: Konva.RectConfig }
  | {
      kind: 'text';
      key: string;
      config: Konva.TextConfig & { fontWeight: number | string };
    }
  | { kind: 'warp'; key: string; config: WarpTextConfig }
  | { kind: 'rich'; key: string; config: RichTextConfig };

export function layerTextValue(layer: TextLayer, locale: string): string {
  return layer.text[locale] ?? Object.values(layer.text)[0] ?? '';
}

/** Glyph paint for the layer: its effect fill, or the plain colour. Image
 * fills paint the fallback colour until their asset loads. */
export function textFillConfig(
  layer: TextLayer,
  fillImage?: HTMLImageElement | null,
): Konva.ShapeConfig {
  const fill: Fill | undefined = layer.textEffects?.fill;
  if (!fill) return { fill: layer.style.color };
  if (fill.type === 'image') {
    return fillImage
      ? imageFillProps(fillImage, fill.fit, layer.w, layer.h)
      : { fill: layer.style.color };
  }
  return fillProps(fill, layer.w, layer.h);
}

/** Shaped layout for the layer at a locale, or null for straight text. */
export function shapedLayout(
  layer: TextLayer,
  locale: string,
  measure: GlyphMeasurer | null = canvasGlyphMeasurer(),
): WarpLayout | null {
  if (!layer.textEffects?.shape || !measure) return null;
  return layoutShapedText(layer, layerTextValue(layer, locale), measure);
}

/** Typographic layout for straight text that needs it (1.2), else null. */
export function richLayout(layer: TextLayer, locale: string): RichLayout | null {
  if (layer.textEffects?.shape || !isRichText(layer)) return null;
  return layoutRichText(layer, layerTextValue(layer, locale), runsFor(layer, locale));
}

/** Text layers drawn as a stack of nodes rather than one Konva text. */
export function needsTextSpecs(layer: TextLayer): boolean {
  return Boolean(layer.textEffects) || isRichText(layer);
}

/** Back to front, at most one pixel between successive silhouettes. */
export function extrusionOffsets({ depth, angle }: { depth: number; angle: number }) {
  const rad = angle * Math.PI / 180;
  return Array.from({ length: depth }, (_, i) => ({
    x: (depth - i) * Math.cos(rad),
    y: (depth - i) * Math.sin(rad),
  }));
}

export function textNodeSpecs(
  layer: TextLayer,
  locale: string,
  fillImage?: HTMLImageElement | null,
  measure: GlyphMeasurer | null = canvasGlyphMeasurer(),
): TextNodeSpec[] {
  const fx = layer.textEffects ?? {};
  const style = layer.style;
  const value = layerTextValue(layer, locale);
  const warp = shapedLayout(layer, locale, measure);
  const rich = warp ? null : richLayout(layer, locale);
  const size = {
    x: 0,
    y: 0,
    width: layer.w,
    height: layer.h,
    listening: false,
  };
  const typeProps = {
    text: value,
    fontFamily: style.fontFamily,
    fontSize: style.fontSize,
    fontStyle: style.fontStyle,
    fontWeight: style.fontWeight,
    textDecoration: style.textDecoration,
    align: style.align,
    verticalAlign: style.verticalAlign,
    lineHeight: style.lineHeight,
    letterSpacing: style.letterSpacing,
  };
  const glyphs = (key: string, paint: Konva.ShapeConfig): TextNodeSpec =>
    warp
      ? {
          kind: 'warp',
          key,
          config: {
            ...size,
            ...paint,
            glyphs: warp.glyphs,
            font: warp.font,
            fontSize: warp.fontSize,
            bounds: warp.bounds,
            underline: style.textDecoration === 'underline',
            // Glyphs may leave the box; let them select the layer too.
            listening: key === 'main',
          },
        }
      : rich
        ? {
            kind: 'rich',
            key,
            config: {
              ...size,
              ...paint,
              runs: rich.runs,
              lines: rich.lines,
              lineHeightPx: rich.lineHeightPx,
              runColors: key === 'main',
              listening: key === 'main',
            },
          }
        : { kind: 'text', key, config: { ...size, ...typeProps, ...paint } };

  const specs: TextNodeSpec[] = [];
  const highlight = fx.highlight;
  if (highlight && !warp) {
    const { lines, lineHeightPx } = rich ?? placeTextLines(layer, value);
    lines.forEach((line, n) => {
      if (!line.text.trim() || line.width <= 0) return;
      specs.push({
        kind: 'rect',
        key: `hl${n}`,
        config: {
          x: line.x - highlight.padding,
          y: line.y,
          width: line.width + highlight.padding * 2,
          height: lineHeightPx,
          cornerRadius: highlight.radius,
          fill: highlight.color,
          opacity: highlight.opacity,
          listening: false,
        },
      });
    });
  }

  const ownStroke = style.stroke?.width ?? 0;
  // Outline k reaches its own width beyond everything inside it. Strokes are
  // centred on the glyph edge, so the stroke width is twice that reach.
  const outlines = fx.outlines ?? [];
  const reaches: number[] = [];
  let reach = ownStroke / 2;
  for (const outline of outlines) {
    reach += outline.width;
    reaches.push(reach);
  }
  const side = fx.extrusion;
  if (side) {
    extrusionOffsets(side).forEach(({ x, y }, i) => {
      specs.push(glyphs(`side${i}`, {
        x, y, fill: side.color, stroke: side.color,
        strokeWidth: reach * 2 + 0.5, lineJoin: 'round',
      }));
    });
  }
  if (layer.sticker) {
    specs.push(
      glyphs('sticker', {
        fill: layer.sticker.color,
        ...stickerStrokeConfig(layer.sticker, reach * 2),
      }),
    );
  }
  for (let k = outlines.length - 1; k >= 0; k--) {
    specs.push(
      glyphs(`outline${k}`, {
        fill: outlines[k].color,
        stroke: outlines[k].color,
        strokeWidth: reaches[k] * 2,
        lineJoin: 'round',
        lineCap: 'round',
      }),
    );
  }
  specs.push(
    glyphs('main', {
      ...textFillConfig(layer, fillImage),
      stroke: style.stroke?.color,
      strokeWidth: ownStroke,
      shadowColor: style.shadow?.color,
      shadowBlur: style.shadow?.blur,
      shadowOffsetX: style.shadow?.offsetX,
      shadowOffsetY: style.shadow?.offsetY,
      shadowOpacity: style.shadow?.opacity,
    }),
  );
  return specs;
}
