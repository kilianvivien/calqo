import type { ImageBackgroundRemovalPass } from '@/lib/schema';
import type { RasterEditOp, RasterOpHandler } from '../rasterPipeline';

/** Colour-key background removal: the first op type on the non-destructive
 * raster pipeline (roadmap-1.0 §4.1). Each stored pass is one op; passes run in
 * order on the pixels the previous pass produced, exactly as in 0.9. */

export const COLOR_KEY_OP = 'colorKey' as const;

export type ColorKeyParams = Omit<ImageBackgroundRemovalPass, 'id'>;

interface Rgb {
  r: number;
  g: number;
  b: number;
}

interface Lab {
  l: number;
  a: number;
  b: number;
}

const MAX_LAB_DISTANCE = 100;
const MAX_FEATHER_DISTANCE = 40;
const CACHE = 65536;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function parseHexColor(hex: string): Rgb | null {
  const match = /^#?([\da-f]{6})$/i.exec(hex.trim());
  if (!match) return null;
  const n = parseInt(match[1], 16);
  return {
    r: (n >> 16) & 0xff,
    g: (n >> 8) & 0xff,
    b: n & 0xff,
  };
}

function srgbToLinear(value: number): number {
  const n = value / 255;
  return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
}

function pivotXyz(value: number): number {
  return value > 0.008856 ? Math.cbrt(value) : 7.787 * value + 16 / 116;
}

/** One channel has only 256 values, and the power is the slow part. */
const LINEAR = Float64Array.from({ length: 256 }, (_, n) => srgbToLinear(n));

function rgbToLab(red: number, green: number, blue: number): Lab {
  const r = LINEAR[red];
  const g = LINEAR[green];
  const b = LINEAR[blue];
  const x = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047;
  const y = (r * 0.2126 + g * 0.7152 + b * 0.0722) / 1;
  const z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;
  const fx = pivotXyz(x);
  const fy = pivotXyz(y);
  const fz = pivotXyz(z);
  return {
    l: 116 * fy - 16,
    a: 500 * (fx - fy),
    b: 200 * (fy - fz),
  };
}

function labDistance(a: Lab, b: Lab): number {
  const dl = a.l - b.l;
  const da = a.a - b.a;
  const db = a.b - b.b;
  return Math.sqrt(dl * dl + da * da + db * db);
}

function removalAmount(
  distance: number,
  tolerance: number,
  softness: number,
): number {
  const threshold = (tolerance / 100) * MAX_LAB_DISTANCE;
  const feather = (softness / 100) * MAX_FEATHER_DISTANCE;
  if (distance <= threshold) return 1;
  if (feather <= 0 || distance >= threshold + feather) return 0;
  return 1 - (distance - threshold) / feather;
}

function collectConnectedCandidates(
  candidates: Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  const connected = new Uint8Array(width * height);
  let queue = new Uint32Array(4096);
  let length = 0;
  const enqueue = (index: number) => {
    if (candidates[index] === 0 || connected[index] === 1) return;
    connected[index] = 1;
    if (length === queue.length) {
      const larger = new Uint32Array(length * 2);
      larger.set(queue);
      queue = larger;
    }
    queue[length++] = index;
  };

  for (let x = 0; x < width; x += 1) {
    enqueue(x);
    enqueue((height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y += 1) {
    enqueue(y * width);
    enqueue(y * width + width - 1);
  }

  while (length > 0) {
    const index = queue[--length];
    const x = index % width;
    if (x > 0) enqueue(index - 1);
    if (x < width - 1) enqueue(index + 1);
    if (index >= width) enqueue(index - width);
    if (index + width < candidates.length) enqueue(index + width);
  }

  return connected;
}

export function removeBackgroundFromImageData(
  imageData: ImageData,
  passes: ImageBackgroundRemovalPass[],
): ImageData {
  const { width, height } = imageData;
  const next = new ImageData(
    new Uint8ClampedArray(imageData.data),
    width,
    height,
  );
  const pixels = next.data;

  for (const pass of passes) {
    const rgb = parseHexColor(pass.color);
    if (!rgb) continue;
    const target = rgbToLab(rgb.r, rgb.g, rgb.b);
    const count = width * height;
    const amounts = new Float32Array(count);
    const candidates = new Uint8Array(count);

    // Photos repeat most colours, so remember the answer for recent ones.
    const known = new Int32Array(CACHE).fill(-1);
    const answers = new Float32Array(CACHE);

    for (let i = 0; i < count; i += 1) {
      const offset = i * 4;
      if (pixels[offset + 3] === 0) continue;
      const r = pixels[offset],
        g = pixels[offset + 1],
        b = pixels[offset + 2];
      const color = (r << 16) | (g << 8) | b;
      const slot = (Math.imul(color, 0x9e3779b1) >>> 16) & (CACHE - 1);
      if (known[slot] !== color) {
        known[slot] = color;
        answers[slot] = removalAmount(
          labDistance(rgbToLab(r, g, b), target),
          pass.tolerance,
          pass.softness,
        );
      }
      const amount = answers[slot];
      amounts[i] = amount;
      if (amount > 0) candidates[i] = 1;
    }

    const allowed =
      pass.mode === 'connected'
        ? collectConnectedCandidates(candidates, width, height)
        : candidates;

    for (let i = 0; i < count; i += 1) {
      if (allowed[i] === 0) continue;
      const alphaOffset = i * 4 + 3;
      pixels[alphaOffset] = Math.round(
        pixels[alphaOffset] * (1 - clamp01(amounts[i])),
      );
    }
  }

  return next;
}

export const colorKeyOp: RasterOpHandler<ColorKeyParams> = {
  kind: COLOR_KEY_OP,
  apply: (imageData, params) =>
    removeBackgroundFromImageData(imageData, [{ id: '', ...params }]),
};

export function colorKeyOpsFromPasses(
  passes: ImageBackgroundRemovalPass[],
): RasterEditOp<ColorKeyParams>[] {
  return passes.map(({ id, ...params }) => ({
    id,
    kind: COLOR_KEY_OP,
    params: structuredClone(params),
  }));
}

export function passesFromColorKeyOps(
  ops: RasterEditOp[],
): ImageBackgroundRemovalPass[] {
  return ops
    .filter(
      (op): op is RasterEditOp<ColorKeyParams> => op.kind === COLOR_KEY_OP,
    )
    .map((op) => ({ id: op.id, ...structuredClone(op.params) }));
}
