import type { CalqoArtboard, CalqoLayer } from '@/lib/schema';
import { assertRasterBudget } from '@/lib/schema/budgets';
import { buildNode, cacheFilteredNodes, loadImages } from './rasterExport';
import { descendantPadding, effectPadding,layerStack } from '@/editor/canvas/layerEffects';
import { blurCachePadding } from '@/editor/canvas/layerBlur';

export interface EffectRaster {
  dataUrl: string;
  x: number;
  y: number;
  width: number;
  height: number;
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
  const { images, revoke } = await loadImages({
    ...artboard,
    layers: [layer],
    background: { type: 'solid', color: '#ffffff' },
  });
  try {
    const node = buildNode(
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
