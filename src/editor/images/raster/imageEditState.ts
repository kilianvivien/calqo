import type { ImageLayer } from '@/lib/schema';
import type { RasterEditOp } from './rasterPipeline';
import {
  COLOR_KEY_OP,
  colorKeyOpsFromPasses,
  passesFromColorKeyOps,
} from './ops/colorKey';

/** Maps an image layer's stored edit data to the generic pipeline shape and
 * back (roadmap-1.0 §4.1). Commands go through this instead of reading
 * `backgroundRemoval` directly, so later batches can add op kinds and their
 * storage here without touching callers.
 *
 * Storage today: colour-key passes stay in `backgroundRemoval` exactly as in
 * schema v2, so v2 documents round-trip unchanged. */

export interface ImageEditState {
  /** Original raster, never modified. */
  sourceAssetId: string;
  /** Baked derivative currently displayed, if any edits are applied. */
  resultAssetId?: string;
  ops: RasterEditOp[];
}

/** Op kinds this build can persist on an image layer. */
export const STORABLE_IMAGE_OP_KINDS: readonly string[] = [COLOR_KEY_OP];

export function readImageEditState(layer: ImageLayer): ImageEditState {
  const removal = layer.backgroundRemoval;
  if (!removal) return { sourceAssetId: layer.assetId, ops: [] };
  return {
    sourceAssetId: removal.source.assetId,
    resultAssetId: removal.result?.assetId,
    ops: colorKeyOpsFromPasses(removal.passes),
  };
}

export function hasImageEdits(layer: ImageLayer): boolean {
  return Boolean(layer.backgroundRemoval);
}

/** Write a baked state onto a (draft) image layer. The layer displays the
 * result asset; the source stays referenced so it can always be restored. */
export function writeImageEditState(
  layer: ImageLayer,
  state: Required<Pick<ImageEditState, 'resultAssetId'>> & ImageEditState,
): void {
  const unsupported = state.ops.find(
    (op) => !STORABLE_IMAGE_OP_KINDS.includes(op.kind),
  );
  if (unsupported) {
    throw new Error(`Image edit "${unsupported.kind}" cannot be stored yet.`);
  }
  layer.assetId = state.resultAssetId;
  layer.backgroundRemoval = {
    source: { assetId: state.sourceAssetId },
    result: { assetId: state.resultAssetId },
    passes: passesFromColorKeyOps(state.ops),
  };
}

/** Restore the original raster and drop every recorded edit. */
export function resetImageEditState(layer: ImageLayer): void {
  if (!layer.backgroundRemoval) return;
  layer.assetId = layer.backgroundRemoval.source.assetId;
  delete layer.backgroundRemoval;
}

/** Drop recorded edits without restoring the source (the layer's raster was
 * replaced, so the old edits no longer apply to it). */
export function clearImageEditState(layer: ImageLayer): void {
  delete layer.backgroundRemoval;
}
