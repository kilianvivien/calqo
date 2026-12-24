import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const adapterMocks = vi.hoisted(() => ({
  assetStorage: {
    saveAsset: vi.fn(),
    getAssetBlob: vi.fn(),
    getAssetMeta: vi.fn(),
    deleteAsset: vi.fn(),
    restoreAsset: vi.fn(),
  },
  dialog: { confirm: vi.fn() },
  storage: {
    saveProject: vi.fn(),
    getProject: vi.fn(),
    deleteProject: vi.fn(),
    listProjects: vi.fn(),
  },
  starterLibrary: {
    listStarters: vi.fn(),
    getStarter: vi.fn(),
    saveStarter: vi.fn(),
    renameStarter: vi.fn(),
    deleteStarter: vi.fn(),
  },
  files: { downloadBlob: vi.fn() },
}));

vi.mock('@/lib/adapters', () => adapterMocks);

import { createProjectFromStarter } from '@/editor/starters/starterService';
import { DESIGN_THEME_IDS } from '@/editor/themes/catalog';
import { flattenLayers } from '@/editor/utils/layers';
import { safeImportProject } from '@/lib/schema';
import type { CalqoFile } from '@/lib/adapters/file/FileImportExportAdapter';
import { projectStore } from '@/lib/state/projectStore';
import { selectionStore } from '@/lib/state/selectionStore';
import { workspaceStore } from '@/lib/state/workspaceStore';

const STARTERS_DIR = join(__dirname, '../../../public/starters');

interface StarterIndex {
  starters: {
    id: string;
    name: string;
    file: string;
    tags: string[];
    thumbnail: string;
    width: number;
    height: number;
    presets: string[];
    category: string;
    theme: string;
    motion?: string;
  }[];
}

const STARTER_CATEGORIES = [
  'marketing',
  'editorial',
  'event',
  'media',
  'lifestyle',
  'diplomacy',
  'playful',
  'careers',
  'seasonal',
];

describe('bundled starter gallery', () => {
  const index = JSON.parse(
    readFileSync(join(STARTERS_DIR, 'index.json'), 'utf8'),
  ) as StarterIndex;

  it('lists every .calqo file in the directory (no orphans, no dead links)', () => {
    const filesOnDisk = readdirSync(STARTERS_DIR).filter((name) =>
      name.endsWith('.calqo'),
    );
    expect(new Set(index.starters.map((entry) => entry.file))).toEqual(
      new Set(filesOnDisk),
    );
    expect(index.starters.length).toBeGreaterThanOrEqual(6);
    expect(new Set(index.starters.map((entry) => entry.id)).size).toBe(
      index.starters.length,
    );
    expect(new Set(index.starters.map((entry) => entry.name)).size).toBe(
      index.starters.length,
    );
    for (const entry of index.starters) {
      expect(entry.tags.length).toBeGreaterThan(0);
      expect(entry.presets.length).toBeGreaterThan(0);
      expect(entry.width).toBeGreaterThan(0);
      expect(entry.height).toBeGreaterThan(0);
      expect(STARTER_CATEGORIES).toContain(entry.category);
      expect(
        existsSync(
          join(STARTERS_DIR, entry.thumbnail.replace('/starters/', '')),
        ),
      ).toBe(true);
    }
  });

  it('has a localized display name in EN and FR for every starter', () => {
    const load = (lang: string) =>
      JSON.parse(
        readFileSync(
          join(__dirname, `../../locales/${lang}/editor.json`),
          'utf8',
        ),
      ) as {
        starters: {
          names: Record<string, string>;
          categories: Record<string, string>;
        };
      };
    for (const lang of ['en', 'fr']) {
      const { starters } = load(lang);
      for (const entry of index.starters) {
        expect(
          starters.names[entry.id],
          `${lang} name for ${entry.id}`,
        ).toBeTruthy();
        expect(
          starters.categories[entry.category],
          `${lang} label for category ${entry.category}`,
        ).toBeTruthy();
      }
    }
  });

  it.each(index.starters.map((entry) => [entry.id, entry.file] as const))(
    'starter %s validates against the current schema',
    (_id, file) => {
      const envelope = JSON.parse(
        readFileSync(join(STARTERS_DIR, file), 'utf8'),
      ) as CalqoFile;
      expect(envelope.kind).toBe('calqo.project');
      const result = safeImportProject(envelope.project);
      expect(result.ok, JSON.stringify(!result.ok && result.issues)).toBe(true);
      if (!result.ok) return;
      // License-clean by construction: bundled starters embed no binary assets.
      expect(envelope.assets).toEqual([]);
      expect(result.project.assets).toEqual([]);
      expect(result.project.artboards[0]?.width).toBe(
        index.starters.find((entry) => entry.file === file)?.width,
      );
      expect(result.project.artboards[0]?.height).toBe(
        index.starters.find((entry) => entry.file === file)?.height,
      );
      const layerIds = result.project.artboards.flatMap((artboard) =>
        artboard.layers.map((layer) => layer.id),
      );
      expect(new Set(layerIds).size).toBe(layerIds.length);
      for (const artboard of result.project.artboards) {
        for (const layer of artboard.layers) {
          if (layer.type === 'text') {
            expect(
              layer.text[result.project.activeContentLocale],
            ).toBeDefined();
          }
        }
      }
      // Each starter has real content to edit.
      expect(
        result.project.artboards.reduce((sum, ab) => sum + ab.layers.length, 0),
      ).toBeGreaterThanOrEqual(4);
      expect(result.project.metadata?.description).toBeTruthy();
    },
  );

  it('includes a multilingual starter with EN/FR/TR variants', () => {
    const entry = index.starters.find((candidate) =>
      candidate.tags.includes('multilingual'),
    );
    expect(entry).toBeTruthy();
    const envelope = JSON.parse(
      readFileSync(join(STARTERS_DIR, entry!.file), 'utf8'),
    ) as CalqoFile;
    const result = safeImportProject(envelope.project);
    expect(result.ok && result.project.contentLocales).toEqual([
      'en',
      'fr',
      'tr',
    ]);
  });

  it('offers ninety starters, with at least eight in the first categories', () => {
    const count = (category: string) =>
      index.starters.filter((entry) => entry.category === category).length;
    for (const category of STARTER_CATEGORIES)
      expect(count(category), category).toBeGreaterThanOrEqual(
        category === 'careers' ? 5 : 8,
      );
    expect(index.starters).toHaveLength(90);
  });

  it('names a design theme for each, and tags roles and motion truthfully', () => {
    let animated = 0;
    for (const entry of index.starters) {
      expect(DESIGN_THEME_IDS, entry.id).toContain(entry.theme);
      const { project } = JSON.parse(
        readFileSync(join(STARTERS_DIR, entry.file), 'utf8'),
      ) as CalqoFile;
      const layers = project.artboards.flatMap((board) =>
        flattenLayers(board.layers),
      );
      expect(
        layers.some((layer) => layer.role),
        `roles of ${entry.id}`,
      ).toBe(true);
      const moves = layers.some((layer) => layer.animation);
      expect(moves, `motion of ${entry.id}`).toBe(Boolean(entry.motion));
      if (moves) animated += 1;
    }
    expect(animated).toBeGreaterThanOrEqual(30);
  });

  it('offers at least three output formats in every category', () => {
    for (const category of STARTER_CATEGORIES) {
      const presets = new Set(
        index.starters
          .filter((entry) => entry.category === category)
          .flatMap((entry) => entry.presets),
      );
      expect(presets.size, category).toBeGreaterThanOrEqual(3);
    }
  });
});

