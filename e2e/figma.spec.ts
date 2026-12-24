import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

/** Roadmap 1.3, phase 8: a design goes to Figma and comes back. Figma itself is
 * a stand-in here, but the plugin's own code reads and builds in it. */
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const TEAL =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const dialog = (page: Page) => page.getByRole('dialog');
const run = (page: Page, name: string) =>
  page.evaluate(async (command) => {
    const load = (path: string): Promise<Any> =>
      import(/* @vite-ignore */ path);
    const { invokeAppCommand } = await load('/src/app/commands/appCommands.ts');
    await invokeAppCommand(command);
  }, name);

const state = (page: Page) =>
  page.evaluate(async () => {
    const load = (path: string): Promise<Any> =>
      import(/* @vite-ignore */ path);
    const { projectStore } = await load('/src/lib/state/projectStore.ts');
    const { workspaceStore } = await load('/src/lib/state/workspaceStore.ts');
    const { db } = await load('/src/lib/db/dexie.ts');
    const id = workspaceStore.getState().activeProjectId;
    return {
      project: projectStore.getState().projects[id] as Any,
      stored: (await db.assets.toCollection().primaryKeys()) as string[],
    };
  });
const all = (layers: Any[]): Any[] =>
  layers.flatMap((layer) => [layer, ...all(layer.children ?? [])]);
const layer = (project: Any, id: string) =>
  all(project.artboards[0].layers).find((entry) => entry.id === id);

/** A responsive card with a photo, two text styles in two languages, and a
 * button component inside it. */
