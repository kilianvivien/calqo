/// <reference lib="webworker" />
import { encodeGifFrame } from './gifEncode';
import type { GifWorkerRequest, GifWorkerResponse } from './gifWorkerProtocol';

/** GIF worker (plan §6.3 / AN-2.4): turns the pixels of one frame into its part
 * of the file. The client runs several and joins the parts. */

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = ({ data }: MessageEvent<GifWorkerRequest>) => {
  let response: GifWorkerResponse;
  try {
    const { index, options } = data;
    const bytes = encodeGifFrame(
      new Uint8ClampedArray(data.data),
      options,
      index === 0,
    ).slice().buffer as ArrayBuffer;
    response = { index, bytes };
    ctx.postMessage(response, [bytes]);
  } catch (error) {
    response = {
      error: error instanceof Error ? error.message : String(error),
    };
    ctx.postMessage(response);
  }
};
