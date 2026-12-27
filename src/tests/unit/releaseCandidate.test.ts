import { expect, it } from 'vitest';
import { safeImportProject, toV1CompatibleDocument } from '@/lib/schema';
import { exportBudget, ExportBudgetError } from '@/editor/export/exportBudget';
import fixture from '../fixtures/v3.json';
import { v2StaticProject } from '../fixtures/animation/fixtures';

it('preserves the frozen v3 fixture on disk and refuses lossy compatibility export', () => {
  const result = safeImportProject(fixture);
  if (!result.ok) throw Error(String(result.issues));
  expect(JSON.parse(JSON.stringify(result.project))).toEqual({
    ...fixture,
    schemaVersion: 4,
  });
  expect(toV1CompatibleDocument(result.project)).toBeNull();
});

it.each([
  { blendMode: 'multiply' },
  { effects: fixture.artboards[0].layers[0].effects },
  { layerMask: fixture.artboards[0].layers[0].layerMask },
  { type: 'image', assetId: 'photo', filters: { exposure: 1 } },
  { shape: 'path', pathSegments: fixture.artboards[0].layers[0].pathSegments },
])('guards each nested v3 feature independently %o', (feature) => {
  const board = v2StaticProject.artboards[0];
  const base = board.layers[0];
  const result = safeImportProject({
    ...v2StaticProject,
    schemaVersion: 3,
    artboards: [
      {
        ...board,
        layers: [
          {
            ...base,
            id: 'parent',
            type: 'group',
            children: [{ ...base, ...feature }],
          },
        ],
      },
    ],
  });
  if (!result.ok) throw Error(String(result.issues));
  expect(toV1CompatibleDocument(result.project)).toBeNull();
});

it('bounds large surfaces, stacked caches, PDF rasters and archives on phones', () => {
  const budget = exportBudget(true);
  budget.surface(3840 * 2160);
  expect(() => budget.surface(4096 ** 2)).toThrow(ExportBudgetError);
  budget.cache(6_000_000);
  expect(() => budget.cache(6_000_000)).toThrow(ExportBudgetError);
  for (let page = 0; page < 10; page++) budget.pdf(1080 * 1350);
  expect(() => budget.pdf(10_000_000)).toThrow(ExportBudgetError);
  budget.archive(48 * 1024 ** 2);
  expect(() => budget.archive(1)).toThrow(ExportBudgetError);
});
