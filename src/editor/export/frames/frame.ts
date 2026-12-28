/** Shared by the encoders of animated images. Free of the DOM, for the worker. */

export type ImageFormat = 'gif' | 'webp' | 'apng';

export interface FrameOptions {
  format: ImageFormat;
  width: number;
  height: number;
  fps: number;
  /** Keep the alpha channel. A GIF never does. */
  transparent?: boolean;
}

export interface FrameInput {
  index: number;
  /** RGBA of the whole frame. */
  pixels: Uint8ClampedArray;
  /** RGBA of the frame before. Only what changed is written. */
  before: Uint8ClampedArray | null;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const words = (pixels: Uint8ClampedArray) =>
  new Uint32Array(pixels.buffer, pixels.byteOffset, pixels.length >> 2);

/** The part of a frame that differs from the one before. A frame without a
 * change is one pixel, because the formats need something to show. */
export function changedRect(
  { pixels, before }: FrameInput,
  { width, height }: FrameOptions,
): Rect {
  if (!before) return { x: 0, y: 0, w: width, h: height };
  const [now, old] = [words(pixels), words(before)];
  let top = height;
  let bottom = -1;
  let left = width;
  let right = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let from = 0;
    while (from < width && now[row + from] === old[row + from]) from++;
    if (from === width) continue;
    let to = width - 1;
    while (now[row + to] === old[row + to]) to--;
    top = Math.min(top, y);
    bottom = y;
    left = Math.min(left, from);
    right = Math.max(right, to);
  }
  return bottom < 0
    ? { x: 0, y: 0, w: 1, h: 1 }
    : { x: left, y: top, w: right - left + 1, h: bottom - top + 1 };
}

export function crop(
  pixels: Uint8ClampedArray,
  width: number,
  { x, y, w, h }: Rect,
): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let row = 0; row < h; row++) {
    const from = ((y + row) * width + x) * 4;
    out.set(pixels.subarray(from, from + w * 4), row * w * 4);
  }
  return out;
}

/** How long a frame lasts in whole units, without drift over the clip. */
export function frameTicks(index: number, fps: number, perSecond: number) {
  const at = (frame: number) => Math.round((frame * perSecond) / fps);
  return at(index + 1) - at(index);
}

export function concat(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
