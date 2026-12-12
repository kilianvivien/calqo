import { expect, test } from '@playwright/test';

test('user-installed MI-GAN erases a spot without remote inference', async ({
  page,
}) => {
  const model = process.env.CALQO_MIGAN;
  test.skip(
    !model,
    'Provide the pinned model locally to test inference without an unsolicited download',
  );
  await page.route('https://huggingface.co/**', (route) =>
    route.fulfill({
      path: model!,
      headers: { 'Access-Control-Allow-Origin': '*' },
    }),
  );
  await page.goto('/');
  await page.evaluate(async () => {
    const load = (p: string) => import('/src/' + p + '.ts');
    const { modelPacks } = await load('lib/adapters/index');
    const { findManifest } = await load('editor/ai/imaging/bundledManifests');
    await modelPacks.install(findManifest('migan'), { licenseAccepted: true });
  });
  await page.reload();
  const requests: string[] = [];
  await page.route('https://**', (route) => {
    requests.push(route.request().url());
    return route.abort();
  });
  const center = await page.evaluate(async () => {
    const load = (p: string) => import('/src/' + p + '.ts');
    const { localErase } = await load('editor/ai/imaging/retouchEngines');
    const pixels = new ImageData(1024, 1024),
      mask = new Uint8Array(1024 ** 2).fill(255);
    for (let i = 0; i < mask.length; i++) {
      const radius = Math.hypot((i % 1024) - 512, Math.floor(i / 1024) - 512);
      pixels.data[i * 4 + 1] = radius < 50 ? 0 : 220;
      pixels.data[i * 4 + 3] = 255;
      if (radius < 80) mask[i] = 0;
    }
    const result = await localErase.run({ pixels, mask });
    return result.data[(512 * 1024 + 512) * 4 + 1];
  });
  expect(center).toBeGreaterThan(120);
  expect(
    requests.filter((url) => /onnx|wasm|huggingface|openai.com/.test(url)),
  ).toEqual([]);
});

type Page = import('@playwright/test').Page;
async function setup(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: /Instagram square/i }).click();
  const data = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = c.height = 160;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = 'red';
    ctx.fillRect(0, 0, 160, 160);
    ctx.fillStyle = 'white';
    ctx.fillRect(76, 76, 8, 8);
    ctx.fillStyle = 'blue';
    ctx.fillRect(0, 0, 40, 40);
    return c.toDataURL().split(',')[1];
  });
  await page.locator('[data-tool="image"]').click();
  const chooser = page.waitForEvent('filechooser');
  await page
    .locator('.konvajs-content canvas')
    .first()
    .click({ position: { x: 470, y: 310 }, force: true });
  await (
    await chooser
  ).setFiles({
    name: 'spot.png',
    mimeType: 'image/png',
    buffer: Buffer.from(data, 'base64'),
  });
  await page.getByRole('button', { name: 'Retouch image' }).click();
  const dialog = page.getByRole('dialog', { name: 'Retouch image' });
  await expect(dialog.locator('canvas')).toHaveAttribute('width', '160');
  return dialog;
}
async function pixels(page: Page) {
  return page.evaluate(async () => {
    const load = (p: string) => import('/src/' + p + '.ts');
    const { projectStore } = await load('lib/state/projectStore');
    const p = Object.values(
      projectStore.getState().projects,
    )[0] as import('../src/lib/schema').CalqoProject;
    const layer = p.artboards[0].layers[0];
    if (layer.type !== 'image') throw Error('Missing layer');
    const { assetStorage } = await load('lib/adapters/index');
    const { blobToImageData } = await load('editor/images/raster/rasterCodec');
    const img = await blobToImageData(
      await assetStorage.getAssetBlob(layer.assetId),
    );
    return {
      center: Array.from(
        img.data.slice(4 * (80 * 160 + 80), 4 * (80 * 160 + 80) + 3),
      ),
      ops: layer.rasterEdits?.map((e) => e.kind) ?? [],
      assets: p.assets.length,
    };
  });
}
test('manual heal and clone work without a model, undo per stroke and reset', async ({
  page,
}) => {
  const d = await setup(page),
    c = d.locator('canvas');
  await c.click();
  await expect
    .poll(() => pixels(page))
    .toEqual({ center: [255, 0, 0], ops: ['heal'], assets: 2 });
  await d.getByText('Clone stamp').click();
  const box = (await c.boundingBox())!;
  await c.click({ position: { x: box.width / 8, y: box.height / 8 } });
  await c.click();
  await expect
    .poll(() => pixels(page))
    .toEqual({ center: [0, 0, 255], ops: ['heal', 'clone'], assets: 2 });
  await d.getByText('Undo stroke').click();
  await expect
    .poll(() => pixels(page))
    .toMatchObject({ center: [255, 0, 0], ops: ['heal'] });
  await d.getByText('Redo').click();
  await expect.poll(() => pixels(page)).toMatchObject({ center: [0, 0, 255] });
  await d.getByText('Reset image').click();
  await expect
    .poll(() => pixels(page))
    .toMatchObject({ center: [255, 255, 255], ops: [], assets: 1 });
  await d.getByText('Undo stroke').click();
  await expect
    .poll(() => pixels(page))
    .toMatchObject({ center: [0, 0, 255], ops: ['heal', 'clone'] });
});

