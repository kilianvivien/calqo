import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

/** Roadmap 1.3, phase 11. The files in `fixtures/calqo-1.2.1` were written by
 * the 1.2.1 code: a backup with one project, and its artboards as pictures. */
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const DIR = 'src/tests/fixtures/calqo-1.2.1/';
const backup = readFileSync(`${DIR}library.calqobackup`, 'utf8');
const [saved] = JSON.parse(backup).projects as Any[];
/** What this version makes of it: only the schema version moves on. */
const migrated = { ...saved.project, schemaVersion: 4 };
const pictures = [1, 2].flatMap((board) =>
  ['en', 'fr'].map((locale) =>
    readFileSync(`${DIR}board-${board}-${locale}.png`).toString('base64'),
  ),
);

/** The stored projects. */
const stored = (page: Page): Promise<Any[]> =>
  page.evaluate(async () => {
    const { storage } = await import(
      /* @vite-ignore */ '/src/lib/adapters/index.ts' as string
    );
    return Promise.all(
      (await storage.listProjects()).map(({ id }: Any) =>
        storage.getProject(id),
      ),
    );
  });
/** Asset names in place of IDs, and no dates: a restored copy gets new ones. */
const content = (project: Any) => {
  let text = JSON.stringify({
    ...project,
    id: '',
    createdAt: '',
    updatedAt: '',
    assets: [],
  });
  for (const { id, name } of project.assets) text = text.replaceAll(id, name);
  return JSON.parse(text);
};

/** The pictures were drawn on Linux. A Mac smooths letter edges its own way: 0.57
 * for 1.2.1 and this version alike. */
const LIMIT = process.platform === 'darwin' ? 0.7 : 0.5;

/** The largest mean difference from the 1.2.1 pictures, out of 255. */
const difference = (page: Page) =>
  page.evaluate(async (before) => {
    const load = (path: string): Promise<Any> =>
      import(/* @vite-ignore */ path);
    const { storage } = await load('/src/lib/adapters/index.ts');
    const { exportArtboardRaster } = await load(
      '/src/editor/export/rasterExport.ts',
    );
    await Promise.all(
      [...document.fonts]
        .filter(({ family }) => /^["']?Inter["']?$/.test(family))
        .map((font) => font.load().catch(() => null)),
    );
    const pixels = async (blob: Blob) => {
      const image = await createImageBitmap(blob);
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, image.width, image.height).data;
    };
    const [{ id }] = await storage.listProjects();
    const project = await storage.getProject(id);
    let worst = 0;
    let index = 0;
    for (const artboard of project.artboards)
      for (const locale of project.contentLocales) {
        const after = await pixels(
          await exportArtboardRaster({
            artboard,
            locale,
            format: 'png',
            pixelRatio: 540 / 800,
            transparent: false,
          }),
        );
        const old = await pixels(
          await (
            await fetch(`data:image/png;base64,${before[index++]}`)
          ).blob(),
        );
        if (old.length !== after.length) return Infinity;
        let sum = 0;
        for (let i = 0; i < old.length; i++) sum += Math.abs(old[i] - after[i]);
        worst = Math.max(worst, sum / old.length);
      }
    return worst;
  }, pictures);

test('a library saved by 1.2.1 opens in place and still looks the same', async ({
  page,
}) => {
  // The database as 1.2.1 leaves it, before this version first runs.
  await page.route('**/before', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<p>1.2.1</p>' }),
  );
  await page.goto('/before');
  await page.evaluate(async ({ project, assets }) => {
    const blobs = await Promise.all(
      assets.map(async (asset: Any) => (await fetch(asset.dataUrl)).blob()),
    );
    await new Promise<void>((resolve, reject) => {
      // Dexie stores its version 4 as 40.
      const open = indexedDB.open('calqo', 40);
      open.onupgradeneeded = () => {
        const stores: Record<string, [string, string[]]> = {
          projects: ['id', ['name', 'updatedAt', 'createdAt']],
          assets: ['id', ['projectId', 'kind', 'createdAt']],
          settings: ['key', []],
          starters: ['id', ['name', 'updatedAt', 'createdAt']],
          brandProfiles: ['id', ['name', 'updatedAt', 'createdAt']],
          agentChats: ['id', ['projectId', 'updated']],
          library: ['id', ['kind', 'name', 'updatedAt']],
        };
        for (const [name, [keyPath, indexes]] of Object.entries(stores)) {
          const store = open.result.createObjectStore(name, { keyPath });
          for (const index of indexes) store.createIndex(index, index);
        }
      };
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const work = open.result.transaction(
          ['projects', 'assets'],
          'readwrite',
        );
        const { id, name, schemaVersion, updatedAt, createdAt } = project;
        work.objectStore('projects').put({
          id,
          name,
          schemaVersion,
          updatedAt,
          createdAt,
          project,
        });
        assets.forEach(({ dataUrl: _, ...asset }: Any, i: number) =>
          work
            .objectStore('assets')
            .put({ ...asset, projectId: id, blob: blobs[i] }),
        );
        work.onerror = () => reject(work.error);
        work.oncomplete = () => {
          open.result.close();
          resolve();
        };
      };
    });
  }, saved);

  await page.goto('/');
  const [project] = await stored(page);
  expect(project).toEqual(migrated);
  // Fonts and glyph edges can differ slightly between browser versions.
  expect(await difference(page)).toBeLessThan(LIMIT);

  // Editing moves the project to the new layout without losing anything.
  await page.evaluate(async () => {
    const load = (path: string): Promise<Any> =>
      import(/* @vite-ignore */ path);
    const { storage } = await load('/src/lib/adapters/index.ts');
    const [{ id }] = await storage.listProjects();
    await storage.saveProject({
      ...(await storage.getProject(id)),
      name: 'Renamed',
    });
  });
  await page.reload();
  const [renamed] = await stored(page);
  expect(content(renamed)).toEqual({
    ...content(migrated),
    name: 'Renamed',
  });
});

