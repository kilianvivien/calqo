import { assetStorage } from '@/lib/adapters';
import type { CalqoProject } from '@/lib/schema';
import { DOCUMENT_LIMITS } from '@/lib/schema/budgets';
import { flattenLayers } from '@/editor/utils/layers';
import {
  bakeRasterEdits,
  readImageEditState,
  type RasterEditOp,
} from './index';

interface Recipe {
  source: string;
  ops: RasterEditOp[];
}

/** Consecutive retouches share a source. Each cutout and colour removal
 * retains its own result, which may feed a later edit or be needed on reset. */
export function derivativeRecipes(project: CalqoProject) {
  const recipes = new Map<string, Recipe>();
  for (const board of project.artboards) {
    for (const layer of flattenLayers(board.layers)) {
      if (layer.type !== 'image') continue;
      const { sourceAssetId, ops } = readImageEditState(layer);
      const edits = layer.rasterEdits ?? [];
      let source = sourceAssetId;
      let start = 0;
      const checkpoint = (id: string, end: number) => {
        if (end > start && source !== id && !recipes.has(id))
          recipes.set(id, { source, ops: ops.slice(start, end) });
        start = end;
        source = id;
      };
      for (const [index, edit] of edits.entries()) {
        const offset = ops.length - edits.length + index;
        if (edit.kind === 'cutout') {
          checkpoint(edit.source.assetId, offset);
          checkpoint(edit.result.assetId, offset + 1);
        } else if (index === 0) checkpoint(edit.source.assetId, offset);
      }
      checkpoint(layer.assetId, ops.length);
    }
  }
  return recipes;
}

/** Only read freshly restored assets. An untrusted document must never
 * resolve missing source IDs against another project's storage. */
export async function recoverDerivatives(
  project: CalqoProject,
  restored: string[],
  bytes: number,
) {
  const available = new Set(restored);
  for (const [id, { source, ops }] of derivativeRecipes(project)) {
    const ref = project.assets.find((asset) => asset.id === id);
    if (
      !ref ||
      ref.kind !== 'raster' ||
      ref.role ||
      ref.mimeType !== 'image/png'
    )
      continue;
    if (available.has(id) || !available.has(source)) continue;
    const original = await assetStorage.getAssetBlob(source);
    if (!original) continue;
    // Keep unrecoverable files openable for manual relinking.
    const baked = await bakeRasterEdits(original, ops).catch(() => null);
    if (!baked) continue;
    bytes += baked.blob.size;
    if (bytes > DOCUMENT_LIMITS.fileBytes)
      throw Error('Project assets exceed the import budget.');
    ref.width = baked.width;
    ref.height = baked.height;
    await assetStorage.restoreAsset(project.id, ref, baked.blob);
    restored.push(id);
    available.add(id);
  }
}
