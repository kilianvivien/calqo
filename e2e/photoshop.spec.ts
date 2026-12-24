import { expect, test, type Page } from '@playwright/test';
import {
  initializeCanvas,
  readPsd,
  writePsdUint8Array,
  type Layer,
} from 'ag-psd';

/** Roadmap 1.3, phase 7: open Photoshop files and write them again. */
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

initializeCanvas(
  () => {
    throw new Error('No canvas here.');
  },
  (width, height) =>
    ({
      width,
      height,
      data: new Uint8ClampedArray(width * height * 4),
    }) as ImageData,
);

type Rgba = [number, number, number, number];
const picture = (
  width: number,
  height: number,
  color: (x: number, y: number) => Rgba,
) => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) data.set(color(x, y), (y * width + x) * 4);
  return { width, height, data };
};
const plain = (width: number, height: number, color: Rgba) =>
  picture(width, height, () => color);
const PAPER: Rgba = [250, 245, 235, 255];
/** Soft at the left and right edges, where a wrong alpha would show. */
const PHOTO = picture(120, 80, (x) => [
  40 + x,
  90,
  200 - x,
  Math.min(255, Math.min(x, 119 - x) * 25),
]);

/** A poster as Photoshop saves it: groups, a masked photo and a headline. */
const poster = (more: Record<string, unknown> = {}, bits: 8 | 16 = 8) =>
  Buffer.from(
    writePsdUint8Array({
      width: 400,
      height: 300,
      bitsPerChannel: bits,
      imageData: plain(400, 300, PAPER),
      children: [
        { name: 'Background', imageData: plain(400, 300, PAPER) },
        {
          name: 'Pictures',
          children: [
            {
              name: 'Photo',
              left: 40,
              top: 100,
              imageData: PHOTO,
              mask: {
                left: 60,
                top: 110,
                right: 140,
                bottom: 170,
                defaultColor: 0,
                imageData: plain(80, 60, [255, 255, 255, 255]),
              },
            },
            {
              name: 'Badge',
              left: 250,
              top: 120,
              blendMode: 'multiply',
              imageData: plain(60, 60, [255, 200, 0, 255]),
            },
          ],
        },
        {
          name: 'Decor',
          opacity: 0.5,
          blendMode: 'normal',
          children: [
            {
              name: 'Dot',
              left: 330,
              top: 20,
              imageData: plain(40, 40, [0, 120, 80, 255]),
            },
          ],
        },
        {
          name: 'Headline',
          left: 30,
          top: 32,
          imageData: plain(180, 30, [20, 20, 20, 255]),
          text: {
            text: 'Old headline',
            transform: [1, 0, 0, 1, 30, 60],
            style: {
              font: { name: 'Inter-Bold' },
              fontSize: 32,
              fillColor: { r: 20, g: 20, b: 20 },
            },
          },
        },
      ],
      ...more,
    }),
  );
const file = (name: string, buffer: Buffer) => ({
  name,
  mimeType: 'image/vnd.adobe.photoshop',
  buffer,
});

const run = (page: Page, name: string) =>
  page.evaluate(async (command) => {
    const path = '/src/app/commands/appCommands.ts';
    const { invokeAppCommand } = await import(/* @vite-ignore */ path);
    return invokeAppCommand(command);
  }, name);
const project = (page: Page): Promise<Any> =>
  page.evaluate(async () => {
    const load = (path: string): Promise<Any> =>
      import(/* @vite-ignore */ path);
    const { projectStore } = await load('/src/lib/state/projectStore.ts');
    const { workspaceStore } = await load('/src/lib/state/workspaceStore.ts');
    return projectStore.getState().projects[
      workspaceStore.getState().activeProjectId
    ];
  });
/** Change layers by name, as an edit in the app would. */
const edit = (page: Page, changes: Record<string, Any>) =>
  page.evaluate(async (values) => {
    const load = (path: string): Promise<Any> =>
      import(/* @vite-ignore */ path);
    const { editProject } = await load(
      '/src/editor/commands/projectCommands.ts',
    );
    const { workspaceStore } = await load('/src/lib/state/workspaceStore.ts');
    editProject(
      workspaceStore.getState().activeProjectId,
      (draft: Any) => {
        const visit = (layers: Any[]) => {
          for (const layer of layers) {
            Object.assign(layer, values[layer.name] ?? {});
            visit(layer.children ?? []);
          }
        };
        visit(draft.artboards[0].layers);
        Object.assign(draft, values.project ?? {});
      },
      { undoable: true },
    );
  }, changes);
