import type { LayerBox } from '@/editor/animation/wrapperNode';
import type { WrapperOverride } from '@/editor/animation/types';

/**
 * Where a flat layer lands on the board once it is moved, turned and tilted.
 *
 * A flat plane seen in perspective is a 3 × 3 homography, so drawing, clicking
 * and the canvas mesh all share this one matrix. The rules follow CSS:
 * `perspective(p) rotateZ() rotateX() rotateY()` around the layer's center.
 */

/** A layer's pose in space, on top of its flat animation override. */
export interface LayerTilt {
  /** Degrees around the horizontal axis. */
  tiltX: number;
  /** Degrees around the vertical axis. */
  tiltY: number;
  /** Pixels towards the viewer. */
  depth: number;
  /** Viewing distance in pixels. Smaller is more dramatic. */
  perspective: number;
}

/** Row-major: `x' = (m0 x + m1 y + m2) / w`, `w = m6 x + m7 y + m8`. */
export type Homography = readonly number[];

/** Points this close to the viewer, or behind, cannot be drawn. */
const MIN_W = 1e-4;

export function layerHomography(
  box: LayerBox,
  override: WrapperOverride,
  tilt?: LayerTilt,
): Homography {
  const rad = Math.PI / 180;
  const cz = Math.cos(override.rotation * rad);
  const sz = Math.sin(override.rotation * rad);
  const cx = Math.cos((tilt?.tiltX ?? 0) * rad);
  const sx = Math.sin((tilt?.tiltX ?? 0) * rad);
  const cy = Math.cos((tilt?.tiltY ?? 0) * rad);
  const sy = Math.sin((tilt?.tiltY ?? 0) * rad);
  // First two columns of Rz · Rx · Ry. The plane has no third coordinate.
  const [kx, ky] = [override.scaleX, override.scaleY];
  const xx = (cz * cy - sz * sx * sy) * kx;
  const xy = -sz * cx * ky;
  const yx = (sz * cy + cz * sx * sy) * kx;
  const yy = cz * cx * ky;
  const zx = -cx * sy * kx;
  const zy = sx * ky;

  const p = tilt?.perspective ?? 0;
  const a = p ? -zx / p : 0;
  const b = p ? -zy / p : 0;
  const ox = box.x + box.w / 2;
  const oy = box.y + box.h / 2;
  const tx = ox + override.dx;
  const ty = oy + override.dy;
  const w = 1 - (p ? (tilt?.depth ?? 0) / p : 0) - a * ox - b * oy;
  return [
    xx + tx * a,
    xy + tx * b,
    tx * w - xx * ox - xy * oy,
    yx + ty * a,
    yy + ty * b,
    ty * w - yx * ox - yy * oy,
    a,
    b,
    w,
  ];
}

/** Null when the point is behind the viewer. */
export function project(
  m: Homography,
  x: number,
  y: number,
): { x: number; y: number } | null {
  const w = m[6] * x + m[7] * y + m[8];
  if (w < MIN_W) return null;
  return {
    x: (m[0] * x + m[1] * y + m[2]) / w,
    y: (m[3] * x + m[4] * y + m[5]) / w,
  };
}

/** The point of the resting layer under a point of the board, or null when the
 * plane is seen edge-on or the point misses it. */
export function unproject(
  m: Homography,
  x: number,
  y: number,
): { x: number; y: number } | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (Math.abs(det) < 1e-9) return null;
  const u = (e * i - f * h) * x + (c * h - b * i) * y + (b * f - c * e);
  const v = (f * g - d * i) * x + (a * i - c * g) * y + (c * d - a * f);
  const w = (d * h - e * g) * x + (b * g - a * h) * y + (a * e - b * d);
  if (!w) return null;
  const point = { x: u / w, y: v / w };
  return project(m, point.x, point.y) ? point : null;
}

/** Whether the viewer sees the back of the layer. */
export function showsBack(m: Homography, box: LayerBox): boolean {
  const corners = [
    project(m, box.x, box.y),
    project(m, box.x + box.w, box.y),
    project(m, box.x, box.y + box.h),
  ];
  if (corners.some((corner) => !corner)) return false;
  const [o, r, d] = corners as { x: number; y: number }[];
  return (r.x - o.x) * (d.y - o.y) - (r.y - o.y) * (d.x - o.x) < 0;
}
