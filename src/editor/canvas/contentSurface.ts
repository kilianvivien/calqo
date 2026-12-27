import Konva from 'konva';
import { DD } from 'konva/lib/DragAndDrop';
import { SceneCanvas } from 'konva/lib/Canvas';
import { isInteracting } from '@/lib/utils/interaction';
import { blurPadding } from './layerBlur';

/** Name of the group that wraps one top-level artwork layer. Everything else in
 * the Konva layer (background, guides, transformer) is drawn as usual. */
export const LAYER_WRAPPER = 'calqo-layer';
/** The same around a layer inside a group. */
export const PART_WRAPPER = 'calqo-part';

/** Fired on a Konva layer when the pixels of one of its nodes changed without
 * the node moving: a re-rendered layer, a loaded photo, a rebuilt filter. */
const CONTENT_EVENT = 'calqoContent';

/** Konva hit-tests every wheel event to find a shape to notify. The canvas
 * handles the wheel itself, so that only slows panning and zooming. */
export function ignoreStageWheel(stage: Konva.Stage): void {
  (stage as unknown as { _wheel: () => void })._wheel = () => {};
}

export function notifyContentChanged(node: Konva.Node | undefined): void {
  node?.getLayer()?.fire(CONTENT_EVENT, { node });
}

/** Extra room around a layer's bounds, in screen pixels, for antialiasing and
 * the widened hit area of thin lines. */
const CULL_MARGIN = 32;
/** Runs of still layers kept as bitmaps while dragging. More than this and the
 * bitmaps cost more memory than they save time. */
const MAX_BITMAPS = 4;

type DrawMethod = 'drawScene' | 'drawHit';
type Rect = { x: number; y: number; width: number; height: number };

/** The Konva internals this file relies on. `installContentSurface` checks that
 * they exist, so a Konva update falls back to its own drawing. */
interface LayerInternals {
  _hitGraphStale: boolean;
  _getIntersection(pos: { x: number; y: number }): unknown;
  _drawChildNodes(
    method: DrawMethod,
    canvas: SceneCanvas,
    top?: Konva.Node,
  ): void;
  drawHit(canvas?: unknown, top?: Konva.Node): Konva.Layer;
}

interface StillBitmaps {
  key: string;
  /** What to draw, bottom to top: a bitmap of still layers or a live layer.
   * Null when these layers have to use the ordinary path. */
  steps: (SceneCanvas | Konva.Node)[] | null;
  /** Where the artboard was, in device pixels, when the bitmaps were drawn. */
  x: number;
  y: number;
}

/** A layer that changed this recently is expected to change again: a slider,
 * typing, held arrow keys. Its neighbours stay in bitmaps meanwhile. */
const CHANGING_MS = 400;
/** Bitmaps round translucent edges, clipped edges and panned positions slightly,
 * so draw one exact frame once things settle. */
const SETTLE_MS = 200;
/** Give the bitmaps' memory back when nothing has used them for a while. */
const RELEASE_MS = 2000;
/** Redraw the bitmap once panning has exposed this share of the canvas. */
const MAX_EXPOSED = 0.25;

/** Konva calls `_requestDraw` for every change that can alter pixels. Watching
 * it catches changes made straight to a node, without a React render. */
const watchers = new WeakMap<Konva.Layer, (node: Konva.Node) => void>();
type Requestable = { _requestDraw?: (this: Konva.Node) => void };
const nodeProto = Konva.Node.prototype as unknown as Requestable;
const requestDraw = nodeProto._requestDraw;
if (requestDraw)
  nodeProto._requestDraw = function () {
    const layer = this.getLayer();
    if (layer) watchers.get(layer)?.(this);
    requestDraw.call(this);
  };

export interface ContentSurface {
  /** Animated wrappers move without notice, so Animate mode draws normally. */
  setEnabled(enabled: boolean): void;
  uninstall(): void;
}

export function usesBlendMode(node: Konva.Node): boolean {
  if (node.globalCompositeOperation() !== 'source-over') return true;
  return node instanceof Konva.Container && node.getChildren().some(usesBlendMode);
}

/** How far a node may paint outside its Konva bounds, in its own units. */
export function overhang(node: Konva.Node): number {
  let pad = blurPadding(node);
  if (node instanceof Konva.Text) pad += node.fontSize();
  if (node instanceof Konva.Container)
    pad += Math.max(0, ...node.getChildren().map(overhang));
  return pad;
}

