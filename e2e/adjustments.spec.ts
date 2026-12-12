import { expect, test } from '@playwright/test';

test('adjust a photo, save a look and bake it into exports', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Instagram square/i }).click();
  const canvas = page.locator('.konvajs-content canvas').first();
  await page.locator('[data-tool="image"]').click();
  const chooser = page.waitForEvent('filechooser');
  await canvas.click({ position: { x: 480, y: 310 }, force: true });
  await (await chooser).setFiles(await samplePhoto(page));
  const exposure = page.getByRole('slider', { name: 'Exposure', exact: true });
  await exposure.press('End');
  await expect(exposure).toHaveValue('4');
  await page.locator('input[accept=".cube"]').setInputFiles({
    name: 'teal.cube',
    mimeType: 'text/plain',
    buffer: Buffer.from('LUT_3D_SIZE 2\n' + '0 0.5 0.75\n'.repeat(8)),
  });
  await expect(page.getByText('LUT applied', { exact: true })).toBeVisible();
  const tealPixels = () =>
    page.evaluate(() => {
      let count = 0;
      for (const canvas of document.querySelectorAll<HTMLCanvasElement>(
        '.konvajs-content canvas',
      )) {
        const bytes = canvas
          .getContext('2d')!
          .getImageData(0, 0, canvas.width, canvas.height).data;
        for (let i = 0; i < bytes.length; i += 4)
          if (
            bytes[i] === 0 &&
            bytes[i + 1] === 128 &&
            bytes[i + 2] === 191 &&
            bytes[i + 3] === 255
          )
            count++;
      }
      return count;
    });
  await expect.poll(tealPixels).toBeGreaterThan(50);
  const before = page.getByRole('button', { name: 'Hold for original' });
  await before.focus();
  await page.keyboard.down('Space');
  await expect.poll(tealPixels).toBe(0);
  await page.keyboard.up('Space');
  await expect.poll(tealPixels).toBeGreaterThan(50);
  await page.getByRole('textbox', { name: 'Preset name' }).fill('Studio test');
  await page.getByRole('button', { name: 'Save', exact: true }).last().click();
  await expect(
    page.getByRole('button', { name: 'Studio test', exact: true }),
  ).toBeVisible();
  const result = await page.evaluate(async () => {
    const load = (path: string) => import('/src/' + path + '.ts');
    const { projectStore } = await load('lib/state/projectStore');
    const project = Object.values(
      projectStore.getState().projects,
    )[0] as import('../src/lib/schema').CalqoProject;
    const board = project.artboards[0];
    const image = board.layers.find((l) => l.type === 'image')!;
    const artboard = {
      ...board,
      width: 64,
      height: 64,
      layers: [{ ...image, x: 0, y: 0, w: 64, h: 64 }],
    };
    const { exportArtboardRaster } = await load('editor/export/rasterExport');
    const { exportArtboardSvg } = await load('editor/export/svgExport');
    const png = await exportArtboardRaster({
      artboard,
      locale: 'en',
      format: 'png',
      pixelRatio: 1,
      transparent: true,
    });
    const pixels = await createImageBitmap(png);
    const ctx = document.createElement('canvas').getContext('2d')!;
    ctx.drawImage(pixels, 0, 0);
    const svg = await exportArtboardSvg(artboard, 'en');
    const { exportArtboardHtmlLayout } = await load(
      'editor/export/htmlLayoutExport',
    );
    const html = await exportArtboardHtmlLayout(artboard, 'en');
    const { buildCalqoFileText, importProjectText } = await load(
      'editor/export/calqoFile',
    );
    const id = await importProjectText(await buildCalqoFileText(project));
    const copy = projectStore.getState().projects[id];
    const cloned = copy.artboards[0].layers[0].filters.lut.assetId;
    const { buildAppBackup, restoreAppBackup } = await load(
      'editor/backup/appBackup',
    );
    const { loadPresets, storePresets } = await load(
      'editor/canvas/photoPresets',
    );
    const backup = await buildAppBackup();
    await storePresets([]);
    await restoreAppBackup(backup);
    const [look] = await loadPresets();
    const { applyPhotoFilter } = await load('editor/canvas/photoFilter');
    const sample = new ImageData(64, 64);
    for (let i = 0; i < sample.data.length; i++)
      sample.data[i] = (i * 71) % 251;
    const cpu = new ImageData(sample.data.slice(), 64, 64);
    const filters = {
      exposure: 0.3,
      vignette: 60,
      grain: 35,
      sharpen: 24,
      clarity: -22,
    };
    const backend = applyPhotoFilter(sample, filters);
    applyPhotoFilter(cpu, filters, null, true);
    const delta = sample.data.reduce(
      (d, v, i) => Math.max(d, Math.abs(v - cpu.data[i])),
      0,
    );
    const large = new ImageData(3840, 2160);
    const start = performance.now();
    applyPhotoFilter(large, filters);
    return {
      ms4k: Math.round(performance.now() - start),
      backup: !!look.atlas && look.filters.exposure === 4,
      portable:
        cloned !== image.filters?.lut?.assetId &&
        copy.assets.some((a: { id: string }) => a.id === cloned),
      html: html.html.includes('data-rasterized="filters"'),
      backend,
      delta,
      pixel: Array.from(ctx.getImageData(32, 32, 1, 1).data),
      embedded:
        svg.svg.includes('data:image/png;base64,') && !svg.warnings.length,
    };
  });
  console.log(result);
  expect(result.pixel).toEqual([0, 128, 191, 255]);
  expect(result).toMatchObject({ portable: true, backup: true, html: true });
  expect(result.embedded).toBe(true);
  expect(result.delta).toBeLessThanOrEqual(3);
  await expect(exposure).toHaveCount(0);
});

