import { blobToImageData, imageDataToPngBlob } from './rasterCodec';

/** Non-destructive raster pipeline (roadmap-1.0 §4.1).
 *
 *   source  { assetId }   original, never modified
 *   edits   [op, op, …]   recorded, replayable, undoable
 *   result  { assetId }   baked derivative (a cache that can be re-created)
 *
 * Pixel operations (colour key today; cutout, heal, clone, erase, generative
 * fill in later batches) register a handler here. Replaying the same ops on
 * the same source always produces the same derivative, so a missing result
 * asset can be re-baked and "reset to original" is always possible. */

export interface RasterEditOp<P = unknown> {
  id: string;
  kind: string;
  params: P;
}

export interface RasterOpHandler<P = unknown> {
  kind: string;
  /** Return new pixels; never mutate the input. */
  apply: (imageData: ImageData, params: P) => ImageData | Promise<ImageData>;
}

export interface BakedRaster {
  blob: Blob;
  width: number;
  height: number;
}

export class UnknownRasterOpError extends Error {
  constructor(readonly kind: string) {
    super(
      `This image uses an edit ("${kind}") that this version of Calqo cannot replay.`,
    );
    this.name = 'UnknownRasterOpError';
  }
}

const registry = new Map<string, RasterOpHandler>();

export function registerRasterOp<P>(handler: RasterOpHandler<P>): void {
  registry.set(handler.kind, handler as RasterOpHandler);
}

export function hasRasterOp(kind: string): boolean {
  return registry.has(kind);
}

/** Replay ops in order on pixels. Pure: the input is never mutated. Throws
 * {@link UnknownRasterOpError} rather than silently skipping an op, so a
 * derivative is never baked from a partial edit list. */
export async function applyRasterEdits(
  imageData: ImageData,
  ops: readonly RasterEditOp[],
): Promise<ImageData> {
  let current = imageData;
  for (const op of ops) {
    const handler = registry.get(op.kind);
    if (!handler) throw new UnknownRasterOpError(op.kind);
    current = await handler.apply(current, op.params);
  }
  return current;
}

/** Ops that need nothing but the pixels, so the whole bake can leave the main
 * thread. The others read stored patches or paint with a DOM canvas. */
const WORKER_OPS = new Set(['colorKey']);

/** Decode a source blob, replay ops, and encode a PNG derivative. */
export async function bakeRasterEdits(
  source: Blob,
  ops: readonly RasterEditOp[],
): Promise<BakedRaster> {
  if (
    typeof Worker !== 'undefined' &&
    typeof OffscreenCanvas !== 'undefined' &&
    ops.every((op) => WORKER_OPS.has(op.kind))
  )
    try {
      const { compute } = await import('@/lib/adapters');
      return await compute.run<unknown, BakedRaster>('raster.bake', {
        source,
        ops,
      });
    } catch (error) {
      console.warn('[Calqo] background bake failed, retrying here', error);
    }
  const pixels = await blobToImageData(source);
  const result = await applyRasterEdits(pixels, ops);
  return {
    blob: await imageDataToPngBlob(result),
    width: result.width,
    height: result.height,
  };
}
