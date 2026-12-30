import type { TextMetricsProvider } from '@/editor/typography/richText';
import {
  DEFAULT_SCENE_DURATION_MS,
  type AnimProp,
  type CalqoArtboard,
  type CalqoLayer,
  type Easing,
  type LayerAnimation,
  type LocaleCode,
  type PaintTrack,
  type PresetInstance,
  type PresetKind,
} from '@/lib/schema';
import {
  MIN_EMPHASIS_PERIOD_MS,
  TEXT_REVEALS_ENABLED,
  presetSupportsLayerKind,
  presetSupportsSlot,
  resolvePreset,
  type PresetLayerKind,
  type ResolvedPreset,
} from './presets';
import {
  COMPILER_VERSION,
  type CompiledClip,
  type CompiledFragmentAnimation,
  type CompiledLayerAnimation,
  type CompiledPaint,
  type CompiledTrack,
  type CompiledWindow,
  type CompileIssue,
  type CompileResult,
  type WipeDirection,
} from './types';
import {
  compileFragmentAnimation,
  isTextReveal,
  textRevealEnterPreset,
} from './fragmentCompiler';
import { DEFAULT_PAINT_EASING, movesPicture, paintTrackApplies } from './paint';
import {
  DEFAULT_LENS,
  compiledSpace,
  isCard,
  isTilted,
  type CompiledCamera,
} from './space';

/** Fixed blur radius applied by the `blur-in` preset (px). */
const BLUR_IN_PX = 16;
/** How far a tossed layer leans when it lands, in degrees. */
const TOSS_DEG = 9;
/** How much larger than itself a zooming layer starts. */
const ZOOM_BY = 1.2;
/** Pulse peak scale. */
const PULSE_SCALE = 1.1;
/** Wiggle peak rotation (deg). */
const WIGGLE_DEG = 6;
/** Sway peak turn to each side (deg). */
const SWAY_DEG = 14;

export interface CompileClipInput {
  projectId: string;
  artboard: CalqoArtboard;
  locale: LocaleCode;
  fps: number;
  /** Bumped when a webfont finishes loading; part of the cache key (§8). */
  fontRevision?: number;
  /**
   * Text measuring for text reveals (AN-3.5). Injected, so the compiler stays
   * pure and testable with fixed widths; renderers pass `canvasTextMetrics()`.
   * Without it a reveal plays no fragments and the text shows whole.
   */
  textMetrics?: TextMetricsProvider;
}

// ---------------------------------------------------------------------------
// Keyframe helpers
// ---------------------------------------------------------------------------

type Point = readonly [t: number, value: number];

/** Build a track; easing is applied to every keyframe after the first (easing
 * describes the segment *into* a keyframe). */
function track(prop: AnimProp, points: Point[], easing: Easing): CompiledTrack {
  return {
    prop,
    keyframes: points.map(([t, value], i) => ({
      t,
      value,
      easing: i === 0 ? 'linear' : easing,
    })),
  };
}

/** Unit direction vector in artboard coords: `up`/`left` are negative. */
function directionVector(dir: WipeDirection): readonly [number, number] {
  switch (dir) {
    case 'up':
      return [0, -1];
    case 'down':
      return [0, 1];
    case 'left':
      return [-1, 0];
    case 'right':
      return [1, 0];
  }
}

/** Enter/exit translate tracks for slide/rise. `enter` travels from an offset
 * opposite the direction to rest; `exit` travels from rest to an offset along
 * the direction. Only the non-zero axis emits a track. */
function translateTracks(
  slot: 'enter' | 'exit',
  dir: WipeDirection,
  distance: number,
  easing: Easing,
): CompiledTrack[] {
  const [vx, vy] = directionVector(dir);
  const tracks: CompiledTrack[] = [];
  const axis = (prop: 'dx' | 'dy', v: number) => {
    if (v === 0) return;
    const off = v * distance;
    tracks.push(
      slot === 'enter'
        ? track(prop, [[0, -off], [1, 0]], easing)
        : track(prop, [[0, 0], [1, off]], easing),
    );
  };
  axis('dx', vx);
  axis('dy', vy);
  return tracks;
}

