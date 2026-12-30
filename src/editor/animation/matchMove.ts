import {
  ANIM_CAPS,
  DEFAULT_SCENE_DURATION_MS,
  type AnimProp,
  type CalqoArtboard,
  type CalqoLayer,
  type LayerAnimation,
  type PaintTrack,
} from '@/lib/schema';
import { resolveMasks } from '@/editor/canvas/layerMask';
import { flattenLayers, scaleLayerTree } from '@/editor/utils/layers';
import { compileClipCached } from './compiler';
import { evaluateLayer } from './evaluator';
import { isTextReveal } from './fragmentCompiler';
import { paintLayer, paintValuesAt, restingPaint } from './paint';
import { isTilted } from './space';
import type { CompiledClip, WrapperOverride } from './types';

/**
 * Match move: a layer that two scenes share travels from its place in the first
 * to its place in the second. The move is an ordinary board with ordinary
 * animations, so it is drawn by the renderer that draws every other scene.
 */

export interface LayerPair {
  from: CalqoLayer;
  to: CalqoLayer;
}

const firstText = (text: Record<string, string>) =>
  Object.values(text).join('\n').trim();

/** What a layer shows, whatever its size, place and color. */
function contentKey(layer: CalqoLayer): string | null {
  switch (layer.type) {
    case 'text':
      return firstText(layer.text) || null;
    case 'list':
      return layer.items.map((item) => firstText(item.text)).join('\n') || null;
    case 'image':
    case 'svg':
      return layer.assetId;
    case 'chart':
      return JSON.stringify([
        layer.chart,
        layer.data.rows.map((row) => row.values),
      ]);
    default:
      return null;
  }
}

/** The ways to recognize a layer, from the surest to the weakest. */
const KEYS: ((layer: CalqoLayer) => string | null | undefined)[] = [
  (layer) => layer.resizeLink,
  (layer) => (layer.type === 'group' ? layer.component?.id : undefined),
  (layer) => {
    const content = contentKey(layer);
    return content && `${layer.type}\n${layer.name}\n${content}`;
  },
  (layer) => {
    const content = contentKey(layer);
    return content && `${layer.type}\n${content}`;
  },
  (layer) => `${layer.type}\n${layer.name}`,
];

/** The layers that two boards share. Layers in a group move with the group. */
export function matchLayers(
  from: readonly CalqoLayer[],
  to: readonly CalqoLayer[],
): LayerPair[] {
  const pairs = new Map<CalqoLayer, CalqoLayer>();
  const taken = new Set<CalqoLayer>();
  for (const key of KEYS) {
    const open = (
      layers: readonly CalqoLayer[],
      used: (l: CalqoLayer) => boolean,
    ) => {
      const byKey = new Map<string, CalqoLayer[]>();
      for (const layer of layers) {
        const own = layer.visible && !used(layer) ? key(layer) : null;
        if (own) byKey.set(own, [...(byKey.get(own) ?? []), layer]);
      }
      return byKey;
    };
    const left = open(from, (layer) => pairs.has(layer));
    const right = open(to, (layer) => taken.has(layer));
    for (const [id, own] of left) {
      const other = right.get(id);
      // The same number of each: the first goes to the first.
      if (!other || other.length !== own.length) continue;
      own.forEach((layer, i) => {
        if (layer.type !== other[i].type) return;
        pairs.set(layer, other[i]);
        taken.add(other[i]);
      });
    }
  }
  return [...pairs].map(([a, b]) => ({ from: a, to: b }));
}

/** A shared layer stays on screen, so it neither leaves nor arrives. */
export function withoutBoundaryMotion(
  board: CalqoArtboard,
  shared: ReadonlySet<string>,
  slot: 'enter' | 'exit',
): CalqoArtboard {
  let changed = false;
  const layers = board.layers.map((layer) => {
    if (
      !shared.has(layer.id) ||
      layer.animation?.mode !== 'preset' ||
      !layer.animation[slot]
    )
      return layer;
    changed = true;
    const animation = { ...layer.animation };
    delete animation[slot];
    return { ...layer, animation };
  });
  return changed ? { ...board, layers } : board;
}

interface Pose {
  x: number;
  y: number;
  /** Size, as a share of the size of the layer. */
  sx: number;
  sy: number;
  rotation: number;
  opacity: number;
}

const rad = (degrees: number) => (degrees * Math.PI) / 180;
const turned = (x: number, y: number, degrees: number) => {
  const [c, s] = [Math.cos(rad(degrees)), Math.sin(rad(degrees))];
  return { x: x * c - y * s, y: x * s + y * c };
};

