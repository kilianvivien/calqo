import { crc32 } from '../zip';
import {
  changedRect,
  concat,
  crop,
  type FrameInput,
  type FrameOptions,
} from './frame';

/** Animated PNG: exact colors, and an alpha channel when asked. The browser
 * compresses, so there is no encoder to download. */

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length + 12);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(data.length + 8, crc32(out.subarray(4, data.length + 8)));
  return out;
}

async function deflate(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const { readable, writable } = new CompressionStream('deflate');
  const writer = writable.getWriter();
  void writer.write(data).catch(() => undefined);
  void writer.close().catch(() => undefined);
  const parts: Uint8Array[] = [];
  const reader = readable.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return concat(parts);
    parts.push(value);
  }
}

const paeth = (a: number, b: number, c: number) => {
  const pa = Math.abs(b - c);
  const pb = Math.abs(a - c);
  const pc = Math.abs(a + b - 2 * c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

/** Rows with the filter that leaves the smallest numbers, as PNG advises. */
function filterRows(
  pixels: Uint8ClampedArray,
  w: number,
  h: number,
  transparent: boolean,
): Uint8Array<ArrayBuffer> {
  const bpp = transparent ? 4 : 3;
  const stride = w * bpp;
  const out = new Uint8Array((stride + 1) * h);
  const tries = Array.from({ length: 5 }, () => new Uint8Array(stride));
  let row = new Uint8Array(stride);
  let above = new Uint8Array(stride);
  for (let y = 0; y < h; y++) {
    for (let x = 0, i = y * w * 4, o = 0; x < w; x++, i += 4, o += bpp) {
      row[o] = pixels[i];
      row[o + 1] = pixels[i + 1];
      row[o + 2] = pixels[i + 2];
      if (transparent) row[o + 3] = pixels[i + 3];
    }
    const sums = [0, 0, 0, 0, 0];
    for (let i = 0; i < stride; i++) {
      const value = row[i];
      const a = i < bpp ? 0 : row[i - bpp];
      const b = above[i];
      const c = i < bpp ? 0 : above[i - bpp];
      tries[0][i] = value;
      tries[1][i] = value - a;
      tries[2][i] = value - b;
      tries[3][i] = value - ((a + b) >> 1);
      tries[4][i] = value - paeth(a, b, c);
      for (let f = 0; f < 5; f++) {
        const v = tries[f][i];
        sums[f] += v < 128 ? v : 256 - v;
      }
    }
    const filter = sums.indexOf(Math.min(...sums));
    out[y * (stride + 1)] = filter;
    out.set(tries[filter], y * (stride + 1) + 1);
    [row, above] = [above, row];
  }
  return out;
}

export async function encodeApngFrame(
  input: FrameInput,
  options: FrameOptions,
): Promise<Uint8Array> {
  const { index, pixels } = input;
  const { width, fps, transparent = false } = options;
  const rect = changedRect(input, options);
  const control = new Uint8Array(26);
  const view = new DataView(control.buffer);
  // The first frame has one numbered chunk, and each of the others two.
  const sequence = index ? index * 2 - 1 : 0;
  view.setUint32(0, sequence);
  view.setUint32(4, rect.w);
  view.setUint32(8, rect.h);
  view.setUint32(12, rect.x);
  view.setUint32(16, rect.y);
  view.setUint16(20, 1);
  view.setUint16(22, fps);
  // Bytes 24 and 25 stay 0: keep the frame, and replace what is below.
  const data = await deflate(
    filterRows(crop(pixels, width, rect), rect.w, rect.h, transparent),
  );
  if (!index) return concat([chunk('fcTL', control), chunk('IDAT', data)]);
  const numbered = new Uint8Array(data.length + 4);
  new DataView(numbered.buffer).setUint32(0, sequence + 1);
  numbered.set(data, 4);
  return concat([chunk('fcTL', control), chunk('fdAT', numbered)]);
}

export function joinApng(
  frames: Uint8Array[],
  { width, height, transparent }: FrameOptions,
): Uint8Array<ArrayBuffer> {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = 8;
  header[9] = transparent ? 6 : 2;
  const animation = new Uint8Array(8);
  new DataView(animation.buffer).setUint32(0, frames.length);
  return concat([
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    chunk('IHDR', header),
    chunk('acTL', animation),
    ...frames,
    chunk('IEND', new Uint8Array()),
  ]);
}
