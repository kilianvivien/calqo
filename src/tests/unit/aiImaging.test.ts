import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { aiSettingsStore } from '@/editor/ai/aiSettings';
import {
  customGeneration,
  geminiGeneration,
  openAiGeneration,
} from '@/editor/ai/imaging/generationEngines';
import {
  GEMINI_RATIOS,
  geminiRatio,
  isOpenAiSize,
  marginsForRatio,
  OPENAI_SIZE,
  openAiSize,
  upscaleSize,
} from '@/editor/ai/imaging/imageSize';
import { useImagingStore } from '@/editor/ai/imaging/imagingStore';
import {
  EXPAND_PROMPT_LIMIT,
  expandPrompt,
} from '@/editor/ai/imaging/retouchEngines';
import { decodeApiImage } from '@/editor/ai/imaging/apiImage';
import {
  expandGeometry,
  revertGeometry,
  scaleCrop,
} from '@/editor/images/raster/imageGeometry';
import { hasRasterOp, resetImageEditState } from '@/editor/images/raster';
import { collectAssetUsage } from '@/editor/assets/missingAssets';
import { remapProjectAssetIds } from '@/editor/assets/assetRemap';
import { canDowngradeToV1 } from '@/lib/schema/migrations';
import {
  ARTBOARD_PRESETS,
  createDefaultProject,
  imageLayerSchema,
  retouchEditSchema,
  safeImportProject,
  type ImageLayer,
  type RetouchEdit,
} from '@/lib/schema';
import { RETOUCH_LIMITS } from '@/lib/schema/budgets';

const api = {
  patch: { assetId: 'patch' },
  engine: 'openai-fill',
  provider: 'openai',
  sourceWidth: 200,
  sourceHeight: 100,
};
const expand = (params: object = {}) =>
  retouchEditSchema.parse({
    id: 'e',
    kind: 'expand',
    source: { assetId: 'original' },
    params: { ...api, left: 100, top: 0, right: 0, bottom: 50, ...params },
  }) as Extract<RetouchEdit, { kind: 'expand' }>;
const upscale = () =>
  retouchEditSchema.parse({
    id: 'u',
    kind: 'upscale',
    source: { assetId: 'original' },
    params: { ...api, width: 400, height: 200 },
  });
const photo = (overrides: object = {}) =>
  imageLayerSchema.parse({
    id: 'photo',
    name: 'Photo',
    type: 'image',
    assetId: 'original',
    x: 10,
    y: 20,
    w: 400,
    h: 200,
    ...overrides,
  });
const box = ({ x, y, w, h }: ImageLayer) => [x, y, w, h].map(Math.round);

describe('provider image sizes', () => {
  it('always asks for a documented size, whatever the artboard', () => {
    const sizes = [
      ...Object.values(ARTBOARD_PRESETS),
      { width: 1, height: 1 },
      { width: 16384, height: 16 },
      { width: 100, height: 9000 },
      { width: 3000, height: 1000 },
      { width: 1000, height: 3001 },
      { width: 5000, height: 5000 },
    ];
    for (const size of sizes)
      for (const cap of [OPENAI_SIZE.standardPixels, OPENAI_SIZE.maxPixels]) {
        const result = openAiSize(size, cap);
        expect(isOpenAiSize(result), JSON.stringify([size, result])).toBe(true);
        expect(result.width * result.height).toBeLessThanOrEqual(cap);
      }
    for (const { width, height } of Object.values(ARTBOARD_PRESETS)) {
      const result = openAiSize({ width, height });
      expect(
        Math.abs(result.width / result.height / (width / height) - 1),
      ).toBeLessThan(0.03);
      expect(GEMINI_RATIOS).toContain(geminiRatio({ width, height }));
    }
    expect(geminiRatio(ARTBOARD_PRESETS.story)).toBe('9:16');
    expect(geminiRatio(ARTBOARD_PRESETS['ig-portrait'])).toBe('4:5');
  });

  it('keeps valid sizes valid across a dense sweep', () => {
    for (let width = 40; width < 9000; width += 137)
      for (let height = 40; height < 9000; height += 173)
        expect(isOpenAiSize(openAiSize({ width, height }))).toBe(true);
  });

  it('refuses upscales a provider cannot deliver', () => {
    expect(upscaleSize({ width: 800, height: 600 }, 4)).toEqual({
      width: 3200,
      height: 2400,
    });
    expect(upscaleSize({ width: 2000, height: 1000 }, 2)).toBeNull();
    expect(upscaleSize({ width: 400, height: 100 }, 2)).toBeNull();
    expect(upscaleSize({ width: 1920, height: 1920 }, 2)).toBeNull();
  });

  it('computes even margins for a target ratio', () => {
    expect(marginsForRatio({ width: 101, height: 100 }, 1)).toEqual({
      left: 0,
      right: 0,
      top: 0,
      bottom: 1,
    });
    expect(marginsForRatio({ width: 100, height: 100 }, 16 / 9)).toEqual({
      left: 39,
      right: 39,
      top: 0,
      bottom: 0,
    });
  });

  it('keeps the fixed expand instruction with the longest description', () => {
    const text = expandPrompt('x'.repeat(EXPAND_PROMPT_LIMIT));
    expect(text.length).toBeLessThanOrEqual(RETOUCH_LIMITS.prompt);
    expect(text).toMatch(/^Extend this photo/);
    expect(text.endsWith('x'.repeat(EXPAND_PROMPT_LIMIT))).toBe(true);
  });
});