test('a 1.2.1 backup restores twice without mixing its copies', async ({
  page,
}) => {
  await page.goto('/');
  const state = await page.evaluate(async (text) => {
    const load = (path: string): Promise<Any> =>
      import(/* @vite-ignore */ path);
    const { parseBackup, restoreAppBackup } = await load(
      '/src/editor/backup/appBackup.ts',
    );
    const { assetStorage, brandProfiles } = await load(
      '/src/lib/adapters/index.ts',
    );
    await restoreAppBackup(parseBackup(text));
    await restoreAppBackup(parseBackup(text));
    const brands = await brandProfiles.listProfiles();
    return {
      brands: brands.map(({ name }: Any) => name),
      logos: await Promise.all(
        brands.map(
          async ({ logoAssetId }: Any) =>
            (await assetStorage.getAssetBlob(logoAssetId)).size > 0,
        ),
      ),
    };
  }, backup);
  expect(state).toEqual({
    brands: ['Old brand', 'Old brand'],
    logos: [true, true],
  });
  const projects = await stored(page);
  expect(projects).toHaveLength(2);
  for (const project of projects)
    expect(content(project)).toEqual(content(migrated));
  const ids = projects.flatMap((project) => [
    project.id,
    ...project.assets.map((asset: Any) => asset.id),
  ]);
  expect(new Set(ids).size).toBe(6);
  expect(await difference(page)).toBeLessThan(LIMIT);
});

test('a 1.2.1 clip keeps its size, length and frames', async ({ page }) => {
  await page.goto('/');
  const clip = await page.evaluate(async (file) => {
    const load = (path: string): Promise<Any> =>
      import(/* @vite-ignore */ path);
    const { importProjectText } = await load('/src/editor/export/calqoFile.ts');
    const { projectStore } = await load('/src/lib/state/projectStore.ts');
    const { exportAnimatedSceneImage } = await load(
      '/src/editor/export/animatedImageExport.ts',
    );
    const id = await importProjectText(JSON.stringify(file));
    const { width, height, fps, frameCount, sceneCount } =
      await exportAnimatedSceneImage({
        project: projectStore.getState().projects[id],
        locale: 'fr',
      });
    return { width, height, fps, frameCount, sceneCount };
  }, saved);
  // As exported by 1.2.1.
  expect(clip).toEqual({
    width: 720,
    height: 720,
    fps: 15,
    frameCount: 83,
    sceneCount: 2,
  });
});