/** Where a layer is while its wrapper has these values. */
function posed(layer: CalqoLayer, state: WrapperOverride): Pose {
  const cx = layer.x + layer.w / 2;
  const cy = layer.y + layer.h / 2;
  const corner = turned(
    (layer.x - cx) * state.scaleX,
    (layer.y - cy) * state.scaleY,
    state.rotation,
  );
  return {
    x: cx + state.dx + corner.x,
    y: cy + state.dy + corner.y,
    sx: state.scaleX,
    sy: state.scaleY,
    rotation: layer.rotation + state.rotation,
    opacity: state.opacity,
  };
}

const typed = (layer: CalqoLayer) =>
  layer.type === 'text' || layer.type === 'list' || layer.type === 'chart'
    ? layer.style
    : null;

/** The pose that puts `layer` where `other` is. Words keep their proportions and
 * the edge they are aligned to. */
function poseOver(layer: CalqoLayer, other: CalqoLayer, at: Pose): Pose {
  const w = other.w * at.sx;
  const h = other.h * at.sy;
  let sx = w / Math.max(0.01, layer.w);
  let sy = h / Math.max(0.01, layer.h);
  let alignX = 0.5;
  let alignY = 0.5;
  const [mine, theirs] = [typed(layer), typed(other)];
  if (mine && theirs) {
    sx = sy = (theirs.fontSize * Math.sqrt(at.sx * at.sy)) / mine.fontSize;
    alignX = { left: 0, center: 0.5, right: 1 }[theirs.align as string] ?? 0;
    alignY =
      { top: 0, middle: 0.5, bottom: 1 }[theirs.verticalAlign ?? 'top'] ?? 0;
  } else if (layer.type === 'group' || layer.rotation) {
    sx = sy = Math.min(sx, sy);
  }
  const shift = turned(
    (w - layer.w * sx) * alignX,
    (h - layer.h * sy) * alignY,
    at.rotation,
  );
  return {
    x: at.x + shift.x,
    y: at.y + shift.y,
    sx,
    sy,
    rotation: at.rotation,
    opacity: at.opacity,
  };
}

/** Values of the wrapper of `layer` that give this pose. */
function wrapperFor(layer: CalqoLayer, pose: Pose) {
  const cx = layer.x + layer.w / 2;
  const cy = layer.y + layer.h / 2;
  const rotation =
    ((((pose.rotation - layer.rotation) % 360) + 540) % 360) - 180;
  const corner = turned(
    (layer.x - cx) * pose.sx,
    (layer.y - cy) * pose.sy,
    rotation,
  );
  return {
    dx: pose.x - cx - corner.x,
    dy: pose.y - cy - corner.y,
    scaleX: pose.sx,
    scaleY: pose.sy,
    rotation,
  };
}

type Points = [t: number, value: number][];

/** A copy of a layer that goes from one pose to another. */
function travelling(
  layer: CalqoLayer,
  id: string,
  start: Pose,
  end: Pose,
  opacity: Points,
  duration: number,
  paint: PaintTrack[] = [],
): CalqoLayer {
  const [a, b] = [wrapperFor(layer, start), wrapperFor(layer, end)];
  const track = (
    prop: AnimProp,
    points: Points,
    easing: 'ease-in-out' | 'linear',
  ) => ({
    prop,
    keyframes: points.map(([t, value]) => ({ t, value, easing })),
  });
  const animation: LayerAnimation = {
    mode: 'custom',
    windows: [
      {
        start: 0,
        duration,
        tracks: [
          ...(['dx', 'dy', 'scaleX', 'scaleY', 'rotation'] as const).map(
            (prop) =>
              track(
                prop,
                [
                  [0, a[prop]],
                  [1, b[prop]],
                ],
                'ease-in-out',
              ),
          ),
          track('opacity', opacity, 'linear'),
        ],
      },
    ],
    ...(paint.length ? { paint } : {}),
  };
  return { ...layer, id, animation };
}

/** Nothing inside moves any more: draw it as it is at this moment. */
function frozen(
  layer: CalqoLayer,
  clip: CompiledClip,
  tMs: number,
  prefix: string,
): CalqoLayer {
  const own = clip.paint?.find(({ layerId }) => layerId === layer.id);
  const out: CalqoLayer = {
    ...(own
      ? paintLayer(layer, paintValuesAt(own.tracks, tMs / clip.sceneDuration))
      : layer),
    id: prefix + layer.id,
  };
  delete out.animation;
  if (out.type === 'group')
    out.children = out.children.map((child) => {
      const state = evaluateLayer(clip, child.id, tMs);
      const inner = frozen(child, clip, tMs, prefix);
      const hidden =
        state.opacity <= 0 ||
        state.wipeProgress <= 0 ||
        unread(child, clip, tMs);
      return {
        ...inner,
        x: inner.x + state.dx,
        y: inner.y + state.dy,
        opacity: inner.opacity * state.opacity,
        visible: inner.visible && !hidden,
      };
    });
  return out;
}