/**
 * Makes an artwork layer redraw only what it has to:
 *
 * - layers outside the visible part of the artboard are skipped;
 * - layers that are not changing are kept in bitmaps, so a drag, a slider or a
 *   brush stroke draws only what moves, and panning slides the bitmap along;
 * - the hit graph is drawn when the pointer needs it instead of on every frame.
 *
 * Blend modes read the pixels underneath, so a change under a blended layer
 * uses the ordinary path.
 */
export function installContentSurface(layer: Konva.Layer): ContentSurface {
  const internals = layer as unknown as LayerInternals;
  const proto = Konva.Layer.prototype as unknown as LayerInternals;
  if (
    typeof proto._drawChildNodes !== 'function' ||
    typeof proto._getIntersection !== 'function' ||
    !requestDraw ||
    typeof internals._hitGraphStale !== 'boolean'
  )
    return { setEnabled: () => {}, uninstall: () => {} };

  let enabled = true;
  let bitmaps: StillBitmaps | null = null;
  let lastKey = '';
  let exact = false;
  let settleTimer: number | undefined;
  let releaseTimer: number | undefined;
  let everything = 0;
  const revisions = new WeakMap<Konva.Node, number>();
  const changedAt = new Map<Konva.Node, number>();
  let bounds = new WeakMap<Konva.Node, Rect>();

  const isWrapper = (node: Konva.Node) => node.name() === LAYER_WRAPPER;
  const childOf = (node: Konva.Node): Konva.Node | null => {
    let current: Konva.Node | null = node;
    while (current && current.getParent() !== layer) current = current.getParent();
    return current;
  };
  const wrapperOf = (node: Konva.Node): Konva.Node | null => {
    const child = childOf(node);
    return child && isWrapper(child) ? child : null;
  };

  const touch = (node: Konva.Node) => {
    if (node === layer) return;
    const child = childOf(node);
    if (!child) return;
    revisions.set(child, (revisions.get(child) ?? 0) + 1);
    bounds.delete(child);
    if (isWrapper(child)) changedAt.set(child, performance.now());
  };
  watchers.set(layer, touch);
  const onContent = (event: { node?: Konva.Node }) => {
    if (event.node) touch(event.node);
    else {
      everything++;
      bounds = new WeakMap();
    }
  };
  layer.on(CONTENT_EVENT, onContent as never);

  /** Wrappers whose layers the pointer is moving or transforming now. */
  const movingWrappers = (): Set<Konva.Node> => {
    const moving = new Set<Konva.Node>();
    const add = (node: Konva.Node) => {
      const wrapper = node.getLayer() === layer && wrapperOf(node);
      if (wrapper) moving.add(wrapper);
    };
    DD._dragElements.forEach((element) => {
      if (element.dragStatus === 'dragging') add(element.node);
    });
    if (Konva.Transformer.isTransforming())
      for (const child of layer.getChildren())
        if (child instanceof Konva.Transformer && child.isTransforming())
          child.nodes().forEach(add);
    return moving;
  };

  /** A part of the canvas (all of it by default) in artboard units, limited to
   * the artboard. */
  const viewport = (
    part: Rect = { x: 0, y: 0, width: layer.width(), height: layer.height() },
  ): Rect => {
    const transform = layer.getAbsoluteTransform().copy().invert();
    const a = transform.point({ x: part.x - CULL_MARGIN, y: part.y - CULL_MARGIN });
    const b = transform.point({
      x: part.x + part.width + CULL_MARGIN,
      y: part.y + part.height + CULL_MARGIN,
    });
    const margin = (b.x - a.x) * (CULL_MARGIN / (part.width + 2 * CULL_MARGIN));
    const clip = {
      x: (layer.clipX() ?? 0) - margin,
      y: (layer.clipY() ?? 0) - margin,
      right: (layer.clipX() ?? 0) + (layer.clipWidth() ?? Infinity) + margin,
      bottom: (layer.clipY() ?? 0) + (layer.clipHeight() ?? Infinity) + margin,
    };
    const x = Math.max(a.x, clip.x);
    const y = Math.max(a.y, clip.y);
    return {
      x,
      y,
      width: Math.min(b.x, clip.right) - x,
      height: Math.min(b.y, clip.bottom) - y,
    };
  };

  const isVisible = (wrapper: Konva.Node, view: Rect): boolean => {
    let rect = bounds.get(wrapper);
    if (!rect) {
      const own = wrapper.getClientRect({ relativeTo: layer });
      const pad = overhang(wrapper);
      rect = {
        x: own.x - pad,
        y: own.y - pad,
        width: own.width + pad * 2,
        height: own.height + pad * 2,
      };
      bounds.set(wrapper, rect);
    }
    return Konva.Util.haveIntersection(rect, view);
  };

  const releaseBitmaps = () => {
    for (const step of bitmaps?.steps ?? [])
      if (step instanceof SceneCanvas) Konva.Util.releaseCanvas(step._canvas);
    bitmaps = null;
  };

  const drawBitmaps = (
    artwork: Konva.Node[],
    live: Set<Konva.Node>,
    view: Rect,
    pixelRatio: number,
  ): StillBitmaps['steps'] => {
    // Split the still layers into runs between the moving ones. The first run
    // starts at the background, so blend modes in it already see everything
    // they need.
    const runs: { nodes: Konva.Node[]; then?: Konva.Node }[] = [{ nodes: [] }];
    for (const node of artwork) {
      if (live.has(node)) {
        runs.at(-1)!.then = node;
        runs.push({ nodes: [] });
      } else if (!isWrapper(node) || isVisible(node, view))
        runs.at(-1)!.nodes.push(node);
    }
    if (runs.filter((run) => run.nodes.length).length > MAX_BITMAPS) return null;
    if (runs.slice(1).some((run) => run.nodes.some(usesBlendMode))) return null;
    return runs.flatMap(({ nodes, then }) => {
      const steps: (SceneCanvas | Konva.Node)[] = [];
      if (nodes.length) {
        const bitmap = new SceneCanvas({
          width: layer.width(),
          height: layer.height(),
          pixelRatio,
        });
        // A canvas takes its text settings from the page around it. Outside the
        // page the letters would shift a little when the drag starts.
        bitmap._canvas.style.display = 'none';
        layer.getStage()?.container().append(bitmap._canvas);
        for (const node of nodes) node.drawScene(bitmap);
        bitmap._canvas.remove();
        steps.push(bitmap);
      }
      if (then) steps.push(then);
      return steps;
    });
  };

  /** Draw the parts of the canvas that panning has moved the bitmap away from,
   * and slide the bitmap by whole device pixels. */
  const drawPanned = (
    bitmap: SceneCanvas,
    artwork: Konva.Node[],
    canvas: SceneCanvas,
    dx: number,
    dy: number,
  ) => {
    const { width, height } = canvas._canvas;
    const ratio = canvas.getPixelRatio();
    const context = canvas.getContext()._context;
    context.save();
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.drawImage(bitmap._canvas, dx, dy);
    context.restore();
    const top = Math.max(0, dy);
    const exposed = [
      { x: 0, y: dy > 0 ? 0 : height + dy, width, height: Math.abs(dy) },
      {
        x: dx > 0 ? 0 : width + dx,
        y: top,
        width: Math.abs(dx),
        height: height - Math.abs(dy),
      },
    ];
    for (const part of exposed) {
      if (!part.width || !part.height) continue;
      const view = viewport({
        x: part.x / ratio,
        y: part.y / ratio,
        width: part.width / ratio,
        height: part.height / ratio,
      });
      context.save();
      const transform = context.getTransform();
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.beginPath();
      context.rect(part.x, part.y, part.width, part.height);
      context.clip();
      context.setTransform(transform);
      for (const node of artwork)
        if (!isWrapper(node) || isVisible(node, view)) node.drawScene(canvas);
      context.restore();
    }
  };

  const settleSoon = () => {
    window.clearTimeout(settleTimer);
    settleTimer = window.setTimeout(() => {
      if (isInteracting()) return settleSoon();
      exact = true;
      layer.batchDraw();
    }, SETTLE_MS);
  };

  /** Draw a frame from bitmaps, or return false to use the ordinary path. */
  const drawFromBitmaps = (
    children: Konva.Node[],
    moving: Set<Konva.Node>,
    view: Rect,
    canvas: SceneCanvas,
  ): boolean => {
    // Guides, outlines, handles and brush drafts sit above the artwork and stay
    // live.
    let end = children.length;
    while (end && !isWrapper(children[end - 1])) end--;
    if (!end) return false;
    const artwork = children.slice(0, end);
    const now = performance.now();
    for (const [node, time] of changedAt)
      if (now - time > CHANGING_MS) changedAt.delete(node);
    const live = new Set([...moving, ...changedAt.keys()]);

    const ratio = canvas.getPixelRatio();
    const [a, b, c, d, e, f] = layer.getAbsoluteTransform().getMatrix();
    const x = e * ratio;
    const y = f * ratio;
    const key = [
      everything,
      canvas.width,
      canvas.height,
      a,
      b,
      c,
      d,
      artwork
        .map((node) =>
          live.has(node) ? `*${node._id}` : `${node._id}.${revisions.get(node) ?? 0}`,
        )
        .join(),
    ].join('|');
    // Drawing bitmaps costs a frame, so wait until a second frame needs them.
    const repeated = key === lastKey;
    lastKey = key;

    let dx = 0;
    let dy = 0;
    let usable = bitmaps?.key === key;
    if (usable && bitmaps && (bitmaps.x !== x || bitmaps.y !== y)) {
      dx = Math.round(x - bitmaps.x);
      dy = Math.round(y - bitmaps.y);
      const { width, height } = canvas._canvas;
      const covered =
        Math.max(0, width - Math.abs(dx)) * Math.max(0, height - Math.abs(dy));
      usable =
        !live.size &&
        bitmaps.steps?.length === 1 &&
        covered >= width * height * (1 - MAX_EXPOSED);
    }
    if (!usable) {
      releaseBitmaps();
      if (!moving.size && !repeated) return false;
      bitmaps = { key, x, y, steps: drawBitmaps(artwork, live, view, ratio) };
      dx = dy = 0;
    }
    if (!bitmaps?.steps) return false;

    window.clearTimeout(releaseTimer);
    releaseTimer = window.setTimeout(releaseBitmaps, RELEASE_MS);
    settleSoon();

    const [first] = bitmaps.steps;
    if ((dx || dy) && first instanceof SceneCanvas)
      drawPanned(first, artwork, canvas, dx, dy);
    else
      for (const step of bitmaps.steps) {
        if (!(step instanceof SceneCanvas)) {
          step.drawScene(canvas);
          continue;
        }
        const context = canvas.getContext()._context;
        context.save();
        context.setTransform(1, 0, 0, 1, 0, 0);
        context.drawImage(step._canvas, 0, 0);
        context.restore();
      }
    for (const child of children.slice(end)) child.drawScene(canvas);
    return true;
  };

  internals._drawChildNodes = (method, canvas, top) => {
    // Exports and caches draw into their own canvas and need every layer.
    const own =
      method === 'drawScene'
        ? (canvas as unknown) === layer.getCanvas()
        : (canvas as unknown) === layer.getHitCanvas();
    if (!enabled || !own || top) {
      return proto._drawChildNodes.call(layer, method, canvas, top);
    }
    const moving = movingWrappers();
    for (const wrapper of moving) bounds.delete(wrapper);
    const view = viewport();
    const all = layer.getChildren() as Konva.Node[];
    if (method === 'drawScene') {
      const plain = exact;
      exact = false;
      if (!plain && drawFromBitmaps(all, moving, view, canvas)) return;
    }
    for (const child of all)
      if (!isWrapper(child) || moving.has(child) || isVisible(child, view))
        child[method](canvas as never, top);
  };

  // Konva redraws the hit graph with every frame. Mark it stale instead: Konva
  // rebuilds a stale graph itself before it answers the next hit test.
  let hitTesting = false;
  internals._getIntersection = (pos) => {
    hitTesting = true;
    try {
      return proto._getIntersection.call(layer, pos);
    } finally {
      hitTesting = false;
    }
  };
  internals.drawHit = (canvas, top) => {
    if (canvas || top || hitTesting)
      return proto.drawHit.call(layer, canvas, top);
    internals._hitGraphStale = true;
    return layer;
  };

  return {
    setEnabled(next) {
      if (enabled === next) return;
      enabled = next;
      releaseBitmaps();
      bounds = new WeakMap();
    },
    uninstall() {
      layer.off(CONTENT_EVENT, onContent as never);
      watchers.delete(layer);
      window.clearTimeout(settleTimer);
      window.clearTimeout(releaseTimer);
      releaseBitmaps();
      for (const key of ['_drawChildNodes', '_getIntersection', 'drawHit'] as const)
        delete (layer as unknown as Partial<LayerInternals>)[key];
    },
  };
}
