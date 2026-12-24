import { loadCore, type Core } from '@/lib/core';
import { packbitsPlanes } from '@/editor/compute/packbits';
import {
  createInlineGifEncoder,
  exportAnimatedGif,
  type GifEncoderClient,
} from '@/editor/export/gif/gifExport';
import { crc32 } from '@/editor/export/zip';
import {
  blobToImageData,
  imageDataToPngBlob,
} from '@/editor/images/raster/rasterCodec';
import { removeBackgroundFromImageData } from '@/editor/images/raster/ops/colorKey';
import {
  compositeRetouch,
  paintRetouch,
  region,
  surface,
} from '@/editor/images/raster/ops/retouch';
import { operate } from '@/editor/paths/operations';
import type { RetouchStroke, ShapeLayer } from '@/lib/schema';
import { RETOUCH_LIMITS as limits } from '@/lib/schema/budgets';
import { buildFixture, seededRandom } from './fixtures';

/**
 * Compares the shared Rust core with the TypeScript it could replace, on the
 * sizes people work with. Decisions are in docs/performance/core.md. A
 * candidate needs a whole task that is twice as fast, not only a fast loop.
 */

const median = (values: number[]) =>
  values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
const round = (value: number) => Math.round(value * 10) / 10;
const breathe = () => new Promise((resolve) => setTimeout(resolve, 20));

async function time(run: () => unknown) {
  const start = performance.now();
  await run();
  return performance.now() - start;
}

/** Alternates both versions, so a slow moment hits them equally. */
async function compare(
  a: () => unknown,
  b: () => unknown,
  rounds = 5,
): Promise<{ typescriptMs: number; coreMs: number; ratio: number }> {
  const left: number[] = [],
    right: number[] = [];
  await a();
  await b();
  for (let i = 0; i < rounds; i++) {
    await breathe();
    left.push(await time(a));
    await breathe();
    right.push(await time(b));
  }
  const typescriptMs = round(median(left)),
    coreMs = round(median(right));
  return { typescriptMs, coreMs, ratio: round(typescriptMs / coreMs) };
}

/** A 12-megapixel product photo: noisy subject on an almost white wall. */
function photo(width = 4000, height = 3000) {
  const random = seededRandom(5);
  const image = new ImageData(width, height);
  const { data } = image;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const inside =
        Math.hypot((x - width / 2) / width, (y - height / 2) / height) < 0.3;
      const noise = random() * (inside ? 40 : 6);
      data[i] = inside ? (x >> 4) + noise : 249 + noise;
      data[i + 1] = inside ? (y >> 4) + noise : 249 + noise;
      data[i + 2] = inside ? 90 + noise : 247 + noise;
      data[i + 3] = 255;
    }
  return image;
}

/** PackBits rows as Photoshop writes them, for the binary decoding test. */
function pack({ data, width, height }: ImageData) {
  const rows: number[][] = [];
  for (let c = 0; c < 4; c++)
    for (let y = 0; y < height; y++) {
      const row: number[] = [];
      const at = (x: number) => data[(y * width + x) * 4 + c];
      let literal: number[] = [];
      const flush = () => {
        if (literal.length) row.push(literal.length - 1, ...literal);
        literal = [];
      };
      for (let x = 0; x < width; ) {
        let run = 1;
        while (x + run < width && run < 128 && at(x + run) === at(x)) run++;
        if (run > 2) {
          flush();
          row.push(257 - run, at(x));
          x += run;
        } else {
          literal.push(at(x++));
          if (literal.length === 128) flush();
        }
      }
      flush();
      rows.push(row);
    }
  const table = rows.flatMap((row) => [row.length >> 8, row.length & 255]);
  const out = new Uint8Array(
    table.length + rows.reduce((n, row) => n + row.length, 0),
  );
  out.set(table);
  let position = table.length;
  for (const row of rows) {
    out.set(row, position);
    position += row.length;
  }
  return out;
}

