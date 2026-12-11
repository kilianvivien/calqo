import { describe, expect, it } from 'vitest';
import {
  COLOR_KEY_OP,
  UnknownRasterOpError,
  applyRasterEdits,
  colorKeyOpsFromPasses,
  passesFromColorKeyOps,
  readImageEditState,
  registerRasterOp,
  resetImageEditState,
  writeImageEditState,
  hasRasterOp,
} from '@/editor/images/raster';
import { removeBackgroundFromImageData } from '@/editor/images/backgroundRemoval';
import type { ImageBackgroundRemovalPass, ImageLayer } from '@/lib/schema';

class TestImageData {
  constructor(
    public data: Uint8ClampedArray,
    public width: number,
    public height: number,
  ) {}
}
if (!globalThis.ImageData) {
  Object.defineProperty(globalThis, 'ImageData', {
    configurable: true,
    value: TestImageData,
  });
}

/** 4×3 image: white border, a red and a near-white pixel inside. */
function sample(): ImageData {
  const W = [255, 255, 255, 255];
  const R = [220, 30, 30, 255];
  const N = [240, 240, 235, 255];
  const G = [20, 200, 40, 255];
  return new ImageData(
    new Uint8ClampedArray([W, W, W, W, W, R, N, W, W, G, G, W].flat()),
    4,
    3,
  );
}

const passes: ImageBackgroundRemovalPass[] = [
  { id: 'p1', color: '#FFFFFF', tolerance: 8, softness: 30, mode: 'connected' },
  { id: 'p2', color: '#14C828', tolerance: 10, softness: 0, mode: 'global' },
];

function imageLayer(overrides: Partial<ImageLayer> = {}): ImageLayer {
  return {
    id: 'img',
    name: 'Photo',
    type: 'image',
    assetId: 'asset_src',
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    fit: 'cover',
    ...overrides,
  } as ImageLayer;
}

describe('raster pipeline', () => {
  it('registers colour key as a built-in op', () => {
    expect(hasRasterOp(COLOR_KEY_OP)).toBe(true);
  });

  it('replays colour-key ops pixel-identically to the 0.9 multi-pass routine', async () => {
    const input = sample();
    const before = Array.from(input.data);
    const legacy = removeBackgroundFromImageData(input, passes);
    const viaPipeline = await applyRasterEdits(
      input,
      colorKeyOpsFromPasses(passes),
    );
    expect(Array.from(viaPipeline.data)).toEqual(Array.from(legacy.data));
    // Source pixels are never modified.
    expect(Array.from(input.data)).toEqual(before);
  });

  it('round-trips passes through ops', () => {
    expect(passesFromColorKeyOps(colorKeyOpsFromPasses(passes))).toEqual(
      passes,
    );
  });

  it('refuses to bake from a partial list when an op kind is unknown', async () => {
    await expect(
      applyRasterEdits(sample(), [
        { id: 'x', kind: 'fromTheFuture', params: {} },
      ]),
    ).rejects.toBeInstanceOf(UnknownRasterOpError);
  });

  it('runs custom ops in order', async () => {
    registerRasterOp<{ value: number }>({
      kind: 'test.fillRed',
      apply: (img, { value }) => {
        const data = new Uint8ClampedArray(img.data);
        for (let i = 0; i < data.length; i += 4) data[i] = value;
        return new ImageData(data, img.width, img.height);
      },
    });
    const out = await applyRasterEdits(sample(), [
      { id: 'a', kind: 'test.fillRed', params: { value: 10 } },
      { id: 'b', kind: 'test.fillRed', params: { value: 99 } },
    ]);
    expect(out.data[0]).toBe(99);
  });
});

describe('image edit state', () => {
  it('reads an unedited layer as its own source with no ops', () => {
    expect(readImageEditState(imageLayer())).toEqual({
      sourceAssetId: 'asset_src',
      ops: [],
    });
  });

  it('writes the same backgroundRemoval shape as schema v2', () => {
    const layer = imageLayer();
    writeImageEditState(layer, {
      sourceAssetId: 'asset_src',
      resultAssetId: 'asset_out',
      ops: colorKeyOpsFromPasses(passes),
    });
    expect(layer.assetId).toBe('asset_out');
    expect(layer.backgroundRemoval).toEqual({
      source: { assetId: 'asset_src' },
      result: { assetId: 'asset_out' },
      passes,
    });
    expect(readImageEditState(layer)).toEqual({
      sourceAssetId: 'asset_src',
      resultAssetId: 'asset_out',
      ops: colorKeyOpsFromPasses(passes),
    });
  });

  it('refuses to store an op kind this build cannot persist', () => {
    const layer = imageLayer();
    expect(() =>
      writeImageEditState(layer, {
        sourceAssetId: 'asset_src',
        resultAssetId: 'asset_out',
        ops: [{ id: 'x', kind: 'futureOp', params: {} }],
      }),
    ).toThrow(/cannot be stored/);
    expect(layer.backgroundRemoval).toBeUndefined();
  });

  it('resets to the original source', () => {
    const layer = imageLayer();
    writeImageEditState(layer, {
      sourceAssetId: 'asset_src',
      resultAssetId: 'asset_out',
      ops: colorKeyOpsFromPasses(passes),
    });
    resetImageEditState(layer);
    expect(layer.assetId).toBe('asset_src');
    expect(layer.backgroundRemoval).toBeUndefined();
  });
});
