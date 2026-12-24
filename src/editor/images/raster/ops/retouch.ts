import type { RetouchEdit, RetouchStroke } from '@/lib/schema';
import { RETOUCH_LIMITS as limits } from '@/lib/schema/budgets';
import { blobToImageData } from '../rasterCodec';

type Clone = Extract<RetouchEdit, { kind: 'clone' }>['params'];
type Patch = Extract<RetouchEdit, { kind: 'inpaint' }>['params'];

export function surface(width: number, height: number) {
  const canvas =
    typeof OffscreenCanvas === 'undefined'
      ? document.createElement('canvas')
      : new OffscreenCanvas(width, height);
  canvas.width = width;
  canvas.height = height;
  return canvas.getContext('2d', { willReadFrequently: true })!;
}
export function paintRetouch(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  strokes: RetouchStroke[],
  width: number,
  height: number,
) {
  ctx.lineCap = ctx.lineJoin = 'round';
  for (const { coordinates: p, diameter } of strokes) {
    ctx.lineWidth = diameter;
    ctx.beginPath();
    ctx.moveTo(p[0] * width, p[1] * height);
    if (p.length === 2) {
      ctx.beginPath();
      ctx.arc(p[0] * width, p[1] * height, diameter / 2, 0, Math.PI * 2);
      ctx.fillStyle = ctx.strokeStyle;
      ctx.fill();
      continue;
    }
    for (let i = 2; i < p.length; i += 2)
      ctx.lineTo(p[i] * width, p[i + 1] * height);
    ctx.stroke();
  }
}

// Derive the same square context on replay, including for edge strokes.
// Keep padding outside narrow photos transparent and never resize the source.
export function region({ width, height }: ImageData, strokes: RetouchStroke[]) {
  let left = width,
    top = height,
    right = 0,
    bottom = 0;
  for (const { coordinates: p, diameter } of strokes) {
    const r = diameter / 2 + 1;
    for (let i = 0; i < p.length; i += 2) {
      const x = p[i] * width,
        y = p[i + 1] * height;
      left = Math.min(left, x - r);
      top = Math.min(top, y - r);
      right = Math.max(right, x + r);
      bottom = Math.max(bottom, y + r);
    }
  }
  left = Math.max(0, Math.floor(left));
  top = Math.max(0, Math.floor(top));
  right = Math.min(width, Math.ceil(right));
  bottom = Math.min(height, Math.ceil(bottom));
  const side = Math.min(
    Math.max(width, height),
    Math.max(128, Math.ceil(1.6 * Math.max(right - left, bottom - top))),
  );
  const start = (center: number, length: number) =>
    Math.max(0, Math.min(length - side, Math.round(center - side / 2)));
  return {
    left,
    top,
    right,
    bottom,
    side,
    x: start((left + right) / 2, width),
    y: start((top + bottom) / 2, height),
  };
}
export function preparePatch(image: ImageData, strokes: RetouchStroke[]) {
  const { x, y, side } = region(image, strokes);
  const size = limits.patch,
    scale = size / side;
  const ctx = surface(size, size);
  ctx.scale(scale, scale);
  ctx.translate(-x, -y);
  paintRetouch(ctx, strokes, image.width, image.height);
  const alpha = ctx.getImageData(0, 0, size, size).data;
  const mask = new Uint8Array(size * size);
  for (let i = 0; i < mask.length; i++) mask[i] = alpha[i * 4 + 3] ? 0 : 255;
  if (!mask.includes(0) || !mask.includes(255))
    throw Error('Insufficient surrounding pixels');
  ctx.clearRect(x, y, side, side);
  const tile = surface(limits.tile, limits.tile);
  for (let j = y; j < Math.min(y + side, image.height); j += limits.tile)
    for (let i = x; i < Math.min(x + side, image.width); i += limits.tile) {
      const w = Math.min(limits.tile, image.width - i, x + side - i),
        h = Math.min(limits.tile, image.height - j, y + side - j);
      tile.putImageData(image, -i, -j, i, j, w, h);
      ctx.drawImage(tile.canvas, 0, 0, w, h, i, j, w, h);
    }
  return { pixels: ctx.getImageData(0, 0, size, size), mask };
}

