import { compute, modelPacks } from '@/lib/adapters';
import { RETOUCH_LIMITS } from '@/lib/schema/budgets';
import {
  blobToImageData,
  imageDataToPngBlob,
} from '@/editor/images/raster/rasterCodec';
import { PROVIDER_PRESETS } from '../aiSettings';
import {
  decodeApiImage,
  imagingKey,
  OPENAI_IMAGE_LABEL,
  OPENAI_IMAGE_MODEL,
  openAiPayload,
  requestImage,
} from './apiImage';
import { isOpenAiSize, OPENAI_SIZE } from './imageSize';
import { findManifest } from './bundledManifests';
import { registerImagingEngine, type ImagingEngine } from './engineRegistry';

export type RetouchEngine = ImagingEngine<
  { pixels: ImageData; mask: Uint8Array; prompt?: string },
  ImageData
>;
const side = RETOUCH_LIMITS.patch;
const common = {
  maxInputPixels: side * side,
  mask: true,
  prompt: false,
  output: 'image',
} as const;
export const localErase: RetouchEngine = {
  id: 'migan-local',
  label: 'MI-GAN',
  capability: 'inpaint',
  capabilities: { ...common, local: true, packId: 'migan' },
  async availability() {
    const pack = findManifest('migan');
    if (!pack || !modelPacks.read || !(await compute.capabilities()).wasmSimd)
      return { ready: false, reason: 'unsupported' };
    const status = await modelPacks.status(pack);
    return status === 'installed'
      ? { ready: true }
      : {
          ready: false,
          reason: status === 'unsupported' ? 'unsupported' : 'packNotInstalled',
        };
  },
  async run({ pixels, mask }, { signal, onProgress } = {}) {
    const pack = findManifest('migan');
    if (
      !pack ||
      !modelPacks.read ||
      pixels.width * pixels.height > common.maxInputPixels
    )
      throw Error('Model unavailable');
    const model = await modelPacks.read(pack);
    signal?.throwIfAborted();
    const gpu = (await compute.capabilities()).webgpu;
    return compute.run<import('../../compute/migan').InferenceInput, ImageData>(
      'inpaint.migan',
      { model, pixels, mask, gpu },
      {
        signal,
        onProgress: (p) => onProgress?.(p.fraction ?? 0),
        transfer: [model, pixels.data.buffer, mask.buffer as ArrayBuffer],
      },
    );
  },
};
const key = () => imagingKey('openai');
function apiEngine(fill: boolean): RetouchEngine {
  return {
    id: fill ? 'openai-fill' : 'openai-erase',
    label: OPENAI_IMAGE_LABEL,
    capability: fill ? 'generativeFill' : 'inpaint',
    capabilities: {
      ...common,
      // Brush edits send a square patch. Expanding a photo sends its own shape.
      maxInputPixels: fill ? OPENAI_SIZE.standardPixels : common.maxInputPixels,
      local: false,
      provider: 'openai',
      prompt: fill,
    },
    async availability() {
      return key() ? { ready: true } : { ready: false, reason: 'noKey' };
    },
    async run({ pixels, mask, prompt }, { signal, onProgress } = {}) {
      const apiKey = key();
      const { width, height } = pixels;
      if (
        !apiKey ||
        !isOpenAiSize(pixels) ||
        width * height > this.capabilities.maxInputPixels ||
        mask.length !== width * height ||
        (fill && !prompt?.trim())
      )
        throw Error('Image edit unavailable');
      const alpha = new ImageData(width, height);
      for (let i = 0; i < mask.length; i++) alpha.data[i * 4 + 3] = mask[i];
      const form = new FormData();
      form.append('model', OPENAI_IMAGE_MODEL);
      form.append('image', await imageDataToPngBlob(pixels), 'photo.png');
      form.append('mask', await imageDataToPngBlob(alpha), 'mask.png');
      form.append(
        'prompt',
        fill
          ? prompt!.trim().slice(0, RETOUCH_LIMITS.prompt)
          : 'Remove the masked object and seamlessly reconstruct the surrounding background. Keep everything else unchanged.',
      );
      form.append('size', `${width}x${height}`);
      form.append('output_format', 'png');
      onProgress?.(0.25);
      const reply = await requestImage(
        PROVIDER_PRESETS.openai.baseUrl + '/images/edits',
        { headers: { Authorization: 'Bearer ' + apiKey }, body: form },
        signal,
      );
      const image = await decodeApiImage(openAiPayload(reply));
      if (image.width !== width || image.height !== height)
        throw Error('Unexpected image size');
      return blobToImageData(image.blob);
    },
  };
}
export const apiErase = apiEngine(false);
export const apiFill = apiEngine(true);
for (const engine of [localErase, apiErase, apiFill])
  registerImagingEngine(engine);

const EXPAND_PROMPT =
  'Extend this photo beyond its edges into the transparent area. Continue the scene, perspective, lighting, grain and colors so no seam shows. Keep the existing photo unchanged. Do not add borders, frames or text.';
/** The fixed instruction always leads. User text only describes the new area. */
export function expandPrompt(text = ''): string {
  const extra = text.trim();
  return (
    EXPAND_PROMPT + (extra ? '\nIn the new area: ' + extra : '')
  ).slice(0, RETOUCH_LIMITS.prompt);
}
/** Room left for the user once the fixed instruction is added. */
export const EXPAND_PROMPT_LIMIT =
  RETOUCH_LIMITS.prompt - EXPAND_PROMPT.length - 32;