async function samplePhoto(page: import('@playwright/test').Page) {
  const data = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#804020';
    ctx.fillRect(0, 0, 64, 64);
    return c.toDataURL().split(',')[1];
  });
  return {
    name: 'sample.png',
    mimeType: 'image/png',
    buffer: Buffer.from(data, 'base64'),
  };
}

test('phone offers the quick adjustments sheet', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByRole('radio', { name: 'Blank' }).click();
  await page.getByRole('button', { name: /Instagram square/i }).click();
  await page
    .locator('input[accept^="image/png,image/jpeg"]')
    .first()
    .setInputFiles(await samplePhoto(page));
  await page.getByRole('button', { name: 'Adjustments', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Adjustments' });
  await sheet.getByRole('button', { name: 'More', exact: true }).click();
  await sheet.getByRole('button', { name: 'Night', exact: true }).click();
  await expect(
    sheet.getByRole('slider', { name: 'Exposure', exact: true }),
  ).toHaveValue('-0.6');
  await expect(sheet.getByText('Curves', { exact: true })).toHaveCount(0);
});

test('drag a curve handle, undo it in one step and reset it', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Instagram square/i }).click();
  await page.locator('[data-tool="image"]').click();
  const chooser = page.waitForEvent('filechooser');
  await page
    .locator('.konvajs-content canvas')
    .first()
    .click({ position: { x: 480, y: 310 }, force: true });
  await (await chooser).setFiles(await samplePhoto(page));
  await page.getByText('Curves', { exact: true }).click();
  const handle = page.getByRole('slider', { name: 'RGB 50%' });
  await handle.scrollIntoViewIfNeeded();
  const value = async () => Number(await handle.getAttribute('aria-valuenow'));
  const box = (await handle.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - 30, { steps: 6 });
  await page.mouse.up();
  await expect.poll(value).toBeGreaterThan(60);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(value).toBe(50);
  await handle.press('ArrowUp');
  await expect.poll(value).toBe(51);
  await page.getByRole('button', { name: 'Reset curve' }).click();
  await expect.poll(value).toBe(50);
  const filters = await page.evaluate(async () => {
    const path = '/src/lib/state/projectStore.ts';
    const { projectStore } = await import(path);
    const project = Object.values(
      projectStore.getState().projects,
    )[0] as import('../src/lib/schema').CalqoProject;
    const layer = project.artboards[0].layers[0];
    return layer.type === 'image' ? layer.filters : 'missing';
  });
  expect(filters).toBeUndefined();
});
