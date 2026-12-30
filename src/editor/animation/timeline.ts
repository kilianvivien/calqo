import {
  DEFAULT_SCENE_DURATION_MS,
  type CalqoArtboard,
  type CalqoLayer,
  type LayerAnimation,
} from '@/lib/schema';
import { resolvePreset, type PresetSlot } from './presets';
import {
  cloneMotion,
  copyPaint,
  isEditableMotion,
} from './keyframes';
import {
  isMotionProp,
  propertyTracks,
  type PropertyTrack,
  type TrackProp,
} from './tracks';

/**
 * The expanded timeline's pure model (roadmap 1.2, Phase 1 §1). Everything
 * here is a function of the artboard document plus transient editor state, so
 * the UI and tests share one source for item geometry, drag constraints,
 * snapping and stagger planning. Nothing in this module is persisted: timing
 * edits are written back through the existing preset delays and pose times.
 */

/** A `pose` stands for every keyframe of the layer at one time, a `key` for one
 * property's keyframe. */
export type TimelineItemKind = PresetSlot | 'pose' | 'key' | 'window';

export interface TimelineItem {
  /** Stable while the item stays put; pose keys embed their time. */
  key: string;
  layerId: string;
  kind: TimelineItemKind;
  /** Set on a `key`. */
  prop?: TrackProp;
  /** ms from scene start. Poses and keys have `start === end`. */
  start: number;
  end: number;
  /** Scene-anchored poses and agent-authored windows cannot be dragged. */
  movable: boolean;
}

export interface TimelineRow {
  layerId: string;
  name: string;
  depth: number;
  locked: boolean;
  visible: boolean;
  mode: 'preset' | 'custom' | 'none';
  items: TimelineItem[];
  /** One entry per animated property, shown when the row is opened. */
  tracks: TimelineTrack[];
}

export interface TimelineTrack {
  prop: TrackProp;
  items: TimelineItem[];
}

/** Smallest gap kept between neighbouring keyframes so times stay strictly ordered. */
export const MIN_POSE_GAP_MS = 10;

export function sceneDurationOfArtboard(artboard: CalqoArtboard): number {
  return artboard.timing?.duration ?? DEFAULT_SCENE_DURATION_MS;
}

export function itemKey(
  layerId: string,
  kind: TimelineItemKind,
  timeMs?: number,
): string {
  return kind === 'pose'
    ? `${layerId}|pose|${Math.round(timeMs ?? 0)}`
    : `${layerId}|${kind}`;
}

export function trackItemKey(
  layerId: string,
  prop: TrackProp,
  timeMs: number,
): string {
  return `${layerId}|key|${Math.round(timeMs)}|${prop}`;
}

export function parseItemKey(key: string): {
  layerId: string;
  kind: TimelineItemKind;
  timeMs?: number;
  prop?: TrackProp;
} | null {
  const parts = key.split('|');
  if (parts.length < 2) return null;
  const [layerId, kind, time, prop] = parts;
  if (kind === 'pose') return { layerId, kind, timeMs: Number(time) };
  if (kind === 'key')
    return { layerId, kind, timeMs: Number(time), prop: prop as TrackProp };
  if (
    kind === 'enter' ||
    kind === 'emphasis' ||
    kind === 'exit' ||
    kind === 'window'
  ) {
    return { layerId, kind };
  }
  return null;
}

type PresetAnimation = Extract<LayerAnimation, { mode: 'preset' }>;

/** Scene-relative slot spans, mirroring the compiler's anchoring: enter from
 * scene start, exit from scene end, emphasis filling the hold. */
export function presetSpans(
  animation: PresetAnimation,
  sceneDuration: number,
): Partial<Record<PresetSlot, { start: number; end: number }>> {
  const spans: Partial<Record<PresetSlot, { start: number; end: number }>> = {};
  let enterEnd = 0;
  let exitStart = sceneDuration;
  if (animation.enter) {
    const p = resolvePreset(animation.enter);
    enterEnd = p.delay + p.duration;
    spans.enter = { start: p.delay, end: enterEnd };
  }
  if (animation.exit) {
    const p = resolvePreset(animation.exit);
    const end = sceneDuration - p.delay;
    exitStart = end - p.duration;
    spans.exit = { start: exitStart, end };
  }
  if (animation.emphasis) {
    const p = resolvePreset(animation.emphasis);
    const start = enterEnd + p.delay;
    spans.emphasis = { start, end: Math.max(start, exitStart) };
  }
  return spans;
}