async function openCard(page: Page, instead?: Any[]) {
  await page.addInitScript(() =>
    localStorage.setItem('calqo-welcome-seen', '1'),
  );
  await page.goto('/');
  await page.evaluate(async (other) => {
    const load = (path: string): Promise<Any> =>
      import(/* @vite-ignore */ path);
    const { createDefaultProject, safeImportProject } = await load(
      '/src/lib/schema/index.ts',
    );
    const { assetStorage } = await load('/src/lib/adapters/index.ts');
    const { adoptProject } = await load(
      '/src/editor/commands/projectCommands.ts',
    );
    const { createInstance } = await load(
      '/src/editor/components/components.ts',
    );
    const project = createDefaultProject({ name: 'Launch', locale: 'en' });
    const picture = async (name: string, colors: string[]) => {
      const canvas = document.createElement('canvas');
      canvas.width = 400;
      canvas.height = 300;
      const context = canvas.getContext('2d')!;
      colors.forEach((color, i) => {
        context.fillStyle = color;
        context.fillRect((400 / colors.length) * i, 0, 400, 300);
      });
      const blob = await new Promise<Blob>((done) =>
        canvas.toBlob((made) => done(made!)),
      );
      return assetStorage.saveAsset(project.id, blob, {
        kind: 'raster',
        mimeType: 'image/png',
        name,
        width: 400,
        height: 300,
      });
    };
    const photo = await picture('photo', ['#264653', '#2a9d8f', '#8ab17d']);
    const logo = await picture('logo', ['#e76f51', '#f4a261']);
    const base = { rotation: 0, opacity: 1, visible: true, locked: false };
    const text = (id: string, box: Any, words: Any, style: Any, more = {}) => ({
      id,
      name: id,
      type: 'text',
      ...base,
      ...box,
      text: words,
      style: {
        fontFamily: 'Inter',
        fontSize: 40,
        fontWeight: 400,
        fontStyle: 'normal',
        lineHeight: 1.4,
        letterSpacing: 0,
        color: '#ffffff',
        align: 'left',
        ...style,
      },
      ...more,
    });
    const button = {
      id: 'cmp_button',
      name: 'Button',
      w: 280,
      h: 88,
      children: [
        {
          id: 'btn_back',
          name: 'Back',
          type: 'shape',
          shape: 'rect',
          x: 0,
          y: 0,
          w: 280,
          h: 88,
          ...base,
          cornerRadius: 44,
          fill: { type: 'solid', color: '#e9c46a' },
          variables: { fill: 'var_brand' },
        },
        text(
          'btn_label',
          { x: 20, y: 16, w: 240, h: 56 },
          { en: 'Buy' },
          { align: 'center', color: '#1d3557', fontWeight: 700, fontSize: 32 },
        ),
      ],
    };
    const cta = createInstance(button, { x: 60, y: 480 }, { name: 'CTA' });
    cta.component.overrides = { btn_label: { text: { en: 'Order now' } } };
    cta.children[1].text = { en: 'Order now' };
    const layers = [
      {
        id: 'card',
        name: 'Card',
        type: 'group',
        x: 100,
        y: 100,
        w: 880,
        h: 640,
        ...base,
        resizeHints: {
          horizontal: 'center',
          vertical: 'start',
          keepAspect: false,
        },
        children: [
          {
            id: 'photo',
            name: 'Photo',
            type: 'shape',
            shape: 'rect',
            x: 0,
            y: 0,
            w: 880,
            h: 640,
            ...base,
            cornerRadius: 40,
            fill: { type: 'image', assetId: photo.id, fit: 'cover' },
          },
          text(
            'title',
            { x: 60, y: 60, w: 760, h: 220 },
            { en: 'Summer sale\nstarts now', fr: 'Soldes d’été' },
            {
              fontFamily: 'Lora',
              fontSize: 96,
              fontWeight: 700,
              lineHeight: 1.1,
            },
          ),
          text(
            'body',
            { x: 60, y: 320, w: 760, h: 120 },
            { en: 'Up to half off everything.', fr: 'Jusqu’à moitié prix.' },
            {},
            { runs: { en: [{ start: 6, end: 14, fontWeight: 700 }] } },
          ),
          cta,
        ],
      },
      {
        id: 'logo',
        name: 'Logo',
        type: 'image',
        x: 780,
        y: 820,
        w: 200,
        h: 150,
        ...base,
        assetId: logo.id,
        fit: 'cover',
      },
      {
        id: 'spark',
        name: 'Spark',
        type: 'shape',
        shape: 'ellipse',
        x: 100,
        y: 820,
        w: 320,
        h: 140,
        ...base,
        rotation: 12,
        fill: {
          type: 'linear',
          angle: 30,
          stops: [
            { offset: 0, color: '#d62828' },
            { offset: 1, color: '#003049' },
          ],
        },
        stroke: { color: '#fcbf49', width: 8 },
      },
    ];
    const made = safeImportProject({
      ...project,
      contentLocales: ['en', 'fr'],
      assets: [photo, logo],
      components: [button],
      variables: {
        colors: [{ id: 'var_brand', name: 'Brand', value: '#e9c46a' }],
        spacing: [],
      },
      artboards: [
        {
          ...project.artboards[0],
          width: 1080,
          height: 1080,
          layers: other ?? layers,
        },
      ],
    });
    if (!made.ok) throw new Error(JSON.stringify(made));
    await adoptProject(made.project);
  }, instead);
  await expect(page.locator('.konvajs-content').first()).toBeVisible();
}

/** Save the design with the export window. */
async function sendToFigma(page: Page) {
  await run(page, 'file.exportEditable');
  await dialog(page).getByRole('radio', { name: 'Figma' }).click();
  const save = dialog(page).getByRole('button', { name: 'Save file' });
  await expect(save).toBeEnabled({ timeout: 20_000 });
  const download = page.waitForEvent('download');
  await save.click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('launch.calqo-figma.zip');
  return readFile(await file.path());
}

