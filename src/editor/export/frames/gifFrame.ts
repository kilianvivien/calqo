import { GIFEncoder, quantize } from 'gifenc';
import {
  changedRect,
  concat,
  crop,
  frameTicks,
  type FrameInput,
  type FrameOptions,
} from './frame';

/**
 * GIF frames. Each has a palette of its own for the pixels that changed, and
 * leaves the others as they are. Colors between two palette entries are mixed
 * with a pattern that is fixed to the picture, so still parts never shimmer.
 */

type Color = number[];

/** 8 × 8 Bayer thresholds, 0–63. */
const PATTERN = (() => {
  const at = (x: number, y: number) => {
    let value = 0;
    for (let bit = 0; bit < 3; bit++) {
      const [a, b] = [(x >> bit) & 1, (y >> bit) & 1];
      value = (value << 2) | ((a ^ b) << 1) | b;
    }
    return value;
  };
  return Uint8Array.from({ length: 64 }, (_, i) => at(i & 7, i >> 3));
})();

/** A color this close to a palette entry is not mixed: about 2 per channel. */
const EXACT = 12;
/** Mixing two distant colors is visible as grain, so prefer close pairs. */
const GRAIN = 0.12;

/** The palette entry, a second one, and how many of 64 pixels get the second. */
function mix(r: number, g: number, b: number, palette: Color[], count: number) {
  let first = 0;
  let distance = Infinity;
  for (let i = 0; i < count; i++) {
    const [pr, pg, pb] = palette[i];
    const d = (r - pr) ** 2 + (g - pg) ** 2 + (b - pb) ** 2;
    if (d < distance) [distance, first] = [d, i];
  }
  let second = first;
  let level = 0;
  if (distance > EXACT) {
    const [pr, pg, pb] = palette[first];
    const [cr, cg, cb] = [r - pr, g - pg, b - pb];
    let best = distance;
    for (let i = 0; i < count; i++) {
      const vr = palette[i][0] - pr;
      const vg = palette[i][1] - pg;
      const vb = palette[i][2] - pb;
      const length = vr * vr + vg * vg + vb * vb;
      if (!length) continue;
      const t = Math.min(0.5, (cr * vr + cg * vg + cb * vb) / length);
      if (t <= 0) continue;
      const error =
        (cr - vr * t) ** 2 +
        (cg - vg * t) ** 2 +
        (cb - vb * t) ** 2 +
        GRAIN * t * (1 - t) * length;
      if (error < best) [best, second, level] = [error, i, Math.round(t * 64)];
    }
  }
  return first | (second << 8) | (level << 16) | (1 << 24);
}

export function encodeGifFrame(
  input: FrameInput,
  options: FrameOptions,
): Uint8Array {
  const { index, pixels, before } = input;
  const { width, fps } = options;
  const rect = changedRect(input, options);
  const now = crop(pixels, width, rect);
  const old = before && crop(before, width, rect);
  const area = rect.w * rect.h;
  const kept = (i: number) =>
    !!old &&
    now[i] === old[i] &&
    now[i + 1] === old[i + 1] &&
    now[i + 2] === old[i + 2];

  const changed = new Uint8Array(area * 4);
  let size = 0;
  for (let i = 0; i < now.length; i += 4)
    if (!kept(i)) {
      changed.set(now.subarray(i, i + 4), size);
      size += 4;
    }
  // One entry stays free for the pixels that keep what is there.
  const palette: Color[] = size
    ? quantize(changed.slice(0, size), old ? 255 : 256)
    : [];
  const count = palette.length;
  if (old) palette.push([0, 0, 0]);

  const known = new Uint32Array(1 << 18);
  const indexed = new Uint8Array(area);
  for (let p = 0, i = 0; p < area; p++, i += 4) {
    if (kept(i)) {
      indexed[p] = count;
      continue;
    }
    const [r, g, b] = [now[i], now[i + 1], now[i + 2]];
    const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
    const found = (known[key] ||= mix(r, g, b, palette, count));
    const x = rect.x + (p % rect.w);
    const y = rect.y + Math.floor(p / rect.w);
    indexed[p] =
      PATTERN[(x & 7) | ((y & 7) << 3)] < ((found >> 16) & 0xff)
        ? (found >> 8) & 0xff
        : found & 0xff;
  }

  // In `auto` mode the encoder writes the header before its first frame.
  const gif = GIFEncoder({ auto: !index });
  gif.writeFrame(indexed, rect.w, rect.h, {
    palette,
    delay: frameTicks(index, fps, 100) * 10,
    repeat: 0,
    first: !index,
    transparent: !!old,
    transparentIndex: count,
    dispose: 1,
  });
  const bytes = gif.bytes();
  if (index) {
    // The encoder always writes frames at 0, 0. The position comes after the
    // 8 bytes of timing and the mark of an image.
    const view = new DataView(bytes.buffer, bytes.byteOffset);
    view.setUint16(9, rect.x, true);
    view.setUint16(11, rect.y, true);
  }
  return bytes;
}

export const joinGif = (frames: Uint8Array[]) =>
  concat([...frames, Uint8Array.of(0x3b)]);