/** In or out over a third of the window, so the movement itself is seen. */
const quickFade = (slot: 'enter' | 'exit'): CompiledTrack =>
  slot === 'enter'
    ? track('opacity', [[0, 0], [0.35, 1], [1, 1]], 'ease-out')
    : track('opacity', [[0, 1], [0.65, 1], [1, 0]], 'ease-in');

/** How dark a flicker gets. */
const flickerLow = (strength: number) => Math.max(0, 1 - 0.75 * strength);

/** Keyframes for one enter/exit preset window. */
function presetTracks(
  slot: 'enter' | 'exit',
  preset: ResolvedPreset,
  card: boolean,
): Pick<CompiledWindow, 'tracks' | 'wipeDirection' | 'pivot'> {
  const { easing } = preset;
  const fadeIn: Point[] = [[0, 0], [1, 1]];
  const fadeOut: Point[] = [[0, 1], [1, 0]];
  switch (preset.kind) {
    case 'fade':
      return { tracks: [track('opacity', slot === 'enter' ? fadeIn : fadeOut, easing)] };
    case 'slide':
      return {
        tracks: translateTracks(slot, preset.direction, preset.distance, easing),
      };
    case 'rise':
      return {
        tracks: [
          ...translateTracks(slot, preset.direction, preset.distance, easing),
          track('opacity', slot === 'enter' ? fadeIn : fadeOut, easing),
        ],
      };
    case 'pop': {
      const small = Math.max(0.01, 1 - 0.99 * preset.strength);
      const scale: Point[] =
        slot === 'enter' ? [[0, small], [1, 1]] : [[0, 1], [1, small]];
      return {
        tracks: [
          track('scaleX', scale, easing),
          track('scaleY', scale, easing),
          track('opacity', slot === 'enter' ? fadeIn : fadeOut, easing),
        ],
      };
    }
    case 'wipe':
      return {
        tracks: [
          track('wipe-progress', slot === 'enter' ? [[0, 0], [1, 1]] : [[0, 1], [1, 0]], easing),
        ],
        wipeDirection: preset.direction,
      };
    case 'toss': {
      // Thrown onto the board: it lands leaning, then settles flat.
      const side =
        preset.direction === 'right' || preset.direction === 'up' ? 1 : -1;
      const lean = side * TOSS_DEG * preset.strength;
      const near = 1 + 0.12 * preset.strength;
      const landing = (from: number, to: number): Point[] =>
        slot === 'enter' ? [[0, from], [1, to]] : [[0, to], [1, from]];
      return {
        tracks: [
          ...translateTracks(slot, preset.direction, preset.distance, easing),
          track('rotation', landing(lean, 0), easing),
          track('scaleX', landing(near, 1), easing),
          track('scaleY', landing(near, 1), easing),
          quickFade(slot),
        ],
      };
    }
    case 'zoom': {
      const large = 1 + ZOOM_BY * preset.strength;
      const scale: Point[] =
        slot === 'enter' ? [[0, large], [1, 1]] : [[0, 1], [1, large]];
      return {
        tracks: [
          track('scaleX', scale, easing),
          track('scaleY', scale, easing),
          quickFade(slot),
        ],
      };
    }
    case 'flicker': {
      // Two dips at most, however short it is: three flashes in a second can
      // trigger a seizure.
      const low = flickerLow(preset.strength);
      const glow = 18 * preset.strength;
      const light: Point[] = [
        [0, 0], [0.12, 0.9], [0.22, low], [0.4, low],
        [0.48, 1], [0.62, 1], [0.7, (1 + low) / 2], [0.8, 1], [1, 1],
      ];
      const haze: Point[] = [[0, glow], [0.48, glow / 3], [1, 0]];
      const played = (points: Point[]) =>
        slot === 'enter'
          ? points
          : points.map(([t, v]): Point => [1 - t, v]).reverse();
      return {
        tracks: [
          track('opacity', played(light), easing),
          track('blur', played(haze), easing),
        ],
      };
    }
    case 'flip': {
      // A card shows its back first. Anything else starts edge-on.
      const { direction } = preset;
      const upright = direction === 'left' || direction === 'right';
      const side = direction === 'left' || direction === 'down' ? 1 : -1;
      const away = side * (card ? 180 : 90);
      return {
        tracks: [
          track(
            upright ? 'tiltY' : 'tiltX',
            slot === 'enter' ? [[0, away], [1, 0]] : [[0, 0], [1, -away]],
            easing,
          ),
          card
            ? quickFade(slot)
            : track(
                'opacity',
                slot === 'enter'
                  ? [[0, 0], [0.08, 1], [1, 1]]
                  : [[0, 1], [0.92, 1], [1, 0]],
                'linear',
              ),
        ],
      };
    }
    case 'fold': {
      // Opens like a flap, away from the edge it hangs on.
      const { direction } = preset;
      const upright = direction === 'left' || direction === 'right';
      const side = direction === 'down' || direction === 'left' ? -1 : 1;
      const away = side * Math.min(90, 90 * preset.strength);
      const pivot = {
        left: { x: 1, y: 0.5 },
        right: { x: 0, y: 0.5 },
        up: { x: 0.5, y: 1 },
        down: { x: 0.5, y: 0 },
      }[direction];
      return {
        tracks: [
          track(
            upright ? 'tiltY' : 'tiltX',
            slot === 'enter' ? [[0, away], [1, 0]] : [[0, 0], [1, away]],
            easing,
          ),
          quickFade(slot),
        ],
        pivot,
      };
    }
    case 'blur-in': {
      const far = BLUR_IN_PX * preset.strength;
      const blur: Point[] =
        slot === 'enter' ? [[0, far], [1, 0]] : [[0, 0], [1, far]];
      return {
        tracks: [
          track('blur', blur, easing),
          track('opacity', slot === 'enter' ? fadeIn : fadeOut, easing),
        ],
      };
    }
    default:
      // Emphasis / text kinds never reach here.
      return { tracks: [] };
  }
}

