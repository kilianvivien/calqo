import Konva from 'konva';
import { DD } from 'konva/lib/DragAndDrop';
import { SceneCanvas } from 'konva/lib/Canvas';
import { blurPadding } from './layerBlur';

/** Name of the group that wraps one top-level artwork layer. Everything else in
 * the Konva layer (background, guides, transformer) is drawn as usual. */
export const LAYER_WRAPPER = 'calqo-layer';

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

interface GestureBitmaps {
  key: string;
  /** What to draw, bottom to top: a bitmap of still layers or a moving layer.
   * Null when this gesture has to use the ordinary path. */
  steps: (SceneCanvas | Konva.Node)[] | null;
}

export interface ContentSurface {
  /** Animated wrappers move without notice, so Animate mode draws normally. */
  setEnabled(enabled: boolean): void;
  uninstall(): void;
}

function usesBlendMode(node: Konva.Node): boolean {
  if (node.globalCompositeOperation() !== 'source-over') return true;
  return node instanceof Konva.Container && node.getChildren().some(usesBlendMode);
}

/** How far a node may paint outside its Konva bounds, in its own units. */
function overhang(node: Konva.Node): number {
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
 * - while layers are dragged or transformed, the still layers below and above
 *   them are drawn once into bitmaps, so each frame draws only what moves;
 * - the hit graph is drawn when the pointer needs it instead of on every frame.
 *
 * Blend modes read the pixels underneath, so a gesture under a blended layer
 * uses the ordinary path.
 */
export function installContentSurface(layer: Konva.Layer): ContentSurface {
  const internals = layer as unknown as LayerInternals;
  const proto = Konva.Layer.prototype as unknown as LayerInternals;
  if (
    typeof proto._drawChildNodes !== 'function' ||
    typeof proto._getIntersection !== 'function' ||
    typeof internals._hitGraphStale !== 'boolean'
  )
    return { setEnabled: () => {}, uninstall: () => {} };

  let enabled = true;
  let revision = 0;
  let bitmaps: GestureBitmaps | null = null;
  let bounds = new WeakMap<Konva.Node, Rect>();

  const isWrapper = (node: Konva.Node) => node.name() === LAYER_WRAPPER;
  const wrapperOf = (node: Konva.Node): Konva.Node | null => {
    let current: Konva.Node | null = node;
    while (current && current.getParent() !== layer) current = current.getParent();
    return current && isWrapper(current) ? current : null;
  };

  const onContent = (event: { node?: Konva.Node }) => {
    revision++;
    const wrapper = event.node && wrapperOf(event.node);
    if (wrapper) bounds.delete(wrapper);
    else bounds = new WeakMap();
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

  /** The visible part of the artboard in artboard units. */
  const viewport = (): Rect => {
    const transform = layer.getAbsoluteTransform().copy().invert();
    const a = transform.point({ x: -CULL_MARGIN, y: -CULL_MARGIN });
    const b = transform.point({
      x: layer.width() + CULL_MARGIN,
      y: layer.height() + CULL_MARGIN,
    });
    const margin = (b.x - a.x) * (CULL_MARGIN / (layer.width() + 2 * CULL_MARGIN));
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

  const planGesture = (
    artwork: Konva.Node[],
    moving: Set<Konva.Node>,
    pixelRatio: number,
  ): GestureBitmaps['steps'] => {
    // Split the still layers into runs between the moving ones. The first run
    // starts at the background, so blend modes in it already see everything
    // they need.
    const runs: { nodes: Konva.Node[]; then?: Konva.Node }[] = [{ nodes: [] }];
    for (const node of artwork) {
      if (moving.has(node)) {
        runs.at(-1)!.then = node;
        runs.push({ nodes: [] });
      } else runs.at(-1)!.nodes.push(node);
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

  /** Draw a frame of a gesture, or return false to use the ordinary path. */
  const drawGesture = (
    children: Konva.Node[],
    moving: Set<Konva.Node>,
    canvas: SceneCanvas,
  ): boolean => {
    // Guides, outlines and handles sit above the artwork and stay live.
    let end = children.length;
    while (end && !isWrapper(children[end - 1])) end--;
    const artwork = children.slice(0, end);
    const key = [
      revision,
      canvas.width,
      canvas.height,
      layer.getAbsoluteTransform().getMatrix().join(),
      artwork.map((node) => (moving.has(node) ? '*' : '') + node._id).join(),
    ].join('|');
    if (bitmaps?.key !== key) {
      releaseBitmaps();
      bitmaps = { key, steps: planGesture(artwork, moving, canvas.getPixelRatio()) };
    }
    if (!bitmaps?.steps) return false;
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
    if (!moving.size) releaseBitmaps();
    else for (const wrapper of moving) bounds.delete(wrapper);

    const view = viewport();
    const children = (layer.getChildren() as Konva.Node[]).filter(
      (child) => !isWrapper(child) || moving.has(child) || isVisible(child, view),
    );
    if (
      method === 'drawScene' &&
      moving.size &&
      drawGesture(children, moving, canvas)
    )
      return;
    for (const child of children) child[method](canvas as never, top);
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
      releaseBitmaps();
      for (const key of ['_drawChildNodes', '_getIntersection', 'drawHit'] as const)
        delete (layer as unknown as Partial<LayerInternals>)[key];
    },
  };
}
