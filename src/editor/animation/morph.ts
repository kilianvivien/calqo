import {
  type CalqoLayer,
  type PathSegment,
  type ShapeLayer,
} from '@/lib/schema';
import { COLLECTION_LIMITS } from '@/lib/schema/budgets';
import {
  contours,
  flatten,
  reverse,
  splitEdge,
} from '@/editor/paths/geometry';
import {
  layerCornerRadii,
  parametricPolygonPoints,
  type PolygonSpec,
} from '@/editor/utils/shapeParams';

/**
 * Turning one shape into another. A path keyframe holds the whole outline, and
 * two outlines blend point by point, so both need the same points. This module
 * adds points where one shape has fewer, without changing how it looks, and
 * lines the points up so the shape does not turn or fold on its way.
 */

/** Why a shape cannot turn into another. */
export type MorphProblem =
  /** Only shapes and paths have an outline to blend. */
  | 'kind'
  /** One is an open line, the other a closed outline. */
  | 'open'
  /** They have a different number of separate parts, such as holes. */
  | 'parts'
  /** More points than a path may hold. */
  | 'points';

/** Handle length that makes a cubic follow a quarter circle. */
const ARC = 0.5522847498;

const BASIC = {
  rect: { shape: 'rect' },
  ellipse: { shape: 'ellipse' },
  triangle: { shape: 'polygon', polygon: { kind: 'polygon', sides: 3 } },
  hexagon: { shape: 'polygon', polygon: { kind: 'polygon', sides: 6 } },
  star: { shape: 'polygon', polygon: { kind: 'star', sides: 5 } },
} as const satisfies Record<
  string,
  { shape: ShapeLayer['shape']; polygon?: PolygonSpec }
>;
export type BasicShape = keyof typeof BASIC;
export const BASIC_SHAPES = Object.keys(BASIC) as BasicShape[];

type Outlined = Pick<
  ShapeLayer,
  | 'shape'
  | 'w'
  | 'h'
  | 'pathSegments'
  | 'points'
  | 'cornerRadius'
  | 'cornerRadii'
  | 'pointWidths'
>;

/** Outline of a shape as path points relative to its box, the way paths are
 * stored. Lines and brush strokes have no outline to fill and give null. */
export function shapeOutline(layer: Outlined): PathSegment[] | null {
  if (layer.shape === 'path') return layer.pathSegments ?? null;
  if (layer.shape === 'ellipse') {
    const k = ARC / 2;
    return [
      { x: 0.5, y: 0, inX: -k, inY: 0, outX: k, outY: 0, smooth: true },
      { x: 1, y: 0.5, inX: 0, inY: -k, outX: 0, outY: k, smooth: true },
      { x: 0.5, y: 1, inX: k, inY: 0, outX: -k, outY: 0, smooth: true },
      { x: 0, y: 0.5, inX: 0, inY: k, outX: 0, outY: -k, smooth: true, close: true },
    ];
  }
  if (layer.shape === 'polygon') {
    const points = layer.points ?? [];
    if (points.length < 6) return null;
    const nodes: PathSegment[] = [];
    for (let i = 0; i < points.length; i += 2)
      nodes.push({ x: points[i] / layer.w, y: points[i + 1] / layer.h });
    nodes[nodes.length - 1].close = true;
    return nodes;
  }
  if (layer.shape !== 'rect') return null;
  const nodes: PathSegment[] = [];
  const corners = [
    { x: 0, y: 0, from: [0, 1], to: [1, 0] },
    { x: 1, y: 0, from: [-1, 0], to: [0, 1] },
    { x: 1, y: 1, from: [0, -1], to: [-1, 0] },
    { x: 0, y: 1, from: [1, 0], to: [0, -1] },
  ];
  layerCornerRadii(layer).forEach((r, i) => {
    const { x, y, from, to } = corners[i];
    if (r <= 0) {
      nodes.push({ x, y });
      return;
    }
    const rx = r / layer.w;
    const ry = r / layer.h;
    nodes.push(
      {
        x: x + from[0] * rx,
        y: y + from[1] * ry,
        outX: -from[0] * rx * ARC,
        outY: -from[1] * ry * ARC,
      },
      {
        x: x + to[0] * rx,
        y: y + to[1] * ry,
        inX: -to[0] * rx * ARC,
        inY: -to[1] * ry * ARC,
      },
    );
  });
  nodes[nodes.length - 1].close = true;
  return nodes;
}

export function basicOutline(kind: BasicShape): PathSegment[] {
  const spec: { shape: ShapeLayer['shape']; polygon?: PolygonSpec } =
    BASIC[kind];
  return shapeOutline({
    shape: spec.shape,
    w: 1000,
    h: 1000,
    points: spec.polygon && parametricPolygonPoints(spec.polygon, 1000, 1000),
  })!;
}

/** The outline another layer offers, or null when it has none. */
export function outlineOfLayer(layer: CalqoLayer): PathSegment[] | null {
  return layer.type === 'shape' ? shapeOutline(layer) : null;
}

function centre(path: PathSegment[]) {
  return {
    x: path.reduce((sum, n) => sum + n.x, 0) / path.length,
    y: path.reduce((sum, n) => sum + n.y, 0) / path.length,
  };
}

const isClosed = (path: PathSegment[]) => !!path[path.length - 1].close;

