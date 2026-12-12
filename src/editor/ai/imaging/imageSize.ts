/** Request sizes for GPT Image models. Both edges are multiples of 16, the
 * ratio is at most 3:1, and the pixel count stays inside the documented range.
 * Sizes above 2560×1440 are experimental, so only upscaling asks for them. */
export const OPENAI_SIZE = {
  step: 16,
  ratio: 3,
  edge: 3840,
  minPixels: 655_360,
  standardPixels: 2560 * 1440,
  maxPixels: 8_294_400,
} as const;

export interface PixelSize {
  width: number;
  height: number;
}

export function aspectRatio({ width, height }: PixelSize): number {
  return Math.max(width, height) / Math.min(width, height);
}

export function isOpenAiSize({ width, height }: PixelSize): boolean {
  const pixels = width * height;
  return (
    width > 0 &&
    height > 0 &&
    width % OPENAI_SIZE.step === 0 &&
    height % OPENAI_SIZE.step === 0 &&
    Math.max(width, height) <= OPENAI_SIZE.edge &&
    aspectRatio({ width, height }) <= OPENAI_SIZE.ratio &&
    pixels >= OPENAI_SIZE.minPixels &&
    pixels <= OPENAI_SIZE.maxPixels
  );
}

/** The valid size closest to the wanted one. Ratios beyond 3:1 are clamped, so
 * callers that need the exact shape must check `aspectRatio` first. */
export function openAiSize(
  wanted: PixelSize,
  maxPixels: number = OPENAI_SIZE.standardPixels,
): PixelSize {
  const { step, edge, ratio, minPixels } = OPENAI_SIZE;
  const portrait = wanted.height > wanted.width;
  let long = Math.max(wanted.width, wanted.height, 1);
  let short = Math.max(Math.min(wanted.width, wanted.height), long / ratio);
  const grow = Math.sqrt(minPixels / (long * short));
  const shrink = Math.min(Math.sqrt(maxPixels / (long * short)), edge / long);
  const scale = Math.min(shrink, Math.max(1, grow));
  const shape = short / long;
  // Round up to 3:1 so the ratio limit survives rounding.
  const side = (length: number) =>
    Math.max(
      Math.round((length * shape) / step) * step,
      Math.ceil(length / ratio / step) * step,
    );
  long = Math.min(edge, Math.round((long * scale) / step) * step);
  while (long * side(long) > maxPixels) long -= step;
  while (long * side(long) < minPixels) long += step;
  short = side(long);
  return portrait
    ? { width: short, height: long }
    : { width: long, height: short };
}

export const GEMINI_RATIOS = [
  '1:1',
  '1:4',
  '1:8',
  '2:3',
  '3:2',
  '3:4',
  '4:1',
  '4:3',
  '4:5',
  '5:4',
  '8:1',
  '9:16',
  '16:9',
  '21:9',
] as const;

/** Gemini accepts a fixed list of ratios. Compare on a log scale so portrait
 * and landscape errors weigh the same. */
export function geminiRatio({ width, height }: PixelSize): string {
  const distance = (value: string) => {
    const [w, h] = value.split(':').map(Number);
    return Math.abs(Math.log(w / h / (width / height)));
  };
  return GEMINI_RATIOS.reduce((best, value) =>
    distance(value) < distance(best) ? value : best,
  );
}

export function geminiImageSize({ width, height }: PixelSize) {
  const edge = Math.max(width, height);
  return edge <= 1024 ? '1K' : edge <= 2048 ? '2K' : '4K';
}

export const UPSCALE_FACTORS = [2, 4] as const;
export type UpscaleFactor = (typeof UPSCALE_FACTORS)[number];

/** Final size for an upscale, or null when a provider cannot deliver it. */
export function upscaleSize(
  source: PixelSize,
  factor: UpscaleFactor,
): PixelSize | null {
  const width = source.width * factor,
    height = source.height * factor;
  if (
    Math.max(width, height) > OPENAI_SIZE.edge ||
    width * height > OPENAI_SIZE.maxPixels ||
    aspectRatio(source) > OPENAI_SIZE.ratio
  )
    return null;
  return { width, height };
}

/** Margins that bring the photo to a ratio, split evenly between two sides. */
export function marginsForRatio(photo: PixelSize, ratio: number) {
  const width = Math.max(0, Math.round(photo.height * ratio) - photo.width);
  const height = Math.max(0, Math.round(photo.width / ratio) - photo.height);
  return {
    left: Math.floor(width / 2),
    right: Math.ceil(width / 2),
    top: Math.floor(height / 2),
    bottom: Math.ceil(height / 2),
  };
}