/** Tile a one-loop shape (first and last keyframe at identity) `n` times across
 * the normalized window so it fills exactly and settles to identity, regardless
 * of whether the window is a whole multiple of the requested period. */
function tileLoop(prop: AnimProp, loop: Point[], n: number, easing: Easing): CompiledTrack {
  const points: Point[] = [];
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < loop.length; k++) {
      // Skip each loop's starting keyframe except the very first, so times are
      // strictly increasing at loop seams.
      if (i > 0 && k === 0) continue;
      const [lt, lv] = loop[k];
      points.push([(i + lt) / n, lv]);
    }
  }
  return track(prop, points, easing);
}

/** Number of emphasis loops for a window: near the requested period but capped
 * so the loop frequency never exceeds the photosensitivity limit. */
function emphasisLoopCount(
  windowMs: number,
  periodMs: number,
  flashes = 1,
): number {
  const requested = Math.max(1, Math.round(windowMs / periodMs));
  const maxByFrequency = Math.max(
    1,
    Math.floor(windowMs / (MIN_EMPHASIS_PERIOD_MS * flashes)),
  );
  return Math.min(requested, maxByFrequency);
}

function emphasisTracks(preset: ResolvedPreset, windowMs: number): CompiledTrack[] {
  const n = emphasisLoopCount(
    windowMs,
    preset.duration,
    // Its two dips are close together, so a loop lasts a second at least.
    preset.kind === 'flicker' ? 3 : 1,
  );
  const { easing } = preset;
  switch (preset.kind) {
    case 'pulse': {
      const loop: Point[] = [
        [0, 1],
        [0.5, 1 + (PULSE_SCALE - 1) * preset.strength],
        [1, 1],
      ];
      return [tileLoop('scaleX', loop, n, easing), tileLoop('scaleY', loop, n, easing)];
    }
    case 'wiggle': {
      const turn = WIGGLE_DEG * preset.strength;
      const loop: Point[] = [[0, 0], [0.25, turn], [0.75, -turn], [1, 0]];
      return [tileLoop('rotation', loop, n, easing)];
    }
    case 'float': {
      const loop: Point[] = [[0, 0], [0.5, -preset.distance], [1, 0]];
      return [tileLoop('dy', loop, n, easing)];
    }
    case 'flicker': {
      const low = flickerLow(preset.strength);
      const loop: Point[] = [
        [0, 1], [0.84, 1], [0.87, (1 + low) / 2], [0.9, 1], [0.94, 1],
        [0.97, low], [1, 1],
      ];
      return [tileLoop('opacity', loop, n, easing)];
    }
    case 'shine': {
      // The band crosses in the first half, then starts over from the side
      // where nobody sees it.
      const loop: Point[] = [[0, 0], [0.5, 1], [0.5001, 0], [1, 0]];
      return [tileLoop('shine', loop, n, easing)];
    }
    case 'sway': {
      const turn = SWAY_DEG * preset.strength;
      return [
        tileLoop('tiltY', [[0, 0], [0.25, turn], [0.75, -turn], [1, 0]], n, easing),
        tileLoop(
          'tiltX',
          [[0, 0], [0.5, -turn / 3], [1, 0]],
          n,
          easing,
        ),
      ];
    }
    case 'turn': {
      // Rests on each side long enough to be read.
      const loop: Point[] = [[0, 0], [0.32, 0], [0.5, 180], [0.82, 180], [1, 360]];
      const turns = tileLoop('tiltY', loop, n, easing);
      let i = 0;
      // The next loop starts at 0, which looks the same as 360.
      return [
        {
          ...turns,
          keyframes: turns.keyframes.map((k, at) => {
            if (at && (at - 1) % 4 === 0 && at > 1) i++;
            return { ...k, value: k.value + 360 * i };
          }),
        },
      ];
    }
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------
// Layer compilation
// ---------------------------------------------------------------------------

function compilePresetAnimation(
  layerId: string,
  layerKind: PresetLayerKind,
  card: boolean,
  anim: Extract<LayerAnimation, { mode: 'preset' }>,
  sceneDuration: number,
  issues: CompileIssue[],
): CompiledWindow[] {
  const windows: CompiledWindow[] = [];

  const guard = (slot: 'enter' | 'emphasis' | 'exit', inst: PresetInstance): boolean => {
    if (!presetSupportsSlot(inst.kind, slot)) {
      issues.push({
        layerId,
        slot,
        code: 'unsupported-slot',
        message: `${inst.kind} cannot be used as ${slot}`,
      });
      return false;
    }
    if (!presetSupportsLayerKind(inst.kind, layerKind)) {
      issues.push({
        layerId,
        slot,
        code: 'unsupported-preset-kind',
        message: `${inst.kind} does not support ${layerKind} layers`,
      });
      return false;
    }
    return true;
  };

  // Enter window: anchored at scene start. Text-reveal kinds are owned by the
  // fragment compiler, so they contribute no layer-level enter window here.
  let enterEnd = 0;
  if (anim.enter && !isTextReveal(anim.enter.kind) && guard('enter', anim.enter)) {
    const p = resolvePreset(anim.enter);
    const start = p.delay;
    const end = start + p.duration;
    if (end > sceneDuration) {
      issues.push({
        layerId,
        slot: 'enter',
        code: 'window-exceeds-scene',
        message: `enter ends at ${end}ms, after the ${sceneDuration}ms scene`,
      });
    }
    enterEnd = Math.min(end, sceneDuration);
    // A chart grows by being drawn again, which `growTrack` does.
    if (p.kind !== 'grow') {
      const played = presetTracks('enter', p, card);
      windows.push({ start: Math.min(start, sceneDuration), duration: enterEnd - Math.min(start, sceneDuration), ...played });
    }
  }

  // Exit window: anchored at scene end.
  let exitStart = sceneDuration;
  if (anim.exit && guard('exit', anim.exit)) {
    const p = resolvePreset(anim.exit);
    const end = sceneDuration - p.delay;
    const start = end - p.duration;
    if (start < 0) {
      issues.push({
        layerId,
        slot: 'exit',
        code: 'window-exceeds-scene',
        message: `exit would start at ${start}ms, before the scene`,
      });
    }
    exitStart = Math.max(start, 0);
    const played = presetTracks('exit', p, card);
    windows.push({ start: exitStart, duration: Math.max(end, exitStart) - exitStart, ...played });
  }

  // Enter/exit share props (opacity, translate …); overlapping in time is
  // forbidden by construction, so flag it rather than silently blend.
  if (anim.enter && anim.exit && enterEnd > exitStart) {
    issues.push({
      layerId,
      code: 'slot-window-overlap',
      message: `enter ends at ${enterEnd}ms but exit starts at ${exitStart}ms`,
    });
  }

  // Emphasis window: the hold between enter and exit; loops end at exit anchor.
  if (anim.emphasis && guard('emphasis', anim.emphasis)) {
    const p = resolvePreset(anim.emphasis);
    const start = Math.min(enterEnd + p.delay, sceneDuration);
    const end = exitStart;
    const duration = end - start;
    if (duration > 0) {
      windows.push({ start, duration, tracks: emphasisTracks(p, duration) });
    }
  }

  return windows;
}

function compileCustomAnimation(
  anim: Extract<LayerAnimation, { mode: 'custom' }>,
): CompiledWindow[] {
  return anim.windows.map((w) => ({
    start: w.start,
    duration: w.duration,
    tracks: w.tracks.map((t) => ({
      prop: t.prop,
      keyframes: t.keyframes.map((kf, i) => ({
        t: kf.t,
        value: kf.value,
        easing: kf.easing ?? (i === 0 ? 'linear' : 'ease-in-out'),
      })),
    })),
  }));
}

const SPACE_PROPS: readonly AnimProp[] = ['tiltX', 'tiltY', 'depth'];

/** Whether some layer stands or moves in space. */
export function usesSpace(layer: CalqoLayer): boolean {
  const { animation } = layer;
  return (
    isTilted(layer.space) ||
    !!animation?.paint?.some(({ prop }) =>
      (SPACE_PROPS as readonly string[]).includes(prop),
    ) ||
    (animation?.mode === 'custom'
      ? animation.windows.some((w) =>
          w.tracks.some(({ prop }) => SPACE_PROPS.includes(prop)),
        )
      : [animation?.enter, animation?.emphasis, animation?.exit].some(
          (preset) => preset && SPACE_KINDS.includes(preset.kind),
        ))
  );
}

const SPACE_KINDS: readonly PresetKind[] = ['flip', 'fold', 'sway', 'turn'];

/** The growth preset of a chart, as the look it has over the scene. */
function growTrack(layer: CalqoLayer, sceneDuration: number): PaintTrack | null {
  const { animation } = layer;
  if (layer.type !== 'chart' || animation?.mode !== 'preset') return null;
  const enter = animation.enter;
  if (
    enter?.kind !== 'grow' ||
    animation.paint?.some(({ prop }) => prop === 'grow')
  )
    return null;
  const { delay, duration, easing } = resolvePreset(enter);
  const start = delay / sceneDuration;
  const end = Math.min(1, (delay + duration) / sceneDuration);
  if (end <= start) return null;
  return {
    prop: 'grow',
    keyframes: [
      { t: start, value: 0 },
      { t: end, value: 1, easing },
    ],
  };
}

function compileLayer(
  layer: CalqoLayer,
  sceneDuration: number,
  out: CompiledLayerAnimation[],
  paint: CompiledPaint[],
  issues: CompileIssue[],
  /** Null inside a group, which the camera sees as one picture. */
  board: CompiledCamera | null,
): void {
  const { animation } = layer;
  const inSpace = usesSpace(layer) || !!board?.move;
  if (animation || inSpace) {
    const windows = !animation
      ? []
      : animation.mode === 'preset'
        ? compilePresetAnimation(
            layer.id,
            layer.type,
            isCard(layer),
            animation,
            sceneDuration,
            issues,
          )
        : compileCustomAnimation(animation);
    const tracks = (animation?.paint ?? []).filter((track) =>
      paintTrackApplies(layer, track),
    );
    const moving = tracks.filter(({ prop }) => movesPicture(prop));
    if (windows.length > 0 || moving.length > 0 || inSpace) {
      const space = inSpace
        ? compiledSpace(layer, board, animation?.distance)
        : null;
      // A track holds the angle itself, not a change to it.
      if (space)
        for (const { prop } of moving)
          if (prop === 'tiltX' || prop === 'tiltY') space[prop] = 0;
      out.push({
        layerId: layer.id,
        windows,
        ...(moving.length > 0
          ? {
              tracks: moving.map(({ prop, keyframes }) => ({
                prop: prop as AnimProp,
                keyframes: keyframes.map((k) => ({
                  t: k.t,
                  value: k.value as number,
                  easing: k.easing ?? DEFAULT_PAINT_EASING,
                })),
              })),
            }
          : {}),
        ...(space ? { space } : {}),
      });
    }
    const drawn = tracks.filter(({ prop }) => !movesPicture(prop));
    const grown = growTrack(layer, sceneDuration);
    if (grown) drawn.push(grown);
    if (drawn.length > 0) paint.push({ layerId: layer.id, tracks: drawn });
  }
  if (layer.type === 'group') {
    for (const child of layer.children) {
      compileLayer(child, sceneDuration, out, paint, issues, null);
    }
  }
}

/** Compile the text-reveal enter presets of a layer and its children. */
function compileFragments(
  layer: CalqoLayer,
  sceneDuration: number,
  locale: LocaleCode,
  metrics: TextMetricsProvider,
  out: CompiledFragmentAnimation[],
): void {
  if (layer.type === 'group') {
    for (const child of layer.children)
      compileFragments(child, sceneDuration, locale, metrics, out);
    return;
  }
  const preset = textRevealEnterPreset(layer);
  if (!preset || !layer.visible) return;
  const fragmentAnim = compileFragmentAnimation({
    layer,
    preset,
    locale,
    sceneDuration,
    metrics,
  });
  if (fragmentAnim) out.push(fragmentAnim);
}

/** Compile an artboard's preset/custom animation into a deterministic
 * {@link CompiledClip}. Pure: same input → structurally identical output. */
export function compileClip(input: CompileClipInput): CompileResult {
  const sceneDuration = input.artboard.timing?.duration ?? DEFAULT_SCENE_DURATION_MS;
  const layers: CompiledLayerAnimation[] = [];
  const paint: CompiledPaint[] = [];
  const issues: CompileIssue[] = [];
  const { width, height, camera: move } = input.artboard;
  const camera: CompiledCamera = {
    width,
    height,
    lens: Math.max(width, height) * (move?.lens ?? DEFAULT_LENS),
    move: move ?? null,
  };
  for (const layer of input.artboard.layers) {
    compileLayer(layer, sceneDuration, layers, paint, issues, camera);
  }

  const fragments: CompiledFragmentAnimation[] = [];
  if (TEXT_REVEALS_ENABLED && input.textMetrics) {
    for (const layer of input.artboard.layers) {
      compileFragments(layer, sceneDuration, input.locale, input.textMetrics, fragments);
    }
  }

  const clip: CompiledClip = {
    sceneDuration,
    fps: input.fps,
    layers,
    compilerVersion: COMPILER_VERSION,
  };
  if (fragments.length > 0) clip.fragments = fragments;
  if (paint.length > 0) clip.paint = paint;
  if (layers.some((layer) => layer.space)) clip.camera = camera;
  return { clip, issues };
}

// ---------------------------------------------------------------------------
// Bounded, explicitly-invalidated cache (§4.1 / §8)
//
// Keyed only on compilation inputs. Object identity is never used because Immer
// replaces object branches on every edit; the key is a content signature so an
// irrelevant edit (e.g. project rename) is a cache hit while any layout-
// affecting change is a miss.
// ---------------------------------------------------------------------------

const MAX_CACHE_ENTRIES = 32;
const cache = new Map<string, CompileResult>();

/** Reduced, order-stable signature of the inputs that can change compiled
 * output (or that §8 requires to invalidate: geometry, style, content, font). */
function layerSignature(layer: CalqoLayer): unknown {
  const base = {
    id: layer.id,
    type: layer.type,
    x: layer.x,
    y: layer.y,
    w: layer.w,
    h: layer.h,
    rotation: layer.rotation,
    visible: layer.visible,
    animation: layer.animation ?? null,
    space: layer.space ?? null,
    card: isCard(layer),
    // Paint tracks only play while the layer has the property they change.
    ...(layer.animation?.paint
      ? { paints: layer.animation.paint.map((t) => paintTrackApplies(layer, t)) }
      : {}),
  };
  if (layer.type === 'text') {
    return {
      ...base,
      text: layer.text,
      style: layer.style,
      textEffects: layer.textEffects ?? null,
      runs: layer.runs ?? null,
    };
  }
  if (layer.type === 'chart') return { ...base, chart: layer.chart };
  if (layer.type === 'list') {
    return {
      ...base,
      items: layer.items,
      style: layer.style,
      marker: layer.marker,
      markerGap: layer.markerGap,
    };
  }
  if (layer.type === 'group') {
    return { ...base, children: layer.children.map(layerSignature) };
  }
  return base;
}

export function clipCacheKey(input: CompileClipInput): string {
  const signature = {
    v: COMPILER_VERSION,
    artboardId: input.artboard.id,
    locale: input.locale,
    fps: input.fps,
    fontRevision: input.fontRevision ?? 0,
    // Whether this compile produces text-reveal fragments (§4.5 gate). Keeps a
    // fragment-producing compile from sharing a cache entry with one that isn't.
    reveals: TEXT_REVEALS_ENABLED && !!input.textMetrics,
    timing: input.artboard.timing ?? null,
    board: [input.artboard.width, input.artboard.height],
    camera: input.artboard.camera ?? null,
    layers: input.artboard.layers.map(layerSignature),
  };
  return `${input.projectId}::${JSON.stringify(signature)}`;
}

/** Compile with memoization. The cache is bounded (LRU) and only invalidated
 * through the explicit APIs below. */
export function compileClipCached(input: CompileClipInput): CompileResult {
  const key = clipCacheKey(input);
  const hit = cache.get(key);
  if (hit) {
    // Refresh recency.
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const result = compileClip(input);
  cache.set(key, result);
  if (cache.size > MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  return result;
}

/** Drop every cached clip (e.g. on compiler upgrade in dev, or project close). */
export function invalidateClipCache(): void {
  cache.clear();
}

/** Drop cached clips for one project (e.g. on project replacement/import). */
export function invalidateProjectClips(projectId: string): void {
  const prefix = `${projectId}::`;
  for (const key of cache.keys()) {
    if (key.startsWith(prefix)) cache.delete(key);
  }
}

/** Current cache size — for tests/diagnostics only. */
export function clipCacheSize(): number {
  return cache.size;
}
