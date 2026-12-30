import {
  PAINT_NUMBER_RANGE,
  type CalqoLayer,
  type Easing,
  type LayerAnimation,
  type PaintKeyframe,
  type PaintNumberProp,
  type PaintProp,
  type PaintTrack,
  type PaintValue,
  type PathSegment,
} from '@/lib/schema';
import {
  DEFAULT_SEGMENT_EASING,
  IDENTITY_MOTION_POSE,
  MOTION_PROPS,
  TIME_EPSILON,
  cloneMotion,
  copyPaint,
  createEditableMotion,
  isEditableMotion,
  motionPoseAt,
  normalizedTime,
  type MotionProp,
} from './keyframes';
import { matchOutlines, type MorphProblem } from './morph';
import { paintTrackValue, restingPaint } from './paint';

/** One property over the scene, whether it moves the layer or paints it. */
export type TrackProp = MotionProp | PaintProp;

export function isMotionProp(prop: string): prop is MotionProp {
  return (MOTION_PROPS as readonly string[]).includes(prop);
}

export interface PropertyKeyframe {
  /** ms from the scene start. */
  time: number;
  /** Share of the scene, as stored. */
  t: number;
  value: PaintValue;
  easing: Easing;
}

export interface PropertyTrack {
  prop: TrackProp;
  keyframes: PropertyKeyframe[];
}

function listed(
  prop: TrackProp,
  keyframes: readonly { t: number; value: PaintValue; easing?: Easing }[],
  sceneDuration: number,
): PropertyTrack {
  return {
    prop,
    keyframes: keyframes.map((k) => ({
      time: Math.round(k.t * sceneDuration),
      t: k.t,
      value: k.value,
      easing: k.easing ?? DEFAULT_SEGMENT_EASING,
    })),
  };
}

/** Every property track of a layer: motion in its usual order, then paint. */
export function propertyTracks(
  animation: LayerAnimation | undefined,
  sceneDuration: number,
): PropertyTrack[] {
  if (!animation) return [];
  const motion = isEditableMotion(animation, sceneDuration)
    ? MOTION_PROPS.map((prop) =>
        listed(
          prop,
          animation.windows[0].tracks.find((track) => track.prop === prop)!
            .keyframes,
          sceneDuration,
        ),
      )
    : [];
  return [
    ...motion,
    ...(animation.paint ?? []).map((track) =>
      listed(track.prop, track.keyframes, sceneDuration),
    ),
  ];
}

/** An animation with its paint tracks replaced. Null when nothing is left. */
export function withPaint(
  animation: LayerAnimation | undefined,
  tracks: PaintTrack[],
): LayerAnimation | null {
  const { paint: _paint, ...rest } =
    animation ?? ({ mode: 'preset' } as LayerAnimation);
  const next = rest as LayerAnimation;
  if (tracks.length) next.paint = tracks;
  return isEmptyAnimation(next) ? null : next;
}

/** The same animation, standing `distance` px in front of the board. Null when
 * nothing is left. */
export function withDistance(
  animation: LayerAnimation | undefined,
  distance: number,
): LayerAnimation | null {
  const next: LayerAnimation = { ...(animation ?? { mode: 'preset' }) };
  if (distance) next.distance = distance;
  else delete next.distance;
  return isEmptyAnimation(next) ? null : next;
}

/** An effects animation with nothing left in it. Such a layer stores no
 * animation at all, like one that never moved. */
export function isEmptyAnimation(animation: LayerAnimation): boolean {
  return (
    animation.mode === 'preset' &&
    !animation.enter &&
    !animation.emphasis &&
    !animation.exit &&
    !animation.distance &&
    !animation.paint?.length
  );
}

/** Value of a property at a time: animated, or at rest. Null when the layer does
 * not have the property. */
