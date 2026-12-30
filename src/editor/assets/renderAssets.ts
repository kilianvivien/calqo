import { maskBinding } from '@/editor/canvas/layerMask';
import { assetStorage } from '@/lib/adapters';
import type { CalqoArtboard, CalqoLayer } from '@/lib/schema';
import { recolorSvg, SVG_MIME } from '@/lib/utils/svg';
import { isGroupLayer } from '@/editor/utils/layers';

/** Match the live renderer's treatment of a tinted SVG, including list markers. */
export async function withSvgTint(blob: Blob, tint?: string): Promise<Blob> {
  if (!tint || blob.type !== SVG_MIME) return blob;
  return new Blob([recolorSvg(await blob.text(), tint)], { type: SVG_MIME });
}

export interface RenderAssets<T> {
  get(assetId: string, tint?: string): T | undefined;
}

function collectLayerAssets(layers: CalqoLayer[], includeImageFills: boolean) {
  const refs = new Map<string, Set<string | undefined>>();
  const add = (id: string, tint?: string) => {
    const variants = refs.get(id) ?? new Set();
    variants.add(tint || undefined);
    refs.set(id, variants);
  };
  const visit = (layers: CalqoLayer[]) => {
    for (const layer of layers) {
      const binding = maskBinding(layer);
      if (binding) visit([binding.source]);
      if (layer.layerMask?.kind === 'brush' && layer.layerMask.subject)
        add(layer.layerMask.subject.assetId);
      if (layer.type === 'svg') add(layer.assetId, layer.color);
      if (layer.type === 'image') {
        add(layer.assetId);
        if (layer.filters?.lut) add(layer.filters.lut.assetId);
      }
      if (
        includeImageFills &&
        layer.type === 'shape' &&
        layer.fill.type === 'image'
      ) {
        add(layer.fill.assetId);
      }
      if (
        includeImageFills &&
        layer.type === 'text' &&
        layer.textEffects?.fill?.type === 'image'
      ) {
        add(layer.textEffects.fill.assetId);
      }
      if (
        layer.type === 'list' &&
        layer.marker.kind === 'asset' &&
        layer.marker.assetId
      ) {
        add(layer.marker.assetId, layer.marker.color);
      }
      if (isGroupLayer(layer)) visit(layer.children);
    }
  };
  visit(layers);
  return refs;
}

/** Asset ids referenced by image and SVG layers, image fills and list markers. */
export function collectAssetIds(
  layers: CalqoLayer[],
  into = new Set<string>(),
): Set<string> {
  for (const id of collectLayerAssets(layers, true).keys()) into.add(id);
  return into;
}

/** Changes when these layers need other pictures, or none when it is empty. */
export function renderAssetKey(layers: CalqoLayer[]): string {
  return [...collectLayerAssets(layers, true)]
    .flatMap(([id, tints]) => [...tints].map((tint) => `${id} ${tint ?? ''}`))
    .sort()
    .join('\n');
}

/** Read each original asset once and render each distinct tint independently. */
export async function loadRenderAssets<T>(
  artboard: Pick<CalqoArtboard, 'layers' | 'background'>,
  convert: (blob: Blob) => Promise<T | undefined>,
  { includeImageFills = false, includeBackground = false } = {},
): Promise<RenderAssets<T>> {
  const refs = collectLayerAssets(artboard.layers, includeImageFills);
  if (includeBackground && artboard.background.type === 'image') {
    const { assetId } = artboard.background;
    const variants = refs.get(assetId) ?? new Set();
    variants.add(undefined);
    refs.set(assetId, variants);
  }
  const rendered = new Map<string, Map<string | undefined, T>>();
  await Promise.all(
    [...refs].map(async ([id, tints]) => {
      const blob = await assetStorage.getAssetBlob(id);
      if (!blob) return;
      const variants = new Map<string | undefined, T>();
      for (const tint of blob.type === SVG_MIME ? tints : [undefined]) {
        const result = await convert(await withSvgTint(blob, tint));
        if (result !== undefined) variants.set(tint, result);
      }
      rendered.set(id, variants);
    }),
  );
  return {
    get(id, tint) {
      const variants = rendered.get(id);
      return variants?.get(tint || undefined) ?? variants?.get(undefined);
    },
  };
}
