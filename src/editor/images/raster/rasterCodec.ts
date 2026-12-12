import { assertRasterBudget } from '@/lib/schema/budgets';
/** Browser decode/encode helpers for the raster pipeline. They need a DOM
 * canvas; the compute adapter (§4.2) will add an OffscreenCanvas worker path. */

export async function blobToImage(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob);
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to load image asset.'));
    };
    image.src = url;
  });
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to encode transparent PNG.'));
    }, 'image/png');
  });
}

export async function blobToImageData(blob: Blob): Promise<ImageData> {
  const image = await blobToImage(blob);
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  assertRasterBudget(width, height, 1);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D is unavailable.');
  ctx.drawImage(image, 0, 0, width, height);
  return ctx.getImageData(0, 0, width, height);
}

export async function imageDataToPngBlob(imageData: ImageData): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = imageData.width;
  canvas.height = imageData.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D is unavailable.');
  ctx.putImageData(imageData, 0, 0);
  return canvasToPngBlob(canvas);
}
