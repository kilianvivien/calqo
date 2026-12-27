import type {
  CalqoLayer,
  Easing,
  Keyframe,
  LayerAnimation,
  PaintTrack,
  Track,
} from '@/lib/schema';
import { evaluateWindowsInto, createIdentityOverride } from './evaluator';
import type { CompiledWindow, WrapperOverride } from './types';

/**
 * A layer's own motion holds one track per transform property, each with its own
 * keyframe times. The simple view shows a "pose": every time at which at least
 * one of the tracks has a keyframe. Editing a pose edits all of them together,
 * so motions made with whole poses keep one diamond per pose.
 */
export const MOTION_PROPS = [
  'dx',
  'dy',
  'scaleX',
  'scaleY',
  'rotation',
  'opacity',
] as const;

export type MotionProp = (typeof MOTION_PROPS)[number];
export type MotionPose = Pick<
  WrapperOverride,
  'dx' | 'dy' | 'scaleX' | 'scaleY' | 'rotation' | 'opacity'
>;

interface MotionMatrixDecomposition {
  rotation: number;
  scaleX: number;
  scaleY: number;
}

/** Recover wrapper attributes from its affine matrix. Konva's transform
 * decomposition exposes the rotation/scales, while translation must be
 * converted back from matrix origin to Calqo's layer-centre pivot. */
export function motionPoseFromWrapperMatrix(
  matrix: readonly [number, number, number, number, number, number],
  decomposition: MotionMatrixDecomposition,
  box: { x: number; y: number; w: number; h: number },
  opacity: number,
): MotionPose {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  return {
    dx: matrix[4] - cx + matrix[0] * cx + matrix[2] * cy,
    dy: matrix[5] - cy + matrix[1] * cx + matrix[3] * cy,
    scaleX: decomposition.scaleX,
    scaleY: decomposition.scaleY,
    rotation: decomposition.rotation,
    opacity,
  };
}

export const IDENTITY_MOTION_POSE: Readonly<MotionPose> = Object.freeze({
  dx: 0,
  dy: 0,
  scaleX: 1,
  scaleY: 1,
  rotation: 0,
  opacity: 1,
});

export const TIME_EPSILON = 1e-6;
/** A canvas drag reports values with float noise; smaller is not a change. */
const VALUE_EPSILON = 1e-3;

export type CustomMotion = Extract<LayerAnimation, { mode: 'custom' }>;

export function sameTime(a: number, b: number): boolean {
  return Math.abs(a - b) <= TIME_EPSILON;
}

function sameTimes(a: Keyframe[], b: Keyframe[]): boolean {
  return (
    a.length === b.length &&
    a.every((keyframe, index) => sameTime(keyframe.t, b[index].t))
  );
}

/** Whether a custom animation is one the timeline can edit: a single window
 * over the scene with every transform property, all sharing their first and
 * last keyframe times. */
export function isEditableMotion(
  animation: LayerAnimation | undefined,
  sceneDurationMs: number,
): animation is CustomMotion {
  if (animation?.mode !== 'custom' || animation.windows.length !== 1)
    return false;
  const window = animation.windows[0];
  if (
    Math.abs(window.start) > TIME_EPSILON ||
    Math.abs(window.duration - sceneDurationMs) > TIME_EPSILON ||
    window.tracks.length !== MOTION_PROPS.length
  ) {
    return false;
  }
  const byProp = new Map(window.tracks.map((track) => [track.prop, track]));
  const first = byProp.get(MOTION_PROPS[0]);
  return (
    !!first &&
    MOTION_PROPS.every((prop) => {
      const track = byProp.get(prop);
      return (
        !!track &&
        sameTime(track.keyframes[0].t, first.keyframes[0].t) &&
        sameTime(track.keyframes.at(-1)!.t, first.keyframes.at(-1)!.t)
      );
    })
  );
}

