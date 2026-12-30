import { round } from '@/editor/export/styleConversions';

// --- Cardinal-spline helpers, mirroring konva/lib/shapes/Line so freehand and
// tensioned strokes export with the same curvature the canvas draws. ---

function controlPoints(
  x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, t: number,
): [number, number, number, number] {
  const d01 = Math.sqrt((x1 - x0) ** 2 + (y1 - y0) ** 2);
  const d12 = Math.sqrt((x2 - x1) ** 2 + (y2 - y1) ** 2);
  const fa = (t * d01) / (d01 + d12);
  const fb = (t * d12) / (d01 + d12);
  return [x1 - fa * (x2 - x0), y1 - fa * (y2 - y0), x1 + fb * (x2 - x0), y1 + fb * (y2 - y0)];
}

function expandTensionPoints(p: number[], tension: number): number[] {
  const out: number[] = [];
  for (let n = 2; n < p.length - 2; n += 2) {
    const cp = controlPoints(p[n - 2], p[n - 1], p[n], p[n + 1], p[n + 2], p[n + 3], tension);
    if (Number.isNaN(cp[0])) continue;
    out.push(cp[0], cp[1], p[n], p[n + 1], cp[2], cp[3]);
  }
  return out;
}

/** Build an SVG path `d` for a (optionally tensioned) open polyline, matching
 * Konva.Line's `_sceneFunc`. */
export function strokePathData(points: number[], tension: number): string {
  const length = points.length;
  if (length < 2) return '';
  let d = `M ${round(points[0])} ${round(points[1])}`;
  if (tension !== 0 && length > 4) {
    const tp = expandTensionPoints(points, tension);
    d += ` Q ${round(tp[0])} ${round(tp[1])} ${round(tp[2])} ${round(tp[3])}`;
    let n = 4;
    while (n < tp.length - 2) {
      d += ` C ${round(tp[n++])} ${round(tp[n++])} ${round(tp[n++])} ${round(tp[n++])} ${round(tp[n++])} ${round(tp[n++])}`;
    }
    d += ` Q ${round(tp[tp.length - 2])} ${round(tp[tp.length - 1])} ${round(points[length - 2])} ${round(points[length - 1])}`;
  } else {
    for (let n = 2; n < length; n += 2) d += ` L ${round(points[n])} ${round(points[n + 1])}`;
  }
  return d;
}

/** Points along the same curve as {@link strokePathData}, `steps` per piece. */
export function splineSamples(
  points: number[],
  tension: number,
  steps: number,
): number[] {
  const tp = expandTensionPoints(points, tension);
  if (tp.length < 4) return points;
  const out = points.slice(0, 2);
  const curve = (...p: [number, number][]) => {
    const start: [number, number] = [out[out.length - 2], out[out.length - 1]];
    for (let n = 1; n <= steps; n++) {
      // De Casteljau, for quadratic and cubic pieces alike.
      let level = [start, ...p];
      while (level.length > 1)
        level = level
          .slice(1)
          .map((b, i): [number, number] => [
            level[i][0] + ((b[0] - level[i][0]) * n) / steps,
            level[i][1] + ((b[1] - level[i][1]) * n) / steps,
          ]);
      out.push(...level[0]);
    }
  };
  curve([tp[0], tp[1]], [tp[2], tp[3]]);
  for (let n = 4; n < tp.length - 2; n += 6)
    curve([tp[n], tp[n + 1]], [tp[n + 2], tp[n + 3]], [tp[n + 4], tp[n + 5]]);
  curve(
    [tp[tp.length - 2], tp[tp.length - 1]],
    [points[points.length - 2], points[points.length - 1]],
  );
  return out;
}