describe('generation engines', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValue({ ok: false, status: 401 });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
    for (const id of ['openai', 'gemini', 'custom'] as const)
      aiSettingsStore
        .getState()
        .updateProviderConfig(id, { apiKey: '', baseUrl: '' });
    useImagingStore.setState({ customModel: '' });
  });
  const request = { prompt: ' a red fox ', width: 1080, height: 1920 };

  it('sends nothing without a key or an endpoint', async () => {
    for (const engine of [
      openAiGeneration,
      geminiGeneration,
      customGeneration,
    ]) {
      expect((await engine.availability()).ready).toBe(false);
      await expect(engine.run(request)).rejects.toThrow('Missing');
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('puts the key in a header and only the prompt and size in the body', async () => {
    for (const id of ['openai', 'gemini', 'custom'] as const)
      aiSettingsStore.getState().updateProviderConfig(id, {
        apiKey: 'fixture-only',
        baseUrl: 'http://localhost:9/v1/',
      });
    useImagingStore.setState({ customModel: 'flux' });
    for (const engine of [openAiGeneration, geminiGeneration, customGeneration])
      await expect(engine.run(request)).rejects.toThrow(
        'Image request failed (401)',
      );
    const calls = fetchMock.mock.calls.map(([url, init]) => ({
      url: String(url),
      headers: init.headers,
      redirect: init.redirect,
      body: JSON.parse(init.body),
    }));
    expect(JSON.stringify(calls.map((c) => [c.url, c.body]))).not.toContain(
      'fixture-only',
    );
    expect(calls.every((c) => c.redirect === 'error')).toBe(true);
    expect(calls[0]).toMatchObject({
      url: 'https://api.openai.com/v1/images/generations',
      headers: { Authorization: 'Bearer fixture-only' },
      body: { prompt: 'a red fox', n: 1 },
    });
    const [w, h] = calls[0].body.size.split('x').map(Number);
    expect(isOpenAiSize({ width: w, height: h })).toBe(true);
    expect(calls[1].headers).toMatchObject({
      'x-goog-api-key': 'fixture-only',
    });
    expect(calls[1].body.generationConfig.imageConfig).toEqual({
      aspectRatio: '9:16',
      imageSize: '2K',
    });
    expect(calls[2]).toMatchObject({
      url: 'http://localhost:9/v1/images/generations',
      body: { model: 'flux', response_format: 'b64_json' },
    });
  });

  it('never follows a returned address or accepts a non-image', async () => {
    aiSettingsStore
      .getState()
      .updateProviderConfig('openai', { apiKey: 'fixture-only' });
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ data: [{ url: 'https://example.test/a.png' }] }),
    });
    await expect(openAiGeneration.run(request)).rejects.toThrow(
      'Invalid image',
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await expect(decodeApiImage(btoa('<svg></svg>'))).rejects.toThrow(
      'Invalid image',
    );
  });
});

