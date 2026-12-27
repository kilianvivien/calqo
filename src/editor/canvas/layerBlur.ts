import { Blur } from 'konva/lib/filters/Blur';
import { rasterBudgetError } from '@/lib/schema/budgets';
import {
  descendantPadding,
  effectPadding,
  isolatedGroup,
  layerStack,
  renderEffectStack,
} from './layerEffects';
import type { Filter, Node } from 'konva/lib/Node';
import type { CalqoLayer } from '@/lib/schema';

/** Side-channel attribute carrying the cache padding a blurred node needs.
 * Konva has no slot for it, and it also marks *which* filtered nodes came from
 * layer blur — image adjustment filters cache unpadded, inside their frame. */
const BLUR_PAD_ATTR = 'calqoBlurPad';

/** How far a blurred or decorated node paints outside its own bounds. */
export function blurPadding(node: Node): number {
  return (node.getAttr(BLUR_PAD_ATTR) as number | undefined) ?? 0;
}

/**
 * Padding (px) added around a blurred node's cache.
 *
 * A Konva filter runs over the node's cache canvas, which by default is sized to
 * the node itself. A shape whose fill covers its whole box therefore blurs to
 * the same solid box — the blur has nowhere to fall off, so the effect vanishes.
 * Padding gives it room on every side. Twice the radius covers the visible
 * extent of Konva's stack blur.
 */
export function blurCachePadding(blur: number): number {
  return Math.ceil(blur * 2);
}

/** Give a node room to blur into. */
export function setBlurPadding(node: Node, blur: number): void {
  node.setAttr(BLUR_PAD_ATTR, blur > 0 ? blurCachePadding(blur) : undefined);
}

/** Stage effects on the outer node. Image adjustments remain on the inner
 * bitmap, so a masked/framed photo casts a shadow of its final silhouette. */
export function applyLayerBlurAttrs(
  node: Node,
  layer: CalqoLayer,
  mask?: HTMLCanvasElement,
): boolean {
  const blur = layer.type === 'image' ? 0 : (layer.effects?.blur ?? 0);
  const stack = layerStack(layer);
  const pad =
    blurCachePadding(blur) +
    effectPadding(stack) +
    (isolatedGroup(layer) ? descendantPadding(layer) : 0);
  const filters: Filter[] = [];
  if (mask) {
    filters.push((pixels: ImageData) => {
      const rect = node.getClientRect({ skipTransform: true });
      const centered = node.getClassName() === 'Ellipse';
      const x = Math.floor(rect.x) - pad + (centered ? layer.w / 2 : 0);
      const y = Math.floor(rect.y) - pad + (centered ? layer.h / 2 : 0);
      const alpha = mask
        .getContext('2d')!
        .getImageData(x, y, pixels.width, pixels.height).data;
      for (let i = 3; i < alpha.length; i += 4)
        pixels.data[i] *= alpha[i] / 255;
    });
  }
  if (blur > 0) {
    node.setAttr('blurRadius', blur);
    filters.push(Blur);
  }
  if (stack.length)
    filters.push((pixels: ImageData) => renderEffectStack(pixels, stack, pad));
  const isolate = isolatedGroup(layer);
  node.setAttr('calqoIsolated', isolate);
  node.setAttr('calqoStack', !!mask || stack.length > 0);
  node.setAttr(BLUR_PAD_ATTR, pad || undefined);
  if (!filters.length && !isolate) return false;
  node.filters(filters);
  return true;
}

/** A child asset can finish loading after the parent cached its placeholder. */
export function refreshEffectAncestors(node: Node) {
  let parent = node.getParent();
  while (parent) {
    if (parent.isCached()) cacheBlurredNode(parent);
    parent = parent.getParent();
  }
}

/** Cache a node so its filters actually render, padding the cache when the node
 * carries a layer blur. Returns false when no canvas is available (jsdom). */
export function cacheBlurredNode(node: Node): boolean {
  const pad = node.getAttr(BLUR_PAD_ATTR) as number | undefined;
  try {
    const stack = node.getAttr('calqoIsolated') || node.getAttr('calqoStack');
    if (stack) {
      const bounds = node.getClientRect({ skipTransform: true });
      if (!bounds.width || !bounds.height) {
        node.clearCache();
        return true;
      }
      const extra = 2 * (pad ?? 0);
      if (
        rasterBudgetError(
          Math.ceil(bounds.width) + extra,
          Math.ceil(bounds.height) + extra,
          1,
        )
      ) {
        node.clearCache();
        return false;
      }
    }
    node.cache(
      pad || stack
        ? { offset: pad ?? 0, ...(stack ? { pixelRatio: 1 } : {}) }
        : undefined,
    );
    return true;
  } catch {
    return false;
  }
}
