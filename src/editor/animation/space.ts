import {
  type CalqoLayer,
  type Camera,
  type CameraPose,
  type LayerSpace,
} from '@/lib/schema';
import type { WrapperOverride } from './types';

/**
 * Where a flat layer lands on the board once it is turned in space and seen by
 * the camera.
 *
 * A flat plane seen in perspective is a 3 × 3 homography. The evaluator makes one
 * for each layer that leaves the board, so the preview, video, clicks and the
 * web page cannot disagree about where a layer is.
 *
 * A layer is turned in front of its own lens, around its pivot. The result is a
 * flat picture again, which the camera of the board sees at the layer's
 * distance. Equal cards therefore turn alike wherever they are.
 */

/** Row-major: `x' = (m0 x + m1 y + m2) / w`, `w = m6 x + m7 y + m8`. */
export type Homography = readonly number[];

/** Points this close to the viewer, or behind, cannot be drawn. */
const MIN_W = 1e-4;
export const DEFAULT_PERSPECTIVE = 2.5;
export const DEFAULT_LENS = 1.5;
/** Nothing comes closer to the lens than this share of the viewing distance. */
const CLOSEST = 0.15;

const RAD = Math.PI / 180;

export function multiply(a: Homography, b: Homography): Homography {
  const out: number[] = [];
  for (let r = 0; r < 9; r += 3)
    for (let c = 0; c < 3; c++)
      out.push(a[r] * b[c] + a[r + 1] * b[c + 3] + a[r + 2] * b[c + 6]);
  return out;
}

/** A canvas matrix `[a, b, c, d, e, f]` as a homography. */
export const affine = ([a, b, c, d, e, f]: readonly number[]): Homography => [
  a, c, e, b, d, f, 0, 0, 1,
];

const moved = (x: number, y: number): Homography => [1, 0, x, 0, 1, y, 0, 0, 1];

