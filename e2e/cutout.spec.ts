import { expect, test } from '@playwright/test';

test('user-installed U²-Netp produces a mask without remote inference', async ({
  page,
}) => {
  const model = process.env.CALQO_U2NETP;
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
    await modelPacks.install(findManifest('u2netp'), { licenseAccepted: true });
  });
  await page.reload();
  const requests: string[] = [];
  await page.route('https://**', (route) => {
    requests.push(route.request().url());
    return route.abort();
  });
  const alpha = await page.evaluate(async () => {
    const load = (p: string) => import('/src/' + p + '.ts');
    const { localCutout } = await load('editor/ai/imaging/cutoutEngines');
    const c = document.createElement('canvas');
    c.width = 640;
    c.height = 480;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, 640, 480);
    ctx.fillStyle = 'red';
    ctx.beginPath();
    ctx.arc(320, 240, 165, 0, Math.PI * 2);
    ctx.fill();
    const blob = await new Promise((r) => c.toBlob(r));
    const { blobToImageData } = await load('editor/images/raster/rasterCodec');
    const output = await blobToImageData(await localCutout.run(blob));
    return [
      output.width,
      output.height,
      output.data[3],
      output.data[4 * (120 * 320 + 160) + 3],
    ];
  });
  expect(alpha.slice(0, 2)).toEqual([320, 240]);
  expect(alpha[2]).toBeLessThan(80);
  expect(alpha[3]).toBeGreaterThan(180);
  expect(
    requests.filter((url) =>
      /onnx|wasm|huggingface|googleapis.com\/v1beta/.test(url),
    ),
  ).toEqual([]);
});

async function setup(page: import('@playwright/test').Page, mobile = false) {
  if (mobile) await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  if (mobile) {
    await page.getByRole('button', { name: 'Open settings' }).click();
    await page.getByRole('checkbox', { name: /Smart cutout/ }).check();
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('button', { name: 'New project' }).click();
    const blank = page.getByRole('radio', { name: 'Blank' });
    await blank.press('Space');
    await expect(blank).toBeChecked();
  }
  await page.getByRole('button', { name: /^Instagram square/i }).click();
  const data = await page.evaluate(async () => {
    const load = (p: string) => import('/src/' + p + '.ts');
    (await load('lib/flags')).useFlagsStore
      .getState()
      .setFlag('smartCutout', true);
    (await load('editor/ai/aiSettings')).aiSettingsStore
      .getState()
      .updateProviderConfig('gemini', { apiKey: 'fixture-only' });
    const c = document.createElement('canvas');
    c.width = c.height = 160;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#ff0000';
    ctx.fillRect(0, 0, 160, 160);
    ctx.fillStyle = 'white';
    ctx.fillRect(40, 40, 80, 80);
    return c.toDataURL().split(',')[1];
  });
  const file = {
    name: 'red.png',
    mimeType: 'image/png',
    buffer: Buffer.from(data, 'base64'),
  };
  if (mobile) {
    await page
      .locator('input[accept^="image/png,image/jpeg"]')
      .first()
      .setInputFiles(file);
    await page
      .getByRole('button', { name: 'Smart cutout', exact: true })
      .click();
  } else {
    await page.locator('[data-tool="image"]').click();
    const chooser = page.waitForEvent('filechooser');
    await page
      .locator('.konvajs-content canvas')
      .first()
      .click({ position: { x: 470, y: 310 }, force: true });
    await (await chooser).setFiles(file);
  }
}
const response = {
  candidates: [
    {
      content: {
        parts: [
          {
            text: JSON.stringify({
              boxes: [
                {
                  box_2d: [250, 250, 750, 750],
                  mask: [
                    [0, 0],
                    [1000, 0],
                    [1000, 1000],
                    [0, 1000],
                  ],
                },
              ],
            }),
          },
        ],
      },
    },
  ],
};
test('API cutout, refine, reset and portable editable subject without model', async ({
  page,
}) => {
  let calls = 0;
  await page.route('https://generativelanguage.googleapis.com/**', (route) => {
    calls++;
    expect(route.request().headers()['x-goog-api-key']).toBe('fixture-only');
    expect(
      route.request().postDataJSON().contents[0].parts[0].inlineData.mimeType,
    ).toBe('image/jpeg');
    return route.fulfill({ json: response });
  });
  await setup(page);
  await page.getByText('Manual', { exact: true }).click();
  await expect(
    page.getByRole('button', { name: /Remove background/i }),
  ).toBeVisible();
  await page.getByText('Smart', { exact: true }).click();
  await page.getByRole('button', { name: 'Use Google Gemini API' }).click();
  await expect(page.getByText(/resized copy/)).toBeVisible();
  expect(calls).toBe(0);
  await page
    .getByRole('button', { name: 'Remove background', exact: true })
    .click();
  await page.getByRole('button', { name: 'Refine edges' }).click();
  const dialog = page.getByRole('dialog', { name: 'Refine edges' });
  await dialog.getByText('Subtract', { exact: true }).click();
  await dialog.locator('canvas').click();
  await dialog.getByRole('checkbox').check();
  await dialog.getByRole('button', { name: 'Apply changes' }).click();
  await expect(dialog).toHaveCount(0);
  const result = await page.evaluate(async () => {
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
      pixels: [0, 50, 80].map((x) => img.data[(80 * 160 + x) * 4 + 3]),
      params: layer.rasterEdits?.[0].params,
    };
  });
  expect(result.pixels).toEqual([0, 255, 0]);
  expect(result.params?.maskStrokes).toHaveLength(1);
  expect(result.params?.decontaminate).toBe(true);
  expect(calls).toBe(1);
  await page.getByRole('button', { name: 'Reset cutout' }).click();
  await page.getByRole('button', { name: 'Select subject' }).click();
  await expect(page.getByRole('button', { name: 'Paint mask' })).toBeVisible();
  const copied = await page.evaluate(async () => {
    const load = (p: string) => import('/src/' + p + '.ts');
    const { projectStore } = await load('lib/state/projectStore');
    const p = Object.values(
      projectStore.getState().projects,
    )[0] as import('../src/lib/schema').CalqoProject;
    const { buildCalqoFileText, importProjectText } = await load(
      'editor/export/calqoFile',
    );
    const file = await buildCalqoFileText(p);
    const id = await importProjectText(file);
    (await load('lib/flags')).useFlagsStore
      .getState()
      .setFlag('smartCutout', false);
    const b = projectStore.getState().projects[id].artboards[0];
    const { exportArtboardRaster } = await load('editor/export/rasterExport');
    const png = await exportArtboardRaster({
      artboard: b,
      locale: 'en',
      format: 'png',
      pixelRatio: 1,
      transparent: true,
    });
    const img = await (
      await load('editor/images/raster/rasterCodec')
    ).blobToImageData(png);
    const l = b.layers[0],
      x = Math.floor(l.x + l.w / 2),
      y = Math.floor(l.y + l.h / 2);
    return {
      alpha: [l.x + 1, x].map(
        (col) => img.data[(y * img.width + Math.floor(col)) * 4 + 3],
      ),
      provider: l.layerMask.subject.provider,
      secret: file.includes('fixture-only'),
    };
  });
  expect(copied).toEqual({
    alpha: [0, 255],
    provider: 'gemini',
    secret: false,
  });
  expect(calls).toBe(2);
});
test('mobile can cancel a pending API cutout', async ({ page }) => {
  await setup(page, true);
  let release!: () => void;
  const wait = new Promise<void>((r) => {
    release = r;
  });
  await page.route(
    'https://generativelanguage.googleapis.com/**',
    async (route) => {
      await wait;
      await route.fulfill({ json: response });
    },
  );
  await page.getByRole('button', { name: 'Use Google Gemini API' }).click();
  const request = page.waitForRequest(
    'https://generativelanguage.googleapis.com/**',
  );
  await page.getByRole('button', { name: 'Remove background' }).click();
  await request;
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  release();
  await expect(
    page.getByRole('button', { name: 'Remove background' }),
  ).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Reset cutout' })).toHaveCount(
    0,
  );
});

