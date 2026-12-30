import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { coreSourceHash } from '../../../scripts/build-core.mjs';
import { loadCore, type Core } from '@/lib/core';
import { packbitsPlanes } from '@/editor/compute/packbits';
import { GIFEncoder, applyPalette, quantize } from 'gifenc';
import { crc32 } from '@/editor/export/zip';
import { removeBackgroundFromImageData } from '@/editor/images/raster/ops/colorKey';
import { heal } from '@/editor/images/raster/ops/retouch';

/**
 * One fixture set for the TypeScript reference, the WebAssembly build and the
 * native library (`src-tauri/core/tests/fixtures.rs`). After an intended change:
 * `UPDATE_CORE_FIXTURES=1 pnpm vitest run core.test`.
 */

const ROOT = join(__dirname, '../../..');
const FIXTURES = join(ROOT, 'src-tauri/core/tests/fixtures');
const W = 96,
  H = 64;

/** Smooth areas, noise, flat white, and some transparency. */
function photo() {
  const data = new Uint8ClampedArray(W * H * 4);
  let seed = 7;
  const noise = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 16;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const inside = Math.hypot(x - 48, y - 32) < 24;
      data[i] = inside ? x * 2 + (noise() & 31) : 255 - (noise() & 3);
      data[i + 1] = inside ? y * 3 : 252 + (noise() & 3);
      data[i + 2] = inside ? 200 - x : 250;
      data[i + 3] = x > 90 ? 0 : y > 60 ? 128 : 255;
    }
  return data;
}

const HALO = 9;
const TILE = { left: 30, top: 20, width: 32, height: 24, halo: HALO };
/** A round brush dab with a soft edge, one byte per pixel. */
function mask() {
  const stride = TILE.width + 2 * HALO,
    rows = TILE.height + 2 * HALO;
  return Uint8Array.from({ length: stride * rows }, (_, i) => {
    const r = Math.hypot((i % stride) - stride / 2, Math.floor(i / stride) - rows / 2);
    return Math.max(0, Math.min(255, Math.round((10 - r) * 100)));
  });
}

function healReference(data: Uint8ClampedArray) {
  const alpha = mask();
  const stride = TILE.width + 2 * HALO;
  const rgba = new Uint8ClampedArray(alpha.length * 4);
  alpha.forEach((value, i) => (rgba[i * 4 + 3] = value));
  const out = new Uint8ClampedArray(data);
  for (let j = 0; j < TILE.height; j++)
    for (let i = 0; i < TILE.width; i++) {
      const center = ((j + HALO) * stride + i + HALO) * 4 + 3;
      if (!rgba[center]) continue;
      const x = i + TILE.left,
        y = j + TILE.top;
      heal(data, out, (y * W + x) * 4, W, H, x, y, rgba, stride, center, HALO, rgba[center] / 255);
    }
  return tileOf(out);
}
function tileOf(data: Uint8ClampedArray) {
  const out = new Uint8Array(TILE.width * TILE.height * 4);
  for (let j = 0; j < TILE.height; j++) {
    const from = ((j + TILE.top) * W + TILE.left) * 4;
    out.set(data.subarray(from, from + TILE.width * 4), j * TILE.width * 4);
  }
  return out;
}

/** Packs each plane row with literals and runs. */
function pack(data: Uint8ClampedArray) {
  const lengths: number[] = [],
    rows: number[] = [];
  for (let c = 0; c < 4; c++)
    for (let y = 0; y < H; y++) {
      const start = rows.length;
      const value = (x: number) => data[(y * W + x) * 4 + c];
      for (let x = 0; x < W; ) {
        let run = 1;
        while (x + run < W && run < 128 && value(x + run) === value(x)) run++;
        if (run > 1) rows.push(257 - run, value(x));
        else rows.push(0, value(x));
        x += run;
      }
      lengths.push((rows.length - start) >> 8, (rows.length - start) & 255);
    }
  return Uint8Array.from([...lengths, ...rows]);
}

const passes = [
  { id: 'a', color: '#ffffff', tolerance: 8, softness: 30, mode: 'connected' as const },
  { id: 'b', color: '#5a6096', tolerance: 6, softness: 0, mode: 'all' as const },
];

let core: Core;
beforeAll(async () => {
  globalThis.ImageData ??= class {
    constructor(
      readonly data: Uint8ClampedArray,
      readonly width: number,
      readonly height: number,
    ) {}
  } as never;
  core = (await loadCore(readFileSync(join(ROOT, 'src/lib/core/calqo_core.wasm'))))!;
});

