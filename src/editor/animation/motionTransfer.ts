import type {
  CalqoArtboard,
  CalqoLayer,
  Easing,
  LayerAnimation,
  PaintKeyframe,
  PresetInstance,
} from '@/lib/schema';
import { ANIM_CAPS, PAINT_NUMBER_RANGE } from '@/lib/schema';
import {
  copyPaint,
  createEditableMotion,
  isEditableMotion,
  motionPoseAt,
  type MotionProp,
} from './keyframes';
import { paintTrackApplies, paintTrackValue } from './paint';
import { isEmptyAnimation } from './tracks';
import {
  presetSupportsLayerKind,
  type PresetLayerKind,
  type PresetSlot,
} from './presets';
import { validatePresetAnimation } from './validate';
import { sceneDurationOfArtboard } from './timeline';
import { findLayerInArtboard } from '@/editor/utils/layers';

/**
 * Moving motion between layers, scenes and formats (roadmap 1.2, Phase 1 §2
 * and §3). Only the animation travels — never content, asset references or
 * layer ids — so the same helpers back copy/paste and saved motion presets.
 */

export type TimingMode = 'preserve' | 'fit';

export interface AdaptOptions {
  fromScene: number;
  toScene: number;
  /** `preserve` keeps absolute ms; `fit` scales timing to the new scene. */
  mode: TimingMode;
  /** Multiplier for travel distances and pose offsets (format changes). */
  offsetScale?: number;
  layerKind: PresetLayerKind;
  /** The target layer. Without it, animated colors, masks and the like are left
   * out: whether they fit depends on the layer. */
  layer?: CalqoLayer;
}

const SLOTS: PresetSlot[] = ['enter', 'emphasis', 'exit'];

function clampOffset(value: number): number {
  return Math.max(-ANIM_CAPS.offset, Math.min(ANIM_CAPS.offset, value));
}

function adaptPresetInstance(
  instance: PresetInstance,
  slot: PresetSlot,
  options: AdaptOptions,
): PresetInstance {
  const ratio =
    options.mode === 'fit' && options.fromScene > 0
      ? options.toScene / options.fromScene
      : 1;
  const next: PresetInstance = { ...instance };
  next.duration = Math.max(1, Math.round(instance.duration * ratio));
  next.delay = Math.max(0, Math.round(instance.delay * ratio));
  if (next.stagger !== undefined)
    next.stagger = Math.round(next.stagger * ratio);
  if (
    next.distance !== undefined &&
    options.offsetScale &&
    options.offsetScale !== 1
  ) {
    next.distance = Math.max(
      1,
      Math.min(
        ANIM_CAPS.distance,
        Math.round(next.distance * options.offsetScale),
      ),
    );
  }
  // Keep each window inside a shorter scene when preserving timing.
  if (slot !== 'emphasis') {
    next.duration = Math.min(next.duration, options.toScene);
    next.delay = Math.min(next.delay, options.toScene - next.duration);
  }
  return next;
}

/** Keep keyframes at their time in ms in a scene of another length: those past
 * the new end go, and a last keyframe holds the value reached there. */
function keepTimes<T extends { t: number; value: unknown; easing?: Easing }>(
  keyframes: readonly T[],
  endValue: T['value'],
  { fromScene, toScene }: AdaptOptions,
): T[] {
  const kept = keyframes.flatMap((keyframe) => {
    const time = Math.round(keyframe.t * fromScene);
    return time < toScene ? [{ ...keyframe, t: time / toScene }] : [];
  });
  const last = keyframes[keyframes.length - 1];
  return [
    ...kept,
    { ...last, t: 1, value: endValue, easing: last.easing ?? 'ease-in-out' },
  ];
}

/** The paint tracks that the target layer can show, in its scene's time. */
function adaptPaint(
  animation: LayerAnimation,
  options: AdaptOptions,
): Pick<LayerAnimation, 'paint'> {
  const scale = options.offsetScale ?? 1;
  const paint = (copyPaint(animation).paint ?? []).flatMap((track) => {
    if (!options.layer || !paintTrackApplies(options.layer, track)) return [];
    if (track.prop === 'corner-radius' || track.prop === 'letter-spacing') {
      const { min, max } = PAINT_NUMBER_RANGE[track.prop];
      for (const k of track.keyframes)
        k.value = Math.max(min, Math.min(max, k.value * scale));
    }
    if (options.mode === 'preserve' && options.fromScene !== options.toScene)
      track.keyframes = keepTimes<PaintKeyframe>(
        track.keyframes,
        paintTrackValue(
          track,
          Math.min(1, options.toScene / options.fromScene),
        ),
        options,
      ) as typeof track.keyframes;
    return [track];
  });
  return paint.length ? { paint } : {};
}

