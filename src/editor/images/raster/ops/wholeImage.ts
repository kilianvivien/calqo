import type { RetouchEdit } from '@/lib/schema';
import { assertRasterBudget } from '@/lib/schema/budgets';
import type { Margins } from '../imageGeometry';
import { blobToImageData } from '../rasterCodec';
import { surface } from './retouch';

type Expand = Extract<RetouchEdit, { kind: 'expand' }>['params'];
type Upscale = Extract<RetouchEdit, { kind: 'upscale' }>['params'];
interface Size {
  width: number;
  height: number;
}

function resample(image: ImageData, { width, height }: Size): ImageData {
  if (image.width === width && image.height === height) return image;
  const source = surface(image.width, image.height);
  source.putImageData(image, 0, 0);
  const ctx = surface(width, height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source.canvas, 0, 0, width, height);
  return ctx.getImageData(0, 0, width, height);
}

/** The photo on its larger canvas at the size the provider accepts. The mask
 * is 0 where the provider may paint and 255 over the photo. */
export function prepareExpand(
  image: ImageData,
  margins: Margins,
  request: Size,
) {
  const scaleX = request.width / (image.width + margins.left + margins.right),
    scaleY = request.height / (image.height + margins.top + margins.bottom);
  const left = Math.round(margins.left * scaleX),
    top = Math.round(margins.top * scaleY);
  const right = Math.round((margins.left + image.width) * scaleX),
    bottom = Math.round((margins.top + image.height) * scaleY);
  const source = surface(image.width, image.height);
  source.putImageData(image, 0, 0);
  const ctx = surface(request.width, request.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source.canvas, left, top, right - left, bottom - top);
  const mask = new Uint8Array(request.width * request.height);
  for (let y = top; y < bottom; y++)
    mask.fill(255, y * request.width + left, y * request.width + right);
  if (!mask.includes(0) || !mask.includes(255)) throw Error('Nothing to fill');
  return {
    pixels: ctx.getImageData(0, 0, request.width, request.height),
    mask,
  };
}

/** Moving average that ignores transparent edge pixels. */
function smooth(values: Float32Array, weights: Uint8Array, radius: number) {
  const count = weights.length,
    out = new Float32Array(values.length);
  const sum = [0, 0, 0];
  let total = 0;
  const add = (i: number, sign: number) => {
    if (i < 0 || i >= count || !weights[i]) return;
    total += sign;
    for (let c = 0; c < 3; c++) sum[c] += sign * values[i * 3 + c];
  };
  for (let i = 0; i < radius; i++) add(i, 1);
  for (let i = 0; i < count; i++) {
    add(i + radius, 1);
    add(i - radius - 1, -1);
    if (total) for (let c = 0; c < 3; c++) out[i * 3 + c] = sum[c] / total;
  }
  return out;
}

/** Photo pixels stay byte-identical. Providers repaint the kept area with a
 * slight colour shift, so measure that shift along each edge of the photo and
 * remove it from the new pixels, fading out with distance. */