/** Transform keyframes at the scene bounds hold the motion open and stay put.
 * Every other keyframe can move. */
function isMovableKey(track: PropertyTrack, index: number): boolean {
  return (
    !isMotionProp(track.prop) ||
    (index > 0 && index < track.keyframes.length - 1)
  );
}

export function layerTrackRows(
  layer: CalqoLayer,
  sceneDuration: number,
): TimelineTrack[] {
  return propertyTracks(layer.animation, sceneDuration).map((track) => ({
    prop: track.prop,
    items: track.keyframes.map(({ time }, index) => ({
      key: trackItemKey(layer.id, track.prop, time),
      layerId: layer.id,
      kind: 'key' as const,
      prop: track.prop,
      start: time,
      end: time,
      movable: isMovableKey(track, index),
    })),
  }));
}

export function layerTimelineItems(
  layer: CalqoLayer,
  sceneDuration: number,
): TimelineItem[] {
  const animation = layer.animation;
  if (!animation) return [];
  const poses = new Map<number, boolean>();
  for (const track of propertyTracks(animation, sceneDuration))
    track.keyframes.forEach(({ time }, index) =>
      poses.set(
        time,
        (poses.get(time) ?? true) && isMovableKey(track, index),
      ),
    );
  const poseItems = [...poses]
    .sort(([a], [b]) => a - b)
    .map(([time, movable]) => ({
      key: itemKey(layer.id, 'pose', time),
      layerId: layer.id,
      kind: 'pose' as const,
      start: time,
      end: time,
      movable,
    }));
  if (animation.mode === 'preset') {
    const spans = presetSpans(animation, sceneDuration);
    return [
      ...(['enter', 'emphasis', 'exit'] as const)
        .filter((slot) => spans[slot])
        .map((slot) => ({
          key: itemKey(layer.id, slot),
          layerId: layer.id,
          kind: slot,
          start: spans[slot]!.start,
          end: spans[slot]!.end,
          movable: true,
        })),
      ...poseItems,
    ];
  }
  if (isEditableMotion(animation, sceneDuration)) return poseItems;
  return [
    ...(
      animation as Extract<LayerAnimation, { mode: 'custom' }>
    ).windows.map((window, index) => ({
      key: `${itemKey(layer.id, 'window')}|${index}`,
      layerId: layer.id,
      kind: 'window' as const,
      start: window.start,
      end: window.start + window.duration,
      movable: false,
    })),
    ...poseItems,
  ];
}

/** Rows in Layers-panel order (top of the stack first), groups expanded. */
export function buildTimelineRows(artboard: CalqoArtboard): TimelineRow[] {
  const sceneDuration = sceneDurationOfArtboard(artboard);
  const rows: TimelineRow[] = [];
  const walk = (layers: CalqoLayer[], depth: number) => {
    for (const layer of layers.slice().reverse()) {
      rows.push({
        layerId: layer.id,
        name: layer.name,
        depth,
        locked: layer.locked,
        visible: layer.visible,
        mode: layer.animation?.mode ?? 'none',
        items: layerTimelineItems(layer, sceneDuration),
        tracks: layerTrackRows(layer, sceneDuration),
      });
      if (layer.type === 'group') walk(layer.children, depth + 1);
    }
  };
  walk(artboard.layers, 0);
  return rows;
}

function layerMap(artboard: CalqoArtboard): Map<string, CalqoLayer> {
  const map = new Map<string, CalqoLayer>();
  const walk = (layers: CalqoLayer[]) => {
    for (const layer of layers) {
      map.set(layer.id, layer);
      if (layer.type === 'group') walk(layer.children);
    }
  };
  walk(artboard.layers);
  return map;
}

