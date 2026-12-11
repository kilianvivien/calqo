import { describe, expect, it } from 'vitest';
import {
  fixtureProject,
  imageFiltersSchema,
  safeImportProject,
} from '@/lib/schema';
import { parseCube, sample } from '@/editor/canvas/colorCube';
import { applyPhotoFilter } from '@/editor/canvas/photoFilter';
import { looks } from '@/editor/canvas/photoPresets';
import { documentBudgetError } from '@/lib/schema/budgets';
import { buildImageFilterPipeline } from '@/editor/canvas/imageFilters';
import { layerPatchSchema } from '@/editor/mcp/operationSchemas';

describe('photo adjustments', () => {
  it('keeps legacy channels intact and validates the v3 controls', () => {
    const legacy = { brightness: 0.5, contrast: 15, saturation: -0.5, blur: 2 };
    const layer = {
      ...fixtureProject.artboards[0].layers[0],
      type: 'image',
      assetId: 'source',
      filters: legacy,
    };
    const result = safeImportProject({
      ...fixtureProject,
      schemaVersion: 2,
      artboards: [{ ...fixtureProject.artboards[0], layers: [layer] }],
    });
    expect(result.ok && result.project.artboards[0].layers[0]).toMatchObject({
      filters: legacy,
    });
    expect(
      buildImageFilterPipeline({ exposure: 0, grain: 0 }).filters,
    ).toHaveLength(0);
    for (const filters of Object.values(looks))
      expect(imageFiltersSchema.parse(filters)).toEqual(filters);
    expect(layerPatchSchema.parse({ filters: { exposure: -2 } })).toEqual({
      filters: { exposure: -2 },
    });
    for (const invalid of [
      { exposure: 5 },
      { clarity: -101 },
      { grain: -1 },
      { curves: { r: [0, 1] } },
      { hsl: [{}] },
    ])
      expect(imageFiltersSchema.safeParse(invalid).success).toBe(false);
    expect(documentBudgetError({ hsl: Array(9).fill({}) })).toContain('hsl');
  });
  it('interpolates red-fastest cube data and rejects malformed or unsupported tables', () => {
    const rows = Array.from({ length: 8 }, (_, i) =>
      [i & 1, (i >> 1) & 1, (i >> 2) & 1].join(' '),
    ).join('\n');
    const text =
      'TITLE "Identity"\nDOMAIN_MIN 0 0 0\nLUT_3D_SIZE 2 # test\n' + rows;
    const result = new Uint8Array(3);
    sample(parseCube(text), 0.25, 0.5, 0.75, result, 0);
    expect([...result]).toEqual([64, 128, 191]);
    for (const input of [
      text + '\n1 1 1',
      text.slice(0, -4),
      text.replace('0 0 0', '0 0 -1'),
      'LUT_3D_SIZE 99999',
      text.replace('1 1 1', '1 NaN 1'),
    ])
      expect(() => parseCube(input)).toThrow();
  });
  it('applies exposure, per-channel curves and selective hue while preserving alpha', () => {
    const render = (filters: Parameters<typeof applyPhotoFilter>[1]) => {
      const data = new Uint8ClampedArray([
        64, 32, 16, 128, 255, 0, 0, 255, 0, 0, 255, 64,
      ]);
      applyPhotoFilter(
        { data, width: 3, height: 1 } as ImageData,
        filters,
        null,
        true,
      );
      return [...data];
    };
    expect(render({ exposure: 1 }).slice(0, 4)).toEqual([128, 64, 32, 128]);
    expect(render({ curves: { r: [100, 75, 50, 25, 0] } }).slice(4, 8)).toEqual(
      [0, 0, 0, 255],
    );
    expect(
      render({ hsl: [{ hue: 100 }, ...Array(7).fill({})] }).slice(4),
    ).toEqual([255, 191, 0, 255, 0, 0, 255, 64]);
    expect(render({ grain: 80, sharpen: 25 })).toEqual(
      render({ grain: 80, sharpen: 25 }),
    );
  });
});