/** Whether every property has its keyframes at the same times. */
export function hasSharedTimes(motion: CustomMotion): boolean {
  const [first, ...rest] = motion.windows[0].tracks;
  return rest.every((track) => sameTimes(first.keyframes, track.keyframes));
}

/** Normalised times of the poses: the union over all the tracks. */
function poseShares(motion: CustomMotion): number[] {
  const times: number[] = [];
  for (const track of motion.windows[0].tracks)
    for (const { t } of track.keyframes)
      if (!times.some((other) => sameTime(other, t))) times.push(t);
  return times.sort((a, b) => a - b);
}

function identityValue(prop: MotionProp): number {
  return IDENTITY_MOTION_POSE[prop];
}

/** Deep-copy the compact motion IR field by field. `structuredClone` cannot be
 * used here: callers that edit a document in place (the MCP executor) pass an
 * immer draft, and cloning a proxy throws `DataCloneError`. */
export function cloneMotion(animation: CustomMotion): CustomMotion {
  return {
    mode: 'custom',
    ...copyPaint(animation),
    windows: animation.windows.map((window) => ({
      start: window.start,
      duration: window.duration,
      tracks: window.tracks.map((track) => ({
        prop: track.prop,
        keyframes: track.keyframes.map((keyframe) => ({ ...keyframe })),
      })),
    })),
  };
}

/** The paint tracks of an animation as a fresh `{ paint }` to spread, empty when
 * there are none. JSON keeps this safe for immer drafts. */
export function copyPaint(
  animation: LayerAnimation | undefined,
): Pick<LayerAnimation, 'paint'> {
  return animation?.paint?.length
    ? { paint: JSON.parse(JSON.stringify(animation.paint)) as PaintTrack[] }
    : {};
}

/** Create the two endpoint poses required by the schema. */
export function createEditableMotion(
  sceneDurationMs: number,
): CustomMotion {
  return {
    mode: 'custom',
    windows: [
      {
        start: 0,
        duration: sceneDurationMs,
        tracks: MOTION_PROPS.map((prop) => ({
          prop,
          keyframes: [
            { t: 0, value: identityValue(prop) },
            { t: 1, value: identityValue(prop), easing: 'ease-in-out' },
          ],
        })),
      },
    ],
  };
}

function compiledWindow(
  animation: CustomMotion,
): CompiledWindow {
  const window = animation.windows[0];
  return {
    start: window.start,
    duration: window.duration,
    tracks: window.tracks.map((track) => ({
      prop: track.prop,
      keyframes: track.keyframes.map((keyframe, index) => ({
        ...keyframe,
        easing: keyframe.easing ?? (index === 0 ? 'linear' : 'ease-in-out'),
      })),
    })),
  };
}

/** Evaluate the visible pose at the playhead so inserting a keyframe is inert. */
export function motionPoseAt(
  animation: LayerAnimation | undefined,
  sceneDurationMs: number,
  timeMs: number,
): MotionPose {
  if (!isEditableMotion(animation, sceneDurationMs)) {
    return { ...IDENTITY_MOTION_POSE };
  }
  const override = evaluateWindowsInto(
    [compiledWindow(animation)],
    Math.max(0, Math.min(timeMs, sceneDurationMs)),
    createIdentityOverride(),
  );
  return {
    dx: override.dx,
    dy: override.dy,
    scaleX: override.scaleX,
    scaleY: override.scaleY,
    rotation: override.rotation,
    opacity: override.opacity,
  };
}

/** Scene-relative keyframe times used by the compact diamond lane. */
export function motionKeyframeTimes(
  animation: LayerAnimation | undefined,
  sceneDurationMs: number,
): number[] {
  if (!isEditableMotion(animation, sceneDurationMs)) return [];
  return poseShares(animation).map((t) => Math.round(t * sceneDurationMs));
}

