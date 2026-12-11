import { compute, modelPacks } from '@/lib/adapters';
import { RETOUCH_LIMITS } from '@/lib/schema/budgets';
import {
  blobToImageData,
  imageDataToPngBlob,
} from '@/editor/images/raster/rasterCodec';
import { aiSettingsStore, PROVIDER_PRESETS } from '../aiSettings';
import { createDeadline } from '../completion';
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
const key = () =>
  aiSettingsStore.getState().settings.providers.openai.apiKey.trim();
function apiEngine(fill: boolean): RetouchEngine {
  return {
    id: fill ? 'openai-fill' : 'openai-erase',
    label: 'OpenAI · GPT Image 2',
    capability: fill ? 'generativeFill' : 'inpaint',
    capabilities: { ...common, local: false, provider: 'openai', prompt: fill },
    async availability() {
      return key() ? { ready: true } : { ready: false, reason: 'noKey' };
    },
    async run({ pixels, mask, prompt }, { signal, onProgress } = {}) {
      const apiKey = key();
      if (
        !apiKey ||
        pixels.width !== side ||
        pixels.height !== side ||
        mask.length !== side * side ||
        (fill && !prompt?.trim())
      )
        throw Error('Image edit unavailable');
      const alpha = new ImageData(side, side);
      for (let i = 0; i < mask.length; i++) alpha.data[i * 4 + 3] = mask[i];
      const form = new FormData();
      form.append('model', 'gpt-image-2');
      form.append('image', await imageDataToPngBlob(pixels), 'photo.png');
      form.append('mask', await imageDataToPngBlob(alpha), 'mask.png');
      form.append(
        'prompt',
        fill
          ? prompt!.trim().slice(0, RETOUCH_LIMITS.prompt)
          : 'Remove the masked object and seamlessly reconstruct the surrounding background. Keep everything else unchanged.',
      );
      form.append('size', '1024x1024');
      form.append('output_format', 'png');
      const deadline = createDeadline(signal, 180000, 180000);
      try {
        onProgress?.(0.25);
        const response = await fetch(
          PROVIDER_PRESETS.openai.baseUrl + '/images/edits',
          {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + apiKey },
            body: form,
            signal: deadline.signal,
            redirect: 'error',
          },
        );
        if (!response.ok) throw Error('Image edit failed');
        const encoded = (await response.json()).data?.[0]?.b64_json;
        if (typeof encoded !== 'string' || encoded.length > 16 * 1024 * 1024)
          throw Error('Invalid image');
        const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
        const header = new DataView(bytes.buffer);
        if (
          header.getUint32(0) !== 0x89504e47 ||
          header.getUint32(16) !== side ||
          header.getUint32(20) !== side
        )
          throw Error('Invalid PNG');
        return await blobToImageData(new Blob([bytes], { type: 'image/png' }));
      } finally {
        deadline.dispose();
      }
    },
  };
}
export const apiErase = apiEngine(false);
export const apiFill = apiEngine(true);
for (const engine of [localErase, apiErase, apiFill])
  registerImagingEngine(engine);
