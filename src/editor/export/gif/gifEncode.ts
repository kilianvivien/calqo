import { GIFEncoder, applyPalette, quantize } from 'gifenc';

/**
 * GIF encoder core (plan §6.3 / AN-0.5.5, AN-2.4). Pure and DOM-free so it runs
 * identically inline (tests, no-Worker runtimes) and inside the dedicated GIF
 * worker. Per-frame palettes with no dithering (gifenc's documented limitation)
 * — good for flat vector/brand art, disclosed as a v1 limitation for photos.
 */

export interface GifStreamOptions {
  width: number;
  height: number;
  /** Per-frame delay in ms (from the capped fps). */
  frameDelayMs: number;
  /** Loop forever by default (0). */
  repeat?: number;
}

export interface GifStream {
  /** Add one RGBA frame (length must be width*height*4). */
  addFrame(rgba: Uint8ClampedArray | Uint8Array): void;
  /** Finish the stream and return the GIF bytes. */
  finish(): Uint8Array;
}

/** Encode one frame: its own palette of up to 256 colours, then LZW. A frame
 * needs nothing from the others, so they can be encoded in parallel and joined
 * in order. The first also carries the header and loop count. */
export function encodeGifFrame(
  rgba: Uint8ClampedArray | Uint8Array,
  { width, height, frameDelayMs, repeat = 0 }: GifStreamOptions,
  first: boolean,
): Uint8Array {
  // In `auto` mode the encoder writes the header before its first frame.
  const gif = GIFEncoder({ auto: first });
  const palette = quantize(rgba, 256);
  gif.writeFrame(applyPalette(rgba, palette), width, height, {
    palette,
    delay: frameDelayMs,
    repeat: first ? repeat : undefined,
    first,
  });
  return gif.bytes();
}

/** Join encoded frames, in order, into a finished GIF. */
export function joinGifFrames(frames: Uint8Array[]): Uint8Array {
  const TRAILER = 0x3b;
  const size = frames.reduce((sum, { length }) => sum + length, 0);
  const bytes = new Uint8Array(size + 1);
  let at = 0;
  for (const frame of frames) {
    bytes.set(frame, at);
    at += frame.length;
  }
  bytes[at] = TRAILER;
  return bytes;
}

/** Encode frames one after another on this thread. */
export function createGifStream(options: GifStreamOptions): GifStream {
  const frames: Uint8Array[] = [];
  return {
    addFrame(rgba) {
      frames.push(encodeGifFrame(rgba, options, frames.length === 0));
    },
    finish: () => joinGifFrames(frames),
  };
}
