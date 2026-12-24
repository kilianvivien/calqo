import type { TextStyle } from './model';

/** Text measurements from the browser, for placing a baseline in a text box. */
let context: CanvasRenderingContext2D | null | undefined;

type Face = Pick<TextStyle, 'family' | 'size' | 'weight' | 'italic'>;
function prepare(style: Face) {
  context ??= document.createElement('canvas').getContext('2d');
  if (context)
    context.font = `${style.italic ? 'italic ' : ''}${style.weight} ${style.size}px "${style.family.replace(/["\\]/g, '')}", system-ui, sans-serif`;
  return context;
}

export function textWidth(text: string, style: TextStyle): number {
  const width = prepare(style)?.measureText(text).width ?? 0;
  return (
    (width > 0 ? width : text.length * style.size * 0.55) +
    style.letterSpacing * [...text].length
  );
}

/** How far tall letters reach above the baseline. */
export function ascent(style: Face): number {
  const height = prepare(style)?.measureText('d').actualBoundingBoxAscent ?? 0;
  return height > 0 ? height : style.size * 0.73;
}

/** How far the baseline sits below the middle line the canvas draws on. */
export function middleShift(style: Face): number {
  const canvas = prepare(style);
  if (canvas) {
    canvas.textBaseline = 'alphabetic';
    const low = canvas.measureText('H').actualBoundingBoxAscent;
    canvas.textBaseline = 'middle';
    const high = canvas.measureText('H').actualBoundingBoxAscent;
    canvas.textBaseline = 'alphabetic';
    if (Number.isFinite(low - high) && low > high) return low - high;
  }
  return style.size * 0.3;
}