/** The committed bytes, or the reference written for the first time. */
function fixture(name: string, reference: Uint8Array | Uint8ClampedArray) {
  const file = join(FIXTURES, name);
  if (process.env.UPDATE_CORE_FIXTURES) {
    if (!existsSync(FIXTURES)) mkdirSync(FIXTURES, { recursive: true });
    writeFileSync(file, reference);
  }
  const bytes = new Uint8Array(readFileSync(file));
  expect(Buffer.compare(bytes, Buffer.from(reference)), `${name} changed`).toBe(0);
  return bytes;
}
const same = (a: Uint8Array | Uint8ClampedArray, b: Uint8Array) =>
  expect(Buffer.compare(Buffer.from(a), Buffer.from(b))).toBe(0);

describe('shared core', () => {
  it('was built from the current Rust source', () => {
    expect(
      readFileSync(join(ROOT, 'src/lib/core/source.sha256'), 'utf8').trim(),
      'Run `pnpm core:build` and commit the result.',
    ).toBe(coreSourceHash());
  });

  it('is imported only through src/lib/core', () => {
    const offenders = readdirSync(join(ROOT, 'src'), { recursive: true })
      .map(String)
      .filter((file) => /\.tsx?$/.test(file) && !/lib.core|core\.test/.test(file))
      .filter((file) =>
        readFileSync(join(ROOT, 'src', file), 'utf8').includes('calqo_core'),
      );
    expect(offenders).toEqual([]);
  });

  it('removes a background like the TypeScript version', () => {
    const image = photo();
    fixture('photo.rgba', image);
    const expected = fixture(
      'color-key.rgba',
      removeBackgroundFromImageData(new ImageData(image, W, H), passes).data,
    );
    const pixels = photo();
    core.colorKey(
      pixels,
      W,
      H,
      passes.map((pass) => ({ ...pass, connected: pass.mode === 'connected' })),
    );
    same(pixels, expected);
  });

  it('heals like the TypeScript version', () => {
    const image = photo();
    fixture('heal.mask', mask());
    const expected = fixture('heal.rgba', healReference(image));
    const out = tileOf(image);
    core.heal(image, W, H, [{ tile: TILE, mask: mask(), out }]);
    same(out, expected);
  });

  it('expands Photoshop rows like the TypeScript version', () => {
    const packed = fixture('planes.rle', pack(photo()));
    same(packbitsPlanes(packed, W, H, 4), new Uint8Array(photo()));
    same(core.packbitsPlanes(packed, W, H, 4), new Uint8Array(photo()));
  });

  it('writes the same GIF as gifenc', () => {
    const gif = GIFEncoder();
    const frames = [photo(), photo().reverse()];
    frames.forEach((frame) => {
      const palette = quantize(frame, 256);
      gif.writeFrame(applyPalette(frame, palette), W, H, { palette, delay: 40 });
    });
    gif.finish();
    const expected = fixture('animation.gif', gif.bytes());
    const bytes = Buffer.concat([
      Buffer.from('GIF89a'),
      ...frames.map((frame, i) => core.gifFrame(frame, W, H, 40, 0, i === 0)),
      Buffer.from([0x3b]),
    ]);
    same(bytes, expected);
  });

  it('computes the same checksum, in one go or in parts', () => {
    const data = new Uint8Array(photo());
    expect(core.crc32(data)).toBe(crc32(data));
    expect(core.crc32(data.subarray(1001), core.crc32(data.subarray(0, 1001)))).toBe(
      crc32(data),
    );
  });

  it('answers hostile input with an error and stays usable', () => {
    const packed = pack(photo());
    let seed = 99;
    const random = (n: number) =>
      ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8) % n;
    for (let round = 0; round < 1500; round++) {
      const broken = packed.slice(0, random(4) ? packed.length : random(packed.length) + 1);
      for (let i = 0; i < 6; i++) broken[random(broken.length)] = random(256);
      const run = (decode: () => Uint8Array) => {
        try {
          return decode();
        } catch (error) {
          expect(error).toBeInstanceOf(Error);
          expect(error).not.toBeInstanceOf(WebAssembly.RuntimeError);
          return null;
        }
      };
      const a = run(() => core.packbitsPlanes(broken, W, H, 4));
      const b = run(() => packbitsPlanes(broken, W, H, 4));
      expect(a === null).toBe(b === null);
      if (a && b) same(a, b);
    }
    expect(() => core.colorKey(new Uint8Array(8), 3, 1, [
      { color: '#ffffff', tolerance: 1, softness: 0, connected: true },
    ])).toThrow('Invalid');
    same(core.packbitsPlanes(packed, W, H, 4), new Uint8Array(photo()));
  });
});
