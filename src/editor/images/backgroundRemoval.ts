import type { ImageBackgroundRemovalPass } from '@/lib/schema';
import {
  bakeRasterEdits,
  colorKeyOpsFromPasses,
  type BakedRaster,
} from './raster';

/** Colour-key background removal, now running on the non-destructive raster
 * pipeline (roadmap-1.0 §4.1). Kept as the public entry so callers and stored
 * documents are unchanged. */

export { removeBackgroundFromImageData } from './raster/ops/colorKey';

export type ProcessedBackgroundRemoval = BakedRaster;

export function removeBackgroundFromBlob(
  blob: Blob,
  passes: ImageBackgroundRemovalPass[],
): Promise<ProcessedBackgroundRemoval> {
  return bakeRasterEdits(blob, colorKeyOpsFromPasses(passes));
}
