import type { ComputeJobRegistry } from '@/lib/adapters/compute/jobProtocol';
import { applyRasterEdits, type RasterEditOp } from '@/editor/images/raster';

/** Compute jobs available to the worker and to the inline fallback host
 * (roadmap-1.0 §4.2). Inference jobs for model packs register here once a
 * runtime is chosen by the B0 spikes. */

export const RASTER_APPLY_EDITS_JOB = 'raster.applyEdits';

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
  [RASTER_APPLY_EDITS_JOB]: async (input, { signal }) => {
    const { imageData, ops } = input as RasterApplyEditsInput;
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    return applyRasterEdits(imageData, ops);
  },
};

/** Transfer ImageData buffers back instead of copying them. */
export function transferablesOf(output: unknown): Transferable[] {
  if (typeof ImageData !== 'undefined' && output instanceof ImageData) {
    return [output.data.buffer];
  }
  return [];
}
