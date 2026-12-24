import type { GifStreamOptions } from './gifEncode';

/** Messages between the GIF workers and their client. Buffers are transferred,
 * not copied. */

export interface GifWorkerRequest {
  index: number;
  options: GifStreamOptions;
  /** RGBA pixels of the frame. */
  data: ArrayBuffer;
}

export type GifWorkerResponse =
  { index: number; bytes: ArrayBuffer } | { error: string };