/** A logo outline: a ring of `teeth` curved teeth, in units of its box. */
function gear(id: string, teeth: number, offset: number): ShapeLayer {
  const points = Array.from({ length: teeth * 2 }, (_, i) => {
    const angle = (i / (teeth * 2)) * Math.PI * 2;
    const r = i % 2 ? 0.38 : 0.5;
    const curve = 0.4 / teeth;
    return {
      x: 0.5 + r * Math.cos(angle),
      y: 0.5 + r * Math.sin(angle),
      inX: curve * Math.sin(angle),
      inY: -curve * Math.cos(angle),
      outX: -curve * Math.sin(angle),
      outY: curve * Math.cos(angle),
      close: i === teeth * 2 - 1,
    };
  });
  return {
    id,
    name: id,
    type: 'shape',
    shape: 'path',
    pathSegments: points,
    x: offset,
    y: 0,
    w: 1000,
    h: 1000,
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    fill: { type: 'solid', color: '#000000' },
  } as unknown as ShapeLayer;
}

/** The heal of {@link compositeRetouch}, with its loop in the shared core. The
 * canvas still paints the brush, so edges are identical. */
function healWithCore(
  image: ImageData,
  stroke: RetouchStroke,
  core: Core,
): ImageData {
  const { width, height, data } = image;
  const out = new ImageData(new Uint8ClampedArray(data), width, height);
  const bounds = region(image, [stroke]);
  const halo = stroke.diameter + 2;
  const canvas = surface(limits.tile + 2 * halo, limits.tile + 2 * halo);
  function* tiles() {
    for (let top = bounds.top; top < bounds.bottom; top += limits.tile)
      for (let left = bounds.left; left < bounds.right; left += limits.tile) {
        const w = Math.min(limits.tile, bounds.right - left),
          h = Math.min(limits.tile, bounds.bottom - top),
          stride = w + 2 * halo,
          rows = h + 2 * halo;
        canvas.clearRect(0, 0, stride, rows);
        canvas.save();
        canvas.translate(halo - left, halo - top);
        paintRetouch(canvas, [stroke], width, height);
        canvas.restore();
        const alpha = canvas.getImageData(0, 0, stride, rows).data;
        const mask = new Uint8Array(stride * rows);
        for (let i = 0; i < mask.length; i++) mask[i] = alpha[i * 4 + 3];
        const pixels = new Uint8Array(w * h * 4);
        const line = (j: number) => ((top + j) * width + left) * 4;
        for (let j = 0; j < h; j++)
          pixels.set(data.subarray(line(j), line(j) + w * 4), j * w * 4);
        yield { tile: { left, top, width: w, height: h, halo }, mask, out: pixels };
        for (let j = 0; j < h; j++)
          out.data.set(pixels.subarray(j * w * 4, (j + 1) * w * 4), line(j));
      }
  }
  core.heal(data, width, height, tiles());
  return out;
}

