import type { ComputeJobRegistry } from '@/lib/adapters/compute/jobProtocol';
import { assertRasterBudget } from '@/lib/schema/budgets';
import { applyRasterEdits, type RasterEditOp } from '@/editor/images/raster';

/** Compute jobs available to the worker and to the inline fallback host
 * (roadmap-1.0 §4.2). Inference jobs for model packs register here once a
 * runtime is chosen by the B0 spikes. */

const RASTER_APPLY_EDITS_JOB = 'raster.applyEdits';

export interface RasterApplyEditsInput {
  imageData: ImageData;
  ops: RasterEditOp[];
}

export const computeJobs: ComputeJobRegistry = {
  'inpaint.migan': async (input, context) => {
    const { infer } = await import('./migan');
    return infer(input as import('./migan').InferenceInput, context);
  },
  'cutout.u2netp': async (input, context) => {
    const { infer } = await import('./u2netp');
    return infer(input as import('./u2netp').InferenceInput, context);
  },
  'raster.bake': async (input) => {
    const { source, ops } = input as { source: Blob; ops: RasterEditOp[] };
    const bitmap = await createImageBitmap(source);
    const { width, height } = bitmap;
    assertRasterBudget(width, height, 1);
    const context = new OffscreenCanvas(width, height).getContext('2d', {
      willReadFrequently: true,
    })!;
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    const result = await applyRasterEdits(
      context.getImageData(0, 0, width, height),
      ops,
    );
    const canvas = new OffscreenCanvas(result.width, result.height);
    canvas.getContext('2d')!.putImageData(result, 0, 0);
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    return { blob, width: result.width, height: result.height };
  },
  'image.preview': async (input, { signal }) => {
    const { decodePreview } = await import('./imagePreview');
    return decodePreview(input as { blob: Blob; scale: number }, signal);
  },
  'paths.combine': async (input) => {
    const { combinePaths } = await import('@/editor/paths/combine');
    return combinePaths(input as import('@/editor/paths/combine').CombineInput);
  },
  'zip.checksum': async (input) => {
    const { crc32 } = await import('@/editor/export/zip');
    return crc32(new Uint8Array(await (input as Blob).arrayBuffer()));
  },
  [RASTER_APPLY_EDITS_JOB]: async (input, { signal }) => {
    const { imageData, ops } = input as RasterApplyEditsInput;
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    return applyRasterEdits(imageData, ops);
  },
};

/** Transfer pixels back instead of copying them. */
export function transferablesOf(output: unknown): Transferable[] {
  if (typeof ImageData !== 'undefined' && output instanceof ImageData) {
    return [output.data.buffer];
  }
  if (typeof ImageBitmap !== 'undefined') {
    const { image } = (output ?? {}) as { image?: unknown };
    if (image instanceof ImageBitmap) return [image];
  }
  return [];
}