/** Text that a reveal has not started to show. */
const unread = (layer: CalqoLayer, _clip: CompiledClip, tMs: number) =>
  tMs <= 0 &&
  layer.animation?.mode === 'preset' &&
  !!layer.animation.enter &&
  isTextReveal(layer.animation.enter.kind);

const IGNORED = new Set([
  'id',
  'name',
  'x',
  'y',
  'rotation',
  'opacity',
  'resizeLink',
  'role',
  'still',
  'resizeHints',
  'variables',
  'typographyStyleId',
  'locked',
  'overflow',
  'componentKey',
  'component',
  'animation',
  'expanded',
]);

function alike(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number')
    return Math.abs(a - b) <= Math.max(0.6, Math.abs(a) * 0.015);
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((value, i) => alike(value, b[i]));
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const [x, y] = [a, b] as Record<string, unknown>[];
    const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
    return [...keys].every((key) => IGNORED.has(key) || alike(x[key], y[key]));
  }
  return a === b;
}

/** How two pictures of one layer differ: not at all once they have the same
 * size, only in color, or in more than that. */
function difference(
  from: CalqoLayer,
  to: CalqoLayer,
): 'none' | 'color' | 'look' {
  const scaled = structuredClone(from);
  scaleLayerTree(scaled, to.w / from.w, to.h / from.h);
  if (alike(scaled, to)) return 'none';
  const color = restingPaint(to, 'color');
  return typeof color === 'string' &&
    typeof restingPaint(from, 'color') === 'string' &&
    alike(paintLayer(scaled, { color }), to)
    ? 'color'
    : 'look';
}

/** Still pictures at both ends of the move, or null when the camera or space
 * makes them impossible to line up. */
function moment(board: CalqoArtboard, locale: string, atEnd: boolean) {
  const duration = board.timing?.duration ?? DEFAULT_SCENE_DURATION_MS;
  const tMs = atEnd ? duration : 0;
  const { clip } = compileClipCached({
    projectId: 'match',
    artboard: board,
    locale,
    fps: 30,
  });
  const layers = resolveMasks(board.layers);
  return {
    clip,
    tMs,
    items: layers.flatMap((layer) => {
      if (!layer.visible) return [];
      const state = evaluateLayer(clip, layer.id, tMs);
      if (state.opacity <= 0.01 || state.wipeProgress <= 0.01) return [];
      if (unread(layer, clip, tMs)) return [];
      const inSpace =
        isTilted(layer.space) ||
        !!(state.tiltX % 360) ||
        !!(state.tiltY % 360) ||
        !!state.depth;
      return [
        {
          id: layer.id,
          inSpace,
          layer: frozen(layer, clip, tMs, atEnd ? 'a-' : 'b-'),
          pose: posed(layer, state),
        },
      ];
    }),
  };
}

function cameraMoves(board: CalqoArtboard, atEnd: boolean): boolean {
  if (!board.camera) return false;
  const { from, to, back } = board.camera;
  const pose = atEnd && !back ? to : from;
  return Object.values(pose).some((value) => Math.abs(value) > 0.01);
}

