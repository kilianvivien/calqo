import {
  DEFAULT_SCENE_DURATION_MS,
  type CalqoArtboard,
  type CalqoLayer,
  type LayerAnimation,
  type Track,
} from '@/lib/schema';
import { resolvePreset, type PresetSlot } from './presets';
import { isEditableMotion } from './keyframes';

/**
 * The expanded timeline's pure model (roadmap 1.2, Phase 1 §1). Everything
 * here is a function of the artboard document plus transient editor state, so
 * the UI and tests share one source for item geometry, drag constraints,
 * snapping and stagger planning. Nothing in this module is persisted: timing
 * edits are written back through the existing preset delays and pose times.
 */

export type TimelineItemKind = PresetSlot | 'pose' | 'window';

export interface TimelineItem {
  /** Stable while the item stays put; pose keys embed their time. */
  key: string;
  layerId: string;
  kind: TimelineItemKind;
  /** ms from scene start. Poses have `start === end`. */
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
}

/** Smallest gap kept between neighbouring poses so times stay strictly ordered. */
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

export function parseItemKey(
  key: string,
): { layerId: string; kind: TimelineItemKind; timeMs?: number } | null {
  const parts = key.split('|');
  if (parts.length < 2) return null;
  const [layerId, kind, time] = parts;
  if (kind === 'pose') return { layerId, kind, timeMs: Number(time) };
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
type CustomAnimation = Extract<LayerAnimation, { mode: 'custom' }>;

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

/** Scene-relative pose times of a compact motion, in keyframe order. */
export function poseTimes(
  animation: CustomAnimation,
  sceneDuration: number,
): number[] {
  return animation.windows[0].tracks[0].keyframes.map((k) =>
    Math.round(k.t * sceneDuration),
  );
}

export function layerTimelineItems(
  layer: CalqoLayer,
  sceneDuration: number,
): TimelineItem[] {
  const animation = layer.animation;
  if (!animation) return [];
  if (animation.mode === 'preset') {
    const spans = presetSpans(animation, sceneDuration);
    return (['enter', 'emphasis', 'exit'] as const)
      .filter((slot) => spans[slot])
      .map((slot) => ({
        key: itemKey(layer.id, slot),
        layerId: layer.id,
        kind: slot,
        start: spans[slot]!.start,
        end: spans[slot]!.end,
        movable: true,
      }));
  }
  if (isEditableMotion(animation, sceneDuration)) {
    const times = poseTimes(animation, sceneDuration);
    return times.map((time, index) => ({
      key: itemKey(layer.id, 'pose', time),
      layerId: layer.id,
      kind: 'pose' as const,
      start: time,
      end: time,
      movable: index > 0 && index < times.length - 1,
    }));
  }
  return (animation as CustomAnimation).windows.map((window, index) => ({
    key: `${itemKey(layer.id, 'window')}|${index}`,
    layerId: layer.id,
    kind: 'window' as const,
    start: window.start,
    end: window.start + window.duration,
    movable: false,
  }));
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
    const items = layerTimelineItems(layer, sceneDuration).filter(
      (item) => item.movable && wanted.has(item.key),
    );
    if (items.length > 0) out.set(layer.id, { layer, items });
  }
  return out;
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
    } else if (isEditableMotion(animation, sceneDuration)) {
      const times = poseTimes(animation, sceneDuration);
      const selected = new Set(items.map((item) => item.start));
      times.forEach((time, index) => {
        if (!selected.has(time)) return;
        let prev = index - 1;
        while (prev >= 0 && selected.has(times[prev])) prev -= 1;
        let next = index + 1;
        while (next < times.length && selected.has(times[next])) next += 1;
        const lo = (prev >= 0 ? times[prev] : 0) + MIN_POSE_GAP_MS;
        const hi =
          (next < times.length ? times[next] : sceneDuration) - MIN_POSE_GAP_MS;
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
  const targets = new Set<number>([
    0,
    sceneDuration,
    Math.round(options.playheadMs),
  ]);
  for (const t of options.extraTargets ?? []) targets.add(Math.round(t));
  for (const row of buildTimelineRows(artboard)) {
    for (const item of row.items) {
      if (selected.has(item.key)) {
        edges.push(item.start);
        if (item.end !== item.start) edges.push(item.end);
      } else {
        targets.add(item.start);
        targets.add(item.end);
      }
    }
  }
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

function shiftPoses(
  animation: CustomAnimation,
  sceneDuration: number,
  times: ReadonlySet<number>,
  delta: number,
): CustomAnimation {
  const indexes = new Set(
    poseTimes(animation, sceneDuration)
      .map((time, index) => (times.has(time) ? index : -1))
      .filter((index) => index >= 0),
  );
  return {
    mode: 'custom',
    windows: animation.windows.map((window) => ({
      start: window.start,
      duration: window.duration,
      tracks: window.tracks.map((track): Track => ({
        prop: track.prop,
        keyframes: track.keyframes.map((keyframe, index) =>
          indexes.has(index)
            ? {
                ...keyframe,
                t:
                  Math.round(keyframe.t * sceneDuration + delta) /
                  sceneDuration,
              }
            : { ...keyframe },
        ),
      })),
    })),
  };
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
    const animation = layer.animation!;
    if (animation.mode === 'preset') {
      animations.set(
        layer.id,
        shiftPreset(
          animation,
          new Set(items.map((item) => item.kind)),
          applied,
        ),
      );
    } else if (isEditableMotion(animation, sceneDuration)) {
      const times = new Set(items.map((item) => item.start));
      animations.set(
        layer.id,
        shiftPoses(animation, sceneDuration, times, applied),
      );
      for (const time of times) {
        nextKeys.delete(itemKey(layer.id, 'pose', time));
        nextKeys.add(itemKey(layer.id, 'pose', time + applied));
      }
    }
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
  if (layer.animation?.mode === 'preset') {
    const lead = items.find((item) => item.kind === 'enter') ?? items[0];
    return lead ? [lead.key] : [];
  }
  return items.map((item) => item.key);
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
