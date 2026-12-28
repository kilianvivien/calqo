import type Konva from 'konva';
import { create } from 'zustand';
import type { CalqoLayer } from '@/lib/schema';
import type { LayerPatch } from '@/editor/utils/layers';

/** The box of a text while a handle is held. It only affects what the canvas
 * draws: the project changes once, when the handle is released. */
const useLiveTextBoxes = create<Record<string, { w: number; h: number }>>(
  () => ({}),
);

const holdsText = (layer: CalqoLayer) =>
  layer.type === 'text' || layer.type === 'list' || layer.type === 'chart';

/** Corner handles keep the proportions, so they scale the text itself. */
const isProportional = (node: Konva.Node) =>
  Math.abs(node.scaleX() / node.scaleY() - 1) < 1e-4;

/** The layer as the canvas should draw it now. */
export function useLiveTextLayer(layer: CalqoLayer): CalqoLayer {
  const box = useLiveTextBoxes((boxes) => boxes[layer.id]);
  return box && holdsText(layer) ? { ...layer, ...box } : layer;
}

/** The handles measure what a node draws, which for a list or a styled text is
 * not its box. Give them the box, except around curved text. */
export function measureTextAsBox(layer: CalqoLayer, node: Konva.Node): void {
  const drawn = Object.getPrototypeOf(node)
    .getClientRect as Konva.Node['getClientRect'];
  const boxed =
    layer.type === 'list' ||
    layer.type === 'chart' ||
    (layer.type === 'text' && !layer.textEffects?.shape);
  node.getClientRect = (config) =>
    boxed && config?.skipTransform && config.skipShadow && config.skipStroke
      ? { x: 0, y: 0, width: node.width(), height: node.height() }
      : drawn.call(node, config);
}

/** Turn the stretch of a side handle into a new box, so that the lines wrap
 * again at their real size instead of being squeezed. */
export function reflowTextBox(layer: CalqoLayer, node: Konva.Node): void {
  if (!holdsText(layer) || isProportional(node)) return;
  const box = useLiveTextBoxes.getState()[layer.id] ?? layer;
  // Glyphs that stick out of the box (curved text) make Konva measure more than
  // the box, and each step would then add to the last. Those keep stretching.
  const drawn = node.getClientRect({
    skipTransform: true,
    skipShadow: true,
    skipStroke: true,
  });
  if (Math.abs(drawn.width - box.w) > 1 || Math.abs(drawn.height - box.h) > 1)
    return;
  const w = Math.max(1, box.w * node.scaleX());
  const h = Math.max(1, box.h * node.scaleY());
  node.setAttrs({ width: w, height: h, scaleX: 1, scaleY: 1 });
  useLiveTextBoxes.setState({ [layer.id]: { w, h } });
}

/** What to save when the handle is released. Read it before resetting the
 * node's scale, and call `endTextResize` once it is saved. */
export function textResizePatch(
  layer: CalqoLayer,
  node: Konva.Node,
): LayerPatch | null {
  if (!holdsText(layer)) return null;
  const box = useLiveTextBoxes.getState()[layer.id] ?? layer;
  return {
    x: node.x(),
    y: node.y(),
    w: Math.max(1, box.w * node.scaleX()),
    h: Math.max(1, box.h * node.scaleY()),
    rotation: node.rotation(),
    ...(isProportional(node) && Math.abs(node.scaleX() - 1) > 1e-4
      ? { textScale: node.scaleX() }
      : {}),
  };
}

export function endTextResize(layerId: string): void {
  if (layerId in useLiveTextBoxes.getState())
    useLiveTextBoxes.setState(
      ({ [layerId]: _done, ...others }) => others,
      true,
    );
}