/** Selected item keys grouped by layer, keeping only items that still exist. */
function selectionByLayer(
  artboard: CalqoArtboard,
  keys: readonly string[],
): Map<string, { layer: CalqoLayer; items: TimelineItem[] }> {
  const sceneDuration = sceneDurationOfArtboard(artboard);
  const layers = layerMap(artboard);
  const wanted = new Set(keys);
  const out = new Map<string, { layer: CalqoLayer; items: TimelineItem[] }>();
  for (const key of wanted) {
    const parsed = parseItemKey(key);
    if (!parsed) continue;
    const layer = layers.get(parsed.layerId);
    if (!layer || layer.locked || out.has(layer.id)) continue;
    const items = [
      ...layerTimelineItems(layer, sceneDuration),
      ...layerTrackRows(layer, sceneDuration).flatMap((track) => track.items),
    ].filter((item) => item.movable && wanted.has(item.key));
    if (items.length > 0) out.set(layer.id, { layer, items });
  }
  return out;
}

/** Whether a selection covers one property's keyframe, directly or through the
 * pose at its time. */
function coversKey(
  items: readonly TimelineItem[],
  prop: TrackProp,
  time: number,
): boolean {
  return items.some(
    (item) =>
      item.start === time &&
      (item.kind === 'pose' || (item.kind === 'key' && item.prop === prop)),
  );
}

export interface DeltaRange {
  min: number;
  max: number;
}

/**
 * The range of time deltas the whole selection can move by while every item
 * stays inside the scene and clear of the unselected items it would collide
 * with (an enter overrunning its exit, a pose crossing its neighbour). The
 * selection moves as one unit, so the tightest item bounds everyone.
 */
export function moveDeltaRange(
  artboard: CalqoArtboard,
  keys: readonly string[],
): DeltaRange {
  const sceneDuration = sceneDurationOfArtboard(artboard);
  let min = -Infinity;
  let max = Infinity;
  const limit = (lo: number, hi: number) => {
    min = Math.max(min, lo);
    max = Math.min(max, hi);
  };
  for (const { layer, items } of selectionByLayer(artboard, keys).values()) {
    const animation = layer.animation!;
    if (animation.mode === 'preset') {
      const spans = presetSpans(animation, sceneDuration);
      const selected = new Set(items.map((item) => item.kind));
      const enter = spans.enter;
      const exit = spans.exit;
      if (selected.has('enter') && enter) {
        const ceiling =
          exit && !selected.has('exit') ? exit.start : sceneDuration;
        limit(-enter.start, ceiling - enter.end);
      }
      if (selected.has('exit') && exit) {
        const floor = enter && !selected.has('enter') ? enter.end : 0;
        limit(floor - exit.start, sceneDuration - exit.end);
      }
      if (
        selected.has('emphasis') &&
        spans.emphasis &&
        !selected.has('enter')
      ) {
        const anchor = enter?.end ?? 0;
        const ceiling = (exit?.start ?? sceneDuration) - MIN_POSE_GAP_MS;
        limit(anchor - spans.emphasis.start, ceiling - spans.emphasis.start);
      }
    }
    for (const track of propertyTracks(animation, sceneDuration)) {
      const times = track.keyframes.map((k) => k.time);
      const selected = times.map((time) => coversKey(items, track.prop, time));
      times.forEach((time, index) => {
        if (!selected[index]) return;
        let prev = index - 1;
        while (prev >= 0 && selected[prev]) prev -= 1;
        let next = index + 1;
        while (next < times.length && selected[next]) next += 1;
        const lo = prev >= 0 ? times[prev] + MIN_POSE_GAP_MS : 0;
        const hi =
          next < times.length ? times[next] - MIN_POSE_GAP_MS : sceneDuration;
        limit(lo - time, hi - time);
      });
    }
  }
  if (!Number.isFinite(min)) min = 0;
  if (!Number.isFinite(max)) max = 0;
  if (min > max) return { min: 0, max: 0 };
  // `+ 0` normalises -0 from negated zero starts.
  return { min: min + 0, max: max + 0 };
}

export function clampDelta(delta: number, range: DeltaRange): number {
  return Math.round(Math.max(range.min, Math.min(range.max, delta)));
}

