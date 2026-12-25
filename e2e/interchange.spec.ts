import { expect, test, type Page } from '@playwright/test';
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';

/** Roadmap 1.3, phase 5: open, place and send back SVG and PDF. */
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const PIXEL =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

/** A missing font, an absent linked photo, a nested mask and a filter. */
const POSTER = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300">
<style>.brand{fill:#1864ab}</style>
<defs><linearGradient id="g"><stop stop-color="#ffd43b"/><stop offset="1" stop-color="#e03131"/></linearGradient>
<filter id="blur"><feGaussianBlur stdDeviation="3"/></filter>
<clipPath id="outer"><rect x="20" y="180" width="60" height="100"/></clipPath>
<clipPath id="inner"><circle cx="60" cy="230" r="40"/></clipPath></defs>
<g id="Logo"><path class="brand" fill-rule="evenodd" d="M20 20H80V80H20ZM35 35H65V65H35Z"/><circle cx="130" cy="50" r="30" fill="url(#g)"/></g>
<text x="200" y="60" font-family="Nowhere Sans" font-size="32" fill="#222222">Headline</text>
<g clip-path="url(#outer)"><rect clip-path="url(#inner)" x="10" y="180" width="100" height="100" fill="#7048e8"/></g>
<rect id="Glow" x="150" y="190" width="60" height="60" fill="#f76707" filter="url(#blur)"/>
<image id="Team" href="photos/team.png" x="280" y="180" width="80" height="60"/>
</svg>`;

const file = (name: string, content: string | Uint8Array) => ({
  name,
  mimeType: name.endsWith('.svg') ? 'image/svg+xml' : 'application/pdf',
  buffer: Buffer.from(content),
});

const run = <T>(page: Page, name: string, ...args: unknown[]) =>
  page.evaluate(
    async ([command, values]) => {
      const load = (path: string): Promise<Any> =>
        import(/* @vite-ignore */ path);
      const { invokeAppCommand } = await load(
        '/src/app/commands/appCommands.ts',
      );
      return invokeAppCommand(command, ...(values as unknown[]));
    },
    [name, args] as const,
  ) as Promise<T>;

/** The active project and the assets stored for all projects. */
const state = (page: Page) =>
  page.evaluate(async () => {
    const load = (path: string): Promise<Any> =>
      import(/* @vite-ignore */ path);
    const { projectStore } = await load('/src/lib/state/projectStore.ts');
    const { workspaceStore } = await load('/src/lib/state/workspaceStore.ts');
    const { historyStore } = await load('/src/lib/state/historyStore.ts');
    const { selectionStore } = await load('/src/lib/state/selectionStore.ts');
    const { db } = await load('/src/lib/db/dexie.ts');
    const id = workspaceStore.getState().activeProjectId;
    return {
      project: projectStore.getState().projects[id] as Any,
      undo: (historyStore.getState().histories[id]?.past.length ?? 0) as number,
      selected: selectionStore.getState().selectedLayerIds as string[],
      stored: (await db.assets.toCollection().primaryKeys()) as string[],
    };
  });

const all = (layers: Any[]): Any[] =>
  layers.flatMap((layer) => [layer, ...all(layer.children ?? [])]);

async function newBoard(page: Page) {
  await page.goto('/');
  await page
    .getByRole('button', { name: /Instagram square/i })
    .first()
    .click();
  await expect(page.locator('.konvajs-content').first()).toBeVisible();
}

const dialog = (page: Page) => page.getByRole('dialog');

test('opens an SVG as editable layers, with a report', async ({ page }) => {
  await page.goto('/');
  await run(page, 'file.openDesign');
  await page
    .getByTestId('interchange-file')
    .setInputFiles(file('poster.svg', POSTER));

  // What to know before converting.
  await expect(dialog(page).getByText('Nowhere Sans')).toBeVisible();
  await expect(dialog(page).getByText('team.png')).toBeVisible();
  await dialog(page)
    .getByLabel('Replacement for Nowhere Sans')
    .selectOption('Georgia');
  await dialog(page).getByRole('button', { name: 'Continue' }).click();

  // The absent photo has to be acknowledged.
  const confirm = dialog(page).getByRole('button', { name: 'Open as project' });
  await expect(confirm).toBeDisabled();
  await expect(dialog(page).getByAltText('Original')).toBeVisible();
  await expect(dialog(page).getByAltText('Calqo')).toBeVisible();
  const download = page.waitForEvent('download');
  await dialog(page).getByRole('button', { name: 'Save report' }).click();
  expect((await download).suggestedFilename()).toBe('poster-report.txt');
  await dialog(page).getByLabel('Continue without the skipped items').check();
  await confirm.click();
  await expect(dialog(page)).toHaveCount(0);

  const { project, stored } = await state(page);
  expect(project).toMatchObject({
    name: 'poster',
    artboards: [{ width: 400, height: 300 }],
  });
  const layers = all(project.artboards[0].layers);
  const byName = (name: string) => layers.find((layer) => layer.name === name);
  expect(byName('Logo').children).toMatchObject([
    { shape: 'path', fillRule: 'evenodd', fill: { color: '#1864ab' } },
    { shape: 'path', fill: { type: 'linear' } },
  ]);
  expect(byName('Headline')).toMatchObject({
    type: 'text',
    style: { fontFamily: 'Georgia', fontSize: 32 },
  });
  expect(byName('Glow').type).toBe('svg');
  // The mask inside a mask stays two masks.
  expect(layers.filter((layer) => layer.layerMask)).toHaveLength(2);
  // The linked photo is a reference without a picture behind it.
  const linked = byName('Team').assetId;
  expect(project.assets.map((asset: Any) => asset.id)).toContain(linked);
  expect(stored).not.toContain(linked);

  // The report leads to the layers.
  const report = page.getByRole('region', { name: 'Report for poster' });
  await report.getByRole('button', { name: /^Glow/ }).click();
  expect((await state(page)).selected).toEqual([byName('Glow').id]);

  // Everything is stored, so it is there again after a restart.
  await page.reload();
  await expect(page.locator('.konvajs-content').first()).toBeVisible();
  const again = await state(page);
  expect(again.project.artboards).toEqual(project.artboards);
});

test('places artwork in one step, and leaves nothing behind when cancelled', async ({
  page,
}) => {
  await newBoard(page);
  const before = await state(page);
  const prepare = async () => {
    await run(page, 'file.placeDesign');
    await page
      .getByTestId('interchange-file')
      .setInputFiles(file('poster.svg', POSTER));
    await dialog(page)
      .getByLabel('Find team.png')
      .setInputFiles({
        name: 'found.png',
        mimeType: 'image/png',
        buffer: Buffer.from(PIXEL, 'base64'),
      });
    await dialog(page).getByRole('button', { name: 'Continue' }).click();
    await expect(
      dialog(page).getByRole('button', { name: 'Place on artboard' }),
    ).toBeEnabled();
  };

  // Pictures are stored for the preview, and removed with it.
  await prepare();
  expect((await state(page)).stored.length).toBeGreaterThan(
    before.stored.length,
  );
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect
    .poll(async () => (await state(page)).stored)
    .toEqual(before.stored);
  expect((await state(page)).project).toEqual(before.project);

  await prepare();
  await dialog(page).getByRole('button', { name: 'Place on artboard' }).click();
  await expect(dialog(page)).toHaveCount(0);
  const placed = await state(page);
  expect(placed.undo).toBe(before.undo + 1);
  const [group] = placed.project.artboards[0].layers;
  expect(group).toMatchObject({ type: 'group', name: 'poster' });
  expect(placed.selected).toEqual([group.id]);
  // The found photo is part of the project now.
  const team = all([group]).find((layer) => layer.name === 'Team');
  expect(placed.stored).toContain(team.assetId);

  await run(page, 'edit.undo');
  expect((await state(page)).project.artboards).toEqual(
    before.project.artboards,
  );
});

test('reads PDF pages and explains files it cannot open', async ({ page }) => {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.HelveticaBold);
  for (const label of ['One', 'Two']) {
    const sheet = pdf.addPage([300, 200]);
    sheet.drawRectangle({
      x: 20,
      y: 30,
      width: 100,
      height: 50,
      color: rgb(1, 0, 0),
    });
    sheet.drawText(label, { x: 40, y: 150, size: 24, font });
  }
  await newBoard(page);
  // A drop on the canvas places a page.
  const data = await page.evaluateHandle(
    ([bytes]) => {
      const transfer = new DataTransfer();
      transfer.items.add(
        new File([Uint8Array.from(bytes)], 'kit.pdf', {
          type: 'application/pdf',
        }),
      );
      return transfer;
    },
    [[...(await pdf.save())]] as const,
  );
  await page
    .locator('.konvajs-content')
    .first()
    .dispatchEvent('drop', { dataTransfer: data });
  await expect(dialog(page).getByText('Add design file to artboard')).toBeVisible();
  await dialog(page).getByRole('radio', { name: 'Page 2' }).click();
  await dialog(page).getByLabel('Size').selectOption('2');
  await dialog(page).getByRole('button', { name: 'Continue' }).click();
  await dialog(page).getByRole('button', { name: 'Place on artboard' }).click();
  await expect(dialog(page)).toHaveCount(0);
  const { project } = await state(page);
  const [group] = project.artboards[0].layers;
  expect(group).toMatchObject({ w: 600, h: 400 });
  expect(group.children).toMatchObject([
    {
      shape: 'rect',
      x: 40,
      y: 240,
      w: 200,
      h: 100,
      fill: { color: '#ff0000' },
    },
    {
      type: 'text',
      text: { en: 'Two' },
      style: { fontSize: 48, fontWeight: 700 },
    },
  ]);

  await run(page, 'file.openDesign');
  const input = page.getByTestId('interchange-file');
  await input.setInputFiles(
    file('old.ai', '%!PS-Adobe-3.0\n%%Creator: Adobe Illustrator'),
  );
  await expect(dialog(page).getByRole('alert')).toContainText('PDF Compatible');
  await input.setInputFiles(file('broken.pdf', '%PDF-1.7 nothing here'));
  await expect(dialog(page).getByRole('alert')).toContainText('damaged');
});

test('sends three artboards to SVG and PDF and back', async ({ page }) => {
  test.slow();
  await page.goto('/');
  const result = await page.evaluate(async (poster) => {
    const load = (path: string): Promise<Any> =>
      import(/* @vite-ignore */ path);
    const session = await load('/src/editor/interchange/session.ts');
    const { exportEditable } = await load(
      '/src/editor/interchange/exportEditable.ts',
    );
    const { exportArtboardRaster } = await load(
      '/src/editor/export/rasterExport.ts',
    );
    const { signal } = new AbortController();
    const open = async (blob: Blob, name: string) => {
      const source = await session.openDesign(new File([blob], name), signal);
      const facts = await session.readPages(
        source,
        source.pages.map((_: unknown, i: number) => i),
        { appearance: false, scale: 1 },
        signal,
      );
      const design = await session.prepareDesign(facts, {
        name: 'kit',
        target: { kind: 'open' },
        fonts: new Map(),
        links: new Map(),
        locale: 'en',
        signal,
      });
      source.close();
      return design.boards as Any[];
    };
    const text = (value: string, y: number, rotation = 0) =>
      `<text x="30" y="${y}" font-family="Inter" font-size="28" transform="rotate(${rotation} 30 ${y})">${value}</text>`;
    const board = (width: number, body: string) =>
      new Blob([
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="300">${body}</svg>`,
      ]);
    const boards = [
      ...(await open(new Blob([poster]), 'a.svg')),
      ...(await open(
        board(
          500,
          `<path fill="#2b8a3e" fill-rule="evenodd" d="M50 100H250V280H50ZM100 130V250H200V130Z"/>${text('Baseline', 60)}`,
        ),
        'b.svg',
      )),
      ...(await open(
        board(
          300,
          `<g opacity="0.5"><rect x="50" y="100" width="100" height="100" fill="#e03131"/><rect x="100" y="150" width="100" height="100" fill="#1864ab"/></g>${text('Turned', 80, 10)}`,
        ),
        'c.svg',
      )),
    ];
    const pixels = async (artboard: Any) => {
      const blob = await exportArtboardRaster({
        artboard,
        locale: 'en',
        format: 'png',
        // Font hinting moves live text, not outlines, by part of a pixel at 1x.
        pixelRatio: 4,
        transparent: false,
      });
      const image = await createImageBitmap(blob);
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, image.width, image.height);
    };
    /** Share of pixels that differ clearly from every pixel around the same
     * place. Outlined text and sharper clips move an edge by part of a pixel,
     * by an amount that depends on the system. */
    const difference = async (a: Any, b: Any) => {
      const [p, q] = [await pixels(a), await pixels(b)];
      const { width, height } = p;
      if (width !== q.width || height !== q.height) return 1;
      const far = (i: number, j: number) =>
        [0, 1, 2].some((n) => Math.abs(p.data[i + n] - q.data[j + n]) > 48);
      let count = 0;
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4;
          if (!far(i, i)) continue;
          let near = false;
          for (let v = Math.max(0, y - 1); v <= Math.min(height - 1, y + 1); v++)
            for (let u = Math.max(0, x - 1); u <= Math.min(width - 1, x + 1); u++)
              near ||= !far(i, (v * width + u) * 4);
          if (!near) count++;
        }
      return count / (width * height);
    };
    const out: Record<string, Any> = {};
    for (const format of ['svg', 'pdf'])
      for (const mode of ['live', 'paths']) {
        const { files } = await exportEditable(
          { name: 'kit', assets: [] },
          boards,
          {
            format,
            text: mode,
            locales: ['en'],
            signal,
          },
        );
        const back: Any[] = [];
        for (const { name, blob } of files)
          back.push(...(await open(blob, name)));
        const differences = [];
        for (const [i, before] of boards.entries())
          differences.push(await difference(before, back[i]));
        const markup = format === 'svg' ? await files[0].blob.text() : '';
        const second = format === 'svg' ? await files[1].blob.text() : '';
        const ids = (value: string) =>
          [...value.matchAll(/ id="([^"]+)"/g)].map(([, id]) => id);
        out[`${format}-${mode}`] = {
          files: files.map((f: Any) => f.name),
          sizes: back.map((b) => [b.width, b.height]),
          differences,
          shared: ids(markup).filter((id) => ids(second).includes(id)),
          layers: back.map((b) => JSON.stringify(b.layers)),
        };
      }
    return out;
  }, POSTER);

  for (const [key, value] of Object.entries(result)) {
    expect(value.sizes, key).toEqual([
      [400, 300],
      [500, 300],
      [300, 300],
    ]);
    for (const difference of value.differences)
      expect(difference, key).toBeLessThan(0.002);
    // The hole survives as a compound path.
    expect(value.layers[1], key).toContain('"move":true');
    // Text can still be typed in, or not, as chosen.
    expect(value.layers[1].includes('"text":{"en":"Baseline"}'), key).toBe(
      key.endsWith('live'),
    );
  }
  expect(result['pdf-live'].files).toEqual(['kit.pdf']);
  expect(result['svg-live'].files).toHaveLength(3);
  // Boards can share a page without mixing up their IDs.
  expect(result['svg-live'].shared).toEqual([]);
});