test('API erase and fill require explicit submission, persist patches and export offline', async ({
  page,
}) => {
  const d = await setup(page),
    c = d.locator('canvas');
  await d.getByText('Generative fill').click();
  await expect(d.getByText(/Add an OpenAI key/)).toBeVisible();
  const apply = d.getByText('Apply selection');
  await expect(apply).toBeDisabled();
  const response = await page.evaluate(async () => {
    const load = (p: string) => import('/src/' + p + '.ts');
    (await load('editor/ai/aiSettings')).aiSettingsStore
      .getState()
      .updateProviderConfig('openai', { apiKey: 'fixture-only' });
    const c = document.createElement('canvas');
    c.width = c.height = 1024;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = 'lime';
    ctx.fillRect(0, 0, 1024, 1024);
    return c.toDataURL().split(',')[1];
  });
  let calls = 0;
  await page.route('https://api.openai.com/v1/images/edits', (route) => {
    const req = route.request();
    expect(req.headers().authorization).toBe('Bearer fixture-only');
    const body = req.postDataBuffer()!.toString('latin1');
    expect(body).toContain('gpt-image-2.6-sunburst');
    expect(body).toContain('name="mask"');
    expect(body).toContain('name="image"');
    expect(body).toContain(
      calls ? 'Remove the masked object' : 'private prompt',
    );
    calls++;
    return route.fulfill({ json: { data: [{ b64_json: response }] } });
  });
  await c.click();
  await d.getByRole('textbox').fill('private prompt');
  await expect(d.getByText(/Apply sends/)).toBeVisible();
  expect(calls).toBe(0);
  await apply.click();
  await expect
    .poll(() => pixels(page))
    .toMatchObject({ center: [0, 255, 0], ops: ['generativeFill'] });
  await d.getByText('Erase object').click();
  await d.getByRole('combobox').selectOption('openai-erase');
  await c.click();
  await apply.click();
  await expect
    .poll(() => pixels(page))
    .toMatchObject({ ops: ['generativeFill', 'inpaint'], assets: 4 });
  await d.getByText('Done', { exact: true }).click();
  const result = await page.evaluate(async () => {
    const load = (p: string) => import('/src/' + p + '.ts');
    const { projectStore } = await load('lib/state/projectStore');
    const p = Object.values(projectStore.getState().projects)[0];
    const { buildCalqoFileText, importProjectText } = await load(
      'editor/export/calqoFile',
    );
    const file = await buildCalqoFileText(p);
    // Replay both saved patches without a provider or the cached PNG.
    const damaged = JSON.parse(file);
    const resultId = damaged.project.artboards[0].layers[0].assetId;
    damaged.assets = damaged.assets.filter(
      (asset: { id: string }) => asset.id !== resultId,
    );
    const id = await importProjectText(JSON.stringify(damaged));
    const b = projectStore.getState().projects[id].artboards[0],
      l = b.layers[0];
    const { exportArtboardRaster } = await load('editor/export/rasterExport');
    const { blobToImageData } = await load('editor/images/raster/rasterCodec');
    const { assetStorage } = await load('lib/adapters/index');
    const { readImageEditState, bakeRasterEdits } = await load(
      'editor/images/raster/index',
    );
    const state = readImageEditState(l);
    const replay = await bakeRasterEdits(
      await assetStorage.getAssetBlob(state.sourceAssetId),
      state.ops,
    );
    const img = await blobToImageData(replay.blob);
    const greens = [];
    for (const format of ['png', 'jpeg', 'webp']) {
      const out = await blobToImageData(
        await exportArtboardRaster({
          artboard: b,
          locale: 'en',
          format,
          pixelRatio: 1,
          transparent: true,
        }),
      );
      greens.push(
        out.data[
          (Math.floor(l.y + l.h / 2) * out.width + Math.floor(l.x + l.w / 2)) *
            4 +
            1
        ],
      );
    }
    return {
      greens,
      replay: img.data[(80 * 160 + 80) * 4 + 1],
      outside: img.data[2],
      secret: file.includes('fixture-only') || file.includes('private prompt'),
    };
  });
  expect(result).toMatchObject({ secret: false, replay: 255, outside: 255 });
  for (const green of result.greens) expect(green).toBeGreaterThan(240);
  expect(calls).toBe(2);
});