export interface SnapResult {
  delta: number;
  /** Scene time the selection snapped to, if any. */
  target: number | null;
}

/**
 * Snap a raw drag delta so the nearest selected edge lands on the playhead,
 * the scene bounds, or the edge of an unselected item within `thresholdMs`.
 */
export function snapDelta(
  artboard: CalqoArtboard,
  keys: readonly string[],
  rawDelta: number,
  options: { playheadMs: number; thresholdMs: number; extraTargets?: number[] },
): SnapResult {
  const sceneDuration = sceneDurationOfArtboard(artboard);
  const selected = new Set(keys);
  const edges: number[] = [];
  const fixed = new Set<number>([
    0,
    sceneDuration,
    Math.round(options.playheadMs),
  ]);
  for (const t of options.extraTargets ?? []) fixed.add(Math.round(t));
  const targets = new Set(fixed);
  for (const row of buildTimelineRows(artboard)) {
    for (const item of [...row.items, ...row.tracks.flatMap((t) => t.items)]) {
      if (selected.has(item.key)) {
        edges.push(item.start);
        if (item.end !== item.start) edges.push(item.end);
      } else {
        targets.add(item.start);
        targets.add(item.end);
      }
    }
  }
  // A selected keyframe also has a pose, and the other way round. Neither is a
  // place to snap back to.
  for (const edge of edges)
    if (!fixed.has(edge)) targets.delete(edge);
  let best: SnapResult = { delta: rawDelta, target: null };
  let bestDistance = options.thresholdMs;
  for (const edge of edges) {
    for (const target of targets) {
      const distance = Math.abs(edge + rawDelta - target);
      if (distance <= bestDistance) {
        bestDistance = distance;
        best = { delta: target - edge, target };
      }
    }
  }
  return best;
}

function shiftPreset(
  animation: PresetAnimation,
  slots: ReadonlySet<TimelineItemKind>,
  delta: number,
): PresetAnimation {
  const next: PresetAnimation = { ...animation };
  const round = (value: number) => Math.max(0, Math.round(value));
  if (slots.has('enter') && next.enter) {
    next.enter = { ...next.enter, delay: round(next.enter.delay + delta) };
  }
  if (slots.has('exit') && next.exit) {
    next.exit = { ...next.exit, delay: round(next.exit.delay - delta) };
  }
  if (slots.has('emphasis') && !slots.has('enter') && next.emphasis) {
    next.emphasis = {
      ...next.emphasis,
      delay: round(next.emphasis.delay + delta),
    };
  }
  return next;
}

/** Move the selected keyframes of every property they cover. */
function shiftKeys(
  animation: LayerAnimation,
  sceneDuration: number,
  items: readonly TimelineItem[],
  delta: number,
): LayerAnimation {
  const next: LayerAnimation = isEditableMotion(animation, sceneDuration)
    ? cloneMotion(animation)
    : { ...animation, ...copyPaint(animation) };
  const shift = (prop: TrackProp, keyframes: { t: number }[]) => {
    for (const keyframe of keyframes) {
      const time = Math.round(keyframe.t * sceneDuration);
      if (coversKey(items, prop, time))
        keyframe.t = Math.max(
          0,
          Math.min(
            1,
            Math.round(keyframe.t * sceneDuration + delta) / sceneDuration,
          ),
        );
    }
  };
  if (isEditableMotion(next, sceneDuration))
    for (const track of next.windows[0].tracks)
      shift(track.prop as TrackProp, track.keyframes);
  for (const track of next.paint ?? []) shift(track.prop, track.keyframes);
  return next;
}

/**
 * The animations that result from moving `keys` by `delta` ms. The delta is
 * clamped to {@link moveDeltaRange} first, so the output always validates.
 * Returns the applied delta alongside the per-layer replacements.
 */
