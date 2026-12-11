import type { CutoutEdit } from '@/lib/schema';
import type { RasterOpHandler } from '../rasterPipeline';

// Replace fringe colour with the nearest more opaque interior sample.
// Read only the original pixels so the result is independent of scan order.
export function compositeSubject(
  image: ImageData,
  alpha: Uint8ClampedArray,
  decontaminate: boolean,
) {
  const { width, height, data } = image;
  if (alpha.length !== data.length) throw Error('Invalid alpha dimensions');
  const out = new ImageData(new Uint8ClampedArray(data), width, height);
  for (let i = 0; i < data.length; i += 4) {
    const a = alpha[i + 3];
    out.data[i + 3] = (data[i + 3] * a) / 255;
    if (!decontaminate || a === 0 || a === 255) continue;
    const x = (i / 4) % width,
      y = Math.floor(i / 4 / width);
    let best = i;
    for (let r = 1; r <= 16 && alpha[best + 3] < 250; r *= 2) {
      for (let dy = -r; dy <= r; dy += r)
        for (let dx = -r; dx <= r; dx += r) {
          if (x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= height)
            continue;
          const j = i + (dy * width + dx) * 4;
          if (data[j + 3] && alpha[j + 3] > alpha[best + 3]) best = j;
        }
    }
    for (let c = 0; c < 3; c++)
      out.data[i + c] =
        data[i + c] + (data[best + c] - data[i + c]) * (1 - a / 255);
  }
  return out;
}

export const cutoutOp: RasterOpHandler<CutoutEdit['params']> = {
  kind: 'cutout',
  async apply(image, params) {
    const { assetStorage } = await import('@/lib/adapters');
    const blob = await assetStorage.getAssetBlob(params.subject.assetId);
    if (!blob) throw Error('Subject mask missing');
    const bitmap = await createImageBitmap(blob);
    try {
      const { maskCanvas } = await import('@/editor/canvas/layerMask');
      const { width, height } = image;
      const canvas = maskCanvas(
        {
          kind: 'brush',
          feather: params.feather,
          maskStrokes: params.maskStrokes,
        },
        width,
        height,
        bitmap,
      );
      return compositeSubject(
        image,
        canvas.getContext('2d')!.getImageData(0, 0, width, height).data,
        params.decontaminate,
      );
    } finally {
      bitmap.close();
    }
  },
};
