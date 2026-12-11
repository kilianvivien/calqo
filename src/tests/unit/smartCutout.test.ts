import { describe, expect, it } from 'vitest';
import {
  createDefaultProject,
  imageLayerSchema,
  layerMaskSchema,
  safeImportProject,
  type ImageLayer,
  type SubjectMask,
} from '@/lib/schema';
import { collectAssetUsage } from '@/editor/assets/missingAssets';
import { remapProjectAssetIds } from '@/editor/assets/assetRemap';
import {
  hasImageEdits,
  readImageEditState,
  writeImageEditState,
  resetImageEditState,
  clearImageEditState,
} from '@/editor/images/raster';
import { segmentationSchema } from '@/editor/ai/imaging/cutoutEngines';
import { findManifest } from '@/editor/ai/imaging/bundledManifests';
import { modelPackManifestSchema } from '@/lib/models/modelPackManifest';

const subject: SubjectMask = {
  assetId: 'alpha',
  engine: 'gemini-cutout',
  provider: 'gemini',
  width: 200,
  height: 100,
};
function fixture(): ImageLayer {
  const layer = imageLayerSchema.parse({
    name: 'Cutout',
    id: 'layer',
    type: 'image',
    assetId: 'original',
    w: 200,
    h: 100,
    x: 0,
    y: 0,
    filters: { brightness: 0.2 },
  });
  writeImageEditState(layer, {
    sourceAssetId: 'original',
    resultAssetId: 'result',
    ops: [
      {
        id: 'cut',
        kind: 'cutout',
        params: { subject, maskStrokes: [], feather: 5, decontaminate: true },
      },
    ],
  });
  return layer;
}
describe('smart cutout', () => {
  it('pins real weights with the runtime and license', () => {
    const pack = modelPackManifestSchema.parse(findManifest('u2netp'));
    expect(pack.license.spdx).toBe('Apache-2.0');
    expect(pack.artifacts[0].size).toBe(4574861);
    expect(pack.runtime.name).toBe('onnxruntime-web');
  });
  it('persists source, matte and derivative independently and remaps all three', () => {
    const project = createDefaultProject();
    project.artboards[0].layers = [fixture()];
    const restored = safeImportProject(JSON.parse(JSON.stringify(project)));
    if (!restored.ok) throw Error(restored.error);
    const copied = remapProjectAssetIds(
      restored.project,
      new Map(['original', 'alpha', 'result'].map((id) => [id, 'copy-' + id])),
    );
    expect([...collectAssetUsage(copied).keys()].sort()).toEqual([
      'copy-alpha',
      'copy-original',
      'copy-result',
    ]);
    const layer = copied.artboards[0].layers[0] as ImageLayer;
    expect(hasImageEdits(layer)).toBe(true);
    expect(readImageEditState(layer)).toMatchObject({
      sourceAssetId: 'copy-original',
      resultAssetId: 'copy-result',
      ops: [
        {
          kind: 'cutout',
          params: { subject: { assetId: 'copy-alpha' }, feather: 5 },
        },
      ],
    });
    resetImageEditState(layer);
    expect(layer.assetId).toBe('copy-original');
    expect(layer.filters?.brightness).toBe(0.2);
    expect(hasImageEdits(layer)).toBe(false);
  });
  it('rejects invalid mapping, engine provenance, stroke limits and coordinates', () => {
    const layer = fixture();
    expect(
      imageLayerSchema.safeParse({ ...layer, assetId: 'other' }).success,
    ).toBe(false);
    expect(
      imageLayerSchema.safeParse({ ...layer, rasterEdits: [] }).success,
    ).toBe(false);
    for (const patch of [
      { revision: 'a'.repeat(40) },
      { provider: undefined },
      { width: 0 },
      { assetId: '' },
    ]) {
      expect(
        layerMaskSchema.safeParse({
          kind: 'brush',
          subject: { ...subject, ...patch },
          maskStrokes: [],
        }).success,
      ).toBe(false);
    }
    expect(
      layerMaskSchema.safeParse({
        kind: 'brush',
        subject,
        maskStrokes: Array(2001).fill({
          mode: 'erase',
          size: 1,
          hardness: 1,
          opacity: 1,
          points: [0, 0],
        }),
      }).success,
    ).toBe(false);
    const box = {
      box_2d: [0, 0, 500, 500],
      mask: [
        [0, 0],
        [1000, 0],
        [0, 1000],
      ],
    };
    expect(segmentationSchema.safeParse({ boxes: [box] }).success).toBe(true);
    for (const boxes of [
      [],
      [{ ...box, box_2d: [0, 100, 100, 50] }],
      [
        {
          ...box,
          mask: [
            [0, 0],
            [1, 1],
            [0, 1001],
          ],
        },
      ],
      Array(17).fill(box),
    ]) {
      expect(segmentationSchema.safeParse({ boxes }).success).toBe(false);
    }
  });
  it('clears subject-specific edits when replacing the photo', () => {
    const layer = fixture();
    layer.layerMask = { kind: 'brush', subject, maskStrokes: [] };
    layer.assetId = 'replacement';
    clearImageEditState(layer);
    expect(layer.assetId).toBe('replacement');
    expect(layer.layerMask).toBeUndefined();
    expect(layer.rasterEdits).toBeUndefined();
  });
});
