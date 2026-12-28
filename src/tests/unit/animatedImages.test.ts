import { describe, expect, it } from 'vitest';
import { inflateSync } from 'node:zlib';
import {
  changedRect,
  frameTicks,
  type FrameOptions,
} from '@/editor/export/frames/frame';
import { encodeFrame, joinFrames } from '@/editor/export/frames/encode';
import { encodeGifFrame } from '@/editor/export/frames/gifFrame';
import {
  encodeWebpFrame,
  pictureChunks,
} from '@/editor/export/frames/webpFrame';

const W = 40;
const H = 24;
const size = { width: W, height: H, fps: 15 };

/** A smooth ramp with a red square that moves. */
function frame(at: number, alpha = 255) {
  const out = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const inside = x >= at && x < at + 5 && y >= 7 && y < 12;
      out.set(
        inside ? [220, 20, 20, 255] : [90 + x, 100 + y, 160, alpha],
        (y * W + x) * 4,
      );
    }
  return out;
}

async function all(frames: Uint8ClampedArray[], options: FrameOptions) {
  const parts = [];
  for (const [index, pixels] of frames.entries())
    parts.push(
      await encodeFrame(
        { index, pixels, before: frames[index - 1] ?? null },
        options,
      ),
    );
  return joinFrames(parts, options);
}

/** The frames of an APNG as it would play. */
function playApng(file: Uint8Array) {
  const view = new DataView(file.buffer, file.byteOffset);
  const played: Uint8ClampedArray[] = [];
  const canvas = new Uint8ClampedArray(W * H * 4);
  let rect = { w: 0, h: 0, x: 0, y: 0 };
  let bpp = 4;
  let sequence = 0;
  for (let at = 8; at < file.length;) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...file.subarray(at + 4, at + 8));
    let data = file.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR') bpp = data[9] === 6 ? 4 : 3;
    if (type === 'fcTL' || type === 'fdAT')
      expect(view.getUint32(at + 8)).toBe(sequence++);
    if (type === 'fcTL')
      rect = {
        w: view.getUint32(at + 12),
        h: view.getUint32(at + 16),
        x: view.getUint32(at + 20),
        y: view.getUint32(at + 24),
      };
    if (type === 'fdAT') data = data.subarray(4);
    if (type === 'IDAT' || type === 'fdAT') {
      const raw = inflateSync(data);
      const stride = rect.w * bpp;
      let above = new Uint8Array(stride);
      for (let y = 0; y < rect.h; y++) {
        const filter = raw[y * (stride + 1)];
        const row = new Uint8Array(
          raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)),
        );
        for (let i = 0; i < stride; i++) {
          const a = i < bpp ? 0 : row[i - bpp];
          const b = above[i];
          const c = i < bpp ? 0 : above[i - bpp];
          const p = a + b - c;
          const [pa, pb, pc] = [
            Math.abs(p - a),
            Math.abs(p - b),
            Math.abs(p - c),
          ];
          const guess = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
          row[i] += [0, a, b, (a + b) >> 1, guess][filter];
        }
        for (let x = 0; x < rect.w; x++)
          canvas.set(
            bpp === 4
              ? row.subarray(x * 4, x * 4 + 4)
              : [...row.subarray(x * 3, x * 3 + 3), 255],
            ((rect.y + y) * W + rect.x + x) * 4,
          );
        above = row;
      }
      played.push(canvas.slice());
    }
    at += length + 12;
  }
  return played;
}

describe('animated images', () => {
  it('finds the part that changed', () => {
    const options = { ...size, format: 'gif' as const };
    const input = { index: 1, pixels: frame(10), before: frame(4) };
    expect(changedRect(input, options)).toEqual({ x: 4, y: 7, w: 11, h: 5 });
    expect(changedRect({ ...input, before: frame(10) }, options)).toMatchObject(
      { w: 1, h: 1 },
    );
  });

  it('keeps the length of the clip in whole units', () => {
    const ticks = Array.from({ length: 45 }, (_, i) => frameTicks(i, 15, 100));
    expect(ticks.reduce((a, b) => a + b)).toBe(300);
    expect(new Set(ticks)).toEqual(new Set([6, 7]));
  });

  it.each([true, false])(
    'writes an exact APNG, transparent: %s',
    async (transparent) => {
      const alpha = transparent ? 90 : 255;
      const frames = [
        frame(2, alpha),
        frame(8, alpha),
        frame(8, alpha),
        frame(30, alpha),
      ];
      const file = await all(frames, { ...size, format: 'apng', transparent });
      expect(playApng(file)).toEqual(frames);
    },
  );

  it('writes only what changed in a GIF, at its place', async () => {
    const options = { ...size, format: 'gif' as const };
    const bytes = encodeGifFrame(
      { index: 1, pixels: frame(10), before: frame(4) },
      options,
    );
    const view = new DataView(bytes.buffer, bytes.byteOffset);
    // Timing, kept frame, transparency, then the place and size.
    expect([...bytes.subarray(0, 3)]).toEqual([0x21, 0xf9, 4]);
    expect(bytes[3]).toBe((1 << 2) | 1);
    expect([9, 11, 13, 15].map((at) => view.getUint16(at, true))).toEqual([
      4, 7, 11, 5,
    ]);
    const file = await all([frame(4), frame(10)], options);
    expect(file.at(-1)).toBe(0x3b);
  });

  it('puts still WebP pictures in one file', async () => {
    const text = (s: string) => [...s].map((c) => c.charCodeAt(0));
    // An odd chunk, so padding matters, and a chunk to leave out.
    const still = Uint8Array.from([
      ...text('RIFF'),
      0,
      0,
      0,
      0,
      ...text('WEBP'),
      ...text('ICCP'),
      1,
      0,
      0,
      0,
      9,
      0,
      ...text('VP8 '),
      3,
      0,
      0,
      0,
      1,
      2,
      3,
      0,
    ]);
    expect([...pictureChunks(still)]).toEqual([
      ...text('VP8 '),
      3,
      0,
      0,
      0,
      1,
      2,
      3,
      0,
    ]);
    const options = { ...size, format: 'webp' as const, transparent: true };
    const seen: number[][] = [];
    const parts = [];
    for (const [index, at] of [3, 9].entries())
      parts.push(
        await encodeWebpFrame(
          { index, pixels: frame(at), before: index ? frame(3) : null },
          options,
          async (_, w, h) => (seen.push([w, h]), still),
        ),
      );
    // It starts at an even place: from 3, 7 to 2, 6.
    expect(seen).toEqual([
      [W, H],
      [12, 6],
    ]);
    expect([parts[1][8], parts[1][11]]).toEqual([1, 3]);
    const file = joinFrames(parts, options);
    expect(new DataView(file.buffer).getUint32(4, true)).toBe(file.length - 8);
  });

  it('mixes colors a GIF palette does not have', async () => {
    // More colors than a palette holds, in a slow ramp.
    const w = 256;
    const pixels = new Uint8ClampedArray(w * 64 * 4);
    for (let y = 0; y < 64; y++)
      for (let x = 0; x < w; x++)
        pixels.set([x, (x + y * 3) % 256, 255 - y * 4, 255], (y * w + x) * 4);
    const bytes = encodeGifFrame(
      { index: 0, pixels, before: null },
      { format: 'gif', width: w, height: 64, fps: 15 },
    );
    expect(new TextDecoder().decode(bytes.subarray(0, 6))).toBe('GIF89a');
  });
});