const directions = [
  [1, 0],
  [0, 1],
  [1, 1],
  [1, -1],
];
// Interpolate between unpainted samples across the stroke. Prefer the
// direction with the smallest colour discontinuity to continue nearby edges.
export function heal(
  data: Uint8ClampedArray,
  out: Uint8ClampedArray,
  index: number,
  width: number,
  height: number,
  x: number,
  y: number,
  alpha: Uint8ClampedArray,
  stride: number,
  center: number,
  halo: number,
  amount: number,
) {
  let best = Infinity,
    a = -1,
    b = -1,
    mix = 0;
  for (const [dx, dy] of directions) {
    let first = -1,
      distance = 0;
    for (const sign of [-1, 1]) {
      for (let r = 1; r <= halo; r = Math.min(halo, r * 2)) {
        const sx = x + sign * dx * r,
          sy = y + sign * dy * r;
        if (sx < 0 || sy < 0 || sx >= width || sy >= height) break;
        if (!alpha[center + sign * (dx + dy * stride) * r * 4]) {
          const sample = (sy * width + sx) * 4;
          if (a < 0) a = b = sample;
          if (first < 0) {
            first = sample;
            distance = r;
          } else {
            let score = r + distance;
            for (let c = 0; c < 4; c++)
              score += Math.abs(data[first + c] - data[sample + c]);
            if (score < best) {
              best = score;
              a = first;
              b = sample;
              mix = distance / (distance + r);
            }
          }
          break;
        }
        if (r === halo) break;
      }
    }
  }
  if (a >= 0)
    for (let c = 0; c < 4; c++)
      out[index + c] +=
        amount *
        (data[a + c] * (1 - mix) + data[b + c] * mix - data[index + c]);
}

export function compositeRetouch(
  image: ImageData,
  strokes: RetouchStroke[],
  clone?: Clone,
  patch?: ImageData,
) {
  const { width, height, data } = image;
  const out = new ImageData(new Uint8ClampedArray(data), width, height);
  const bounds = region(image, strokes);
  const halo = clone || patch ? 0 : strokes[0].diameter + 2;
  const dx = Math.round((clone?.dx ?? 0) * width),
    dy = Math.round((clone?.dy ?? 0) * height);
  const source = patch ? surface(patch.width, patch.height) : null;
  if (patch) source!.putImageData(patch, 0, 0);
  const tile = surface(limits.tile + 2 * halo, limits.tile + 2 * halo);
  for (let top = bounds.top; top < bounds.bottom; top += limits.tile)
    for (let left = bounds.left; left < bounds.right; left += limits.tile) {
      const w = Math.min(limits.tile, bounds.right - left),
        h = Math.min(limits.tile, bounds.bottom - top),
        stride = w + 2 * halo;
      tile.clearRect(0, 0, stride, h + 2 * halo);
      tile.save();
      tile.translate(halo - left, halo - top);
      paintRetouch(tile, strokes, width, height);
      tile.restore();
      const alpha = tile.getImageData(0, 0, stride, h + 2 * halo).data;
      if (source) {
        tile.clearRect(0, 0, w, h);
        tile.drawImage(
          source.canvas,
          bounds.x - left,
          bounds.y - top,
          bounds.side,
          bounds.side,
        );
      }
      const replacement = source ? tile.getImageData(0, 0, w, h).data : data;
      for (let j = 0; j < h; j++)
        for (let i = 0; i < w; i++) {
          const center = ((j + halo) * stride + i + halo) * 4 + 3,
            amount = alpha[center] / 255;
          if (!amount) continue;
          const x = i + left,
            y = j + top,
            index = (y * width + x) * 4;
          if (!clone && !source) {
            heal(
              data,
              out.data,
              index,
              width,
              height,
              x,
              y,
              alpha,
              stride,
              center,
              halo,
              amount,
            );
            continue;
          }
          if (x + dx < 0 || y + dy < 0 || x + dx >= width || y + dy >= height)
            continue;
          const from = source ? (j * w + i) * 4 : index + (dy * width + dx) * 4;
          for (let c = 0; c < 4; c++)
            out.data[index + c] +=
              amount *
              (clone?.opacity ?? 1) *
              (replacement[from + c] - data[index + c]);
        }
    }
  return out;
}

export async function replayPatch(image: ImageData, params: Patch) {
  const { assetStorage } = await import('@/lib/adapters');
  const blob = await assetStorage.getAssetBlob(params.patch.assetId);
  if (!blob) throw Error('Missing retouch patch');
  return compositeRetouch(
    image,
    params.strokes,
    undefined,
    await blobToImageData(blob),
  );
}
export function applyHeal(image: ImageData, params: RetouchStroke) {
  return compositeRetouch(image, [params]);
}
export function applyClone(image: ImageData, params: Clone) {
  return compositeRetouch(image, [params], params);
}
