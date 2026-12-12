import { describe, expect, it } from 'vitest';
import {
  createDefaultProject,
  imageLayerSchema,
  retouchEditSchema,
  safeImportProject,
  type ImageLayer,
} from '@/lib/schema';
import { COLLECTION_LIMITS, documentBudgetError } from '@/lib/schema/budgets';
import { addLayerOperationSchema } from '@/editor/mcp/operationSchemas';
import {
  readImageEditState,
  resetImageEditState,
  writeImageEditState,
  hasRasterOp,
} from '@/editor/images/raster';
import { remapProjectAssetIds } from '@/editor/assets/assetRemap';
import { collectAssetUsage } from '@/editor/assets/missingAssets';
import { findManifest } from '@/editor/ai/imaging/bundledManifests';
import { modelPackManifestSchema } from '@/lib/models/modelPackManifest';
import { registerImagingEngine } from '@/editor/ai/imaging/engineRegistry';
import { localErase } from '@/editor/ai/imaging/retouchEngines';

const stroke = { coordinates: [0, 0.5, 1, 0.5], diameter: 20 };
const patch = {
  id: 'p',
  kind: 'inpaint',
  source: { assetId: 'original' },
  params: {
    engine: 'migan-local',
    revision: findManifest('migan')!.upstream.revision,
    patch: { assetId: 'patch' },
    strokes: [stroke],
  },
};
describe('retouch', () => {
  it('permits a small pinned erase pack and keeps both generative modes API-only', () => {
    const pack = modelPackManifestSchema.parse(findManifest('migan'));
    expect(pack.license.spdx).toBe('MIT');
    expect(pack.artifacts[0].size).toBe(28079181);
    for (const capability of ['generativeFill', 'imageGeneration'] as const) {
      expect(
        modelPackManifestSchema.safeParse({ ...pack, capability }).success,
      ).toBe(false);
      expect(() =>
        registerImagingEngine({ ...localErase, capability }),
      ).toThrow('API-only');
    }
  });
  it('bounds normalized brush coordinates, offsets, opacity and provenance', () => {
    for (const kind of ['heal', 'clone', 'inpaint', 'generativeFill'])
      expect(hasRasterOp(kind)).toBe(true);
    for (const coordinates of [
      [],
      [0],
      [0, 0, 1],
      [-1, 0],
      [1, 1.1],
      Array(8194).fill(0.5),
    ]) {
      expect(
        retouchEditSchema.safeParse({
          ...patch,
          kind: 'heal',
          params: { ...stroke, coordinates },
        }).success,
      ).toBe(false);
    }
    for (const params of [
      { ...stroke, dx: 1.1, dy: 0, opacity: 1 },
      { ...stroke, dx: 0, dy: 0, opacity: 1.1 },
    ]) {
      expect(
        retouchEditSchema.safeParse({ ...patch, kind: 'clone', params })
          .success,
      ).toBe(false);
    }
    expect(
      retouchEditSchema.safeParse({
        ...patch,
        params: { ...patch.params, provider: 'openai' },
      }).success,
    ).toBe(false);
    expect(
      documentBudgetError({
        rasterEdits: Array(COLLECTION_LIMITS.rasterEdits + 1).fill(patch),
      }),
    ).toBeTruthy();
  });
  it('preserves patches and cutouts across copies and resets the complete stack', () => {
    const project = createDefaultProject();
    const layer = imageLayerSchema.parse({
      name: 'Photo',
      id: 'l',
      type: 'image',
      assetId: 'retouched',
      x: 0,
      y: 0,
      w: 160,
      h: 160,
      rasterEdits: [patch],
    });
    writeImageEditState(layer, {
      sourceAssetId: 'retouched',
      resultAssetId: 'cutout',
      ops: [
        {
          kind: 'cutout',
          id: 'c',
          params: {
            subject: {
              assetId: 'matte',
              engine: 'gemini-cutout',
              provider: 'gemini',
              width: 160,
              height: 160,
            },
            feather: 0,
            maskStrokes: [],
            decontaminate: false,
          },
        },
      ],
    });
    writeImageEditState(layer, {
      sourceAssetId: 'cutout',
      resultAssetId: 'latest',
      ops: [
        {
          kind: 'clone',
          id: 's',
          params: { ...stroke, dx: 0.1, dy: 0, opacity: 0.8 },
        },
      ],
    });
    expect(
      addLayerOperationSchema.safeParse({ type: 'addLayer', layer }).success,
    ).toBe(false);
    project.artboards[0].layers = [layer];
    const imported = safeImportProject(JSON.parse(JSON.stringify(project)));
    if (!imported.ok) throw Error(imported.error);
    const ids = ['original', 'patch', 'retouched', 'cutout', 'matte', 'latest'];
    const copy = remapProjectAssetIds(
      imported.project,
      new Map(ids.map((id) => [id, 'copy-' + id])),
    );
    expect([...collectAssetUsage(copy).keys()].sort()).toEqual(
      ids.map((id) => 'copy-' + id).sort(),
    );
    const photo = copy.artboards[0].layers[0] as ImageLayer;
    expect(readImageEditState(photo).ops.map((op) => op.kind)).toEqual([
      'inpaint',
      'cutout',
      'clone',
    ]);
    resetImageEditState(photo);
    expect(photo.assetId).toBe('copy-original');
    expect(photo.rasterEdits).toBeUndefined();
  });
});
