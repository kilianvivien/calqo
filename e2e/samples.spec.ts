import { readFileSync, writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { apart, board, openKit, type Any } from './helpers/identityKit';

/** Roadmap 1.3, phase 11: the identity kit in every exchange format, as written
 * by 1.3.0. Later versions have to keep opening these files. After a deliberate
 * change to a writer, run with CALQO_WRITE_SAMPLES=1 and review them by hand. */
const DIR = 'src/tests/fixtures/interchange/';
const SAMPLES = {
  svg: 'kit.svg',
  pdf: 'kit.pdf',
  psd: 'kit.psd',
  figma: 'kit.calqo-figma.zip',
  sketch: 'kit.sketch',
};
const read = (name: string) => readFileSync(DIR + name).toString('base64');

/** Opens a sample and reports its layers, a picture and what the report says. */
const open = (page: Page, name: string) =>
  page.evaluate(
    async ([name, data]) => {
      const load = (path: string): Promise<Any> =>
        import(/* @vite-ignore */ path);
      const session = await load('/src/editor/interchange/session.ts');
      const { exportArtboardRaster } = await load(
        '/src/editor/export/rasterExport.ts',
      );
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const { signal } = new AbortController();
      const source = await session.openDesign(new File([bytes], name), signal);
      const facts = await session.readPages(
        source,
        [0],
        { appearance: false, scale: 1 },
        signal,
      );
      const design = await session.prepareDesign(facts, {
        name: 'kit',
        target: { kind: 'open' },
        fonts: new Map(),
        links: new Map(),
        locale: 'fr',
        signal,
      });
      source.close();
      const [artboard] = design.boards;
      const blob: Blob = await exportArtboardRaster({
        artboard,
        locale: 'fr',
        format: 'png',
        pixelRatio: 0.5,
      });
      const picture = await new Promise<string>((done) => {
        const reader = new FileReader();
        reader.onload = () => done(reader.result as string);
        reader.readAsDataURL(blob);
      });
      const all = (layers: Any[]): Any[] =>
        layers.flatMap((layer) => [layer, ...all(layer.children ?? [])]);
      const layers = all(artboard.layers);
      const count = (test: (layer: Any) => boolean) =>
        layers.filter(test).length;
      return {
        picture,
        size: [artboard.width, artboard.height],
        found: {
          text: count(({ type }) => type === 'text'),
          paths: count(({ type }) => type === 'shape'),
          pictures: count(({ type }) => type === 'image'),
          masks: count(({ layerMask, mask }) => !!(layerMask ?? mask)),
          gradients: count(({ fill }) => /linear|radial/.test(fill?.type)),
          holes: count(
            ({ pathSegments }) =>
              pathSegments?.filter(({ move }: Any) => move).length > 1,
          ),
        },
      };
    },
    [name, read(name)],
  );

test('writes the samples', async ({ page }) => {
  test.skip(!process.env.CALQO_WRITE_SAMPLES, 'Only on request.');
  await openKit(page);
  for (const [format, name] of Object.entries(SAMPLES)) {
    const data = await page.evaluate(async (format) => {
      const load = (path: string): Promise<Any> =>
        import(/* @vite-ignore */ path);
      const { projectStore } = await load('/src/lib/state/projectStore.ts');
      const { workspaceStore } = await load('/src/lib/state/workspaceStore.ts');
      const { exportEditable } = await load(
        '/src/editor/interchange/exportEditable.ts',
      );
      const project =
        projectStore.getState().projects[
          workspaceStore.getState().activeProjectId
        ];
      const { files } = await exportEditable(project, project.artboards, {
        format,
        text: format === 'psd' ? 'paths' : 'live',
        locales: ['fr'],
        signal: new AbortController().signal,
      });
      const bytes = new Uint8Array(await files[0].blob.arrayBuffer());
      let text = '';
      for (const byte of bytes) text += String.fromCharCode(byte);
      return btoa(text);
    }, format);
    writeFileSync(DIR + name, Buffer.from(data, 'base64'));
  }
  const { picture } = await board(page);
  writeFileSync(`${DIR}kit.png`, Buffer.from(picture.split(',')[1], 'base64'));
});

/** Editable objects expected from each file, and the largest mean difference
 * from `kit.png`, out of 255. */
const EXPECTED: Record<string, [Record<string, number>, number]> = {
  // The clipped photo stays a picture with its clip inside.
  svg: [
    { text: 4, paths: 6, pictures: 1, masks: 0, gradients: 2, holes: 1 },
    1,
  ],
  // Text in Lora becomes outlines, and the shadow a picture.
  pdf: [
    { text: 3, paths: 8, pictures: 2, masks: 0, gradients: 2, holes: 2 },
    1,
  ],
  // Text is saved as pixels.
  psd: [
    { text: 0, paths: 5, pictures: 7, masks: 1, gradients: 1, holes: 1 },
    1,
  ],
  figma: [
    { text: 4, paths: 7, pictures: 1, masks: 1, gradients: 2, holes: 1 },
    0.5,
  ],
  sketch: [
    { text: 4, paths: 7, pictures: 1, masks: 1, gradients: 2, holes: 1 },
    0.5,
  ],
};

for (const [format, name] of Object.entries(SAMPLES))
  test(`opens the ${format} sample with the same objects`, async ({ page }) => {
    await page.goto('/');
    const { picture, size, found } = await open(page, name);
    const [objects, limit] = EXPECTED[format];
    expect(size).toEqual([1080, 1080]);
    expect(found).toEqual(objects);
    const reference = `data:image/png;base64,${read('kit.png')}`;
    expect(await apart(page, [reference, picture])).toBeLessThan(limit);
  });

test('keeps lines whole while the fonts are still loading', async ({
  page,
}) => {
  await page.route(/\.woff2?(\?|$)/, async (route) => {
    await new Promise((done) => setTimeout(done, 1500));
    await route.continue();
  });
  // Stand in for a system whose own font is much wider than Inter.
  await page.addInitScript(() => {
    const { measureText } = CanvasRenderingContext2D.prototype;
    CanvasRenderingContext2D.prototype.measureText = function (text) {
      const real = measureText.call(this, text);
      const bold = / 700 |^700 /.test(this.font) || /bold/.test(this.font);
      const loaded = [...document.fonts].some(
        (face) =>
          /Inter/.test(face.family) &&
          face.weight === (bold ? '700' : '400') &&
          face.status === 'loaded',
      );
      if (loaded || !/Inter/.test(this.font)) return real;
      return new Proxy(real, {
        get: (target, key) => {
          const value = Reflect.get(target, key, target);
          return key === 'width' ? (value as number) * 1.6 : value;
        },
      });
    };
  });
  await page.goto('/');
  const { found } = await open(page, SAMPLES.svg);
  expect(found).toEqual(EXPECTED.svg[0]);
});

for (const [format, name] of Object.entries(SAMPLES))
  test(`a damaged ${format} file leaves nothing behind`, async ({ page }) => {
    test.slow();
    await page.goto('/');
    const result = await page.evaluate(
      async ([name, data]) => {
        const load = (path: string): Promise<Any> =>
          import(/* @vite-ignore */ path);
        const session = await load('/src/editor/interchange/session.ts');
        const { db } = await load('/src/lib/db/dexie.ts');
        const good = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
        // A small seeded generator, so that a failure can be repeated.
        let seed = 7;
        const random = (end: number) =>
          (seed = (seed * 48271) % 2147483647) % end;
        const damage = (round: number) => {
          if (round % 3 === 0) return good.slice(0, random(good.length));
          const bytes = good.slice();
          if (round % 3 === 1)
            for (let i = 0; i < 12; i++)
              bytes[random(bytes.length)] = random(256);
          else {
            const start = random(bytes.length);
            bytes.fill(random(2) * 255, start, start + 64);
          }
          return bytes;
        };
        const outcomes: Record<string, number> = {};
        let slowest = 0;
        for (let round = 0; round < 45; round++) {
          const started = performance.now();
          const control = new AbortController();
          let source: Any;
          let outcome = 'opened';
          try {
            source = await session.openDesign(
              new File([damage(round)], name),
              control.signal,
            );
            const facts = await session.readPages(
              source,
              [0],
              { appearance: false, scale: 1 },
              control.signal,
            );
            const design = await session.prepareDesign(facts, {
              name: 'kit',
              target: { kind: 'open' },
              fonts: new Map(),
              links: new Map(),
              locale: 'fr',
              signal: control.signal,
            });
            await design.discard?.();
          } catch (error) {
            outcome =
              typeof (error as Any).code === 'string'
                ? (error as Any).code
                : `unexpected ${String(error)}`;
          }
          source?.close();
          outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
          slowest = Math.max(slowest, performance.now() - started);
        }
        return {
          outcomes,
          slowest,
          stored: [await db.projects.count(), await db.assets.count()],
        };
      },
      [name, read(name)],
    );
    expect(
      Object.keys(result.outcomes).filter((key) => /unexpected/.test(key)),
    ).toEqual([]);
    expect(result.slowest).toBeLessThan(20_000);
    expect(result.stored).toEqual([0, 0]);
  });