export function propertyValueAt(
  layer: CalqoLayer,
  prop: TrackProp,
  sceneDuration: number,
  timeMs: number,
): PaintValue | null {
  if (isMotionProp(prop))
    return motionPoseAt(layer.animation, sceneDuration, timeMs)[prop];
  const track = layer.animation?.paint?.find((t) => t.prop === prop);
  return track
    ? paintTrackValue(track, normalizedTime(timeMs, sceneDuration))
    : restingPaint(layer, prop);
}

type AnyKeyframe = { t: number; value: PaintValue; easing?: Easing };

function putKeyframe<T extends AnyKeyframe>(
  keyframes: readonly T[],
  t: number,
  value: T['value'],
  easing?: Easing,
): T[] {
  const old = keyframes.find((k) => Math.abs(k.t - t) <= TIME_EPSILON);
  const eased = easing ?? old?.easing ?? DEFAULT_SEGMENT_EASING;
  return [
    ...keyframes.filter((k) => k !== old),
    { t: old?.t ?? t, value, ...(t > 0 ? { easing: eased } : {}) } as T,
  ].sort((a, b) => a.t - b.t);
}

export type TrackEdit =
  | { ok: true; animation: LayerAnimation | null }
  | { ok: false; reason: MorphProblem | 'unsupported' | 'last' | 'missing' };

const missing: TrackEdit = { ok: false, reason: 'missing' };

/** Set a property at one time. The first edit of a property makes its track. A
 * color, a shape and the like start as designed and keep the new value until the
 * end; at the start of the scene they end as designed instead. Motion starts and
 * ends at rest. */
export function setPropertyKeyframe(
  layer: CalqoLayer,
  prop: TrackProp,
  sceneDuration: number,
  timeMs: number,
  value: PaintValue,
  easing?: Easing,
): TrackEdit {
  const t = normalizedTime(timeMs, sceneDuration);
  if (isMotionProp(prop)) {
    if (typeof value !== 'number') return { ok: false, reason: 'unsupported' };
    const next = isEditableMotion(layer.animation, sceneDuration)
      ? cloneMotion(layer.animation)
      : {
          ...createEditableMotion(sceneDuration),
          ...copyPaint(layer.animation),
        };
    for (const track of next.windows[0].tracks)
      if (track.prop === prop)
        track.keyframes = putKeyframe(track.keyframes, t, value, easing);
    return { ok: true, animation: next };
  }
  const rest = restingPaint(layer, prop);
  if (rest === null) return { ok: false, reason: 'unsupported' };
  const tracks = copyPaint(layer.animation).paint ?? [];
  const old = tracks.find((track) => track.prop === prop);
  let keyframes = (old?.keyframes ?? [
    { t: 0, value: rest },
    ...(t > 0 ? [] : [{ t: 1, value: rest, easing: DEFAULT_SEGMENT_EASING }]),
  ]) as PaintKeyframe[];
  let next = value;
  if (prop === 'path') {
    const near = keyframes.findIndex((k) => k.t >= t - TIME_EPSILON);
    const matched = matchOutlines(
      keyframes.map((k) => k.value as PathSegment[]),
      value as PathSegment[],
      near < 0 ? keyframes.length - 1 : Math.max(0, near - 1),
    );
    if ('problem' in matched) return { ok: false, reason: matched.problem };
    keyframes = keyframes.map(
      (k, i) => ({ ...k, value: matched.paths[i] }) as PaintKeyframe,
    );
    next = matched.added;
  } else if (typeof next === 'number') {
    const { min, max } = PAINT_NUMBER_RANGE[prop as PaintNumberProp];
    next = Math.max(min, Math.min(max, next));
  }
  const track = {
    prop,
    keyframes: putKeyframe(keyframes, t, next, easing),
  } as PaintTrack;
  return {
    ok: true,
    animation: withPaint(
      layer.animation,
      old ? tracks.map((other) => (other === old ? track : other)) : [...tracks, track],
    ),
  };
}