function adaptCustom(
  animation: Extract<LayerAnimation, { mode: 'custom' }>,
  options: AdaptOptions,
): LayerAnimation | null {
  const scale = options.offsetScale ?? 1;
  const scaleOffsets = (anim: Extract<LayerAnimation, { mode: 'custom' }>) => {
    if (scale === 1) return anim;
    return {
      ...anim,
      windows: anim.windows.map((window) => ({
        ...window,
        tracks: window.tracks.map((track) =>
          track.prop === 'dx' || track.prop === 'dy'
            ? {
                ...track,
                keyframes: track.keyframes.map((k) => ({
                  ...k,
                  value: clampOffset(k.value * scale),
                })),
              }
            : track,
        ),
      })),
    };
  };

  if (isEditableMotion(animation, options.fromScene)) {
    if (options.mode === 'fit') {
      // Normalised times already span the scene; only the window length changes.
      return scaleOffsets({
        mode: 'custom',
        windows: [
          {
            ...structuredClone(animation.windows[0]),
            start: 0,
            duration: options.toScene,
          },
        ],
      });
    }
    // Preserve absolute times, one property at a time.
    const next = createEditableMotion(options.toScene);
    const end = motionPoseAt(
      animation,
      options.fromScene,
      Math.min(options.toScene, options.fromScene),
    );
    for (const track of next.windows[0].tracks)
      track.keyframes = keepTimes(
        animation.windows[0].tracks.find((own) => own.prop === track.prop)!
          .keyframes,
        end[track.prop as MotionProp],
        options,
      );
    return scaleOffsets(next);
  }

  const ratio =
    options.mode === 'fit' && options.fromScene > 0
      ? options.toScene / options.fromScene
      : 1;
  const custom = animation as Extract<LayerAnimation, { mode: 'custom' }>;
  const windows = custom.windows.map((window) => ({
    ...structuredClone(window),
    start: window.start * ratio,
    duration: window.duration * ratio,
  }));
  if (
    windows.some(
      (window) => window.start + window.duration > options.toScene + 1e-6,
    )
  )
    return null;
  return scaleOffsets({ mode: 'custom', windows });
}

/** Adapt an animation to another layer and scene. Returns null when nothing
 * usable survives (unsupported presets, a window that cannot fit). */
export function adaptAnimation(
  animation: LayerAnimation,
  options: AdaptOptions,
): LayerAnimation | null {
  const paint = adaptPaint(animation, options);
  if (animation.mode === 'custom') {
    const custom = adaptCustom(animation, options);
    return custom && { ...custom, ...paint };
  }
  const next: Extract<LayerAnimation, { mode: 'preset' }> = {
    mode: 'preset',
    ...paint,
  };
  for (const slot of SLOTS) {
    const instance = animation[slot];
    if (!instance || !presetSupportsLayerKind(instance.kind, options.layerKind))
      continue;
    next[slot] = adaptPresetInstance(instance, slot, options);
  }
  if (isEmptyAnimation(next)) return null;
  const validation = validatePresetAnimation(
    next,
    options.layerKind,
    options.toScene,
  );
  return validation.ok ? next : null;
}

/** Scale factor for offsets when moving between formats: the ratio of the
 * artboards' short sides, so a slide travels the same share of the frame. */
export function formatOffsetScale(
  from: { width: number; height: number },
  to: { width: number; height: number },
): number {
  const a = Math.min(from.width, from.height);
  const b = Math.min(to.width, to.height);
  return a > 0 && b > 0 ? b / a : 1;
}

export interface TransferEntry {
  layerId: string;
  name: string;
  /** The layer already has motion that this would replace. */
  replaces: boolean;
  /** Set when the motion cannot apply to this layer. */
  skipped: boolean;
}

export interface TransferPlan {
  entries: TransferEntry[];
  animations: Map<string, LayerAnimation>;
}

/** Plan pasting one source animation onto several layers of an artboard. */
export function planMotionTransfer(
  artboard: CalqoArtboard,
  layerIds: readonly string[],
  source: {
    animation: LayerAnimation;
    sceneDuration: number;
    artboard: { width: number; height: number };
  },
  mode: TimingMode,
): TransferPlan {
  const toScene = sceneDurationOfArtboard(artboard);
  const offsetScale = formatOffsetScale(source.artboard, artboard);
  const entries: TransferEntry[] = [];
  const animations = new Map<string, LayerAnimation>();
  for (const id of layerIds) {
    const layer: CalqoLayer | null = findLayerInArtboard(artboard, id);
    if (!layer) continue;
    const adapted = layer.locked
      ? null
      : adaptAnimation(source.animation, {
          fromScene: source.sceneDuration,
          toScene,
          mode,
          offsetScale,
          layerKind: layer.type as PresetLayerKind,
          layer,
        });
    if (adapted) animations.set(layer.id, adapted);
    entries.push({
      layerId: layer.id,
      name: layer.name,
      replaces: layer.animation !== undefined,
      skipped: !adapted,
    });
  }
  return { entries, animations };
}