export function compositeExpand(
  image: ImageData,
  margins: Margins,
  patch: ImageData,
): ImageData {
  const { width, height, data } = image;
  const { left, top } = margins;
  const outWidth = width + left + margins.right,
    outHeight = height + top + margins.bottom;
  assertRasterBudget(outWidth, outHeight, 1);
  const scaled = resample(patch, { width: outWidth, height: outHeight });
  const out =
    scaled === patch
      ? new ImageData(new Uint8ClampedArray(patch.data), outWidth, outHeight)
      : scaled;
  const reach = Math.max(8, Math.round(Math.min(width, height) * 0.15));
  const radius = Math.max(2, Math.round(Math.min(width, height) * 0.02));
  function shift(length: number, at: (i: number) => [number, number]) {
    const values = new Float32Array(length * 3),
      weights = new Uint8Array(length);
    for (let i = 0; i < length; i++) {
      const [x, y] = at(i);
      const from = (y * width + x) * 4,
        to = ((y + top) * outWidth + x + left) * 4;
      if (data[from + 3] < 255) continue;
      weights[i] = 1;
      for (let c = 0; c < 3; c++)
        values[i * 3 + c] = data[from + c] - out.data[to + c];
    }
    return smooth(values, weights, radius);
  }
  const edges = {
    left: shift(height, (i) => [0, i]),
    right: shift(height, (i) => [width - 1, i]),
    top: shift(width, (i) => [i, 0]),
    bottom: shift(width, (i) => [i, height - 1]),
  };
  for (let y = 0; y < outHeight; y++) {
    const row = y - top;
    const dy = row < 0 ? -row : row >= height ? row - height + 1 : 0;
    for (let x = 0; x < outWidth; x++) {
      const column = x - left;
      const dx =
        column < 0 ? -column : column >= width ? column - width + 1 : 0;
      if (!dx && !dy) {
        x = left + width - 1;
        continue;
      }
      const fade = 1 - Math.hypot(dx, dy) / reach;
      if (fade <= 0) continue;
      const side = column < 0 ? edges.left : edges.right;
      const end = row < 0 ? edges.top : edges.bottom;
      const i = Math.max(0, Math.min(height - 1, row)) * 3,
        j = Math.max(0, Math.min(width - 1, column)) * 3;
      // Corners blend both edges so the correction stays continuous.
      const mix = dx / (dx + dy);
      const index = (y * outWidth + x) * 4;
      for (let c = 0; c < 3; c++)
        out.data[index + c] +=
          fade * (side[i + c] * mix + end[j + c] * (1 - mix));
    }
  }
  for (let y = 0; y < height; y++)
    out.data.set(
      data.subarray(y * width * 4, (y + 1) * width * 4),
      ((y + top) * outWidth + left) * 4,
    );
  return out;
}

export function isOpaque({ data }: ImageData): boolean {
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return false;
  return true;
}

/** Providers drop transparency, so the source outline is applied again. */
export function compositeUpscale(
  image: ImageData,
  size: Size,
  patch: ImageData,
): ImageData {
  assertRasterBudget(size.width, size.height, 1);
  const result = resample(patch, size);
  const out = new ImageData(
    new Uint8ClampedArray(result.data),
    size.width,
    size.height,
  );
  if (isOpaque(image)) {
    for (let i = 3; i < out.data.length; i += 4) out.data[i] = 255;
    return out;
  }
  const alpha = resample(image, size).data;
  for (let i = 3; i < out.data.length; i += 4) out.data[i] = alpha[i];
  return out;
}

/** White behind transparent pixels, because an alpha channel means "edit here"
 * to some providers. */
export function flattenPhoto(image: ImageData): ImageData {
  if (isOpaque(image)) return image;
  const out = new ImageData(image.width, image.height);
  for (let i = 0; i < image.data.length; i += 4) {
    const a = image.data[i + 3] / 255;
    for (let c = 0; c < 3; c++)
      out.data[i + c] = image.data[i + c] * a + 255 * (1 - a);
    out.data[i + 3] = 255;
  }
  return out;
}

async function loadPatch(assetId: string): Promise<ImageData> {
  const { assetStorage } = await import('@/lib/adapters');
  const blob = await assetStorage.getAssetBlob(assetId);
  if (!blob) throw Error('Missing image patch');
  return blobToImageData(blob);
}
/** The saved patch only fits the photo it was made from. */
function checkSource(image: ImageData, params: Expand | Upscale) {
  if (
    image.width !== params.sourceWidth ||
    image.height !== params.sourceHeight
  )
    throw Error('Unexpected photo size');
}
export async function replayExpand(image: ImageData, params: Expand) {
  checkSource(image, params);
  return compositeExpand(image, params, await loadPatch(params.patch.assetId));
}
export async function replayUpscale(image: ImageData, params: Upscale) {
  checkSource(image, params);
  return compositeUpscale(image, params, await loadPatch(params.patch.assetId));
}