test('multi-image cutout commits atomically and one undo restores both', async ({
  page,
}) => {
  await setup(page);
  await expect(
    page.getByRole('combobox', { name: 'Cutout engine' }),
  ).toBeVisible();
  let calls = 0;
  await page.route('https://generativelanguage.googleapis.com/**', (route) => {
    calls++;
    return calls === 2
      ? route.fulfill({ status: 500, body: 'Fixture failure' })
      : route.fulfill({ json: response });
  });
  await page.evaluate(async () => {
    const load = (p: string) => import('/src/' + p + '.ts');
    const { projectStore } = await load('lib/state/projectStore');
    const { selectionStore } = await load('lib/state/selectionStore');
    const { duplicateSelectedLayers } = await load(
      'editor/commands/projectCommands',
    );
    const id = Object.keys(projectStore.getState().projects)[0];
    duplicateSelectedLayers(id);
    selectionStore
      .getState()
      .setSelection(
        projectStore
          .getState()
          .projects[id].artboards[0].layers.map((l: { id: string }) => l.id),
      );
  });
  const state = () =>
    page.evaluate(async () => {
      const load = (p: string) => import('/src/' + p + '.ts');
      const { projectStore } = await load('lib/state/projectStore');
      const p = Object.values(
        projectStore.getState().projects,
      )[0] as import('../src/lib/schema').CalqoProject;
      return [
        p.assets.length,
        p.artboards[0].layers.filter(
          (l) => l.type === 'image' && l.rasterEdits?.length,
        ).length,
      ];
    });
  const before = await state();
  await page.getByRole('button', { name: 'Use Google Gemini API' }).click();
  const remove = page.getByRole('button', { name: 'Remove backgrounds (2)' });
  await remove.click();
  await expect(page.getByText(/Cutout failed/)).toBeVisible();
  expect(await state()).toEqual(before);
  await remove.click();
  await expect.poll(state).toEqual([before[0] + 4, 2]);
  expect(calls).toBe(4);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(state).toEqual(before);
});

test('phone installs with consent and runs the local WASM path in one tap', async ({
  page,
}) => {
  const model = process.env.CALQO_U2NETP;
  test.skip(!model, 'Requires the pinned test model');
  let downloads = 0;
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'gpu', { value: undefined }),
  );
  await page.route('https://huggingface.co/**', (route) => {
    downloads++;
    return route.fulfill({
      path: model!,
      headers: { 'Access-Control-Allow-Origin': '*' },
    });
  });
  await setup(page, true);
  await page.getByRole('button', { name: /Install.*Apache/ }).click();
  expect(downloads).toBe(0);
  await page
    .getByRole('button', { name: /Accept licence and download/ })
    .click();
  await expect(
    page
      .getByRole('dialog', { name: 'Smart cutout' })
      .getByRole('button', { name: 'Remove background' }),
  ).toBeVisible();
  expect(downloads).toBe(1);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Smart cutout' })).toHaveCount(
    0,
  );
  await page
    .getByRole('button', { name: 'Remove background', exact: true })
    .click();
  await expect(
    page.getByRole('button', { name: 'Reset cutout' }),
  ).toBeVisible();
});
