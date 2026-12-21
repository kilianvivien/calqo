import type { CanvasGuide } from '@/lib/state/uiStore';
import { computeSnap, type SnapRect } from './snapping';

export type Point = { x: number; y: number };

/** Modifier state shared by every drag-to-draw shape tool. */
export interface DraftModifiers {
  /** Shift: square box (1:1) or a 45°-step angle for lines and arrows. */
  constrain: boolean;
  /** Alt/Option: grow symmetrically from the press point. */
  fromCenter: boolean;
  /** Snapping enabled (off while ⌘/Ctrl is held, or globally). */
  snap: boolean;
}

export interface DraftOptions {
  snap?: DraftSnapContext;
  /** Width/height ratio Shift locks boxes to (default 1). */
  aspect?: number;
}

export interface DraftSnapContext {
  targets: SnapRect[];
  artboard: { width: number; height: number };
  threshold: number;
}

export interface ResolvedDraft {
  /** First corner / line start after modifiers. */
  start: Point;
  /** Opposite corner / line end after modifiers. */
  end: Point;
  guides: CanvasGuide[];
}

const LINEAR = new Set(['line', 'arrow']);

export function isLinearShape(shape: string): boolean {
  return LINEAR.has(shape);
}

function snapAngle(from: Point, to: Point): Point {
  const step = Math.PI / 4;
  const angle =
    Math.round(Math.atan2(to.y - from.y, to.x - from.x) / step) * step;
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  return {
    x: from.x + Math.round(length * Math.cos(angle) * 100) / 100,
    y: from.y + Math.round(length * Math.sin(angle) * 100) / 100,
  };
}

/**
 * Resolve a shape-tool drag into the geometry that will be committed. One
 * function serves every shape so Shift, Alt and snapping behave the same for
 * rectangles, ellipses, polygons, stars, lines and arrows:
 *
 * - the moving point snaps to layer edges/centres and the artboard first;
 * - Shift then locks the box to its natural ratio — 1:1, or the undistorted
 *   proportions of a star/polygon — (or the line to 45° steps), which takes
 *   precedence over the snapped position on the constrained axis;
 * - Alt mirrors the drag around the press point.
 */
export function resolveDraft(
  shape: string,
  anchor: Point,
  pointer: Point,
  mods: DraftModifiers,
  { snap, aspect = 1 }: DraftOptions = {},
): ResolvedDraft {
  let p = { ...pointer };
  let guides: CanvasGuide[] = [];
  if (mods.snap && snap && !(mods.constrain && isLinearShape(shape))) {
    const hit = computeSnap(
      { x: p.x, y: p.y, width: 0, height: 0 },
      snap.targets,
      snap.artboard,
      snap.threshold,
    );
    p = { x: p.x + hit.dx, y: p.y + hit.dy };
    guides = hit.guides;
  }

  if (isLinearShape(shape)) {
    const end = mods.constrain ? snapAngle(anchor, p) : p;
    const start = mods.fromCenter
      ? { x: 2 * anchor.x - end.x, y: 2 * anchor.y - end.y }
      : anchor;
    return { start, end, guides };
  }

  let dx = p.x - anchor.x;
  let dy = p.y - anchor.y;
  if (mods.constrain) {
    // Grow to cover the pointer on both axes at the locked ratio.
    const h = Math.max(Math.abs(dy), Math.abs(dx) / aspect);
    dx = (dx < 0 ? -1 : 1) * h * aspect;
    dy = (dy < 0 ? -1 : 1) * h;
    // The locked axis no longer sits on the snapped line: hide its guide.
    guides = guides.filter((g) =>
      g.axis === 'x'
        ? Math.abs(anchor.x + dx - g.position) < 1e-6
        : Math.abs(anchor.y + dy - g.position) < 1e-6,
    );
  }
  const end = { x: anchor.x + dx, y: anchor.y + dy };
  const start = mods.fromCenter
    ? { x: anchor.x - dx, y: anchor.y - dy }
    : anchor;
  return { start, end, guides };
}

/** Size readout for the drafting label: W × H for boxes, length and angle for
 * lines. Rounded to whole pixels/degrees. */
export function draftMeasure(
  shape: string,
  start: Point,
  end: Point,
):
  | { kind: 'box'; w: number; h: number }
  | { kind: 'line'; length: number; angle: number } {
  if (isLinearShape(shape)) {
    const angle =
      (Math.atan2(start.y - end.y, end.x - start.x) * 180) / Math.PI;
    return {
      kind: 'line',
      length: Math.round(Math.hypot(end.x - start.x, end.y - start.y)),
      angle: Math.round((angle + 360) % 360),
    };
  }
  return {
    kind: 'box',
    w: Math.round(Math.abs(end.x - start.x)),
    h: Math.round(Math.abs(end.y - start.y)),
  };
}
