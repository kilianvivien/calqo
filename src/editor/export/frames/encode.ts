import { encodeApngFrame, joinApng } from './apngFrame';
import type { FrameInput, FrameOptions } from './frame';
import { encodeGifFrame, joinGif } from './gifFrame';
import { encodeWebpFrame, joinWebp } from './webpFrame';

/** Encode one frame. It needs only the pixels of the one before, so frames can
 * be encoded at the same time and joined in order. */
export async function encodeFrame(
  input: FrameInput,
  options: FrameOptions,
): Promise<Uint8Array> {
  if (options.format === 'gif') return encodeGifFrame(input, options);
  return options.format === 'apng'
    ? encodeApngFrame(input, options)
    : encodeWebpFrame(input, options);
}

export function joinFrames(
  frames: Uint8Array[],
  options: FrameOptions,
): Uint8Array<ArrayBuffer> {
  if (options.format === 'gif') return joinGif(frames);
  return options.format === 'apng'
    ? joinApng(frames, options)
    : joinWebp(frames, options);
}
