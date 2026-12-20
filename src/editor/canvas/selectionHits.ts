import type { CalqoLayer } from '@/lib/schema';

/** Screen-space slop (px, each side) around thin strokes and small targets, so
 * picking feels the same at 25% and 400% zoom. */
export const HIT_TOLERANCE_PX = 7;

/** Konva `hitStrokeWidth` (artboard units) for a stroke of `strokeWidth`
 * artboard units seen at `zoom`. */
export function hitStrokeWidthFor(strokeWidth: number, zoom: number): number {
  return Math.max(strokeWidth, (HIT_TOLERANCE_PX * 2) / Math.max(zoom, 0.01));
}

export interface Box {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** Axis-aligned bounds of a layer's rotated box (Konva rotates about the
 * layer's top-left corner). Negative sizes (lines drawn upward) are allowed. */
export function layerBounds(
  layer: Pick<CalqoLayer, 'x' | 'y' | 'w' | 'h' | 'rotation'>,
): Box {
  const rad = ((layer.rotation ?? 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const corners = [
    [0, 0],
    [layer.w, 0],
    [layer.w, layer.h],
    [0, layer.h],
  ].map(([px, py]) => [
    layer.x + px * cos - py * sin,
    layer.y + px * sin + py * cos,
  ]);
  const xs = corners.map((c) => c[0]);
  const ys = corners.map((c) => c[1]);
  return {
    x1: Math.min(...xs),
    y1: Math.min(...ys),
    x2: Math.max(...xs),
    y2: Math.max(...ys),
  };
}

export type MarqueeMode = 'intersect' | 'contain';
export type MarqueeOp = 'replace' | 'add' | 'remove';

/** Shift adds, Alt removes, ⌘/Ctrl selects only fully enclosed layers. */
export function marqueeModifiers(evt: {
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
}): { op: MarqueeOp; mode: MarqueeMode } {
  return {
    op: evt.altKey ? 'remove' : evt.shiftKey ? 'add' : 'replace',
    mode: evt.metaKey || evt.ctrlKey ? 'contain' : 'intersect',
  };
}

/** Top-level layers the marquee picks. Locked and hidden layers never are. */
export function marqueeHits(
  layers: CalqoLayer[],
  rect: Box,
  mode: MarqueeMode,
  exclude: (layer: CalqoLayer) => boolean = () => false,
): string[] {
  return layers
    .filter((layer) => !layer.locked && layer.visible && !exclude(layer))
    .filter((layer) => {
      const b = layerBounds(layer);
      return mode === 'contain'
        ? b.x1 >= rect.x1 &&
            b.x2 <= rect.x2 &&
            b.y1 >= rect.y1 &&
            b.y2 <= rect.y2
        : b.x1 < rect.x2 && b.x2 > rect.x1 && b.y1 < rect.y2 && b.y2 > rect.y1;
    })
    .map((layer) => layer.id);
}

export function applyMarquee(
  current: string[],
  hits: string[],
  op: MarqueeOp,
): string[] {
  if (op === 'replace') return hits;
  if (op === 'add') return [...new Set([...current, ...hits])];
  return current.filter((id) => !hits.includes(id));
}

/**
 * Alt-click cycling through a stack of layers under the pointer (top first):
 * pick the one just below the current selection, wrapping to the top.
 */
export function cycleTarget(
  stackTopFirst: string[],
  selected: string[],
): string | null {
  if (!stackTopFirst.length) return null;
  const at = stackTopFirst.findIndex((id) => selected.includes(id));
  if (at < 0) return stackTopFirst[0];
  return stackTopFirst[(at + 1) % stackTopFirst.length];
}

/** Given the layer-id chain from the clicked shape outward (deepest first),
 * pick the click target: the top-level layer normally, or the deepest member
 * when selecting directly into groups (⌘/Ctrl-click). A child of an already
 * selected-into group stays directly clickable. */
export function clickTarget(
  chainDeepestFirst: string[],
  deep: boolean,
  selected: string[],
): string | null {
  if (!chainDeepestFirst.length) return null;
  if (deep) return chainDeepestFirst[0];
  const inside = chainDeepestFirst.find((id) => selected.includes(id));
  // Keep working inside a group once a member is selected.
  if (inside && inside !== chainDeepestFirst.at(-1)) return inside;
  return chainDeepestFirst.at(-1)!;
}