/** The board of the move, or null when it can only be a fade. */
export function matchBoard(
  from: CalqoArtboard,
  to: CalqoArtboard,
  duration: number,
  locale: string,
): CalqoArtboard | null {
  if (cameraMoves(from, true) || cameraMoves(to, false)) return null;
  const before = moment(from, locale, true);
  const after = moment(to, locale, false);
  const byId = <T extends { id: string }>(items: T[]) =>
    new Map(items.map((item) => [item.id, item]));
  const [left, right] = [byId(before.items), byId(after.items)];
  const partner = new Map<string, string>();
  for (const pair of matchLayers(from.layers, to.layers)) {
    const [a, b] = [left.get(pair.from.id), right.get(pair.to.id)];
    if (!a || !b || a.inSpace || b.inSpace) continue;
    const size = Math.max(
      (a.layer.w * a.pose.sx) / b.layer.w,
      (a.layer.h * a.pose.sy) / b.layer.h,
      b.layer.w / a.layer.w,
      b.layer.h / a.layer.h,
    );
    if (size <= ANIM_CAPS.scale) partner.set(b.id, a.id);
  }
  const shared = new Set(partner.values());

  const leaving = (item: (typeof before.items)[number]): CalqoLayer =>
    travelling(
      item.layer,
      item.layer.id,
      item.pose,
      item.pose,
      [
        [0, item.pose.opacity],
        [0.4, 0],
        [1, 0],
      ],
      duration,
    );
  const layers: CalqoLayer[] = [];
  // What leaves keeps its place between the layers that stay.
  const waiting = [...before.items];
  const flush = (until?: string) => {
    if (until && !waiting.some(({ id }) => id === until)) return;
    while (waiting.length) {
      const item = waiting.shift()!;
      if (item.id === until) return;
      if (!shared.has(item.id)) layers.push(leaving(item));
    }
  };
  for (const item of after.items) {
    const { layer, pose } = item;
    const a = left.get(partner.get(item.id) ?? '');
    if (!a) {
      layers.push(
        travelling(
          layer,
          layer.id,
          pose,
          pose,
          [
            [0, 0],
            [0.6, 0],
            [1, pose.opacity],
          ],
          duration,
        ),
      );
      continue;
    }
    flush(a.id);
    const differs = difference(a.layer, layer);
    const start = poseOver(layer, a.layer, a.pose);
    if (differs !== 'look') {
      const most = Math.max(
        a.layer.opacity * a.pose.opacity,
        layer.opacity * pose.opacity,
        0.01,
      );
      layers.push(
        travelling(
          { ...layer, opacity: most },
          layer.id,
          start,
          pose,
          [
            [0, (a.layer.opacity * a.pose.opacity) / most],
            [1, (layer.opacity * pose.opacity) / most],
          ],
          duration,
          differs === 'color'
            ? [
                {
                  prop: 'color',
                  keyframes: [
                    { t: 0, value: restingPaint(a.layer, 'color') as string },
                    { t: 1, value: restingPaint(layer, 'color') as string },
                  ],
                },
              ]
            : [],
        ),
      );
      continue;
    }
    // Two pictures of a layer cover each other. Different words swap, because
    // nobody can read one through the other.
    const same = !typed(layer) || contentKey(a.layer) === contentKey(layer);
    const out: Points = same
      ? [
          [0, a.pose.opacity],
          [0.5, a.pose.opacity],
          [1, 0],
        ]
      : [
          [0, a.pose.opacity],
          [0.2, a.pose.opacity],
          [0.6, 0],
          [1, 0],
        ];
    const into: Points = same
      ? [
          [0, 0],
          [0.5, pose.opacity],
          [1, pose.opacity],
        ]
      : [
          [0, 0],
          [0.4, 0],
          [0.8, pose.opacity],
          [1, pose.opacity],
        ];
    layers.push(
      travelling(
        a.layer,
        a.layer.id,
        a.pose,
        poseOver(a.layer, layer, pose),
        out,
        duration,
      ),
      travelling(layer, layer.id, start, pose, into, duration),
    );
  }
  flush();

  const cover: CalqoLayer = {
    id: 'match-background',
    type: 'shape',
    name: 'Background',
    x: 0,
    y: 0,
    w: to.width,
    h: to.height,
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    shape: 'rect',
    fill: to.background,
    animation: {
      mode: 'custom',
      windows: [
        {
          start: 0,
          duration,
          tracks: [
            {
              prop: 'opacity',
              keyframes: [
                { t: 0, value: 0 },
                { t: 1, value: 1, easing: 'ease-in-out' },
              ],
            },
          ],
        },
      ],
    },
  };
  const plain =
    JSON.stringify(from.background) === JSON.stringify(to.background);
  return {
    ...from,
    id: `match-${from.id}-${to.id}`,
    layers: plain ? layers : [cover, ...layers],
    timing: { duration },
    camera: undefined,
  };
}

/** Names of the layers that a match move carries over, for the scene list. */
export const sharedNames = (from: CalqoArtboard, to: CalqoArtboard): string[] =>
  matchLayers(from.layers, to.layers).map(({ to: layer }) => layer.name);

/** Pairs at every depth, for copying motion between formats. */
export function matchDeep(
  from: readonly CalqoLayer[],
  to: readonly CalqoLayer[],
): LayerPair[] {
  const pairs = matchLayers(from, to);
  const inside = pairs.flatMap((pair) =>
    pair.from.type === 'group' && pair.to.type === 'group'
      ? matchDeep(pair.from.children, pair.to.children)
      : [],
  );
  const known = new Set([...pairs, ...inside].map((pair) => pair.to.id));
  // A linked copy can sit in a group on one board only.
  const linked = new Map(
    flattenLayers([...from]).flatMap((layer) =>
      layer.resizeLink ? [[layer.resizeLink, layer] as const] : [],
    ),
  );
  const loose = flattenLayers([...to]).flatMap((layer) => {
    const source = layer.resizeLink && linked.get(layer.resizeLink);
    return source && !known.has(layer.id) ? [{ from: source, to: layer }] : [];
  });
  return [...pairs, ...inside, ...loose];
}
