import { describe, it, expect } from 'vitest';
import type { CalqoProject } from '@/lib/schema';
import { remapProjectAssetIds } from '@/editor/assets/assetRemap';
import {
  parseBackup,
  splitBackup,
  type CalqoBackup,
} from '@/editor/backup/appBackup';
import type { CalqoFile } from '@/lib/adapters/file/FileImportExportAdapter';

/** A minimal project document carrying an asset referenced from several sites:
 * the manifest, an image layer, a grouped svg layer, a list marker, and an
 * artboard background. Cast to the project type — remap is a structural walk and
 * doesn't depend on full schema validity. */
function projectWithAsset(assetId: string): CalqoProject {
  return {
    id: 'proj_1',
    assets: [
      {
        id: assetId,
        kind: 'raster',
        name: 'pic',
        mimeType: 'image/png',
        storageKey: assetId,
      },
    ],
    artboards: [
      {
        id: 'ab_1',
        background: { type: 'image', assetId, fit: 'cover' },
        layers: [
          { id: 'l1', type: 'image', assetId },
          {
            id: 'g1',
            type: 'group',
            children: [{ id: 'l2', type: 'svg', assetId }],
          },
          { id: 'l3', type: 'list', marker: { kind: 'asset', assetId } },
        ],
      },
    ],
  } as unknown as CalqoProject;
}

describe('remapProjectAssetIds', () => {
  it('rewrites every asset reference and the manifest id', () => {
    const map = new Map([['asset_old', 'asset_new']]);
    const out = remapProjectAssetIds(projectWithAsset('asset_old'), map);

    expect(out.assets[0].id).toBe('asset_new');
    expect(out.assets[0].storageKey).toBe('asset_new');
    const ab = out.artboards[0];
    expect((ab.background as { assetId: string }).assetId).toBe('asset_new');
    expect((ab.layers[0] as { assetId: string }).assetId).toBe('asset_new');
    const group = ab.layers[1] as { children: { assetId: string }[] };
    expect(group.children[0].assetId).toBe('asset_new');
    const list = ab.layers[2] as { marker: { assetId: string } };
    expect(list.marker.assetId).toBe('asset_new');
  });

  it('leaves references without a mapping untouched and deep-copies the source', () => {
    const source = projectWithAsset('asset_x');
    const out = remapProjectAssetIds(source, new Map([['other', 'nope']]));
    expect(out.assets[0].id).toBe('asset_x');
    expect(out).not.toBe(source);
    expect(out.artboards[0]).not.toBe(source.artboards[0]);
  });
});

describe('parseBackup', () => {
  it('accepts a well-formed backup envelope', () => {
    const backup: CalqoBackup = {
      kind: 'calqo.backup',
      formatVersion: 1,
      app: 'calqo',
      appVersion: '0.0.0',
      createdAt: new Date().toISOString(),
      projects: [],
      settings: {},
      localStorage: {},
    };
    expect(parseBackup(JSON.stringify(backup)).kind).toBe('calqo.backup');
  });

  it('rejects invalid JSON and foreign documents', () => {
    expect(() => parseBackup('{not json')).toThrow();
    expect(() => parseBackup('{"kind":"calqo.project"}')).toThrow();
  });
});

it('keeps provider preferences but excludes credentials on backup and restore', async () => {
  const { appSettings } = await import('@/lib/adapters');
  const { buildAppBackup, restoreAppBackup } =
    await import('@/editor/backup/appBackup');
  const settings = {
    providerId: 'custom',
    storeKey: true,
    providers: {
      custom: {
        model: 'image-model',
        apiKey: 'fixture-secret',
        baseUrl:
          'https://user:fixture-secret@provider.example/v1?key=fixture-secret',
        headers: { Authorization: 'fixture-secret' },
      },
    },
  };
  await appSettings.set('ai.settings', settings);
  try {
    const backup = await buildAppBackup();
    expect(JSON.stringify(backup)).not.toContain('fixture-secret');
    expect(backup.settings['ai.settings']).toMatchObject({
      storeKey: true,
      providers: {
        custom: {
          model: 'image-model',
          baseUrl: 'https://provider.example/v1',
          apiKey: '',
        },
      },
    });
    backup.settings['ai.settings'] = settings;
    backup.settings['secure:ai.keys'] = { custom: 'fixture-secret' };
    await restoreAppBackup(backup);
    expect(await appSettings.get('secure:ai.keys')).toBeNull();
    expect(JSON.stringify(await appSettings.get('ai.settings'))).not.toContain(
      'fixture-secret',
    );
  } finally {
    await appSettings.remove('ai.settings');
  }
});

it('splits a large library into files that each restore', () => {
  const file = (name: string, size: number) =>
    ({
      kind: 'calqo.project',
      formatVersion: 1,
      project: { name, note: 'é'.repeat(size / 2) },
      assets: [],
    }) as unknown as CalqoFile;
  const backup: CalqoBackup = {
    kind: 'calqo.backup',
    formatVersion: 1,
    app: 'calqo',
    appVersion: '1.3.0',
    createdAt: '2026-12-24T00:00:00.000Z',
    projects: [
      file('A', 600),
      file('B', 600),
      file('C', 100),
      file('Huge', 4000),
      file('D', 100),
    ],
    settings: { theme: 'dark' },
    localStorage: {},
    starters: [],
  };
  expect(splitBackup(backup)).toEqual({
    parts: [backup],
    tooLarge: [],
    withoutVersions: [],
  });

  const { parts, tooLarge } = splitBackup(backup, 1200);
  expect(
    parts.map(({ projects }) => projects.map(({ project }) => project.name)),
  ).toEqual([['A'], ['B', 'C'], ['Huge'], ['D']]);
  expect(tooLarge).toEqual(['Huge']);
  for (const part of parts) {
    const text = JSON.stringify(part);
    if (part.projects[0].project.name !== 'Huge')
      expect(new Blob([text]).size).toBeLessThanOrEqual(1200);
    expect(parseBackup(text)).toEqual(part);
  }
  expect(parts.map(({ settings }) => settings)).toEqual([
    { theme: 'dark' },
    {},
    {},
    {},
  ]);
});
