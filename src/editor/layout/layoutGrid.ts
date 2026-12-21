import type { CalqoArtboard, LayoutGrid, TextStyle } from '@/lib/schema';

/** Column and baseline guides (1.2). Editor-only: they never reach exports. */

export const DEFAULT_LAYOUT_GRID: LayoutGrid = {
  columns: 4,
  gutter: 24,
  margin: 64,
  baselineOffset: 0,
  visible: true,
};

export interface GridGeometry {
  columns: { x: number; width: number }[];
  /** Column edges, for snapping. */
  xs: number[];
  /** Baselines, top to bottom. */
  ys: number[];
}

export function gridGeometry(
  artboard: Pick<CalqoArtboard, 'width' | 'height' | 'layoutGrid'>,
): GridGeometry | null {
  const grid = artboard.layoutGrid;
  if (!grid) return null;
  const inner = Math.max(0, artboard.width - grid.margin * 2);
  const width = Math.max(0, (inner - grid.gutter * (grid.columns - 1)) / grid.columns);
  const columns = Array.from({ length: grid.columns }, (_, i) => ({
    x: grid.margin + i * (width + grid.gutter),
    width,
  }));
  const xs = columns.flatMap((c) => [c.x, c.x + c.width]);
  const ys: number[] = [];
  if (grid.baseline) {
    for (let y = grid.baselineOffset; y <= artboard.height && ys.length < 4000; y += grid.baseline)
      ys.push(y);
  }
  return { columns, xs, ys };
}

let ctx: CanvasRenderingContext2D | null | undefined;

/** Distance from Konva's middle baseline to the alphabetic baseline. */
export function baselineDrop(style: TextStyle): number {
  if (ctx === undefined) {
    try {
      ctx = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
    } catch {
      ctx = null;
    }
  }
  if (ctx) {
    ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize}px ${style.fontFamily}`;
    ctx.textBaseline = 'middle';
    const drop = ctx.measureText('H').actualBoundingBoxDescent;
    if (Number.isFinite(drop) && drop > 0) return drop;
  }
  return style.fontSize * 0.35;
}

/** Line height and top that put every baseline of a top-aligned text layer
 * on the grid: the line height becomes a whole number of grid steps and the
 * first baseline lands on the nearest grid line. */
export function snapTextToBaseline(
  layerY: number,
  style: TextStyle,
  grid: Pick<LayoutGrid, 'baseline' | 'baselineOffset'>,
): { y: number; lineHeight: number } | null {
  const step = grid.baseline;
  if (!step) return null;
  const lines = Math.max(1, Math.round((style.fontSize * style.lineHeight) / step));
  const lineHeightPx = lines * step;
  const lineHeight = lineHeightPx / style.fontSize;
  const firstBaseline = layerY + lineHeightPx / 2 + baselineDrop(style);
  const target =
    grid.baselineOffset + Math.round((firstBaseline - grid.baselineOffset) / step) * step;
  return { y: layerY + (target - firstBaseline), lineHeight };
}