/** Build the package with the plugin, edit the page, and save it again. */
async function throughFigma(
  page: Page,
  bytes: Buffer,
  edits: { logo?: string; title?: string; fresh?: boolean } = {},
) {
  const back = await page.evaluate(
    async ([data, change]) => {
      const load = (path: string): Promise<Any> =>
        import(/* @vite-ignore */ path);
      const decode = (text: string) =>
        Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
      const { readPackage } = await load('/src/editor/figma/archive.ts');
      const { fakeFigma } = await load('/src/tests/fixtures/fakeFigma.ts');
      const { buildPackage } = await load('/plugins/figma/src/build.ts');
      const { Reader } = await load('/plugins/figma/src/read.ts');
      const { packDesign } = await load('/plugins/figma/src/pack.ts');
      const sent = readPackage(decode(data));
      const fake = fakeFigma();
      (window as Any).figma = fake.figma;
      const report = await buildPackage(sent.manifest, sent.images, () => {});
      if (change.logo) {
        const { hash } = fake.figma.createImage(decode(change.logo));
        fake.find('Logo').fills = [
          { type: 'IMAGE', scaleMode: 'FILL', imageHash: hash },
        ];
      }
      if (change.title) fake.find('title').characters = change.title;
      // Without its memory, the page is like any other design.
      if (change.fresh)
        for (const node of [...fake.all(), ...fake.variables])
          node.data.clear();
      const reader = new Reader();
      const pages = [];
      for (const node of fake.figma.currentPage.children)
        if (node.type === 'FRAME') pages.push(await reader.page(node));
      const images = [];
      for (const [name, get] of reader.images) images.push([name, await get()]);
      const { bytes: zip } = await packDesign(
        {
          ...sent.manifest,
          from: 'figma',
          file: { id: 'figma-file', name: 'Brand' },
          locale: undefined,
          pages,
          components: [...reader.components.values()],
          variables: [...reader.variables.values()],
        },
        images,
        sent.renders,
        (blob: Blob) => createImageBitmap(blob),
      );
      let text = '';
      for (const byte of zip) text += String.fromCharCode(byte);
      return { zip: btoa(text), report };
    },
    [bytes.toString('base64'), edits] as const,
  );
  expect(back.report).toEqual({ frames: 1, fonts: [], plain: [] });
  return {
    name: 'launch.calqo-figma.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from(back.zip, 'base64'),
  };
}

async function importFile(page: Page, file: Any) {
  await run(page, 'file.openDesign');
  await page.getByTestId('interchange-file').setInputFiles(file);
}
const translate = (page: Page, locale: string, words: string) =>
  page.evaluate(
    async ([code, text]) => {
      const load = (path: string): Promise<Any> =>
        import(/* @vite-ignore */ path);
      const { editProject } = await load(
        '/src/editor/commands/projectCommands.ts',
      );
      const { workspaceStore } = await load('/src/lib/state/workspaceStore.ts');
      editProject(
        workspaceStore.getState().activeProjectId,
        (draft: Any) => {
          draft.artboards[0].layers[0].children[1].text[code] = text;
        },
        { undoable: true },
      );
    },
    [locale, words] as const,
  );

/** How far the comparison's two pictures are apart, from 0 to 255. */
const difference = (page: Page) =>
  dialog(page).evaluate(async (node) => {
    const pixels = async (name: string) => {
      const image = node.querySelector<HTMLImageElement>(`img[alt="${name}"]`)!;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 540;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0, 540, 540);
      return context.getImageData(0, 0, 540, 540).data;
    };
    const [a, b] = [await pixels('Original'), await pixels('Calqo')];
    let sum = 0;
    for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
    return sum / a.length;
  });

test('never offers the previous file after another format is chosen', async ({
  page,
}) => {
  await openCard(page);
  await run(page, 'file.exportEditable');
  const save = dialog(page).getByRole('button', { name: 'Save file' });
  await expect(save).toBeEnabled({ timeout: 20_000 });
  // Read in the same task as the click, before the next paint.
  const enabled = await dialog(page)
    .getByRole('radio', { name: 'Figma' })
    .evaluate(async (radio: HTMLElement) => {
      const button = [...document.querySelectorAll('button')].find(
        ({ textContent }) => textContent?.trim() === 'Save file',
      )!;
      radio.click();
      await Promise.resolve();
      return !button.disabled;
    });
  expect(enabled).toBe(false);
});

