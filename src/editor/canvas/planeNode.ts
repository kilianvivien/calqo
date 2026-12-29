import type Konva from 'konva';
import { HitCanvas, SceneCanvas } from 'konva/lib/Canvas';
import { Util } from 'konva/lib/Util';
import {
  affine,
  isAffine,
  multiply,
  project,
  type Homography,
  type LayerPose,
} from '@/editor/animation/space';
import { blurPadding } from './layerBlur';
import { paintPlane, pictureMatrix, planePictureLimit } from './planePaint';

/**
 * Turns the group around a layer in space. The group keeps its flat transform,
 * which selection and dragging read. Only what it paints, how large it says it
 * is and where it can be clicked follow the plane.
 */

export interface PlaneState {
  pose?: LayerPose;
  /** From the layer's flat place to where it is seen, in the parent's space. */
  plane: Homography;
  /** The viewer sees the back, and it got there over the top. */
  back?: boolean;
  upsideDown?: boolean;
  /** Where the layer's own node was. A drag takes the plane along. */
  from?: { node: Konva.Node; x: number; y: number };
}

/** The plane now, with the layer possibly on its way somewhere else. */
function planeOf({ plane, from }: PlaneState): Homography {
  const dx = from ? from.node.x() - from.x : 0;
  const dy = from ? from.node.y() - from.y : 0;
  if (!dx && !dy) return plane;
  return multiply(
    affine([1, 0, 0, 1, dx, dy]),
    multiply(plane, affine([1, 0, 0, 1, -dx, -dy])),
  );
}

/** The two sides of a card, right inside its group. */
export const CARD_FRONT = 'calqo-card-front';
export const CARD_BACK = 'calqo-card-back';

/** Mirrored, so that it reads the right way once the card is turned. */
export const cardBackAttrs = (w: number, h: number, upsideDown = false) =>
  upsideDown
    ? { x: 0, y: h, scaleX: 1, scaleY: -1 }
    : { x: w, y: 0, scaleX: -1, scaleY: 1 };

/** On a wrapper: the id of the card inside. */
export const CARD_ATTR = 'calqoCard';

/** Show one side of the card in a wrapper. Playback draws its own copy of the
 * card next to the real one, so there can be two. */
function showSide(
  wrapper: Konva.Group,
  { back, upsideDown }: Partial<PlaneState>,
) {
  const id = wrapper.getAttr(CARD_ATTR) as string | undefined;
  if (!id) return;
  const visit = (node: Konva.Node, deep: number) => {
    const inside = (node as Konva.Group).getChildren?.() ?? [];
    for (const side of inside as Konva.Node[]) {
      const card = side.attrs.card as
        | { id: string; w: number; h: number }
        | undefined;
      if (card?.id !== id) {
        if (deep < 4) visit(side, deep + 1);
        continue;
      }
      const isBack = side.name() === CARD_BACK;
      const shown = isBack === !!back;
      if (side.visible() !== shown) side.visible(shown);
      if (!isBack || !shown) continue;
      const attrs = cardBackAttrs(card.w, card.h, upsideDown);
      if (side.scaleX() !== attrs.scaleX) side.setAttrs(attrs);
    }
  };
  visit(wrapper, 0);
}

const states = new WeakMap<Konva.Group, PlaneState>();

type Rect = { x: number; y: number; width: number; height: number };

/** Everything the group paints, in its own coordinates. */
function paintedBox(node: Konva.Group): Rect {
  const own = protoOf(node).getClientRect.call(node, { skipTransform: true });
  const pad = overhang(node) + 2;
  const x = Math.floor(own.x - pad);
  const y = Math.floor(own.y - pad);
  return {
    x,
    y,
    width: Math.ceil(own.x + own.width + pad) - x,
    height: Math.ceil(own.y + own.height + pad) - y,
  };
}

/** Blurs, effects and tall glyphs paint outside the bounds Konva knows. */
function overhang(node: Konva.Node): number {
  let pad = blurPadding(node);
  if (node.getClassName() === 'Text') pad += (node as Konva.Text).fontSize();
  const children = (node as Konva.Group).getChildren?.();
  if (children?.length) pad += Math.max(0, ...children.map(overhang));
  return pad;
}

const protoOf = (node: Konva.Group) =>
  Object.getPrototypeOf(node) as Konva.Group;

/** How much larger than its flat size the plane shows the layer, at most. */
function stretch(m: Homography, box: Rect): number {
  let most = 0;
  const at = (i: number, j: number) =>
    project(m, box.x + (box.width * i) / 2, box.y + (box.height * j) / 2);
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) {
      const here = at(i, j);
      const right = i < 2 ? at(i + 1, j) : null;
      const below = j < 2 ? at(i, j + 1) : null;
      if (here && right)
        most = Math.max(
          most,
          Math.hypot(right.x - here.x, right.y - here.y) / (box.width / 2),
        );
      if (here && below)
        most = Math.max(
          most,
          Math.hypot(below.x - here.x, below.y - here.y) / (box.height / 2),
        );
    }
  return most;
}

/** Up to this many picture pixels for a pixel of the screen. */
const MAX_DETAIL = 3;

