// Browser-safe Konva Text shape, used purely to reproduce Konva's own line
// wrapping / height clipping so exports and highlights match the canvas.
import { Text } from 'konva/lib/shapes/Text';
import type { TextLayer, TextStyle } from '@/lib/schema';

export interface TextLine {
  text: string;
  width: number;
}

export interface PlacedTextLine extends TextLine {
  /** Left edge and top of the line box, layer-local. */
  x: number;
  y: number;
}

/** Reproduce Konva.Text's wrapped, height-clipped lines so other renderers keep
 * the same line breaks and visible text as the on-canvas/raster render. */
export function layoutTextLines(
  layer: Pick<TextLayer, 'w' | 'h'> & { style: TextStyle },
  value: string,
): { lines: TextLine[]; lineHeightPx: number } {
  const style = layer.style;
  const lineHeightPx = style.fontSize * style.lineHeight;
  try {
    const node = new Text({
      text: value,
      fontFamily: style.fontFamily,
      fontSize: style.fontSize,
      fontStyle: style.fontStyle,
      // Calqo's startup patch reads this custom attribute when constructing
      // the canvas font shorthand. Keeping weight out of fontStyle also makes
      // italic wrapping use the same metrics as the live CalqoText node.
      fontWeight: style.fontWeight,
      lineHeight: style.lineHeight,
      letterSpacing: style.letterSpacing,
      align: style.align,
      width: layer.w,
      height: layer.h,
      padding: 0,
      wrap: 'word',
    } as ConstructorParameters<typeof Text>[0] & { fontWeight: number });
    const arr = (node as unknown as { textArr?: TextLine[] }).textArr;
    node.destroy();
    if (arr && arr.length > 0) {
      return {
        lines: arr.map((l) => ({ text: l.text, width: l.width })),
        lineHeightPx,
      };
    }
  } catch {
    /* jsdom/no-canvas — fall back to naive newline splitting */
  }
  return {
    lines: value.split('\n').map((text) => ({ text, width: 0 })),
    lineHeightPx,
  };
}

/** Top of the first line for the layer's vertical alignment. */
export function linesTop(
  layer: Pick<TextLayer, 'h'> & { style: TextStyle },
  count: number,
  lineHeightPx: number,
): number {
  const vAlign = layer.style.verticalAlign ?? 'top';
  return vAlign === 'middle'
    ? (layer.h - count * lineHeightPx) / 2
    : vAlign === 'bottom'
      ? layer.h - count * lineHeightPx
      : 0;
}

/** Lines with their boxes, as Konva places them. Justified lines span the
 * box except the last one. */
export function placeTextLines(
  layer: Pick<TextLayer, 'w' | 'h'> & { style: TextStyle },
  value: string,
): { lines: PlacedTextLine[]; lineHeightPx: number } {
  const { lines, lineHeightPx } = layoutTextLines(layer, value);
  const top = linesTop(layer, lines.length, lineHeightPx);
  const align = layer.style.align;
  return {
    lineHeightPx,
    lines: lines.map((line, n) => {
      const width =
        align === 'justify' && n < lines.length - 1 && line.text.trim()
          ? layer.w
          : line.width;
      const x =
        align === 'right'
          ? layer.w - width
          : align === 'center'
            ? (layer.w - width) / 2
            : 0;
      return { text: line.text, width, x, y: top + n * lineHeightPx };
    }),
  };
}