export function planTimelineMove(
  artboard: CalqoArtboard,
  keys: readonly string[],
  delta: number,
): { delta: number; animations: Map<string, LayerAnimation>; keys: string[] } {
  const sceneDuration = sceneDurationOfArtboard(artboard);
  const applied = clampDelta(delta, moveDeltaRange(artboard, keys));
  const animations = new Map<string, LayerAnimation>();
  const nextKeys = new Set(keys);
  if (applied === 0) return { delta: 0, animations, keys: [...nextKeys] };
  for (const { layer, items } of selectionByLayer(artboard, keys).values()) {
    let animation = layer.animation!;
    if (animation.mode === 'preset') {
      animation = shiftPreset(
        animation,
        new Set(items.map((item) => item.kind)),
        applied,
      );
    }
    const keyItems = items.filter(
      (item) => item.kind === 'pose' || item.kind === 'key',
    );
    if (keyItems.length)
      animation = shiftKeys(animation, sceneDuration, keyItems, applied);
    animations.set(layer.id, animation);
    // All the old keys go before any new one arrives: a keyframe may land where
    // another selected one just was.
    for (const item of keyItems) nextKeys.delete(item.key);
    for (const item of keyItems)
      nextKeys.add(
        item.prop
          ? trackItemKey(layer.id, item.prop, item.start + applied)
          : itemKey(layer.id, 'pose', item.start + applied),
      );
  }
  return { delta: applied, animations, keys: [...nextKeys] };
}

// ---------------------------------------------------------------------------
// Stagger
// ---------------------------------------------------------------------------

export type StaggerOrder =
  'stack' | 'reverse-stack' | 'left-right' | 'top-bottom';
export const STAGGER_ORDERS: readonly StaggerOrder[] = [
  'stack',
  'reverse-stack',
  'left-right',
  'top-bottom',
];

export interface StaggerSettings {
  order: StaggerOrder;
  /** ms between consecutive starts. */
  interval: number;
}

/** The items whose start a stagger moves: the entrance (emphasis following),
 * or every intermediate pose of a compact motion. */
function staggerKeys(layer: CalqoLayer, sceneDuration: number): string[] {
  const items = layerTimelineItems(layer, sceneDuration).filter(
    (item) => item.movable,
  );
  const lead =
    items.find((item) => item.kind === 'enter') ??
    items.find((item) => item.kind !== 'pose');
  if (lead) return [lead.key];
  // A keyframe on a scene bound holds a value, so it is not a start.
  return items
    .filter((item) => item.start > 0 && item.start < sceneDuration)
    .map((item) => item.key);
}

/** When a layer visibly starts moving, or null when it has nothing to stagger. */
export function layerStartTime(
  layer: CalqoLayer,
  sceneDuration: number,
): number | null {
  const keys = new Set(staggerKeys(layer, sceneDuration));
  const items = layerTimelineItems(layer, sceneDuration).filter((item) =>
    keys.has(item.key),
  );
  if (items.length === 0) return null;
  // For a compact motion this is its first intermediate pose: the endpoints are
  // pinned to the scene, so staggering shifts when each layer reaches a pose.
  return Math.min(...items.map((item) => item.start));
}

export function orderLayersForStagger(
  artboard: CalqoArtboard,
  layerIds: readonly string[],
  order: StaggerOrder,
): CalqoLayer[] {
  const rows = buildTimelineRows(artboard);
  const rank = new Map(rows.map((row, index) => [row.layerId, index]));
  const layers = layerMap(artboard);
  const picked = layerIds
    .map((id) => layers.get(id))
    .filter((layer): layer is CalqoLayer => !!layer);
  const byStack = (a: CalqoLayer, b: CalqoLayer) =>
    (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0);
  switch (order) {
    case 'stack':
      return picked.sort(byStack);
    case 'reverse-stack':
      return picked.sort((a, b) => byStack(b, a));
    case 'left-right':
      return picked.sort((a, b) => a.x - b.x || a.y - b.y || byStack(a, b));
    case 'top-bottom':
      return picked.sort((a, b) => a.y - b.y || a.x - b.x || byStack(a, b));
  }
}

export interface StaggerEntry {
  layerId: string;
  name: string;
  from: number;
  to: number;
  /** The requested start does not fit; the layer would be clamped. */
  overflow: boolean;
}

export interface StaggerPlan {
  entries: StaggerEntry[];
  /** Layers selected but without animation to stagger. */
  skipped: string[];
  overflow: boolean;
  animations: Map<string, LayerAnimation>;
}