export function invert(m: Homography): Homography | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (!(Math.abs(det) > 1e-9)) return null;
  return [
    (e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det,
    (f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det,
    (d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det,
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
  const inverse = invert(m);
  if (!inverse) return null;
  const [a, b, c, d, e, f, g, h, i] = inverse;
  const w = g * x + h * y + i;
  if (!w) return null;
  const point = {
    x: (a * x + b * y + c) / w,
    y: (d * x + e * y + f) / w,
  };
  return project(m, point.x, point.y) ? point : null;
}

/** Whether a plane keeps straight lines parallel, so a canvas can draw it. */
export const isAffine = (m: Homography): boolean =>
  Math.abs(m[6]) < 1e-9 && Math.abs(m[7]) < 1e-9 && m[8] > MIN_W;

/** What the compiler knows about a layer that can leave the board. */
export interface CompiledSpace {
  box: { x: number; y: number; w: number; h: number };
  /** The turned box around a rotated layer turns around the same point. */
  rotation: number;
  pivot: { x: number; y: number };
  /** Viewing distance for the layer's own turns, in px. */
  lens: number;
  tiltX: number;
  tiltY: number;
  surface?: LayerSpace['surface'];
  strength?: number;
  hideBack: boolean;
  /** Only layers that lie directly on the board are seen by the camera. */
  onBoard: boolean;
  /** px in front of the board. */
  distance: number;
  /** Fills the board, and must keep doing so while the camera moves. */
  covers: boolean;
}

export interface CompiledCamera {
  width: number;
  height: number;
  /** Viewing distance in px. */
  lens: number;
  move: Camera | null;
}

/** One layer in space at one moment. */
export interface LayerPose {
  surface?: { kind: NonNullable<LayerSpace['surface']>; strength: number; phase: number };
  /** The layer's own turn around a point of the board. */
  turn: { x: number; y: number; tiltX: number; tiltY: number; lens: number } | null;
  camera: {
    /** Middle of the board. */
    cx: number;
    cy: number;
    lens: number;
    pose: CameraPose;
    /** px towards the viewer. */
    depth: number;
    /** Keeps the layer as large as designed at its distance. */
    scale: number;
  } | null;
}

export const RESTING_CAMERA: Readonly<CameraPose> = Object.freeze({
  x: 0,
  y: 0,
  z: 0,
  tiltX: 0,
  tiltY: 0,
});

export const isTilted = (space: LayerSpace | undefined): boolean =>
  !!space && (
    !!space.surface ||
    (space.tiltX ?? 0) % 360 !== 0 ||
    (space.tiltY ?? 0) % 360 !== 0
  );

/** A group with a front and a back. */
export const isCard = (layer: CalqoLayer): boolean =>
  layer.type === 'group' && layer.children.some((child) => child.back);

export function compiledSpace(
  layer: Pick<CalqoLayer, 'x' | 'y' | 'w' | 'h' | 'rotation' | 'space'>,
  board: { width: number; height: number } | null,
  distance = 0,
): CompiledSpace {
  const { x, y, w, h, rotation, space = {} } = layer;
  return {
    box: { x, y, w, h },
    rotation,
    pivot: { x: space.pivotX ?? 0.5, y: space.pivotY ?? 0.5 },
    lens: Math.max(1, w, h) * (space.perspective ?? DEFAULT_PERSPECTIVE),
    tiltX: space.tiltX ?? 0,
    tiltY: space.tiltY ?? 0,
    surface: space.surface,
    strength: space.strength,
    hideBack: space.backface === 'hidden',
    onBoard: !!board,
    distance,
    covers:
      !!board &&
      rotation === 0 &&
      !isTilted(space) &&
      x <= 0.5 &&
      y <= 0.5 &&
      x + w >= board.width - 0.5 &&
      y + h >= board.height - 0.5,
  };
}

/** Layers turn around the horizontal axis last, as CSS `rotateX() rotateY()`. */
function turned(tiltX: number, tiltY: number) {
  const cx = Math.cos(tiltX * RAD);
  const sx = Math.sin(tiltX * RAD);
  const cy = Math.cos(tiltY * RAD);
  const sy = Math.sin(tiltY * RAD);
  // Columns of Rx · Ry.
  return {
    x: [cy, sx * sy, -cx * sy],
    y: [0, cx, sx],
    z: [sy, -sx * cy, cx * cy],
  };
}

function turnHomography(turn: NonNullable<LayerPose['turn']>): Homography {
  const { x, y, lens } = turn;
  const r = turned(turn.tiltX, turn.tiltY);
  const flat: Homography = [
    r.x[0], r.y[0], 0,
    r.x[1], r.y[1], 0,
    -r.x[2] / lens, -r.y[2] / lens, 1,
  ];
  return multiply(moved(x, y), multiply(flat, moved(-x, -y)));
}

function cameraHomography(
  camera: NonNullable<LayerPose['camera']>,
): Homography {
  const { cx, cy, lens, pose, depth, scale } = camera;
  const r = turned(pose.tiltX, pose.tiltY);
  // The plane lies `depth` in front of the board and has moved by the camera.
  const at = [0, 1, 2].map(
    (i) => -pose.x * r.x[i] - pose.y * r.y[i] + depth * r.z[i],
  );
  const flat: Homography = [
    r.x[0] * scale, r.y[0] * scale, at[0],
    r.x[1] * scale, r.y[1] * scale, at[1],
    (-r.x[2] * scale) / lens, (-r.y[2] * scale) / lens,
    1 - (at[2] + pose.z) / lens,
  ];
  return multiply(moved(cx, cy), multiply(flat, moved(-cx, -cy)));
}

/** The matrix of the flat override: around the middle of the layer. */
export function flatMatrix(
  box: CompiledSpace['box'],
  { dx, dy, scaleX, scaleY, rotation }: WrapperOverride,
): Homography {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const c = Math.cos(rotation * RAD);
  const s = Math.sin(rotation * RAD);
  return multiply(
    [c * scaleX, -s * scaleY, cx + dx, s * scaleX, c * scaleY, cy + dy, 0, 0, 1],
    moved(-cx, -cy),
  );
}

/** Where the camera is at a time. Null while it rests. */
export function cameraPoseAt(
  camera: CompiledCamera | undefined,
  share: number,
  ease: (easing: NonNullable<Camera['easing']>, t: number) => number,
): CameraPose | null {
  const move = camera?.move;
  if (!move) return null;
  const { from, to, back } = move;
  const there = back ? 1 - Math.abs(share * 2 - 1) : share;
  const at = ease(move.easing ?? 'ease-in-out', Math.max(0, Math.min(1, there)));
  const mix = (key: keyof CameraPose) => from[key] + (to[key] - from[key]) * at;
  return {
    x: mix('x'),
    y: mix('y'),
    z: mix('z'),
    tiltX: mix('tiltX'),
    tiltY: mix('tiltY'),
  };
}

/** The smallest growth with which a layer still fills the board. */
function coverScale(
  space: CompiledSpace,
  board: CompiledCamera,
  camera: NonNullable<LayerPose['camera']>,
): number {
  const { box } = space;
  const fills = (grow: number) => {
    const m = cameraHomography({ ...camera, scale: camera.scale * grow });
    return [0, board.width].every((x) =>
      [0, board.height].every((y) => {
        const at = unproject(m, x, y);
        return (
          !!at &&
          at.x >= box.x - 0.5 &&
          at.y >= box.y - 0.5 &&
          at.x <= box.x + box.w + 0.5 &&
          at.y <= box.y + box.h + 0.5
        );
      }),
    );
  };
  if (fills(1)) return 1;
  let low = 1;
  let high = 4;
  for (let i = 0; i < 16; i++) {
    const middle = (low + high) / 2;
    if (fills(middle)) high = middle;
    else low = middle;
  }
  return high;
}

/** Put a layer in space. Leaves `out` flat when it lies on the board. */
export function composePlane(
  out: WrapperOverride,
  space: CompiledSpace,
  board: CompiledCamera | undefined,
  camera: CameraPose | null,
  phase = 0,
): void {
  const { box } = space;
  const tiltX = space.tiltX + out.tiltX;
  const tiltY = space.tiltY + out.tiltY;
  const flatTurn = tiltX % 360 === 0 && tiltY % 360 === 0;
  const pose: LayerPose = { turn: null, camera: null };
  if (!flatTurn) {
    const px = box.w * (out.pivotX ?? space.pivot.x);
    const py = box.h * (out.pivotY ?? space.pivot.y);
    const c = Math.cos(space.rotation * RAD);
    const s = Math.sin(space.rotation * RAD);
    const at = project(
      flatMatrix(box, out),
      box.x + px * c - py * s,
      box.y + px * s + py * c,
    )!;
    // A layer that grows moves its lens away, so it looks the same but larger.
    const size = Math.max(0.01, Math.abs(out.scaleX), Math.abs(out.scaleY));
    pose.turn = { ...at, tiltX, tiltY, lens: space.lens * size };
  }
  const seen = space.onBoard ? camera : null;
  if (board && (out.depth || seen)) {
    const { lens, width, height } = board;
    const near = lens * (1 - CLOSEST);
    // Without a camera a layer stands on the board, and comes closer from there.
    const distance = seen ? Math.min(near, space.distance) : 0;
    const own: NonNullable<LayerPose['camera']> = {
      cx: space.onBoard ? width / 2 : box.x + box.w / 2,
      cy: space.onBoard ? height / 2 : box.y + box.h / 2,
      lens,
      pose: seen ?? RESTING_CAMERA,
      depth: Math.min(near - (seen?.z ?? 0), distance + out.depth),
      scale: (lens - distance) / lens,
    };
    if (seen && space.covers) own.scale *= coverScale(space, board, own);
    pose.camera = own;
  }
  if (space.surface)
    pose.surface = { kind: space.surface, strength: space.strength ?? 0.6, phase };
  if (!pose.turn && !pose.camera && !pose.surface) return;
  out.pose = pose;
  out.plane = poseHomography(pose, flatMatrix(box, out));
  const back = Math.cos(tiltX * RAD) * Math.cos(tiltY * RAD) < 0;
  out.back = !!pose.turn && showsBack(out.plane, box, back);
  out.upsideDown = Math.cos(tiltX * RAD) < 0;
  if (out.back && space.hideBack) out.opacity = 0;
}

export function poseHomography(pose: LayerPose, flat: Homography): Homography {
  let m = flat;
  if (pose.turn) m = multiply(turnHomography(pose.turn), m);
  if (pose.camera) m = multiply(cameraHomography(pose.camera), m);
  return m;
}

/** A whole board on its way in or out, for the transitions between boards. It
 * turns around a point `depth` px behind it, and `z` is px towards the viewer. */
export const boardPlane = (
  width: number,
  height: number,
  {
    tiltX = 0,
    tiltY = 0,
    depth = 0,
    z = 0,
    y = 0,
  }: { tiltX?: number; tiltY?: number; depth?: number; z?: number; y?: number },
): Homography =>
  cameraHomography({
    cx: width / 2,
    cy: height / 2,
    lens: Math.max(width, height) * DEFAULT_LENS,
    pose: { x: 0, y: -y, z, tiltX, tiltY },
    depth,
    scale: 1,
  });

/** Whether the viewer sees the back of the layer. Perspective decides near
 * edge-on; `otherwise` answers when a corner is behind the viewer. */
function showsBack(
  m: Homography,
  box: CompiledSpace['box'],
  otherwise: boolean,
): boolean {
  const o = project(m, box.x, box.y);
  const r = project(m, box.x + box.w, box.y);
  const d = project(m, box.x, box.y + box.h);
  if (!o || !r || !d) return otherwise;
  return (r.x - o.x) * (d.y - o.y) - (r.y - o.y) * (d.x - o.x) < 0;
}

const near = (value: number, digits = 3) => {
  const f = 10 ** digits;
  return Math.round(value * f) / f || 0;
};

/** The same pose as CSS transform functions, for an origin at the top left of
 * the board. Always the same list for a layer, so a browser blends two frames
 * number by number. */
export function poseCss(
  pose: LayerPose,
  shape: { turns: boolean; seen: boolean; cx: number; cy: number; lens: number },
): string {
  const parts: string[] = [];
  if (shape.seen) {
    const c = pose.camera ?? {
      cx: shape.cx,
      cy: shape.cy,
      lens: shape.lens,
      pose: RESTING_CAMERA,
      depth: 0,
      scale: 1,
    };
    parts.push(
      `translate(${near(c.cx)}px,${near(c.cy)}px)`,
      `perspective(${near(c.lens)}px)`,
      `translateZ(${near(c.pose.z)}px)`,
      `rotateX(${near(c.pose.tiltX)}deg)`,
      `rotateY(${near(c.pose.tiltY)}deg)`,
      `translate3d(${near(-c.pose.x)}px,${near(-c.pose.y)}px,${near(c.depth)}px)`,
      `scale(${near(c.scale, 5)})`,
      `translate(${near(-c.cx)}px,${near(-c.cy)}px)`,
    );
  }
  if (shape.turns) {
    const t = pose.turn ?? { x: 0, y: 0, tiltX: 0, tiltY: 0, lens: 1000 };
    parts.push(
      `translate(${near(t.x)}px,${near(t.y)}px)`,
      // The turned layer is a flat picture for the camera.
      'scale3d(1,1,0.001)',
      `perspective(${near(t.lens)}px)`,
      `rotateX(${near(t.tiltX)}deg)`,
      `rotateY(${near(t.tiltY)}deg)`,
      `translate(${near(-t.x)}px,${near(-t.y)}px)`,
    );
  }
  return parts.join(' ');
}