/** The board as it exports, in raw pixels. */
const pixels = (page: Page): Promise<number[]> =>
  page.evaluate(async () => {
    const load = (path: string): Promise<Any> =>
      import(/* @vite-ignore */ path);
    const { projectStore } = await load('/src/lib/state/projectStore.ts');
    const { workspaceStore } = await load('/src/lib/state/workspaceStore.ts');
    const { exportArtboardCanvas } = await load(
      '/src/editor/export/rasterExport.ts',
    );
    const { artboards } =
      projectStore.getState().projects[
        workspaceStore.getState().activeProjectId
      ];
    const canvas = await exportArtboardCanvas({
      artboard: artboards[0],
      locale: 'en',
      transparent: false,
    });
    const { width, height } = canvas;
    return [...canvas.getContext('2d')!.getImageData(0, 0, width, height).data];
  });
/** The share of pixels that differ clearly. */
const difference = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  expect(a.length).toBe(b.length);
  let count = 0;
  for (let i = 0; i < a.length; i += 4)
    if ([0, 1, 2].some((c) => Math.abs(a[i + c] - b[i + c]) > 12)) count++;
  return count / (a.length / 4);
};
const all = (layers: Any[]): Any[] =>
  layers.flatMap((layer) => [layer, ...all(layer.children ?? [])]);
const outline = (layers: Any[]): Any[] =>
  layers.map((layer) =>
    layer.children ? { [layer.name]: outline(layer.children) } : layer.name,
  );
const dialog = (page: Page) => page.getByRole('dialog');
const button = (page: Page, name: string) =>
  dialog(page).getByRole('button', { name });

async function open(page: Page, name: string, buffer: Buffer) {
  await run(page, 'file.openDesign');
  await page.getByTestId('interchange-file').setInputFiles(file(name, buffer));
}
async function save(page: Page) {
  const download = page.waitForEvent('download');
  await button(page, 'Save file').click();
  const saved = await download;
  const chunks: Buffer[] = [];
  for await (const chunk of await saved.createReadStream())
    chunks.push(chunk as Buffer);
  return { name: saved.suggestedFilename(), bytes: Buffer.concat(chunks) };
}

test('edits a Photoshop poster and sends it back', async ({ page }) => {
  test.slow();
  await page.goto('/');
  await open(page, 'poster.psd', poster());
  await expect(dialog(page).getByText('400 × 300')).toBeVisible();
  await button(page, 'Continue').click();
  await button(page, 'Open as project').click();
  await expect(dialog(page)).toHaveCount(0);

  const opened = await project(page);
  const [board] = opened.artboards;
  expect(board).toMatchObject({ width: 400, height: 300 });
  expect(board.background.color.toLowerCase()).toBe('#faf5eb');
  const layers = all(board.layers);
  const byName = (name: string) => layers.find((layer) => layer.name === name);
  expect(byName('Headline')).toMatchObject({
    type: 'text',
    text: { en: 'Old headline' },
    style: { fontFamily: 'Inter', fontSize: 32, fontWeight: 700 },
  });
  expect(byName('Photo')).toMatchObject({
    type: 'image',
    layerMask: { kind: 'clip' },
  });
  expect(byName('Badge').blendMode).toBe('multiply');
  expect(byName('Decor').opacity).toBeCloseTo(0.5, 1);

  // Edit the headline, move the masked photo and hide a group.
  const window = layers.find(
    (layer) => layer.id === byName('Photo').layerMask.sourceId,
  );
  await edit(page, {
    Headline: { text: { en: 'New headline' } },
    Photo: { x: byName('Photo').x + 50 },
    [window.name]: { x: window.x + 50 },
    Decor: { visible: false },
  });
  const edited = await pixels(page);

  await run(page, 'file.exportEditable');
  await dialog(page).getByRole('radio', { name: 'Photoshop' }).click();
  await button(page, 'Save file').and(page.locator(':enabled')).waitFor();
  const { name, bytes } = await save(page);
  expect(name).toBe('poster.psd');

  // What another reader finds in the file.
  const psd = readPsd(bytes, { useImageData: true });
  expect(psd).toMatchObject({ width: 400, height: 300, bitsPerChannel: 8 });
  expect(outline(psd.children!)).toEqual([
    'Background',
    { Pictures: ['Photo', 'Badge'] },
    { Decor: ['Dot'] },
    'Headline',
  ]);
  const [, pictures, decor, headline] = psd.children as Layer[];
  expect(pictures.blendMode).toBe('pass through');
  expect(decor.hidden).toBe(true);
  expect(decor.opacity).toBeCloseTo(0.5, 1);
  // The words are pixels until Photoshop text has been checked by a person.
  expect(headline.imageData).toBeTruthy();
  const [photo, badge] = pictures.children!;
  expect(badge.blendMode).toBe('multiply');
  expect([photo.left, photo.top]).toEqual([91, 100]);
  // The mask moved with the photo and shows the same part of it.
  const mask = photo.mask!;
  const shows = (x: number, y: number) =>
    mask.imageData!.data[
      ((y - mask.top!) * mask.imageData!.width + x - mask.left!) * 4
    ];
  expect([
    shows(108, 140),
    shows(112, 140),
    shows(188, 112),
    shows(192, 112),
  ]).toEqual([0, 255, 255, 0]);
  // Soft edges keep their own color instead of blending with paper or black.
  const { width, data } = photo.imageData!;
  const soft = 40 * width * 4 + 3 * 4;
  expect(data[soft + 3]).toBeGreaterThan(60);
  expect(data[soft + 3]).toBeLessThan(140);
  expect(Math.abs(data[soft] - 44)).toBeLessThan(8);
  expect(Math.abs(data[soft + 2] - 196)).toBeLessThan(8);
  expect(difference(psd.imageData!.data, edited)).toBeLessThan(0.001);

  // And again into Calqo.
  await button(page, 'Close')
    .click({ timeout: 500 })
    .catch(() => undefined);
  await open(page, 'again.psd', bytes);
  await button(page, 'Continue').click();
  await button(page, 'Open as project').click();
  await expect(dialog(page)).toHaveCount(0);
  const again = await project(page);
  expect(again.name).toBe('again');
  expect(
    all(again.artboards[0].layers).find((layer) => layer.name === 'Decor')
      .visible,
  ).toBe(false);
  expect(difference(await pixels(page), edited)).toBeLessThan(0.001);
});