test('brushes cross tile boundaries and clone blends from an immutable source', async ({
  page,
}) => {
  await page.goto('/');
  const samples = await page.evaluate(async () => {
    const load = (p: string) => import('/src/' + p + '.ts');
    const { applyRasterEdits } = await load('editor/images/raster/index');
    const image = new ImageData(2048, 1024);
    for (let i = 0; i < image.width * image.height; i++) {
      image.data[i * 4] = Math.floor(i / 2048) < 256 ? 0 : 200;
      image.data[i * 4 + 3] = 255;
    }
    const params = { diameter: 24, coordinates: [0, 0.5, 1, 0.5] };
    const at = (img: ImageData, x: number) => img.data[(512 * 2048 + x) * 4];
    const clone = await applyRasterEdits(image, [
      {
        kind: 'clone',
        id: 'a',
        params: { ...params, dx: 0, dy: -0.4, opacity: 0.5 },
      },
    ]);
    const heal = await applyRasterEdits(clone, [
      { kind: 'heal', id: 'b', params: { ...params, diameter: 40 } },
    ]);
    return [511, 512, 1023, 1024, 1535, 1536].map((x) => [
      at(image, x),
      at(clone, x),
      at(heal, x),
    ]);
  });
  expect(samples).toEqual(Array(6).fill([200, 100, 200]));
});

test('erase from the inspector with installed MI-GAN and WebGPU disabled', async ({
  page,
}) => {
  const model = process.env.CALQO_MIGAN;
  test.skip(!model, 'Requires pinned local model');
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'gpu', { value: undefined }),
  );
  await page.route('https://huggingface.co/**', (route) =>
    route.fulfill({
      path: model!,
      headers: { 'Access-Control-Allow-Origin': '*' },
    }),
  );
  const d = await setup(page);
  await d.getByText('Erase object').click();
  await d.getByRole('button', { name: /Install/ }).click();
  const license = page.getByRole('dialog').last();
  await license.getByRole('button', { name: /download/i }).click();
  await d.locator('canvas').click();
  await d.getByText('Apply selection').click();
  await expect
    .poll(() => pixels(page), { timeout: 15000 })
    .toMatchObject({ ops: ['inpaint'], assets: 3 });
  const { center } = await pixels(page);
  expect(center[0]).toBeGreaterThan(150);
  expect(center[1]).toBeLessThan(100);
});

test('failed and cancelled API requests keep the draft and original photo', async ({
  page,
}) => {
  const d = await setup(page);
  await page.evaluate(async () => {
    const load = (p: string) => import('/src/' + p + '.ts');
    (await load('editor/ai/aiSettings')).aiSettingsStore
      .getState()
      .updateProviderConfig('openai', { apiKey: 'fixture-only' });
  });
  await d.getByText('Erase object').click();
  await d.getByRole('combobox').selectOption('openai-erase');
  const url = 'https://api.openai.com/v1/images/edits';
  await page.route(
    url,
    (route) => route.fulfill({ status: 429, body: 'fixture-only' }),
    { times: 1 },
  );
  await d.locator('canvas').click();
  await d.getByText('Apply selection').click();
  await expect(d.getByRole('alert')).toBeVisible();
  await expect(d.getByRole('alert')).not.toContainText('fixture-only');
  await page.route(url, () => {});
  const started = page.waitForRequest(url);
  await d.getByText('Apply selection').click();
  await started;
  await d.getByText('Cancel', { exact: true }).click();
  await expect(d.getByText('Apply selection')).toBeEnabled();
  expect(await pixels(page)).toEqual({
    ops: [],
    center: [255, 255, 255],
    assets: 1,
  });
});

