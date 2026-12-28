import {
  DEFAULT_SCENE_DURATION_MS,
  ENTER_EXIT_PRESET_KINDS,
  type Camera,
  type CalqoArtboard,
  type CalqoLayer,
  type LayerAnimation,
  type PaintTrack,
  type PresetInstance,
} from '@/lib/schema';
import { flattenLayers } from '@/editor/utils/layers';
import {
  presetSupportsLayerKind,
  presetSupportsSlot,
  type PresetLayerKind,
} from './presets';
import { validatePresetAnimation } from './validate';

/**
 * Perfect loop: a clip repeats without a jump when it ends the way it starts.
 * Either the motion goes back, planned here, or the last moments fade into the
 * first frame (`clipSettings.loopFade`).
 */

type PresetAnimation = Extract<LayerAnimation, { mode: 'preset' }>;
type CustomAnimation = Extract<LayerAnimation, { mode: 'custom' }>;
interface Keyframe {
  t: number;
  value: unknown;
  easing?: unknown;
}

const equal = (a: unknown, b: unknown) =>
  typeof a === 'number' && typeof b === 'number'
    ? Math.abs(a - b) < 1e-3
    : JSON.stringify(a) === JSON.stringify(b);

/** A whole turn ends where it began. */
const wholeTurn = (prop: string, a: unknown, b: unknown) =>
  ['rotation', 'tiltX', 'tiltY'].includes(prop) &&
  Math.abs((Number(a) - Number(b)) % 360) < 1e-3;

/** Keyframes that end on their first value, or the same ones when they do. */
function closed<T extends Keyframe>(prop: string, keyframes: T[]): T[] {
  const first = keyframes[0];
  const last = keyframes[keyframes.length - 1];
  if (
    equal(first.value, last.value) ||
    wholeTurn(prop, first.value, last.value)
  )
    return keyframes;
  const end = { ...last, t: 1, value: structuredClone(first.value) };
  // A single move goes there and back. A longer one only changes its end.
  if (keyframes.length === 2)
    return [first, { ...last, t: (first.t + 1) / 2 }, end];
  return [...keyframes.slice(0, last.t < 0.9 ? undefined : -1), end];
}

const closedPaint = (paint: PaintTrack[]): PaintTrack[] =>
  paint.map(
    (track) =>
      ({
        ...track,
        keyframes: closed(track.prop, track.keyframes as Keyframe[]),
      }) as PaintTrack,
  );

/** The motion that brings an entrance back out, or an exit back in. */
function mirrored(
  instance: PresetInstance,
  slot: 'enter' | 'exit',
  kind: PresetLayerKind,
): PresetInstance {
  if (
    presetSupportsSlot(instance.kind, slot) &&
    presetSupportsLayerKind(instance.kind, kind)
  )
    return { ...instance, delay: 0 };
  return {
    kind: 'fade',
    duration: instance.duration,
    delay: 0,
    easing: 'ease-in-out',
  };
}

const isHidingKind = (kind: PresetInstance['kind']) =>
  kind !== 'grow' &&
  ((ENTER_EXIT_PRESET_KINDS as readonly string[]).includes(kind) ||
    kind === 'typewriter' ||
    kind === 'word-rise' ||
    kind === 'letter-turn');

function closedPreset(
  layer: CalqoLayer,
  animation: PresetAnimation,
  scene: number,
): LayerAnimation | null {
  const next: PresetAnimation = { ...animation };
  delete next.theme;
  delete next.pace;
  if (animation.paint) next.paint = closedPaint(animation.paint);
  if (next.enter?.kind === 'grow') {
    // The numbers count back down, because a chart has no exit of its own.
    const { duration, delay, easing } = next.enter;
    const back = Math.min(duration, (scene - delay) / 2);
    const start = Math.min(duration + delay, scene - back);
    const track: PaintTrack = {
      prop: 'grow',
      keyframes: [
        { t: 0, value: 0 },
        ...(delay > 0 ? [{ t: delay / scene, value: 0 }] : []),
        { t: Math.min(0.999, start / scene), value: 1, easing },
        ...(start < scene - back ? [{ t: 1 - back / scene, value: 1 }] : []),
        { t: 1, value: 0, easing: 'ease-in-out' },
      ],
    };
    delete next.enter;
    next.paint = [
      ...(next.paint ?? []).filter((t) => t.prop !== 'grow'),
      track,
    ];
  }
  const kind = layer.type as PresetLayerKind;
  if (next.enter && !next.exit && isHidingKind(next.enter.kind))
    next.exit = mirrored(next.enter, 'exit', kind);
  else if (next.exit && !next.enter)
    next.enter = mirrored(next.exit, 'enter', kind);
  // Both have to fit in the scene.
  if (next.enter && next.exit) {
    const room = scene - next.enter.delay - next.exit.delay;
    const wanted = next.enter.duration + next.exit.duration;
    if (wanted > room && room > 0) {
      const share = room / wanted;
      next.enter = {
        ...next.enter,
        duration: Math.max(1, Math.floor(next.enter.duration * share)),
      };
      next.exit = {
        ...next.exit,
        duration: Math.max(1, Math.floor(next.exit.duration * share)),
      };
    }
  }
  if (
    equal(
      { ...animation, theme: undefined, pace: undefined },
      {
        ...next,
        theme: undefined,
        pace: undefined,
      },
    )
  )
    return null;
  const result = validatePresetAnimation(next, kind, scene);
  return result.ok ? result.animation : null;
}

function closedCustom(
  animation: CustomAnimation,
  scene: number,
): LayerAnimation | null {
  const next: CustomAnimation = {
    ...animation,
    ...(animation.paint ? { paint: closedPaint(animation.paint) } : {}),
    windows: animation.windows.map((window) =>
      // Only a window over the whole scene has its ends at the seam.
      window.start > 1 || window.start + window.duration < scene - 1
        ? window
        : {
            ...window,
            tracks: window.tracks.map((track) => ({
              ...track,
              keyframes: closed(track.prop, track.keyframes),
            })),
          },
    ),
  };
  return equal(next, animation) ? null : next;
}

export interface LoopPlan {
  animations: Map<string, LayerAnimation>;
  /** Names of the layers that change, for the preview. */
  names: string[];
  camera?: Camera;
}

/** What has to change so that a board ends as it starts. */
export function planLoop(board: CalqoArtboard): LoopPlan {
  const scene = board.timing?.duration ?? DEFAULT_SCENE_DURATION_MS;
  const plan: LoopPlan = { animations: new Map(), names: [] };
  for (const layer of flattenLayers(board.layers)) {
    if (!layer.animation) continue;
    const next =
      layer.animation.mode === 'preset'
        ? closedPreset(layer, layer.animation, scene)
        : closedCustom(layer.animation, scene);
    if (!next) continue;
    plan.animations.set(layer.id, next);
    plan.names.push(layer.name);
  }
  const { camera } = board;
  if (camera && !camera.back && !equal(camera.from, camera.to)) {
    plan.camera = { ...camera, back: true };
    delete plan.camera.theme;
  }
  return plan;
}

/** How much of the first frame covers a moment of a clip that fades into its
 * start: 0 until the fade begins, 1 at the very end. */
export function loopFadeAt(
  tMs: number,
  totalMs: number,
  fadeMs: number | undefined,
): number {
  if (!fadeMs) return 0;
  const fade = Math.min(fadeMs, totalMs / 2);
  return Math.max(0, Math.min(1, (tMs - (totalMs - fade)) / fade));
}