describe('expand and upscale edits', () => {
  it('registers replayable ops and bounds their parameters', () => {
    expect(hasRasterOp('expand') && hasRasterOp('upscale')).toBe(true);
    expect(() => expand({ left: 0, bottom: 0 })).toThrow();
    expect(() => expand({ left: -1 })).toThrow();
    expect(() => expand({ left: 16000, bottom: 16000 })).toThrow();
    expect(() => expand({ provider: 'custom' })).toThrow();
  });

  it('grows the box so the photo keeps its place, then restores it', () => {
    const layer = photo();
    expandGeometry(layer, { width: 200, height: 100 }, expand().params);
    expect(box(layer)).toEqual([-190, 20, 600, 300]);
    expect(layer.crop).toBeUndefined();
    revertGeometry(layer, expand());
    expect(box(layer)).toEqual([10, 20, 400, 200]);
    expect(layer.crop).toBeUndefined();
  });

  it('keeps crops on untouched sides and reveals the expanded side', () => {
    const layer = photo({ crop: { x: 50, y: 25, w: 100, h: 50 } });
    expandGeometry(
      layer,
      { width: 200, height: 100 },
      { left: 0, top: 0, right: 20, bottom: 0 },
    );
    // 4 artboard units per pixel: 50 hidden + 20 new pixels on the right.
    expect(box(layer)).toEqual([10, 20, 680, 200]);
    expect(layer.crop).toEqual({ x: 50, y: 25, w: 170, h: 50 });
  });

  it('follows the rotated axes of the layer', () => {
    const layer = photo({ rotation: 90 });
    expandGeometry(
      layer,
      { width: 200, height: 100 },
      { left: 100, top: 0, right: 0, bottom: 0 },
    );
    expect(box(layer)).toEqual([10, -180, 600, 200]);
  });

  it('restores geometry when the layer moved and was scaled meanwhile', () => {
    const layer = photo();
    expandGeometry(layer, { width: 200, height: 100 }, expand().params);
    Object.assign(layer, { x: 0, y: 0, w: 300, h: 150 });
    revertGeometry(layer, expand());
    expect(box(layer)).toEqual([100, 0, 200, 100]);
  });

  it('scales pixel crops with an upscale and back on reset', () => {
    const crop = { x: 10, y: 20, w: 100, h: 50 };
    const layer = photo({ crop });
    scaleCrop(layer, { width: 200, height: 100 }, { width: 400, height: 200 });
    expect(layer.crop).toEqual({ x: 20, y: 40, w: 200, h: 100 });
    layer.rasterEdits = [upscale()];
    layer.assetId = 'baked';
    resetImageEditState(layer);
    expect(layer).toMatchObject({ assetId: 'original', crop, w: 400, h: 200 });
  });

  it('drops a mask painted on the larger photo, and keeps the others', () => {
    const brush = { kind: 'brush', maskStrokes: [] };
    const reset = (edit: RetouchEdit, layerMask: object) => {
      const layer = photo({ rasterEdits: [edit], layerMask });
      resetImageEditState(layer);
      return layer.layerMask?.kind;
    };
    expect(reset(expand(), brush)).toBeUndefined();
    expect(reset(upscale(), brush)).toBe('brush');
    expect(reset(expand(), { kind: 'linear', angle: 0 })).toBe('linear');
  });

  it('survives import, asset remapping and the v1 downgrade check', () => {
    const project = createDefaultProject();
    project.artboards[0].layers = [
      photo({ assetId: 'baked', rasterEdits: [expand(), upscale()] }),
    ];
    const imported = safeImportProject(JSON.parse(JSON.stringify(project)));
    if (!imported.ok) throw Error(imported.error);
    const copy = remapProjectAssetIds(
      imported.project,
      new Map(['original', 'patch', 'baked'].map((id) => [id, 'new-' + id])),
    );
    expect([...collectAssetUsage(copy).keys()].sort()).toEqual([
      'new-baked',
      'new-original',
      'new-patch',
    ]);
    expect(canDowngradeToV1(copy)).toBe(false);
  });
});