function draw(
  node: Konva.Group,
  state: PlaneState,
  canvas: SceneCanvas | HitCanvas,
  top: Konva.Node | undefined,
  hit: boolean,
): void {
  const context = canvas.getContext()._context;
  const plane = planeOf(state);
  if (!canvas.width || !canvas.height) return;
  const box = paintedBox(node);
  if (!(box.width > 4) || !(box.height > 4)) return;
  const parent = node.getParent();
  const own = context.getTransform();
  // Everything around the layer, then the plane instead of its own transform.
  const target = multiply(
    affine([own.a, own.b, own.c, own.d, own.e, own.f]),
    parent && parent !== top
      ? affine(parent.getAbsoluteTransform(top).getMatrix())
      : [1, 0, 0, 0, 1, 0, 0, 0, 1],
  );
  const whole = multiply(target, plane);
  const size = stretch(whole, box);
  if (!(size > 0)) return;

  const cache = hit
    ? null
    : (node._getCanvasCache() as {
        scene: SceneCanvas;
        x: number;
        y: number;
      } | null);
  const limit = planePictureLimit();
  const ratio = cache
    ? cache.scene.getPixelRatio()
    : hit
      ? Math.min(1, limit / box.width, limit / box.height)
      : Math.min(
          size,
          MAX_DETAIL * Math.max(Math.abs(own.a), Math.abs(own.b)),
          limit / box.width,
          limit / box.height,
        );
  const picture =
    cache?.scene ??
    new (hit ? HitCanvas : SceneCanvas)({
      width: box.width,
      height: box.height,
      pixelRatio: ratio,
    });
  if (!cache) {
    const inner = picture.getContext();
    inner.save();
    inner.translate(-box.x, -box.y);
    // As `cache()` does: what is above the group counts once, when the picture
    // is put on the canvas.
    const under = node._isUnderCache;
    node._isUnderCache = true;
    node._clearSelfAndDescendantCache('absoluteOpacity');
    try {
      protoOf(node)[hit ? 'drawHit' : 'drawScene'].call(
        node,
        picture as never,
        node as never,
      );
    } finally {
      node._isUnderCache = under;
      node._clearSelfAndDescendantCache('absoluteOpacity');
      inner.restore();
    }
  }
  const m = pictureMatrix(
    { x: cache?.x ?? box.x, y: cache?.y ?? box.y, ratio },
    plane,
    target,
  );
  context.save();
  if (!hit) {
    // A blend mode sits on the layer itself, and has to see the board.
    const blend = node.getChildren()[0]?.globalCompositeOperation();
    if (blend && blend !== 'source-over')
      context.globalCompositeOperation = blend as GlobalCompositeOperation;
    context.globalAlpha *= node.getAbsoluteOpacity();
  }
  const source = {
    canvas: picture._canvas,
    width: picture._canvas.width,
    height: picture._canvas.height,
  };
  const surface = state.pose?.surface;
  if (!hit && !surface && isAffine(m)) {
    const k = m[8];
    context.setTransform(m[0] / k, m[3] / k, m[1] / k, m[4] / k, m[2] / k, m[5] / k);
    context.imageSmoothingQuality = 'high';
    context.drawImage(source.canvas, 0, 0);
  } else paintPlane(context, source, m, hit, surface);
  context.restore();
  if (!cache) Util.releaseCanvas(source.canvas);
}

/** Put the group in space, or back on the board with `null`. */
export function setPlane(node: Konva.Group, state: PlaneState | null): void {
  if (!state) {
    if (!states.delete(node)) return;
    showSide(node, {});
    const own = node as Partial<Konva.Group>;
    delete own.drawScene;
    delete own.drawHit;
    delete own.getClientRect;
    node._requestDraw();
    return;
  }
  showSide(node, state);
  const known = states.has(node);
  states.set(node, state);
  node._requestDraw();
  if (known) return;
  const proto = protoOf(node);
  node.drawScene = function (can, top) {
    const canvas = can ?? node.getLayer()?.getCanvas();
    if (!canvas || top === node)
      return proto.drawScene.call(node, can, top) as Konva.Group;
    if (top ? node._isVisible(top) : node.isVisible())
      draw(node, states.get(node)!, canvas, top, false);
    return node;
  } as Konva.Group['drawScene'];
  node.drawHit = function (can, top) {
    const canvas = can ?? node.getLayer()?.hitCanvas;
    if (!canvas || top === node)
      return proto.drawHit.call(node, can, top) as Konva.Group;
    if (node.shouldDrawHit(top)) draw(node, states.get(node)!, canvas, top, true);
    return node;
  } as Konva.Group['drawHit'];
  node.getClientRect = function (config = {}) {
    if (config.skipTransform)
      return proto.getClientRect.call(node, config) as Rect;
    const box = proto.getClientRect.call(node, { skipTransform: true }) as Rect;
    const parent = node.getParent();
    const plane = planeOf(states.get(node)!);
    const m =
      parent && parent !== config.relativeTo
        ? multiply(
            affine(
              parent.getAbsoluteTransform(config.relativeTo).getMatrix(),
            ),
            plane,
          )
        : plane;
    const points = [0, 1, 2, 3].flatMap(
      (i) =>
        project(
          m,
          box.x + (i & 1 ? box.width : 0),
          box.y + (i & 2 ? box.height : 0),
        ) ?? [],
    );
    if (points.length < 4) return box;
    const xs = points.map((point) => point.x);
    const ys = points.map((point) => point.y);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
  } as Konva.Group['getClientRect'];
}