test('starts in Calqo and comes back from another editor', async ({ page }) => {
  test.slow();
  await page.goto('/');
  await page
    .getByRole('button', { name: /Instagram square/i })
    .first()
    .click();
  await expect(page.locator('.konvajs-content').first()).toBeVisible();
  await page.evaluate(async () => {
    const load = (path: string): Promise<Any> =>
      import(/* @vite-ignore */ path);
    const { editProject } = await load(
      '/src/editor/commands/projectCommands.ts',
    );
    const { workspaceStore } = await load('/src/lib/state/workspaceStore.ts');
    const base = {
      rotation: 0,
      opacity: 1,
      visible: true,
      locked: false,
    };
    editProject(
      workspaceStore.getState().activeProjectId,
      (draft: Any) => {
        draft.name = 'Kit';
        draft.contentLocales = ['en', 'fr'];
        draft.artboards[0].layers = [
          {
            ...base,
            id: 'card',
            name: 'Card',
            type: 'shape',
            shape: 'rect',
            x: 100,
            y: 100,
            w: 500,
            h: 300,
            cornerRadius: 40,
            fill: { type: 'solid', color: '#1864ab' },
            effects: {
              stack: [
                {
                  type: 'dropShadow',
                  color: '#000000',
                  opacity: 0.4,
                  blur: 30,
                  offsetX: 0,
                  offsetY: 20,
                },
              ],
            },
          },
          {
            ...base,
            id: 'words',
            name: 'Words',
            type: 'text',
            text: { en: 'Hello', fr: 'Bonjour à tous' },
            x: 140,
            y: 500,
            w: 700,
            h: 90,
            rotation: 10,
            style: {
              fontFamily: 'Inter',
              fontSize: 64,
              fontWeight: 700,
              fontStyle: 'normal',
              textDecoration: 'none',
              color: '#222222',
              align: 'left',
              lineHeight: 1.2,
              letterSpacing: 0,
            },
          },
        ];
      },
      { undoable: true },
    );
  });
  await run(page, 'file.exportEditable');
  await dialog(page).getByRole('radio', { name: 'Photoshop' }).click();
  await button(page, 'Save file').and(page.locator(':enabled')).waitFor();
  const { bytes } = await save(page);
  const psd = readPsd(bytes, { useImageData: true });
  const card = psd.children!.find((layer) => layer.name === 'Card')!;
  expect(card.vectorFill).toMatchObject({
    type: 'color',
    color: { r: 24, g: 100, b: 171 },
  });
  expect(card.effects!.dropShadow).toMatchObject([
    { size: { value: 30 }, distance: { value: 20 }, angle: 90 },
  ]);

  // Another editor hides the text, renames the card and moves it.
  const words = psd.children!.find((layer) => layer.name === 'Words')!;
  words.hidden = true;
  card.name = 'Moved card';
  for (const { knots } of card.vectorMask!.paths)
    for (const knot of knots)
      knot.points = knot.points.map((v, i) => (i % 2 ? v : v + 80));
  card.left! += 80;
  card.right! += 80;
  await open(page, 'back.psd', Buffer.from(writePsdUint8Array(psd)));
  await button(page, 'Continue').click();
  await button(page, 'Open as project').click();
  await expect(dialog(page)).toHaveCount(0);
  const [moved, hidden] = (await project(page)).artboards[0].layers;
  expect(moved).toMatchObject({
    name: 'Moved card',
    type: 'shape',
    w: 500,
    h: 300,
    fill: { color: '#1864ab' },
    effects: { stack: [{ type: 'dropShadow', offsetY: 20, blur: 30 }] },
  });
  expect(moved.x).toBeCloseTo(180, 0);
  expect(hidden).toMatchObject({ name: 'Words', visible: false });
});

