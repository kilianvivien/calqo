import { DOCUMENT_LIMITS, RETOUCH_LIMITS } from '@/lib/schema/budgets';
import { aiSettingsStore, PROVIDER_PRESETS } from '../aiSettings';
import {
  blobToBase64,
  decodeApiImage,
  GEMINI_IMAGE_LABEL,
  GEMINI_IMAGE_MODEL,
  geminiPayload,
  imagingKey,
  OPENAI_IMAGE_LABEL,
  OPENAI_IMAGE_MODEL,
  openAiPayload,
  requestImage,
  type ApiImage,
} from './apiImage';
import { registerImagingEngine, type ImagingEngine } from './engineRegistry';
import {
  aspectRatio,
  geminiImageSize,
  geminiRatio,
  OPENAI_SIZE,
  openAiSize,
  type PixelSize,
} from './imageSize';
import { useImagingStore } from './imagingStore';

/** API-only image generation and upscaling (roadmap-1.0 B10). Nothing here
 * runs without an explicit click in the tool that calls it. */

export type GenerationEngine = ImagingEngine<
  { prompt: string } & PixelSize,
  ApiImage
>;
export type UpscaleEngine = ImagingEngine<
  { blob: Blob; source: PixelSize; target: PixelSize },
  ApiImage
>;

const generation = {
  local: false,
  maxInputPixels: DOCUMENT_LIMITS.rasterPixels,
  mask: false,
  prompt: true,
  output: 'image',
} as const;
const upscaling = {
  ...generation,
  prompt: false,
  maxInputPixels: OPENAI_SIZE.maxPixels,
} as const;

function keyed(provider: 'openai' | 'gemini') {
  return async () =>
    imagingKey(provider)
      ? ({ ready: true } as const)
      : ({ ready: false, reason: 'noKey' } as const);
}

function cleanPrompt(prompt: string): string {
  const text = prompt.trim().slice(0, RETOUCH_LIMITS.prompt);
  if (!text) throw Error('Missing prompt');
  return text;
}

async function gemini(
  parts: unknown[],
  imageConfig: Record<string, string>,
  signal?: AbortSignal,
): Promise<ApiImage> {
  const key = imagingKey('gemini');
  if (!key) throw Error('Missing key');
  const reply = await requestImage(
    `${PROVIDER_PRESETS.gemini.baseUrl}/models/${GEMINI_IMAGE_MODEL}:generateContent`,
    {
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: {
          responseModalities: ['TEXT', 'IMAGE'],
          imageConfig,
        },
      }),
    },
    signal,
  );
  return decodeApiImage(geminiPayload(reply));
}

export const openAiGeneration: GenerationEngine = {
  id: 'openai-generate',
  capability: 'imageGeneration',
  label: OPENAI_IMAGE_LABEL,
  capabilities: { ...generation, provider: 'openai' },
  availability: keyed('openai'),
  async run({ prompt, ...wanted }, { signal } = {}) {
    const key = imagingKey('openai');
    if (!key) throw Error('Missing key');
    const { width, height } = openAiSize(wanted);
    const reply = await requestImage(
      PROVIDER_PRESETS.openai.baseUrl + '/images/generations',
      {
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + key,
        },
        body: JSON.stringify({
          model: OPENAI_IMAGE_MODEL,
          prompt: cleanPrompt(prompt),
          size: `${width}x${height}`,
          output_format: 'png',
          n: 1,
        }),
      },
      signal,
    );
    return decodeApiImage(openAiPayload(reply));
  },
};

export const geminiGeneration: GenerationEngine = {
  id: 'gemini-generate',
  capability: 'imageGeneration',
  label: GEMINI_IMAGE_LABEL,
  capabilities: { ...generation, provider: 'gemini' },
  availability: keyed('gemini'),
  async run({ prompt, ...wanted }, { signal } = {}) {
    return gemini(
      [{ text: cleanPrompt(prompt) }],
      { aspectRatio: geminiRatio(wanted), imageSize: geminiImageSize(wanted) },
      signal,
    );
  },
};

/** Self-hosted open models behind an OpenAI-compatible endpoint. The key is
 * optional because local servers often have none. */
