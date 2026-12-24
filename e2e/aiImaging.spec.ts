import { expect, test, type Page, type Route } from '@playwright/test';
import { openGenerateImage } from './helpers/ai';

const KEY = 'fixture-only';
const PROMPT = 'private lighthouse prompt';

/** A picture made in the page: left half and right half in given colours. */
async function picture(
  page: Page,
  width: number,
  height: number,
  colors: [string, string],
  type = 'image/png',
) {
  return page.evaluate(
    ({ width, height, colors, type }) => {
      const c = document.createElement('canvas');
      c.width = width;
      c.height = height;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = colors[0];
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = colors[1];
      ctx.fillRect(width / 2, 0, width / 2, height);
      return c.toDataURL(type).split(',')[1];
    },
    { width, height, colors, type },
  );
}

async function open(page: Page, key = true) {
  await page.goto('/');
  await page.getByRole('button', { name: /Instagram square/i }).click();
  await page.evaluate(
    async ({ key }) => {
      const load = (p: string) => import('/src/' + p + '.ts');
      const ai = (await load('editor/ai/aiSettings')).aiSettingsStore;
      if (key)
        for (const id of ['openai', 'gemini'])
          ai.getState().updateProviderConfig(id, { apiKey: key });
    },
    { key: key ? KEY : '' },
  );
}

async function addPhoto(page: Page) {
  const data = await picture(page, 160, 160, ['red', 'blue']);
  await page.locator('[data-tool="image"]').click();
  const chooser = page.waitForEvent('filechooser');
  await page
    .locator('.konvajs-content canvas')
    .first()
    .click({ position: { x: 470, y: 310 }, force: true });
  await (
    await chooser
  ).setFiles({
    name: 'photo.png',
    mimeType: 'image/png',
    buffer: Buffer.from(data, 'base64'),
  });
  await page.getByRole('button', { name: 'Retouch image' }).click();
  const dialog = page.getByRole('dialog', { name: 'Retouch image' });
  await dialog.getByRole('radio', { name: 'Expand', exact: true }).click();
  await expect(dialog.locator('canvas')).toHaveAttribute('width', '160');
  return dialog;
}

/** The first layer, its displayed pixels at given points, and the file text. */
async function state(page: Page, points: [number, number][] = []) {
  return page.evaluate(
    async ({ points }) => {
      const load = (p: string) => import('/src/' + p + '.ts');
      const { projectStore } = await load('lib/state/projectStore');
      const project = Object.values(
        projectStore.getState().projects,
      )[0] as import('../src/lib/schema').CalqoProject;
      const { layers } = project.artboards[0];
      const layer = layers[0];
      if (layer?.type !== 'image') return { layers: layers.length };
      const { assetStorage } = await load('lib/adapters/index');
      const { blobToImageData } = await load(
        'editor/images/raster/rasterCodec',
      );
      const image = await blobToImageData(
        await assetStorage.getAssetBlob(layer.assetId),
      );
      const { buildCalqoFileText } = await load('editor/export/calqoFile');
      const file = await buildCalqoFileText(project);
      const { historyStore } = await load('lib/state/historyStore');
      return {
        layers: layers.length,
        size: [image.width, image.height],
        box: [layer.x, layer.y, layer.w, layer.h].map(Math.round),
        crop: layer.crop ?? null,
        name: layer.name,
        ops: layer.rasterEdits?.map((edit) => edit.kind) ?? [],
        assets: project.assets.length,
        undo: historyStore.getState().histories[project.id]?.past.length ?? 0,
        pixels: points.map(([x, y]) =>
          Array.from(
            image.data.slice(
              (y * image.width + x) * 4,
              (y * image.width + x) * 4 + 4,
            ),
          ),
        ),
        secret: /fixture-only|private lighthouse/.test(file),
      };
    },
    { points },
  );
}

