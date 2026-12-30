/// <reference lib="webworker" />
import { encodeFrame } from './encode';
import type { FrameInput, FrameOptions } from './frame';

/** Turns the pixels of one frame into its part of an animated image. The client
 * runs several and joins the parts. */

export interface FrameRequest extends FrameInput {
  options: FrameOptions;
}

export type FrameResponse =
  { index: number; bytes: ArrayBuffer } | { error: string };

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = async ({ data }: MessageEvent<FrameRequest>) => {
  let response: FrameResponse;
  try {
    const { options, ...input } = data;
    const bytes = (await encodeFrame(input, options)).slice().buffer;
    response = { index: input.index, bytes: bytes as ArrayBuffer };
    ctx.postMessage(response, [response.bytes]);
  } catch (error) {
    response = {
      error: error instanceof Error ? error.message : String(error),
    };
    ctx.postMessage(response);
  }
};