export async function benchmarkCore() {
  const start = performance.now();
  const core = await loadCore();
  const loadMs = performance.now() - start;
  if (!core) throw new Error('The shared core is unavailable here');
  const image = photo();
  const { width, height } = image;
  const results: Record<string, object> = {};

  const packed = pack(image);
  results.packbits = {
    input: '12 MP, four channels',
    ...(await compare(
      () => packbitsPlanes(packed, width, height, 4),
      () => core.packbitsPlanes(packed, width, height, 4),
    )),
  };

  const passes = [
    {
      id: 'a',
      color: '#ffffff',
      tolerance: 12,
      softness: 20,
      mode: 'connected' as const,
    },
  ];
  const keyed = () => {
    const pixels = new Uint8ClampedArray(image.data);
    core.colorKey(
      pixels,
      width,
      height,
      passes.map((pass) => ({ ...pass, connected: true })),
    );
    return new ImageData(pixels, width, height);
  };
  const source = await imageDataToPngBlob(image);
  results.colorKey = {
    input: '12 MP, connected background',
    ...(await compare(
      () => removeBackgroundFromImageData(image, passes),
      keyed,
    )),
    // Opening the photo and writing the PNG do not change.
    wholeTask: await compare(
      async () =>
        imageDataToPngBlob(
          removeBackgroundFromImageData(await blobToImageData(source), passes),
        ),
      async () => {
        await blobToImageData(source);
        return imageDataToPngBlob(keyed());
      },
      3,
    ),
  };

  const strokes = [
    {
      coordinates: Array.from({ length: 24 }, (_, i) =>
        i % 2 ? 0.45 + 0.02 * Math.sin(i) : 0.35 + i * 0.012,
      ),
      diameter: 90,
    },
  ];
  results.heal = {
    input: '12 MP, one long 90 px stroke',
    ...(await compare(
      () => compositeRetouch(image, strokes),
      () => healWithCore(image, strokes[0], core),
    )),
    wholeTask: await compare(
      async () =>
        imageDataToPngBlob(
          compositeRetouch(await blobToImageData(source), strokes),
        ),
      async () =>
        imageDataToPngBlob(
          healWithCore(await blobToImageData(source), strokes[0], core),
        ),
      3,
    ),
  };

  const coreEncoder = (): GifEncoderClient => {
    let size = { width: 0, height: 0, delay: 0 };
    const parts: Uint8Array[] = [];
    return {
      init(w, h, delay) {
        size = { width: w, height: h, delay };
      },
      async addFrame(rgba) {
        parts.push(
          core.gifFrame(
            rgba,
            size.width,
            size.height,
            size.delay,
            0,
            !parts.length,
          ),
        );
      },
      async finish() {
        return new Uint8Array(
          await new Blob(parts as BlobPart[]).arrayBuffer(),
        );
      },
      cancel() {},
    };
  };
  const { project } = buildFixture('animation');
  const artboard = {
    ...project.artboards[0],
    timing: { ...project.artboards[0].timing, duration: 1000 },
  } as (typeof project.artboards)[number];
  const gif = (createEncoder: () => GifEncoderClient) => () =>
    exportAnimatedGif({
      project,
      artboard,
      locale: project.activeContentLocale,
      createEncoder,
    });
  const frame = await createImageBitmap(image, {
    resizeWidth: 800,
    resizeHeight: 600,
  });
  const canvas = new OffscreenCanvas(800, 600);
  const context = canvas.getContext('2d')!;
  context.drawImage(frame, 0, 0);
  const rgba = context.getImageData(0, 0, 800, 600).data;
  results.gif = {
    input: 'one 800 × 600 photo frame',
    ...(await compare(
      async () => {
        const encoder = createInlineGifEncoder();
        encoder.init(800, 600, 40);
        await encoder.addFrame(rgba);
      },
      () => core.gifFrame(rgba, 800, 600, 40, 0, true),
    )),
    wholeTask: await compare(
      gif(createInlineGifEncoder),
      gif(coreEncoder),
      3,
    ),
  };

  const archive = new Uint8Array(image.data.buffer);
  results.checksum = {
    input: '48 MB of files for a ZIP',
    ...(await compare(
      () => crc32(archive),
      () => {
        let crc = 0;
        for (let at = 0; at < archive.length; at += 1 << 20)
          crc = core.crc32(archive.subarray(at, at + (1 << 20)), crc);
        return crc;
      },
    )),
  };
  results.png = {
    input: '12 MP PNG written by the browser',
    typescriptMs: round(await time(() => imageDataToPngBlob(image))),
  };

  for (const teeth of [50, 500]) {
    const layers = [gear('a', teeth, 0), gear('b', teeth, 120)];
    const runs: number[] = [];
    const { nodes } = await operate(layers, 'union', 'en');
    if (nodes.length < teeth * 2) throw new Error('The outlines did not merge');
    for (let i = 0; i < 3; i++)
      runs.push(await time(() => operate(layers, 'union', 'en')));
    results[`union${teeth * 2}`] = {
      input: `two outlines of ${teeth * 2} points`,
      typescriptMs: round(median(runs)),
    };
  }
  return {
    loadMs: round(loadMs),
    userAgent: navigator.userAgent,
    results,
  };
}
