import type { ShapeLayer } from '@/lib/schema';
import { layerCornerRadii } from '@/editor/utils/shapeParams';
import { contours, handle, type Point } from './geometry';
import { splineSamples } from './strokePath';

/** Steps per curve. Enough for a length within a fraction of a percent. */
const STEPS = 24;

function distance(a: Point, b: Point) {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function polylineLength(points: readonly number[]): number {
  let length = 0;
  for (let i = 2; i < points.length; i += 2)
    length += Math.hypot(
      points[i] - points[i - 2],
      points[i + 1] - points[i - 1],
    );
  return length;
}

/** The first `share` of an open line, with the widths of a pressure stroke cut
 * at the same place. */
export function trimLine(
  points: readonly number[],
  share: number,
  widths?: readonly number[],
): { points: number[]; widths?: number[] } {
  let left = polylineLength(points) * Math.max(0, Math.min(1, share));
  const out = points.slice(0, 2);
  const outWidths = widths?.slice(0, 1);
  for (let i = 2; i < points.length; i += 2) {
    const [ax, ay, bx, by] = points.slice(i - 2, i + 2);
    const step = Math.hypot(bx - ax, by - ay);
    const at = step > left ? left / step : 1;
    out.push(ax + (bx - ax) * at, ay + (by - ay) * at);
    if (widths && outWidths) {
      const a = widths[i / 2 - 1];
      outWidths.push(a + (widths[i / 2] - a) * at);
    }
    left -= step;
    if (left <= 0) break;
  }
  return { points: out, widths: outWidths };
}

/** The line a stroke is drawn along, as straight pieces. */
export function flatLine(points: readonly number[], tension: number): number[] {
  return tension && points.length > 4
    ? splineSamples([...points], tension, STEPS)
    : [...points];
}

/** Length of the outline that a closed shape's stroke follows. A path with
 * several contours counts the longest one, because a dash starts again on each. */
export function outlineLength(layer: ShapeLayer): number {
  const { w, h } = layer;
  if (layer.shape === 'ellipse') {
    const a = w / 2,
      b = h / 2,
      q = ((a - b) / (a + b)) ** 2;
    return Math.PI * (a + b) * (1 + (3 * q) / (10 + Math.sqrt(4 - 3 * q)));
  }
  if (layer.shape === 'path')
    return Math.max(
      ...contours(layer.pathSegments ?? []).map((path) => {
        let length = 0;
        path.forEach((a, i) => {
          const b = path[i + 1] ?? (a.close ? path[0] : null);
          if (!b) return;
          const p = [a, handle(a, 'out'), handle(b, 'in'), b];
          let last: Point | null = null;
          for (let n = 0; n <= STEPS; n++) {
            const t = n / STEPS,
              u = 1 - t;
            const k = [u ** 3, 3 * u * u * t, 3 * u * t * t, t ** 3];
            const point = {
              x: w * p.reduce((sum, v, j) => sum + v.x * k[j], 0),
              y: h * p.reduce((sum, v, j) => sum + v.y * k[j], 0),
            };
            if (last) length += distance(last, point);
            last = point;
          }
        });
        return length;
      }),
    );
  if (layer.shape === 'polygon') {
    const points = layer.points ?? [0, 0, w, h];
    return polylineLength([...points, points[0], points[1]]);
  }
  const corners = layerCornerRadii(layer).reduce((sum, r) => sum + r, 0);
  return 2 * (w + h) - corners * (2 - Math.PI / 2);
}

/** Dashes that show the first `length` px of an outline and keep the stroke's
 * own dash pattern inside it. */
export function drawnDash(
  length: number,
  total: number,
  pattern?: readonly number[],
): number[] {
  // One gap longer than the outline, so the pattern never starts over.
  const rest = total * 2 + 1;
  const step = pattern?.reduce((sum, v) => sum + v, 0) ?? 0;
  if (!pattern?.length || step <= 0 || length / step > 2_000)
    return [length, rest];
  const dashes = pattern.length % 2 ? [...pattern, ...pattern] : pattern;
  const out: number[] = [];
  let left = length;
  for (let i = 0; left > 0; i++) {
    const size = Math.min(left, dashes[i % dashes.length]);
    out.push(size);
    left -= size;
  }
  if (out.length % 2) out.push(rest);
  else out[out.length - 1] += rest;
  return out;
}