export function normalizedTime(timeMs: number, sceneDurationMs: number): number {
  if (sceneDurationMs <= 0) return 0;
  return Math.max(0, Math.min(1, Math.round(timeMs) / sceneDurationMs));
}

function upsertKeyframe(
  keyframes: Keyframe[],
  t: number,
  value: number,
  easing: Easing | undefined,
): Keyframe[] {
  const existing = keyframes.find((keyframe) => sameTime(keyframe.t, t));
  const eased = easing ?? existing?.easing ?? DEFAULT_SEGMENT_EASING;
  return [
    ...keyframes.filter((keyframe) => keyframe !== existing),
    { t: existing?.t ?? t, value, ...(t > 0 ? { easing: eased } : {}) },
  ].sort((a, b) => a.t - b.t);
}

/** Insert or update a transform pose. While all the properties share their
 * times the whole pose is written. Once they differ, only the properties that
 * change, or that already have a keyframe here, are: a drag that moves the
 * layer does not add a keyframe to its opacity. */
export function upsertMotionKeyframe(
  animation: LayerAnimation | undefined,
  sceneDurationMs: number,
  timeMs: number,
  pose: MotionPose,
  easing?: Easing,
): CustomMotion {
  const next = isEditableMotion(animation, sceneDurationMs)
    ? cloneMotion(animation)
    : { ...createEditableMotion(sceneDurationMs), ...copyPaint(animation) };
  const t = normalizedTime(timeMs, sceneDurationMs);
  const current = poseAtShare(next, t);
  const changed = hasSharedTimes(next)
    ? []
    : MOTION_PROPS.filter(
        (prop) => Math.abs(pose[prop] - current[prop]) > VALUE_EPSILON,
      );
  next.windows[0].tracks = next.windows[0].tracks.map((track): Track => {
    const prop = track.prop as MotionProp;
    const wanted =
      !changed.length ||
      changed.includes(prop) ||
      track.keyframes.some((keyframe) => sameTime(keyframe.t, t));
    return wanted
      ? {
          ...track,
          keyframes: upsertKeyframe(track.keyframes, t, pose[prop], easing),
        }
      : track;
  });
  return next;
}

/** Remove every transform keyframe at one time. The first and last poses set
 * the bounds of the scene and stay. */
export function removeMotionKeyframe(
  animation: LayerAnimation | undefined,
  sceneDurationMs: number,
  timeMs: number,
): CustomMotion | null {
  if (!isEditableMotion(animation, sceneDurationMs)) return null;
  const times = poseShares(animation);
  const t = times.find(
    (time) => Math.round(time * sceneDurationMs) === Math.round(timeMs),
  );
  if (t === undefined || t === times[0] || t === times.at(-1)) return null;
  const next = cloneMotion(animation);
  next.windows[0].tracks = next.windows[0].tracks.map((track): Track => ({
    ...track,
    keyframes: track.keyframes.filter((keyframe) => !sameTime(keyframe.t, t)),
  }));
  return next;
}

/** Stretch every custom window in a layer tree by `ratio`, in place.
 *
 * Scene duration and custom windows are coupled twice over: the schema rejects
 * a window that ends after the scene (`artboardSchema`), and the compact
 * keyframe lane only recognises a window that spans the scene exactly
 * ({@link isEditableMotion}). Any code path that changes a scene's duration must
 * therefore rescale alongside it — the user command and the MCP executor share
 * this helper so the two cannot drift. */
export function rescaleCustomWindows(
  layers: CalqoLayer[],
  ratio: number,
): void {
  if (!Number.isFinite(ratio) || ratio === 1) return;
  for (const layer of layers) {
    if (layer.animation?.mode === 'custom') {
      for (const window of layer.animation.windows) {
        window.start *= ratio;
        window.duration *= ratio;
      }
    }
    if (layer.type === 'group') rescaleCustomWindows(layer.children, ratio);
  }
}