export const customGeneration: GenerationEngine = {
  id: 'custom-generate',
  capability: 'imageGeneration',
  label: PROVIDER_PRESETS.custom.label,
  capabilities: { ...generation, provider: 'custom' },
  async availability() {
    const { baseUrl } = aiSettingsStore.getState().settings.providers.custom;
    return baseUrl.trim() && useImagingStore.getState().customModel.trim()
      ? { ready: true }
      : { ready: false, reason: 'noKey' };
  },
  async run({ prompt, ...wanted }, { signal } = {}) {
    const { baseUrl } = aiSettingsStore.getState().settings.providers.custom;
    const model = useImagingStore.getState().customModel.trim();
    const key = imagingKey('custom');
    if (!baseUrl.trim() || !model) throw Error('Missing endpoint');
    const { width, height } = openAiSize(wanted);
    const reply = await requestImage(
      baseUrl.trim().replace(/\/+$/, '') + '/images/generations',
      {
        headers: {
          'Content-Type': 'application/json',
          ...(key ? { Authorization: 'Bearer ' + key } : {}),
        },
        body: JSON.stringify({
          model,
          prompt: cleanPrompt(prompt),
          size: `${width}x${height}`,
          response_format: 'b64_json',
          n: 1,
        }),
      },
      signal,
    );
    return decodeApiImage(openAiPayload(reply));
  },
};

const UPSCALE_PROMPT =
  'Reproduce this exact image at a higher resolution. Keep the framing, composition, faces, text, colors and every object unchanged. Sharpen real detail only. Do not add, remove, crop or restyle anything.';

/** A provider that reframed the photo would misplace the crop and layout. */
function assertSameShape(image: ApiImage, target: PixelSize): ApiImage {
  const drift =
    (image.width / image.height) * (target.height / target.width) - 1;
  if (Math.abs(drift) > 0.04) throw Error('Unexpected image shape');
  return image;
}
function checkUpscale(source: PixelSize, target: PixelSize) {
  if (
    aspectRatio(source) > OPENAI_SIZE.ratio ||
    target.width * target.height > OPENAI_SIZE.maxPixels
  )
    throw Error('Unsupported size');
}

export const openAiUpscale: UpscaleEngine = {
  id: 'openai-upscale',
  capability: 'upscale',
  label: OPENAI_IMAGE_LABEL,
  capabilities: { ...upscaling, provider: 'openai' },
  availability: keyed('openai'),
  async run({ blob, source, target }, { signal } = {}) {
    const key = imagingKey('openai');
    if (!key) throw Error('Missing key');
    checkUpscale(source, target);
    const { width, height } = openAiSize(target, OPENAI_SIZE.maxPixels);
    const form = new FormData();
    form.append('model', OPENAI_IMAGE_MODEL);
    form.append('image', blob, 'photo.png');
    form.append('prompt', UPSCALE_PROMPT);
    form.append('size', `${width}x${height}`);
    form.append('output_format', 'png');
    const reply = await requestImage(
      PROVIDER_PRESETS.openai.baseUrl + '/images/edits',
      { headers: { Authorization: 'Bearer ' + key }, body: form },
      signal,
    );
    const image = await decodeApiImage(openAiPayload(reply));
    if (image.width < width) throw Error('Image was not enlarged');
    return assertSameShape(image, target);
  },
};

export const geminiUpscale: UpscaleEngine = {
  id: 'gemini-upscale',
  capability: 'upscale',
  label: GEMINI_IMAGE_LABEL,
  capabilities: { ...upscaling, provider: 'gemini' },
  availability: keyed('gemini'),
  async run({ blob, source, target }, { signal } = {}) {
    checkUpscale(source, target);
    // Without an aspect ratio, Gemini keeps the shape of the input image.
    const image = await gemini(
      [
        { inlineData: { mimeType: blob.type, data: await blobToBase64(blob) } },
        { text: UPSCALE_PROMPT },
      ],
      { imageSize: geminiImageSize(target) },
      signal,
    );
    if (image.width <= source.width) throw Error('Image was not enlarged');
    return assertSameShape(image, target);
  },
};

export const GENERATION_ENGINES = [
  openAiGeneration,
  geminiGeneration,
  customGeneration,
];
export const UPSCALE_ENGINES = [openAiUpscale, geminiUpscale];
for (const engine of [...GENERATION_ENGINES, ...UPSCALE_ENGINES])
  registerImagingEngine(engine);