/** Animate a property that has no track yet, without changing the picture. The
 * keyframes are at the start and at the given time. */
export function addPropertyTrack(
  layer: CalqoLayer,
  prop: PaintProp,
  sceneDuration: number,
  timeMs = 0,
): TrackEdit {
  const rest = restingPaint(layer, prop);
  if (rest === null) return { ok: false, reason: 'unsupported' };
  if (layer.animation?.paint?.some((track) => track.prop === prop))
    return { ok: true, animation: layer.animation };
  return setPropertyKeyframe(layer, prop, sceneDuration, timeMs, rest);
}

export function removePropertyTrack(
  animation: LayerAnimation | undefined,
  prop: TrackProp,
  sceneDuration: number,
): TrackEdit {
  if (!animation) return missing;
  if (isMotionProp(prop)) {
    if (!isEditableMotion(animation, sceneDuration)) return missing;
    const next = cloneMotion(animation);
    for (const track of next.windows[0].tracks)
      if (track.prop === prop)
        track.keyframes = [track.keyframes[0], track.keyframes.at(-1)!].map(
          (k) => ({ ...k, value: IDENTITY_MOTION_POSE[prop] }),
        );
    return { ok: true, animation: next };
  }
  const tracks = copyPaint(animation).paint ?? [];
  const left = tracks.filter((track) => track.prop !== prop);
  if (left.length === tracks.length) return missing;
  return { ok: true, animation: withPaint(animation, left) };
}

/** Change the keyframes of one property at one time. `edit` gets the list and
 * the index of the keyframe, and returns the new list. */
function editKeyframes(
  animation: LayerAnimation | undefined,
  prop: TrackProp,
  sceneDuration: number,
  timeMs: number,
  edit: (keyframes: AnyKeyframe[], index: number) => AnyKeyframe[] | null,
): TrackEdit {
  const track = propertyTracks(animation, sceneDuration).find(
    (other) => other.prop === prop,
  );
  const index =
    track?.keyframes.findIndex((k) => k.time === Math.round(timeMs)) ?? -1;
  if (!animation || index < 0) return missing;
  if (isMotionProp(prop)) {
    const next = cloneMotion(
      animation as Extract<LayerAnimation, { mode: 'custom' }>,
    );
    const own = next.windows[0].tracks.find((other) => other.prop === prop)!;
    const keyframes = edit(own.keyframes, index);
    if (!keyframes) return { ok: false, reason: 'last' };
    own.keyframes = keyframes as typeof own.keyframes;
    return { ok: true, animation: next };
  }
  const tracks = copyPaint(animation).paint!;
  const own = tracks.find((other) => other.prop === prop)!;
  const keyframes = edit(own.keyframes, index);
  if (!keyframes) return { ok: false, reason: 'last' };
  own.keyframes = keyframes as typeof own.keyframes;
  return { ok: true, animation: withPaint(animation, tracks) };
}

/** Delete one keyframe. Motion keeps its first and last, and every track keeps
 * two. */
export function removePropertyKeyframe(
  animation: LayerAnimation | undefined,
  prop: TrackProp,
  sceneDuration: number,
  timeMs: number,
): TrackEdit {
  return editKeyframes(
    animation,
    prop,
    sceneDuration,
    timeMs,
    (keyframes, index) =>
      keyframes.length <= 2 ||
      (isMotionProp(prop) && (index === 0 || index === keyframes.length - 1))
        ? null
        : keyframes.filter((_, i) => i !== index),
  );
}

export function setPropertyEasing(
  animation: LayerAnimation | undefined,
  prop: TrackProp,
  sceneDuration: number,
  timeMs: number,
  easing: Easing,
): TrackEdit {
  return editKeyframes(
    animation,
    prop,
    sceneDuration,
    timeMs,
    (keyframes, index) =>
      keyframes.map((k, i) => (i === index ? { ...k, easing } : k)),
  );
}