test('joins changes from both apps once', async ({ page }) => {
  test.slow();
  await openCard(page);
  const sent = await sendToFigma(page);
  const file = await throughFigma(page, sent, { logo: TEAL });
  await translate(page, 'fr', 'Grandes soldes');
  const before = await state(page);

  await importFile(page, file);
  // A copy is what happens unless the user asks for an update.
  await expect(
    dialog(page).getByRole('radio', { name: 'Open as a copy' }),
  ).toBeChecked();
  await dialog(page)
    .getByRole('radio', { name: 'Update the artboard' })
    .click();
  await dialog(page).getByRole('button', { name: 'Continue' }).click();
  const changes = dialog(page).getByTestId('figma-changes');
  await expect(changes.getByRole('listitem')).toHaveText([
    /^Logo.*Changed in Figma · content$/,
  ]);

  // Leaving now changes nothing.
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect
    .poll(async () => (await state(page)).stored.length)
    .toBe(before.stored.length);
  expect((await state(page)).project.artboards).toEqual(
    before.project.artboards,
  );

  await importFile(page, file);
  await dialog(page)
    .getByRole('radio', { name: 'Update the artboard' })
    .click();
  await dialog(page).getByRole('button', { name: 'Continue' }).click();
  await expect(dialog(page).getByAltText('Calqo')).toBeVisible();
  await page.screenshot({ path: 'test-results/figma-update.png' });
  await dialog(page)
    .getByRole('button', { name: 'Update', exact: true })
    .click();
  await expect(dialog(page)).toHaveCount(0);
  const after = await state(page);
  expect(layer(after.project, 'title').text.fr).toBe('Grandes soldes');
  expect(layer(after.project, 'logo').assetId).not.toBe(
    layer(before.project, 'logo').assetId,
  );
  expect(all(after.project.artboards[0].layers).map(({ id }) => id)).toEqual(
    all(before.project.artboards[0].layers).map(({ id }) => id),
  );
  const cta = all(after.project.artboards[0].layers).find(
    ({ name }) => name === 'CTA',
  );
  expect(cta.component.overrides.btn_label.text.en).toBe('Order now');

  // The same file again has nothing to add.
  await importFile(page, file);
  await dialog(page)
    .getByRole('radio', { name: 'Update the artboard' })
    .click();
  await dialog(page).getByRole('button', { name: 'Continue' }).click();
  await expect(dialog(page).getByText(/^Nothing has changed/)).toBeVisible();
  await expect(
    dialog(page).getByRole('button', { name: 'Update', exact: true }),
  ).toBeDisabled();
  await page.keyboard.press('Escape');

  // One step back.
  await run(page, 'edit.undo');
  expect((await state(page)).project.artboards).toEqual(
    before.project.artboards,
  );
});

test('asks which text stays when both apps changed it', async ({ page }) => {
  await openCard(page);
  const sent = await sendToFigma(page);
  const file = await throughFigma(page, sent, { title: 'Spring sale' });
  await translate(page, 'en', 'Winter sale');
  await importFile(page, file);
  await dialog(page)
    .getByRole('radio', { name: 'Update the artboard' })
    .click();
  await dialog(page).getByRole('button', { name: 'Continue' }).click();
  const choice = dialog(page).getByLabel('What stays of title');
  await expect(choice).toHaveValue('keep');
  await choice.selectOption('Use Figma’s');
  await expect(dialog(page).getByAltText('Calqo')).toBeVisible();
  await page.screenshot({ path: 'test-results/figma-conflict.png' });
  await dialog(page)
    .getByRole('button', { name: 'Update', exact: true })
    .click();
  await expect(dialog(page)).toHaveCount(0);
  expect(layer((await state(page)).project, 'title').text).toEqual({
    en: 'Spring sale',
    fr: 'Soldes d’été',
  });
});

test('opens frames from Figma as a project that looks the same', async ({
  page,
}) => {
  await openCard(page);
  const sent = await sendToFigma(page);
  const file = await throughFigma(page, sent, { fresh: true });
  await importFile(page, file);
  await expect(
    dialog(page).getByRole('radio', { name: 'Update the artboard' }),
  ).toHaveCount(0);
  await dialog(page).getByRole('button', { name: 'Continue' }).click();
  await expect(dialog(page).getByAltText('Calqo')).toBeVisible();
  await page.screenshot({ path: 'test-results/figma-open.png' });
  expect(await difference(page)).toBeLessThan(1);
  await dialog(page).getByRole('button', { name: 'Open as project' }).click();
  await expect(dialog(page)).toHaveCount(0);
  const { project } = await state(page);
  expect(project.components).toHaveLength(1);
  expect(all(project.artboards[0].layers).map(({ type }) => type)).toEqual(
    expect.arrayContaining(['group', 'text', 'image', 'shape']),
  );
});

