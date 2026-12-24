import { INTERCHANGE_LIMITS as LIMITS } from '@/lib/schema/budgets';
import { DesignReadError, type Fetched, type Matrix } from './model';

export function canvasOf(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  if (canvas.width * canvas.height > LIMITS.imagePixels)
    throw new DesignReadError('tooLarge');
  return canvas;
}

export function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => {
      canvas.width = canvas.height = 0;
      if (blob) resolve(blob);
      else reject(new DesignReadError('tooLarge'));
    }, 'image/png'),
  );
}

async function loadImage(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** A picture drawn at a pixel size, as PNG. */
export async function drawToBlob(
  blob: Blob,
  width: number,
  height: number,
): Promise<Fetched> {
  const canvas = canvasOf(width, height);
  const size = { width: canvas.width, height: canvas.height };
  canvas
    .getContext('2d')!
    .drawImage(await loadImage(blob), 0, 0, size.width, size.height);
  return { blob: await canvasBlob(canvas), ...size };
}

/** Bake a mirrored or skewed placement into the pixels, because a layer box
 * can only be moved, scaled and turned. */
export async function bakeMatrix(
  blob: Blob,
  width: number,
  height: number,
  m: Matrix,
): Promise<Fetched & { box: { x: number; y: number; w: number; h: number } }> {
  const xs = [0, width * m[0], height * m[2], width * m[0] + height * m[2]];
  const ys = [0, width * m[1], height * m[3], width * m[1] + height * m[3]];
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  const w = Math.max(...xs) - x;
  const h = Math.max(...ys) - y;
  // Keep the picture's own detail, within reason.
  const detail = Math.min(
    4096 / Math.max(w, h),
    Math.max(1, 1 / Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]))),
  );
  const canvas = canvasOf(w * detail, h * detail);
  const context = canvas.getContext('2d')!;
  context.scale(canvas.width / w, canvas.height / h);
  context.transform(m[0], m[1], m[2], m[3], -x, -y);
  context.drawImage(await loadImage(blob), 0, 0, width, height);
  const size = { width: canvas.width, height: canvas.height };
  return {
    blob: await canvasBlob(canvas),
    ...size,
    box: { x: x + m[4], y: y + m[5], w, h },
  };
}

/** Cut a canvas to what is painted on it. Null when that is nothing. */
export function cropToInk(source: HTMLCanvasElement) {
  const { width, height } = source;
  const context = source.getContext('2d', { willReadFrequently: true })!;
  const { data } = context.getImageData(0, 0, width, height);
  let [left, top, right, bottom] = [width, height, -1, -1];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (data[(y * width + x) * 4 + 3]) {
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        bottom = y;
      }
  if (right < 0) return null;
  const box = { x: left, y: top, w: right - left + 1, h: bottom - top + 1 };
  const canvas = canvasOf(box.w, box.h);
  canvas
    .getContext('2d')!
    .drawImage(source, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
  return { canvas, box };
}