test('Gemini fill sends an opaque binary selection only on Apply and saves a portable patch', async ({
  page,
}) => {
  const d = await setup(page);
  await d.getByText('Generative fill').click();
  const select = d.getByRole('combobox');
  await select.selectOption('gemini-fill');
  await expect(d.getByText(/Add a Gemini key/)).toBeVisible();
  const response = await page.evaluate(async () => {
    const path = '/src/editor/ai/aiSettings.ts';
    (await import(path)).aiSettingsStore
      .getState()
      .updateProviderConfig('gemini', { apiKey: 'fixture-only' });
    const c = document.createElement('canvas');
    c.width = c.height = 1024;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = 'lime';
    ctx.fillRect(0, 0, 1024, 1024);
    return c.toDataURL().split(',')[1];
  });
  let calls = 0;
  let mask = '';
  await page.route(
    /generativelanguage\.googleapis\.com|api\.openai\.com/,
    (route) => {
      const req = route.request();
      expect(req.url()).toBe(
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-nano-banana-3:generateContent',
      );
      expect(req.headers()['x-goog-api-key']).toBe('fixture-only');
      const parts = req.postDataJSON().contents[0].parts;
      expect(parts).toMatchObject([
        {
          inlineData: { mimeType: 'image/png' },
          imageMetadata: { referenceType: 'BASE_IMAGE' },
        },
        {
          inlineData: { mimeType: 'image/png' },
          imageMetadata: { referenceType: 'MASK' },
        },
        { text: 'test prompt' },
      ]);
      mask = parts[1].inlineData.data;
      calls++;
      return route.fulfill({
        json: {
          candidates: [
            { content: { parts: [{ inlineData: { data: response } }] } },
          ],
        },
      });
    },
  );
  await d.locator('canvas').click();
  await d.getByRole('textbox').fill('test prompt');
  await expect(d.getByText(/Apply sends.*Google Gemini/)).toBeVisible();
  expect(calls).toBe(0);
  await d.getByText('Apply selection').click();
  await expect
    .poll(() => pixels(page))
    .toMatchObject({ center: [0, 255, 0], ops: ['generativeFill'] });
  expect(calls).toBe(1);
  const check = await page.evaluate(async (data) => {
    const load = (p: string) => import('/src/' + p + '.ts');
    const { projectStore } = await load('lib/state/projectStore');
    const project = Object.values(
      projectStore.getState().projects,
    )[0] as import('../src/lib/schema').CalqoProject;
    const { buildCalqoFileText, importProjectText } = await load(
      'editor/export/calqoFile',
    );
    const file = await buildCalqoFileText(project);
    const id = await importProjectText(file);
    const layer = projectStore.getState().projects[id].artboards[0].layers[0];
    const { blobToImageData } = await load('editor/images/raster/rasterCodec');
    const image = await blobToImageData(
      await (await fetch('data:image/png;base64,' + data)).blob(),
    );
    const middle = 4 * (512 * 1024 + 512);
    return {
      edge: Array.from(image.data.slice(0, 4)),
      center: Array.from(image.data.slice(middle, middle + 4)),
      provider: layer.rasterEdits[0].params.provider,
      leaks: /fixture-only|test prompt/.test(file),
    };
  }, mask);
  expect(check).toEqual({
    edge: [0, 0, 0, 255],
    center: [255, 255, 255, 255],
    provider: 'gemini',
    leaks: false,
  });
});

test('compare with the original, undo from the keyboard and drag an edge', async ({
  page,
}) => {
  const d = await setup(page);
  const compare = d.getByRole('button', { name: 'Compare' });
  await expect(compare).toBeDisabled();
  await d.locator('canvas').click();
  await expect.poll(() => pixels(page)).toMatchObject({ ops: ['heal'] });
  await expect(compare).toBeEnabled();
  const original = d.locator('img');
  await expect(original).toHaveCSS('opacity', '0');
  await compare.hover();
  await page.mouse.down();
  await expect(original).toHaveCSS('opacity', '1');
  await page.mouse.up();
  await expect(original).toHaveCSS('opacity', '0');
  // One undo step only, even when focus has fallen back to the page.
  await d.locator('canvas').click({ position: { x: 20, y: 20 } });
  await expect
    .poll(() => pixels(page))
    .toMatchObject({ ops: ['heal', 'heal'] });
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => pixels(page)).toMatchObject({ ops: ['heal'] });
  await d.getByText('Undo stroke').click();
  await expect.poll(() => pixels(page)).toMatchObject({ ops: [] });
  const size = d.getByLabel('Brush size');
  await page.keyboard.press(']');
  await expect(size).toHaveValue('37');
  await page.keyboard.press('[');
  await expect(size).toHaveValue('31');

  await d.getByRole('radio', { name: 'Expand', exact: true }).click();
  const edge = (await d.locator('[data-side="right"]').boundingBox())!;
  const at = [edge.x + edge.width / 2, edge.y + edge.height / 2] as const;
  await page.mouse.move(...at);
  await page.mouse.down();
  await page.mouse.move(at[0] + 60, at[1], { steps: 5 });
  await page.mouse.up();
  const right = d.getByLabel(/^Right/);
  expect(Number(await right.inputValue())).toBeGreaterThan(5);
  await expect(d.getByText(/New size: \d+ × 160 px/)).toBeVisible();
});