test('keeps masks and layouts, and draws what Figma lacks', async ({
  page,
}) => {
  const base = { rotation: 0, opacity: 1, visible: true, locked: false };
  const fill = (color: string) => ({ type: 'solid', color });
  const style = {
    fontFamily: 'Inter',
    fontSize: 36,
    fontWeight: 600,
    fontStyle: 'normal',
    lineHeight: 1.3,
    letterSpacing: 1,
    color: '#222222',
    align: 'left',
  };
  const text = (id: string, words: string, more: Any) => ({
    id,
    name: id,
    type: 'text',
    ...base,
    text: { en: words },
    style,
    ...more,
  });
  await openCard(page, [
    {
      id: 'row',
      name: 'row',
      type: 'group',
      x: 60,
      y: 60,
      w: 500,
      h: 300,
      ...base,
      layout: {
        direction: 'vertical',
        gap: 16,
        padding: { top: 24, right: 32, bottom: 24, left: 32 },
        align: 'stretch',
        width: 'fixed',
        height: 'hug',
      },
      children: [
        {
          id: 'row-back',
          name: 'row-back',
          type: 'shape',
          shape: 'rect',
          x: 0,
          y: 0,
          w: 500,
          h: 300,
          ...base,
          cornerRadius: 20,
          fill: fill('#ffe8cc'),
          layoutItem: { absolute: true, width: 'fill', height: 'fill' },
        },
        text('first', 'Every line follows the one above it', {
          x: 32,
          y: 24,
          w: 436,
          h: 94,
        }),
        text('second', 'Second', { x: 32, y: 134, w: 436, h: 47 }),
      ],
    },
    {
      id: 'hole',
      name: 'hole',
      type: 'shape',
      shape: 'ellipse',
      x: 640,
      y: 80,
      w: 260,
      h: 260,
      ...base,
      fill: fill('#000000'),
    },
    {
      id: 'masked',
      name: 'masked',
      type: 'shape',
      shape: 'rect',
      x: 600,
      y: 60,
      w: 200,
      h: 300,
      ...base,
      fill: fill('#1971c2'),
      layerMask: { kind: 'clip', sourceId: 'hole' },
    },
    text('arc', 'Around and around', {
      x: 80,
      y: 460,
      w: 500,
      h: 200,
      textEffects: { shape: { kind: 'warp', preset: 'arch', bend: 0.5 } },
    }),
    {
      id: 'arrow',
      name: 'arrow',
      type: 'shape',
      shape: 'arrow',
      x: 640,
      y: 460,
      w: 300,
      h: 100,
      ...base,
      rotation: 20,
      points: [0, 0, 300, 100],
      fill: fill('#e03131'),
      stroke: { color: '#e03131', width: 10 },
    },
    {
      id: 'shade',
      name: 'shade',
      type: 'shape',
      shape: 'polygon',
      x: 80,
      y: 760,
      w: 300,
      h: 200,
      ...base,
      opacity: 0.8,
      points: [150, 0, 300, 200, 0, 200],
      fill: fill('#2f9e44'),
      effects: {
        shadow: {
          color: '#000000',
          blur: 20,
          offsetX: 10,
          offsetY: 14,
          opacity: 0.5,
        },
      },
    },
  ]);
  const sent = await sendToFigma(page);
  const file = await throughFigma(page, sent, { fresh: true });
  await importFile(page, file);
  await dialog(page).getByRole('button', { name: 'Continue' }).click();
  await expect(dialog(page).getByAltText('Calqo')).toBeVisible();
  await page.screenshot({ path: 'test-results/figma-mixed.png' });
  expect(await difference(page)).toBeLessThan(1.5);
  await dialog(page).getByRole('button', { name: 'Open as project' }).click();
  await expect(dialog(page)).toHaveCount(0);
  const layers = all((await state(page)).project.artboards[0].layers);
  const named = (name: string) => layers.find((entry) => entry.name === name);
  expect(named('row').layout).toMatchObject({ direction: 'vertical', gap: 16 });
  expect(
    layers.filter((entry) => entry.layerMask?.kind === 'clip'),
  ).toHaveLength(1);
  expect(['arc', 'arrow'].map((name) => named(name).type)).toEqual([
    'image',
    'image',
  ]);
});