export function hasMotionKeyframeAt(
  animation: LayerAnimation | undefined,
  sceneDurationMs: number,
  timeMs: number,
): boolean {
  const rounded = Math.round(timeMs);
  return motionKeyframeTimes(animation, sceneDurationMs).includes(rounded);
}

/** One interpolated stretch between two consecutive poses. */
export interface MotionSegment {
  /** Index of the pose the segment eases *into*. */
  index: number;
  from: number;
  to: number;
  easing: Easing;
}

/** Default easing into a pose when the document leaves it unset. */
export const DEFAULT_SEGMENT_EASING: Easing = 'ease-in-out';

/** Scene-relative segments of a compact motion, with their resolved easing. */
export function motionSegments(
  animation: LayerAnimation | undefined,
  sceneDurationMs: number,
): MotionSegment[] {
  if (!isEditableMotion(animation, sceneDurationMs)) return [];
  const times = poseShares(animation);
  return times.slice(1).map((t, i) => ({
    index: i + 1,
    from: Math.round(times[i] * sceneDurationMs),
    to: Math.round(t * sceneDurationMs),
    easing: poseEasing(animation, i + 1),
  }));
}

/** The easing into pose `index`, read from the first property that has a
 * keyframe there. */
function poseEasing(motion: CustomMotion, index: number): Easing {
  const t = poseShares(motion)[index];
  for (const { keyframes } of motion.windows[0].tracks) {
    const keyframe = keyframes.find((k) => sameTime(k.t, t));
    if (keyframe) return keyframe.easing ?? DEFAULT_SEGMENT_EASING;
  }
  return DEFAULT_SEGMENT_EASING;
}

/** Set the easing into pose `index` on every track with a keyframe there. */
export function setMotionSegmentEasing(
  animation: LayerAnimation | undefined,
  sceneDurationMs: number,
  index: number,
  easing: Easing,
): CustomMotion | null {
  if (!isEditableMotion(animation, sceneDurationMs)) return null;
  const t = index < 1 ? undefined : poseShares(animation)[index];
  if (t === undefined) return null;
  const next = cloneMotion(animation);
  for (const track of next.windows[0].tracks)
    for (const keyframe of track.keyframes)
      if (sameTime(keyframe.t, t)) keyframe.easing = easing;
  return next;
}

/** Change only the position of the pose at `timeMs`, keeping its rotation,
 * scale and opacity and every other pose untouched. */
export function setMotionPosePosition(
  animation: LayerAnimation | undefined,
  sceneDurationMs: number,
  timeMs: number,
  dx: number,
  dy: number,
): CustomMotion | null {
  if (!hasMotionKeyframeAt(animation, sceneDurationMs, timeMs)) return null;
  const motion = animation as CustomMotion;
  const index = motionKeyframeTimes(motion, sceneDurationMs).indexOf(
    Math.round(timeMs),
  );
  const t = poseShares(motion)[index];
  const next = cloneMotion(motion);
  for (const track of next.windows[0].tracks) {
    const value = track.prop === 'dx' ? dx : track.prop === 'dy' ? dy : null;
    if (value !== null)
      track.keyframes = upsertKeyframe(track.keyframes, t, value, undefined);
  }
  return next;
}

/** Every property at a normalised time: the stored value where there is a
 * keyframe, the interpolated one elsewhere. */
function poseAtShare(motion: CustomMotion, t: number): MotionPose {
  const { start, duration, tracks } = motion.windows[0];
  const pose = motionPoseAt(motion, duration, start + t * duration);
  for (const track of tracks) {
    const keyframe = track.keyframes.find((k) => sameTime(k.t, t));
    if (keyframe) pose[track.prop as MotionProp] = keyframe.value;
  }
  return pose;
}

/** The pose at pose time `index`. */
export function motionPoseAtIndex(
  animation: CustomMotion,
  index: number,
): MotionPose {
  return poseAtShare(animation, poseShares(animation)[index] ?? 1);
}
