import type { LayerBox } from '@/editor/animation/wrapperNode';
import type { WrapperOverride } from '@/editor/animation/types';
import { project, type Homography } from '@/editor/animation/space';

export { project, unproject, type Homography } from '@/editor/animation/space';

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
