import { encodeFrame, joinFrames } from './encode';
import type { FrameOptions } from './frame';
import type { FrameRequest, FrameResponse } from './frameWorker';

/** Encodes the frames of an animated image. Tests replace it. */
export interface FrameEncoder {
  init(options: FrameOptions): void;
  /** Resolves once the encoder is ready for more. */
  addFrame(rgba: Uint8ClampedArray): Promise<void>;
  finish(): Promise<Uint8Array<ArrayBuffer>>;
  cancel(): void;
}

/** Runs on this thread, where there are no workers. */
export function createInlineFrameEncoder(): FrameEncoder {
  let options: FrameOptions | null = null;
  let before: Uint8ClampedArray | null = null;
  let parts: Uint8Array[] = [];
  return {
    init(next) {
      options = next;
      before = null;
      parts = [];
    },
    async addFrame(rgba) {
      if (!options) throw new Error('The image encoder is not ready.');
      const pixels = rgba.slice();
      parts.push(
        await encodeFrame({ index: parts.length, pixels, before }, options),
      );
      before = pixels;
    },
    async finish() {
      if (!options) throw new Error('The image encoder is not ready.');
      return joinFrames(parts, options);
    },
    cancel() {
      options = null;
      parts = [];
    },
  };
}

/** At most this many threads, leaving one for drawing the frames. */
const workerCount = () =>
  Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1));

/** Encodes frames on several workers at once. `addFrame` waits while every
 * worker has a frame and another one queued, so few frames are in memory. */
function createWorkerFrameEncoder(count = workerCount()): FrameEncoder {
  const workers = Array.from(
    { length: count },
    () =>
      new Worker(new URL('./frameWorker.ts', import.meta.url), {
        type: 'module',
      }),
  );
  const parts: Uint8Array[] = [];
  let options: FrameOptions | null = null;
  let before: Uint8ClampedArray | null = null;
  let sent = 0;
  let received = 0;
  let failure: Error | null = null;
  let wake: (() => void) | null = null;

  const stop = () => workers.forEach((worker) => worker.terminate());
  const fail = (message: string) => {
    failure ??= new Error(message);
    wake?.();
  };
  for (const worker of workers) {
    worker.onmessage = ({ data }: MessageEvent<FrameResponse>) => {
      if ('error' in data) return fail(data.error);
      parts[data.index] = new Uint8Array(data.bytes);
      received += 1;
      wake?.();
    };
    worker.onerror = (event) => fail(event.message || 'The worker failed.');
  }
  const waitUntilPending = async (most: number) => {
    while (!failure && sent - received > most)
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    if (failure) throw failure;
  };

  return {
    init(next) {
      options = next;
    },
    async addFrame(rgba) {
      if (!options) throw new Error('The image encoder is not ready.');
      if (failure) throw failure;
      const pixels = rgba.slice();
      const request: FrameRequest = { index: sent, options, pixels, before };
      // The frame before is not needed here again. This one is, once more.
      workers[sent % count].postMessage(
        request,
        before ? [before.buffer as ArrayBuffer] : [],
      );
      before = pixels;
      sent += 1;
      await waitUntilPending(count * 2 - 1);
    },
    async finish() {
      try {
        await waitUntilPending(0);
        if (!options) throw new Error('The image encoder is not ready.');
        return joinFrames(parts, options);
      } finally {
        stop();
      }
    },
    cancel: stop,
  };
}

export const defaultFrameEncoder = (): FrameEncoder =>
  typeof Worker !== 'undefined'
    ? createWorkerFrameEncoder()
    : createInlineFrameEncoder();