test('exports for editing from the dialog', async ({ page }) => {
  await newBoard(page);
  await page.evaluate(async () => {
    const load = (path: string): Promise<Any> =>
      import(/* @vite-ignore */ path);
    const { workspaceStore } = await load('/src/lib/state/workspaceStore.ts');
    const { projectStore } = await load('/src/lib/state/projectStore.ts');
    const commands = await load('/src/editor/commands/projectCommands.ts');
    const id = workspaceStore.getState().activeProjectId;
    commands.addLayerToActiveArtboard(
      id,
      commands.createTextLayer(projectStore.getState().projects[id], 100, 100),
    );
  });
  await run(page, 'file.exportEditable');
  await expect(
    dialog(page).getByText('Stays text. The other app needs the font', {
      exact: false,
    }),
  ).toBeVisible();
  await dialog(page).getByRole('radio', { name: 'PDF' }).click();
  await expect(
    dialog(page).getByText('Everything stays editable.'),
  ).toBeVisible();
  const download = page.waitForEvent('download');
  await dialog(page).getByRole('button', { name: 'Save file' }).click();
  expect((await download).suggestedFilename()).toMatch(/\.pdf$/);
  await expect(dialog(page)).toHaveCount(0);
});

test('opens a design on a phone as a picture first', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  await page.goto('/');
  await page.getByRole('button', { name: 'Open design file…' }).click();
  await page
    .getByTestId('interchange-file')
    .setInputFiles(file('poster.svg', POSTER));
  await expect(
    dialog(page).getByRole('radio', { name: 'Same appearance' }),
  ).toBeChecked();
  await dialog(page).getByRole('button', { name: 'Continue' }).click();
  await dialog(page).getByLabel('Continue without the skipped items').check();
  await dialog(page).getByRole('button', { name: 'Open as project' }).click();
  await expect(page.locator('.konvajs-content').first()).toBeVisible();
  const { project } = await state(page);
  expect(project.artboards[0].layers).toMatchObject([
    { type: 'svg', w: 400, h: 300 },
  ]);
  await context.close();
});