function signedArea(path: PathSegment[]) {
  return path.reduce((sum, a, i) => {
    const b = path[(i + 1) % path.length];
    return sum + a.x * b.y - b.x * a.y;
  }, 0);
}

/** Set `close` on the last point only. */
function closed(path: PathSegment[]): PathSegment[] {
  return path.map(({ close: _close, ...node }, i) =>
    i === path.length - 1 ? { ...node, close: true } : node,
  );
}

/** Indices of the edges to split so a contour gains `extra` points: always the
 * longest piece so far. Returns, per edge, how many points go into it. */
function planSplits(path: PathSegment[], extra: number): number[] {
  const edges = isClosed(path) ? path.length : path.length - 1;
  const lengths = Array.from({ length: edges }, (_, i) => {
    const b = path[(i + 1) % path.length];
    return Math.hypot(b.x - path[i].x, b.y - path[i].y);
  });
  const counts = lengths.map(() => 0);
  for (let n = 0; n < extra; n++) {
    let best = 0;
    for (let i = 1; i < edges; i++)
      if (lengths[i] / (counts[i] + 1) > lengths[best] / (counts[best] + 1))
        best = i;
    counts[best] += 1;
  }
  return counts;
}

/** Add points on the edges without changing the outline. */
function applySplits(path: PathSegment[], counts: number[]): PathSegment[] {
  const close = isClosed(path);
  const out = path.map((node) => ({ ...node }));
  // Backwards, so that earlier indices stay valid.
  for (let i = counts.length - 1; i >= 0; i--) {
    for (let left = counts[i]; left > 0; left--) {
      const next = (i + 1) % out.length;
      const [a, middle, b] = splitEdge(out[i], out[next], left / (left + 1));
      out[i] = a;
      out[next] = b;
      out.splice(i + 1, 0, middle);
    }
  }
  return close ? closed(out) : out;
}

function pointDistance(a: PathSegment[], b: PathSegment[], shift = 0) {
  // Compare around each centre: where a part sits does not say how its points
  // should pair up.
  const ca = centre(a);
  const cb = centre(b);
  return a.reduce((sum, node, i) => {
    const other = b[(i + shift) % b.length];
    return (
      sum +
      (node.x - ca.x - other.x + cb.x) ** 2 +
      (node.y - ca.y - other.y + cb.y) ** 2
    );
  }, 0);
}

/** Turn and start `path` so its points lie closest to those of `target`. */
function align(path: PathSegment[], target: PathSegment[]): PathSegment[] {
  if (!isClosed(path)) {
    const back = reverse(path);
    return pointDistance(target, back) < pointDistance(target, path)
      ? back
      : path;
  }
  const turned =
    signedArea(path) * signedArea(target) < 0 ? closed(reverse(path)) : path;
  let best = 0;
  let distance = Infinity;
  for (let shift = 0; shift < turned.length; shift++) {
    const d = pointDistance(target, turned, shift);
    if (d < distance - 1e-9) {
      distance = d;
      best = shift;
    }
  }
  return closed([...turned.slice(best), ...turned.slice(0, best)]);
}

/** Pair the parts of `paths` with those of `target`, nearest centres first. */
function pairParts(paths: PathSegment[][], target: PathSegment[][]) {
  const left = [...paths];
  return target.map((part) => {
    const c = centre(part);
    let best = -1;
    let distance = Infinity;
    left.forEach((candidate, i) => {
      if (isClosed(candidate) !== isClosed(part)) return;
      const other = centre(candidate);
      const d = Math.hypot(c.x - other.x, c.y - other.y);
      if (d < distance) {
        distance = d;
        best = i;
      }
    });
    return best < 0 ? null : left.splice(best, 1)[0];
  });
}

/**
 * Prepare `added` to join the keyframes `existing`, which already share their
 * points. Returns all of them with matching points: `existing` first, in order,
 * then `added`. `near` is the keyframe that `added` should line up with.
 */
export function matchOutlines(
  existing: PathSegment[][],
  added: PathSegment[],
  near = 0,
): { paths: PathSegment[][]; added: PathSegment[] } | { problem: MorphProblem } {
  if (!existing.length) return { paths: [], added };
  const parts = existing.map(contours);
  const own = contours(added);
  const reference = parts[Math.min(near, parts.length - 1)];
  const openCount = (paths: PathSegment[][]) =>
    paths.filter((path) => !isClosed(path)).length;
  if (own.length !== reference.length) return { problem: 'parts' };
  if (openCount(own) !== openCount(reference)) return { problem: 'open' };
  const paired = pairParts(own, reference);
  const outAdded: PathSegment[][] = [];
  const outParts: PathSegment[][][] = parts.map(() => []);
  for (let p = 0; p < reference.length; p++) {
    let mine = paired[p];
    if (!mine) return { problem: 'open' };
    const missing = mine.length - reference[p].length;
    const counts = planSplits(reference[p], Math.max(0, missing));
    const split = parts.map((path) =>
      missing > 0 ? applySplits(path[p], counts) : path[p],
    );
    if (missing < 0) mine = applySplits(mine, planSplits(mine, -missing));
    outAdded.push(align(mine, split[Math.min(near, split.length - 1)]));
    split.forEach((path, i) => outParts[i].push(path));
  }
  const total = outAdded.reduce((sum, path) => sum + path.length, 0);
  if (total > COLLECTION_LIMITS.pathSegments) return { problem: 'points' };
  return { paths: outParts.map(flatten), added: flatten(outAdded) };
}