/**
 * Plan a stagger: the first layer in the chosen order keeps its start and each
 * following layer starts `interval` ms after the previous one. Only the timing
 * changes — preset kinds, durations and pose values are preserved.
 */
export function planStagger(
  artboard: CalqoArtboard,
  layerIds: readonly string[],
  settings: StaggerSettings,
): StaggerPlan {
  const sceneDuration = sceneDurationOfArtboard(artboard);
  const ordered = orderLayersForStagger(artboard, layerIds, settings.order);
  const entries: StaggerEntry[] = [];
  const skipped: string[] = [];
  const animations = new Map<string, LayerAnimation>();
  let anchor: number | null = null;
  let index = 0;
  for (const layer of ordered) {
    const start = layer.locked ? null : layerStartTime(layer, sceneDuration);
    if (start === null) {
      skipped.push(layer.id);
      continue;
    }
    if (anchor === null) anchor = start;
    const to = Math.round(anchor + index * Math.max(0, settings.interval));
    index += 1;
    const keys = staggerKeys(layer, sceneDuration);
    const single: CalqoArtboard = { ...artboard, layers: [layer] };
    const range = moveDeltaRange(single, keys);
    const wanted = to - start;
    const overflow = wanted < range.min - 0.5 || wanted > range.max + 0.5;
    const plan = planTimelineMove(single, keys, wanted);
    if (plan.animations.has(layer.id))
      animations.set(layer.id, plan.animations.get(layer.id)!);
    entries.push({
      layerId: layer.id,
      name: layer.name,
      from: start,
      to,
      overflow,
    });
  }
  return {
    entries,
    skipped,
    overflow: entries.some((entry) => entry.overflow),
    animations,
  };
}

// ---------------------------------------------------------------------------
// Playback helpers
// ---------------------------------------------------------------------------

export interface LoopRange {
  /** ms; when `start > end` the range wraps across the scene boundary. */
  start: number;
  end: number;
}

function mod(value: number, length: number): number {
  return ((value % length) + length) % length;
}

/** Length of a (possibly wrapping) loop range within a scene. */
export function loopLength(range: LoopRange, sceneDuration: number): number {
  const length = range.end - range.start;
  return length > 0 ? length : length + sceneDuration;
}

/** Whether `timeMs` falls inside a (possibly wrapping) loop range. */
export function inLoopRange(timeMs: number, range: LoopRange): boolean {
  return range.start <= range.end
    ? timeMs >= range.start && timeMs <= range.end
    : timeMs >= range.start || timeMs <= range.end;
}

/**
 * Live-preview time after `elapsedMs` from `originMs`. Without a range the
 * whole scene loops; with one, playback starts inside it (jumping to its start
 * when the origin is outside) and cycles across it, wrapping past the scene
 * end when the range does.
 */
export function playbackTime(
  originMs: number,
  elapsedMs: number,
  sceneDuration: number,
  range: LoopRange | null,
): number {
  if (sceneDuration <= 0) return 0;
  if (!range) return mod(originMs + elapsedMs, sceneDuration);
  const length = loopLength(range, sceneDuration);
  if (length <= 0) return mod(range.start, sceneDuration);
  const offset = inLoopRange(originMs, range)
    ? mod(originMs - range.start, sceneDuration)
    : 0;
  return mod(range.start + mod(offset + elapsedMs, length), sceneDuration);
}

/** The window shown by the seamless-loop check: the last and first stretch of
 * the scene played back to back so a jump at the seam is easy to spot. */
export function seamLoopRange(sceneDuration: number): LoopRange {
  const half = Math.round(Math.min(1000, sceneDuration / 4));
  return { start: sceneDuration - half, end: half };
}

/** Snap a time to the clip's frame grid and step by `frames`. */
export function stepFrame(
  timeMs: number,
  fps: number,
  frames: number,
  sceneDuration: number,
): number {
  const frameMs = 1000 / fps;
  const frame = Math.round(timeMs / frameMs) + frames;
  const maxFrame = Math.floor(sceneDuration / frameMs);
  return Math.round(Math.max(0, Math.min(maxFrame, frame)) * frameMs);
}
