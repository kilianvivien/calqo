import { Group } from 'konva/lib/Group';
import type { CalqoArtboard, CalqoLayer } from '@/lib/schema';
import { assertRasterBudget } from '@/lib/schema/budgets';
import { buildFragmentContainer } from '@/editor/animation/fragmentNodes';
import type { CompiledFragmentAnimation } from '@/editor/animation/types';
import { buildFlatNode, buildNode, cacheFilteredNodes, loadImages } from './rasterExport';
import { descendantPadding, effectPadding,layerStack } from '@/editor/canvas/layerEffects';
import { blurCachePadding } from '@/editor/canvas/layerBlur';

export interface EffectRaster {
  dataUrl: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** The picture lies in the space around the layer, with its opacity in it. */
  placed?: true;
}

function padding(layer: CalqoLayer): number {
  const own =
    effectPadding(layerStack(layer)) +
    blurCachePadding(layer.effects?.blur ?? 0);
  return own + descendantPadding(layer);
}

/** Rasterize in local coordinates so the caller can keep blending, opacity,
 * rotation and group placement. Include pixels outside the nominal box. */
export async function rasterizeEffects(
  layer: CalqoLayer,
  artboard: CalqoArtboard,
  locale: string,
  pixelRatio = 1,
): Promise<EffectRaster | null> {
  // Bake just the surface at rest. The HTML wrapper supplies the tilt and
  // animation, so applying them to these pixels would turn the layer twice.
  if (layer.space?.surface) {
    const { surface, strength } = layer.space;
    const picture = await rasterizeTilted({
      ...layer, x: 0, y: 0, rotation: 0, opacity: 1, space: { surface, strength },
    }, locale, pixelRatio);
    return picture && { ...picture, placed: undefined };
  }
  const { images, revoke } = await loadImages({
    ...artboard,
    layers: [layer],
    background: { type: 'solid', color: '#ffffff' },
  });
  try {
    const node = buildFlatNode(
      { ...layer, x: 0, y: 0, rotation: 0, opacity: 1, blendMode: 'normal' },
      images,
      locale,
    );
    if (!node) return null;
    try {
      const rect = node.getClientRect();
      const pad = padding(layer);
      const x = Math.floor(rect.x) - pad,
        y = Math.floor(rect.y) - pad;
      const width = Math.max(1, Math.ceil(rect.x + rect.width) - x + pad);
      const height = Math.max(1, Math.ceil(rect.y + rect.height) - y + pad);
      assertRasterBudget(width, height, pixelRatio);
      cacheFilteredNodes(node);
      const dataUrl = node.toDataURL({ x, y, width, height, pixelRatio });
      if (!dataUrl.startsWith('data:image/png'))
        throw Error('Effect raster failed');
      return { dataUrl, x, y, width, height };
    } finally {
      node.destroy();
    }
  } finally {
    revoke();
  }
}

/** A tilted layer as it is seen, in the space around it. Its opacity is in the
 * picture, its blend mode is not. */
export async function rasterizeTilted(
  layer: CalqoLayer,
  locale: string,
  pixelRatio = 1,
): Promise<EffectRaster | null> {
  const { images, revoke } = await loadImages({
    layers: [layer],
    background: { type: 'solid', color: '#ffffff' },
  });
  const holder = new Group();
  try {
    const node = buildNode({ ...layer, blendMode: 'normal' }, images, locale);
    if (!node) return null;
    holder.add(node);
    cacheFilteredNodes(node);
    const rect = node.getClientRect({ relativeTo: holder });
    if (!(rect.width > 0) || !(rect.height > 0)) return null;
    const pad = padding(layer) + 2;
    const x = Math.floor(rect.x) - pad;
    const y = Math.floor(rect.y) - pad;
    const width = Math.ceil(rect.x + rect.width) - x + pad;
    const height = Math.ceil(rect.y + rect.height) - y + pad;
    assertRasterBudget(width, height, pixelRatio);
    const dataUrl = holder.toDataURL({ x, y, width, height, pixelRatio });
    return dataUrl.startsWith('data:image/png')
      ? { dataUrl, x, y, width, height, placed: true }
      : null;
  } finally {
    holder.destroy();
    revoke();
  }
}

/** The pictures of a text reveal, one per piece, in the layer's own space. A
 * piece that paints nothing is null. */
export async function rasterizePieces(
  layer: CalqoLayer,
  reveal: CompiledFragmentAnimation,
  locale: string,
  pixelRatio = 2,
): Promise<(EffectRaster | null)[] | null> {
  const { images, revoke } = await loadImages({
    layers: [layer],
    background: { type: 'solid', color: '#ffffff' },
  });
  try {
    const handles = buildFragmentContainer(
      { ...layer, x: 0, y: 0, rotation: 0, opacity: 1, blendMode: 'normal' },
      reveal,
      images,
      locale,
    );
    if (!handles) return null;
    const { container, wrappers } = handles;
    const pad = padding(layer);
    try {
      return wrappers.map((own) => {
        for (const wrapper of wrappers.flat()) wrapper.visible(own.includes(wrapper));
        const rect = container.getClientRect({ skipTransform: true });
        if (!(rect.width > 0) || !(rect.height > 0)) return null;
        const x = Math.floor(rect.x) - pad;
        const y = Math.floor(rect.y) - pad;
        const width = Math.ceil(rect.x + rect.width) - x + pad;
        const height = Math.ceil(rect.y + rect.height) - y + pad;
        assertRasterBudget(width, height, pixelRatio);
        cacheFilteredNodes(container);
        const dataUrl = container.toDataURL({ x, y, width, height, pixelRatio });
        if (!dataUrl.startsWith('data:image/png'))
          throw Error('Text raster failed');
        return { dataUrl, x, y, width, height };
      });
    } finally {
      container.destroy();
    }
  } finally {
    revoke();
  }
}