describe('createProjectFromStarter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    projectStore.setState({ projects: {}, saveState: {} });
    workspaceStore.setState({ openTabIds: [], activeProjectId: null });
    selectionStore.setState({
      activeArtboardId: null,
      selectedLayerIds: [],
      hoveredLayerId: null,
    });
  });

  it('clones assets under fresh ids and never mutates the source envelope', async () => {
    const index = JSON.parse(
      readFileSync(join(STARTERS_DIR, 'index.json'), 'utf8'),
    ) as StarterIndex;
    const source = JSON.parse(
      readFileSync(join(STARTERS_DIR, index.starters[0].file), 'utf8'),
    ) as CalqoFile;
    // Give the starter an inlined asset referenced by a layer.
    const withAsset = structuredClone(source);
    withAsset.project.assets.push({
      id: 'asset-orig',
      kind: 'raster',
      name: 'pic.png',
      mimeType: 'image/png',
      width: 4,
      height: 4,
      storageKey: 'asset-orig',
      createdAt: '2026-07-01T00:00:00.000Z',
    });
    withAsset.project.artboards[0].layers.push({
      id: 'img-1',
      name: 'Pic',
      type: 'image',
      x: 0,
      y: 0,
      w: 40,
      h: 40,
      rotation: 0,
      opacity: 1,
      visible: true,
      locked: false,
      assetId: 'asset-orig',
      fit: 'cover',
    });
    withAsset.assets.push({
      id: 'asset-orig',
      name: 'pic.png',
      mimeType: 'image/png',
      dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    });
    const snapshot = structuredClone(withAsset);

    const projectId = await createProjectFromStarter(withAsset);

    const created = projectStore.getState().projects[projectId];
    expect(created).toBeTruthy();
    expect(created.id).not.toBe(withAsset.project.id);
    const image = created.artboards[0].layers.find(
      (layer) => layer.name === 'Pic',
    );
    const [savedProjectId, savedMeta, blob] =
      adapterMocks.assetStorage.restoreAsset.mock.calls[0];
    expect(savedMeta.id).not.toBe('asset-orig');
    expect(image && image.type === 'image' && image.assetId).toBe(savedMeta.id);
    expect(created.assets).toContainEqual(savedMeta);
    expect(blob.size).toBeGreaterThan(0);
    expect(savedProjectId).toBe(created.id);
    expect(savedMeta).toMatchObject({ name: 'pic.png', kind: 'raster' });
    // The starter envelope itself is untouched.
    expect(withAsset).toEqual(snapshot);
  });

  it('rejects a malformed starter envelope gracefully', async () => {
    await expect(
      createProjectFromStarter({ project: { schemaVersion: 1, nope: true } }),
    ).rejects.toThrow();
  });
});