test('writes one Photoshop file for each language', async ({ page }) => {
  await page.goto('/');
  await open(page, 'poster.psd', poster());
  await button(page, 'Continue').click();
  await button(page, 'Open as project').click();
  await expect(dialog(page)).toHaveCount(0);
  await edit(page, {
    project: { contentLocales: ['en', 'fr'] },
    Headline: { text: { en: 'Hello', fr: 'Bonjour à tous' } },
  });
  await run(page, 'file.exportEditable');
  await dialog(page).getByRole('radio', { name: 'Photoshop' }).click();
  await dialog(page).getByLabel('Content language').selectOption('*');
  await expect(dialog(page).getByText('Headline (fr)')).toBeVisible();
  const { name, bytes } = await save(page);
  expect(name).toBe('poster.zip');
  expect(bytes.includes('en/poster.psd')).toBe(true);
  expect(bytes.includes('fr/poster.psd')).toBe(true);
});

test('asks before it converts colors, and explains what it cannot open', async ({
  page,
}) => {
  await page.goto('/');
  await open(page, 'deep.psd', poster({}, 16));
  await expect(button(page, 'Continue')).toBeDisabled();
  await dialog(page)
    .getByLabel(/Convert colors to 8-bit sRGB/)
    .check();
  await button(page, 'Continue').click();
  await button(page, 'Open as project').click();
  await expect(dialog(page)).toHaveCount(0);
  const { artboards } = await project(page);
  expect(outline(artboards[0].layers).length).toBeGreaterThan(2);

  // CMYK opens as one picture, and says that its colors are approximate.
  const cmyk = poster({ colorMode: 4 });
  await open(page, 'print.psd', cmyk);
  await expect(
    dialog(page).getByLabel(/It can only open one picture/),
  ).toBeVisible();
  await expect(
    dialog(page).getByRole('radio', { name: 'Editable layers' }),
  ).toHaveCount(0);
  await expect(button(page, 'Continue')).toBeDisabled();

  const lab = poster();
  lab.writeUInt16BE(9, 24);
  const input = page.getByTestId('interchange-file');
  await input.setInputFiles(file('lab.psd', lab));
  await expect(dialog(page).getByRole('alert')).toContainText('RGB Color');
  await input.setInputFiles(file('cut.psd', poster().subarray(0, 900)));
  await expect(dialog(page).getByRole('alert')).toContainText('damaged');
  const huge = poster();
  huge.writeUInt32BE(300_000, 14);
  await input.setInputFiles(file('huge.psd', huge));
  await expect(dialog(page).getByRole('alert')).toContainText('too large');
});

test('places artwork as one step that can be undone', async ({ page }) => {
  await page.goto('/');
  await page
    .getByRole('button', { name: /Instagram square/i })
    .first()
    .click();
  await expect(page.locator('.konvajs-content').first()).toBeVisible();
  const before = await project(page);
  const place = async () => {
    await run(page, 'file.placeDesign');
    await page
      .getByTestId('interchange-file')
      .setInputFiles(file('poster.psd', poster()));
    await button(page, 'Continue').click();
    await expect(button(page, 'Place on artboard')).toBeEnabled();
  };
  await place();
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  expect(await project(page)).toEqual(before);
  await place();
  await button(page, 'Place on artboard').click();
  await expect(dialog(page)).toHaveCount(0);
  const [group] = (await project(page)).artboards[0].layers;
  // The paper color comes along, because the board has its own.
  expect(outline([group])).toEqual([
    { poster: expect.arrayContaining(['Background', 'Headline']) },
  ]);
  await run(page, 'edit.undo');
  expect((await project(page)).artboards).toEqual(before.artboards);
});
