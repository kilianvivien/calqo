import type { ImageLayer } from '@/lib/schema';

export function subjectSource(layer: ImageLayer) {
  const last = layer.rasterEdits?.at(-1);
  return last
    ? last.kind === 'cutout'
      ? last.source.assetId
      : undefined
    : layer.backgroundRemoval?.source.assetId;
}

/** Replace the subject in the original with background colour propagated
 * inward from both sides of each scanline. A vertical pass fills rows where
 * the subject spans the entire image. Only the narrow rim is ever revealed. */
export function fillBehindSubject(photo: ImageData, subject: ImageData) {
  const { width, height, data } = photo;
  if (width !== subject.width || height !== subject.height)
    throw Error('The cutout must have the same size as its source.');
  let count = 0;
  let left = width,
    right = 0;
  for (let i = 0; i < width * height; i++) {
    const a = i * 4 + 3;
    if (subject.data[a] > 4) {
      left = Math.min(left, i % width);
      right = Math.max(right, i % width);
      data[a] = 0;
      count++;
    }
  }
  if (!count || count === width * height) throw Error('No subject boundary.');
  const fill = (
    lines: number,
    length: number,
    step: number,
    stride: number,
  ) => {
    for (let line = 0; line < lines; line++) {
      const offset = (i: number) => 4 * (line * stride + i * step);
      let i = 0;
      while (i < length) {
        if (data[offset(i) + 3]) {
          i++;
          continue;
        }
        const start = i;
        while (i < length && !data[offset(i) + 3]) i++;
        if (start === 0 && i === length) continue;
        const a = offset(start ? start - 1 : i);
        const b = i === length ? a : offset(i);
        for (let j = start; j < i; j++) {
          const t = (j - start + 1) / (i - start + 1);
          for (let c = 0; c < 4; c++)
            data[offset(j) + c] = data[a + c] * (1 - t) + data[b + c] * t;
        }
      }
    }
  };
  fill(height, width, 1, width);
  fill(width, height, width, 1);
  // Never move more than 2% of the photo or 8% of the subject.
  return Math.min(0.02, (0.08 * (right - left + 1)) / width);
}