test('without a key every AI imaging tool explains itself and sends nothing', async ({
  page,
}) => {
  const requests: string[] = [];
  await page.route(/openai\.com|googleapis\.com\/v1beta/, (route) => {
    requests.push(route.request().url());
    return route.abort();
  });
  await open(page, false);
  // The entry says what is missing and leads there.
  await page.locator('[data-tool="image"]').click();
  await page
    .getByRole('menuitem', {
      name: /Generate an image….*Set up in AI settings/,
    })
    .click();
  const settings = page.getByRole('dialog');
  await expect(
    settings.getByRole('tab', { name: /AI/, selected: true }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();

  // A server of one's own still needs the name of its image model.
  await page.evaluate(async () => {
    const path = '/src/editor/ai/aiSettings.ts';
    const { aiSettingsStore } = await import(path);
    aiSettingsStore
      .getState()
      .updateProviderConfig('custom', { baseUrl: 'http://127.0.0.1:9/v1' });
  });
  await openGenerateImage(page);
  const generate = page.getByRole('dialog', { name: 'Generate an image' });
  await generate.getByRole('textbox').first().fill(PROMPT);
  await expect(
    generate.getByText(/Your AI server needs an image model/),
  ).toBeVisible();
  const run = generate.getByRole('button', { name: 'Generate', exact: true });
  await expect(run).toBeDisabled();
  await generate.getByLabel('Engine').selectOption({ index: 0 });
  await expect(
    generate.getByText(/Add your .*key in the AI settings/),
  ).toBeVisible();
  await expect(run).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(generate).toBeHidden();

  const dialog = await addPhoto(page);
  await dialog.getByRole('button', { name: '16:9' }).click();
  await expect(dialog.getByText(/Add an OpenAI key/)).toBeVisible();
  await expect(
    dialog.getByRole('button', { name: 'Expand photo' }),
  ).toBeDisabled();
  await dialog.getByText('Upscale', { exact: true }).click();
  await expect(
    dialog.getByText(/This cannot run on your device/),
  ).toBeVisible();
  await expect(
    dialog.getByRole('button', { name: 'Upscale photo' }),
  ).toBeDisabled();
  expect(requests).toEqual([]);
});

test('generation adds one private, undoable image layer', async ({ page }) => {
  await open(page);
  const data = await picture(page, 864, 1536, ['lime', 'lime'], 'image/jpeg');
  let body: Record<string, unknown> = {};
  let fail = true;
  await page.route('https://api.openai.com/v1/images/generations', (route) => {
    const request = route.request();
    expect(request.headers().authorization).toBe('Bearer ' + KEY);
    expect(request.url()).not.toContain(KEY);
    body = request.postDataJSON();
    if (fail) return route.fulfill({ status: 400, body: KEY + PROMPT });
    return route.fulfill({ json: { data: [{ b64_json: data }] } });
  });
  await openGenerateImage(page);
  const dialog = page.getByRole('dialog', { name: 'Generate an image' });
  await dialog.getByRole('textbox').fill(PROMPT);
  await dialog.getByLabel('Shape').selectOption('9:16');
  await expect(dialog.getByText(/Nothing from your project/)).toBeVisible();
  expect(body).toEqual({});
  const run = dialog.getByRole('button', { name: 'Generate', exact: true });
  await run.click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(dialog.getByRole('alert')).not.toContainText(KEY);
  await expect(dialog.getByRole('textbox')).toHaveValue(PROMPT);
  expect(await state(page)).toEqual({ layers: 0 });
  fail = false;
  await run.click();
  await expect(dialog).toBeHidden();
  expect(body).toMatchObject({
    model: 'gpt-image-2.6-sunburst',
    prompt: PROMPT,
    n: 1,
  });
  const result = await state(page, [[400, 700]]);
  expect(result).toMatchObject({
    layers: 1,
    name: 'Generated image',
    box: [236, 0, 608, 1080],
    assets: 1,
    undo: 1,
    secret: false,
  });
  await page.getByRole('button', { name: 'Undo' }).first().click();
  await expect.poll(() => state(page)).toEqual({ layers: 0 });
});

/** Answer an OpenAI image edit with a picture of the requested size. */
async function answerEdit(
  page: Page,
  route: Route,
  colors: [string, string],
  bodies: string[],
) {
  const body = route.request().postDataBuffer()!.toString('latin1');
  bodies.push(body);
  const [, w, h] = /name="size"\r\n\r\n(\d+)x(\d+)/.exec(body)!;
  const data = await picture(page, +w, +h, colors);
  await route.fulfill({ json: { data: [{ b64_json: data }] } });
}

test('expand keeps the photo, grows the layer, resets and exports offline', async ({
  page,
}) => {
  await open(page);
  const bodies: string[] = [];
  await page.route('https://api.openai.com/v1/images/edits', (route) =>
    answerEdit(page, route, ['lime', 'yellow'], bodies),
  );
  const dialog = await addPhoto(page);
  const before = await state(page);
  await dialog.getByLabel(/^Right/).fill('80');
  await expect(dialog.getByText('New size: 240 × 160 px')).toBeVisible();
  await dialog.getByRole('textbox').fill(PROMPT);
  await expect(dialog.getByText(/Expand sends/)).toBeVisible();
  expect(bodies).toHaveLength(0);
  await dialog.getByRole('button', { name: 'Expand photo' }).click();
  await expect.poll(async () => (await state(page)).ops).toEqual(['expand']);
  expect(bodies[0]).toContain(PROMPT);
  expect(bodies[0]).toContain('name="mask"');
  const [x, y, w, h] = before.box!;
  const after = await state(page, [
    [0, 80],
    [159, 80],
    [239, 80],
  ]);
  expect(after).toMatchObject({
    size: [240, 160],
    box: [x, y, Math.round(w * 1.5), h],
    crop: null,
    assets: 3,
    undo: before.undo! + 1,
    secret: false,
  });
  // Photo pixels are untouched. New ones blend from the photo's edge colour.
  expect(after.pixels![0]).toEqual([255, 0, 0, 255]);
  expect(after.pixels![1]).toEqual([0, 0, 255, 255]);
  expect(after.pixels![2]).toEqual([255, 255, 0, 255]);

  const replay = await page.evaluate(async () => {
    const load = (p: string) => import('/src/' + p + '.ts');
    const { projectStore } = await load('lib/state/projectStore');
    const { buildCalqoFileText, importProjectText } = await load(
      'editor/export/calqoFile',
    );
    const id = await importProjectText(
      await buildCalqoFileText(
        Object.values(projectStore.getState().projects)[0],
      ),
    );
    const artboard = projectStore.getState().projects[id].artboards[0];
    const layer = artboard.layers[0];
    const { assetStorage } = await load('lib/adapters/index');
    const { readImageEditState, bakeRasterEdits } = await load(
      'editor/images/raster/index',
    );
    const edits = readImageEditState(layer);
    const baked = await bakeRasterEdits(
      await assetStorage.getAssetBlob(edits.sourceAssetId),
      edits.ops,
    );
    const { blobToImageData } = await load('editor/images/raster/rasterCodec');
    const pixels = await blobToImageData(baked.blob);
    const { exportArtboardRaster } = await load('editor/export/rasterExport');
    const out = [];
    for (const format of ['png', 'jpeg', 'webp']) {
      const image = await blobToImageData(
        await exportArtboardRaster({
          artboard,
          locale: 'en',
          format,
          pixelRatio: 1,
          transparent: true,
        }),
      );
      const at =
        (Math.floor(layer.y + layer.h / 2) * image.width +
          Math.floor(layer.x + layer.w - 4)) *
        4;
      out.push(image.data[at] > 230 && image.data[at + 2] < 40);
    }
    return {
      size: [baked.width, baked.height],
      edge: Array.from(
        pixels.data.slice((80 * 240 + 239) * 4, (80 * 240 + 240) * 4),
      ),
      out,
    };
  });
  expect(replay).toEqual({
    size: [240, 160],
    edge: [255, 255, 0, 255],
    out: [true, true, true],
  });
});

test('reset and undo restore the size of an expanded photo', async ({
  page,
}) => {
  await open(page);
  await page.route('https://api.openai.com/v1/images/edits', (route) =>
    answerEdit(page, route, ['lime', 'yellow'], []),
  );
  const dialog = await addPhoto(page);
  const before = await state(page);
  await dialog.getByRole('button', { name: '16:9' }).click();
  await dialog.getByRole('button', { name: 'Expand photo' }).click();
  await expect.poll(async () => (await state(page)).size).toEqual([284, 160]);
  await dialog.getByText('Reset image').click();
  await expect
    .poll(() => state(page))
    .toMatchObject({ box: before.box, size: [160, 160], ops: [], assets: 1 });
  await dialog.getByText('Undo stroke').click();
  await expect
    .poll(() => state(page))
    .toMatchObject({ size: [284, 160], ops: ['expand'] });
  await dialog.getByText('Undo stroke').click();
  await expect
    .poll(() => state(page))
    .toMatchObject({ box: before.box, ops: [] });
});

test('upscale keeps the layout, follows the crop and can be cancelled', async ({
  page,
}) => {
  await open(page);
  const url = /generativelanguage\.googleapis\.com/;
  const data = await picture(page, 1024, 1024, ['red', 'blue'], 'image/jpeg');
  const dialog = await addPhoto(page);
  await page.evaluate(async () => {
    const load = (p: string) => import('/src/' + p + '.ts');
    const { projectStore } = await load('lib/state/projectStore');
    const { editProject } = await load('editor/commands/projectCommands');
    const project = Object.values(
      projectStore.getState().projects,
    )[0] as import('../src/lib/schema').CalqoProject;
    editProject(
      project.id,
      (draft: import('../src/lib/schema').CalqoProject) => {
        const layer = draft.artboards[0].layers[0];
        if (layer.type === 'image')
          layer.crop = { x: 10, y: 20, w: 100, h: 100 };
      },
      { undoable: false },
    );
  });
  const before = await state(page);
  await dialog.getByText('Upscale', { exact: true }).click();
  await dialog.getByRole('combobox').selectOption('gemini-upscale');
  await dialog.getByText('4×').click();
  await expect(dialog.getByText('New size: 640 × 640 px')).toBeVisible();
  await expect(dialog.getByText(/Upscale sends the full photo/)).toBeVisible();
  const apply = dialog.getByRole('button', { name: 'Upscale photo' });

  await page.route(url, () => {}, { times: 1 });
  const started = page.waitForRequest(url);
  await apply.click();
  await started;
  await dialog.getByText('Cancel', { exact: true }).click();
  await expect(apply).toBeEnabled();
  expect(await state(page)).toEqual(before);

  await page.route(url, (route) => {
    const request = route.request();
    expect(request.headers()['x-goog-api-key']).toBe(KEY);
    expect(request.url()).not.toContain(KEY);
    return route.fulfill({
      json: {
        candidates: [
          {
            content: {
              parts: [
                { text: 'Here it is' },
                { inlineData: { mimeType: 'image/jpeg', data } },
              ],
            },
          },
        ],
      },
    });
  });
  await apply.click();
  await expect
    .poll(() => state(page))
    .toMatchObject({
      ops: ['upscale'],
      size: [640, 640],
      box: before.box,
      crop: { x: 40, y: 80, w: 400, h: 400 },
      secret: false,
    });
  await dialog.getByText('Reset image').click();
  await expect
    .poll(() => state(page))
    .toMatchObject({
      ops: [],
      size: [160, 160],
      crop: before.crop,
      box: before.box,
    });
});

test('phone renders an expanded photo and offers no AI imaging tools', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByRole('radio', { name: 'Blank' }).click();
  await page.getByRole('button', { name: /Instagram square/i }).click();
  const data = await picture(page, 240, 160, ['red', 'lime']);
  await page.evaluate(
    async ({ data }) => {
      const load = (p: string) => import('/src/' + p + '.ts');
      const { assetStorage } = await load('lib/adapters/index');
      const { projectStore } = await load('lib/state/projectStore');
      const { addImportedAssetLayer, editProject } = await load(
        'editor/commands/projectCommands',
      );
      const id = Object.keys(projectStore.getState().projects)[0];
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const asset = await assetStorage.saveAsset(
        id,
        new Blob([bytes], { type: 'image/png' }),
        {
          name: 'photo.png',
          mimeType: 'image/png',
          kind: 'raster',
          width: 240,
          height: 160,
        },
      );
      addImportedAssetLayer(id, asset, 0, 0);
      editProject(id, (draft: import('../src/lib/schema').CalqoProject) => {
        const layer = draft.artboards[0].layers[0];
        if (layer.type !== 'image') return;
        Object.assign(layer, { w: 1080, h: 720 });
        layer.rasterEdits = [
          {
            id: 'e',
            kind: 'expand',
            source: { assetId: asset.id },
            params: {
              left: 0,
              top: 0,
              right: 80,
              bottom: 0,
              sourceWidth: 160,
              sourceHeight: 160,
              patch: { assetId: asset.id },
              engine: 'openai-fill',
              provider: 'openai',
            },
          },
        ];
      });
    },
    { data },
  );
  await expect
    .poll(() =>
      page
        .locator('.konvajs-content canvas')
        .first()
        .evaluate((c: HTMLCanvasElement) => {
          const { data } = c
            .getContext('2d')!
            .getImageData(0, 0, c.width, c.height);
          const seen = { red: false, lime: false };
          for (let i = 0; i < data.length; i += 4) {
            if (data[i] > 245 && data[i + 1] < 10) seen.red = true;
            if (data[i] < 10 && data[i + 1] > 245) seen.lime = true;
          }
          return seen;
        }),
    )
    .toEqual({ red: true, lime: true });
  await expect(
    page.getByRole('button', { name: /Generate an image|Retouch image/ }),
  ).toHaveCount(0);
});
