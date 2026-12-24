import { expect, test } from '@playwright/test';

test('rejects malformed envelopes and rebuilds missing or corrupt PNGs from isolated source assets', async ({
  page,
}) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const load = (path: string) => import('/src/' + path + '.ts');
    const { createDefaultProject } = await load('lib/schema/defaults');
    const { importProjectText, buildCalqoFile } = await load(
      'editor/export/calqoFile',
    );
    const { projectStore } = await load('lib/state/projectStore');
    const { assetStorage } = await load('lib/adapters/index');
    const { blobToImageData } = await load('editor/images/raster/rasterCodec');
    const p = createDefaultProject({ name: 'Recovery' });
    const canvas = document.createElement('canvas');
    canvas.width = 2;
    canvas.height = 1;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'red';
    ctx.fillRect(0, 0, 1, 1);
    ctx.fillStyle = 'blue';
    ctx.fillRect(1, 0, 1, 1);
    const asset = (id: string) => ({
      id,
      kind: 'raster',
      name: id + '.png',
      mimeType: 'image/png',
      width: 2,
      height: 1,
      storageKey: id,
      createdAt: p.createdAt,
    });
    p.assets = [asset('original'), asset('derived')];
    p.artboards[0].layers = [
      {
        id: 'photo',
        name: 'Photo',
        type: 'image',
        assetId: 'derived',
        x: 0,
        y: 0,
        w: 2,
        h: 1,
        fit: 'stretch',
        backgroundRemoval: {
          source: { assetId: 'original' },
          result: { assetId: 'derived' },
          passes: [
            {
              id: 'pass',
              color: '#ff0000',
              mode: 'global',
              tolerance: 5,
              softness: 0,
            },
          ],
        },
      },
    ];
    const original = { ...asset('original'), dataUrl: canvas.toDataURL() };
    const file = {
      kind: 'calqo.project',
      formatVersion: 1,
      project: p,
      assets: [original],
    };
    let rejected = 0;
    for (const broken of [
      { ...file, assets: [original, original] },
      { ...file, formatVersion: 99 },
      {
        ...file,
        assets: [{ ...original, dataUrl: 'https://invalid.example/photo' }],
      },
    ]) {
      try {
        await importProjectText(JSON.stringify(broken));
      } catch {
        rejected++;
      }
    }
    const ids = new Set<string>();
    const pixels = [];
    for (const dataUrl of [
      null,
      'data:image/png;base64,YnJva2Vu',
      'data:image/png;base64,%%%',
    ]) {
      const assets = dataUrl
        ? [original, { ...asset('derived'), dataUrl }]
        : [original];
      const id = await importProjectText(JSON.stringify({ ...file, assets }));
      const project = projectStore.getState().projects[id];
      const layer = project.artboards[0].layers[0];
      ids.add(layer.assetId);
      ids.add(layer.backgroundRemoval.source.assetId);
      const image = await blobToImageData(
        await assetStorage.getAssetBlob(layer.assetId),
      );
      pixels.push([
        image.data[3],
        image.data[6],
        image.data[7],
        (await buildCalqoFile(project)).assets.length,
      ]);
    }
    return { rejected, unique: ids.size, pixels };
  });
  expect(result).toEqual({
    rejected: 3,
    unique: 6,
    pixels: Array(3).fill([0, 255, 255, 2]),
  });
});

test('keyboard access and focus return in solid, reduced-motion mode', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.getByRole('button', { name: /Instagram square/i }).click();
  await page.evaluate(
    () => (document.documentElement.dataset.transparency = 'solid'),
  );
  const trigger = page.getByRole('button', {
    name: 'AI',
    exact: true,
  });
  await trigger.focus();
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('menuitem', { name: 'Choose an AI provider…' }),
  ).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Generate an image' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveCSS('backdrop-filter', 'none');
  await expect(dialog).toHaveCSS('transition-duration', '0s');
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.locator(':focus')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
});

test('exports a 4K image with stacked effects and bounds phone cache allocation', async ({
  page,
}) => {
  await page.goto('/');
  const desktop = await page.evaluate(async () => {
    const load = (path: string) => import('/src/' + path + '.ts');
    const { createDefaultProject } = await load('lib/schema/defaults');
    const { assetStorage } = await load('lib/adapters/index');
    const { exportArtboardRaster } = await load('editor/export/rasterExport');
    const p = createDefaultProject({ name: '4K' });
    const board = p.artboards[0];
    const c = document.createElement('canvas');
    c.width = board.width = 3840;
    c.height = board.height = 2160;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#336699';
    ctx.fillRect(0, 0, c.width, c.height);
    const photo = await assetStorage.saveAsset(
      p.id,
      await new Promise((r) => c.toBlob(r)),
      { name: '4K', kind: 'raster', mimeType: 'image/png' },
    );
    const base = {
      name: 'Layer',
      x: 0,
      y: 0,
      rotation: 0,
      opacity: 1,
      visible: true,
      locked: false,
    };
    board.layers = [
      {
        ...base,
        id: 'photo',
        w: 3840,
        h: 2160,
        type: 'image',
        fit: 'stretch',
        assetId: photo.id,
      },
      ...Array.from({ length: 16 }, (_, i) => ({
        ...base,
        id: 'tile' + i,
        x: 100 + i * 180,
        y: 200,
        w: 128,
        h: 128,
        type: 'shape',
        shape: 'rect',
        fill: { type: 'solid', color: '#ffffff' },
        effects: {
          stack: [
            { type: 'outerGlow', color: '#000000', blur: 5, opacity: 0.6 },
            { type: 'colorOverlay', color: '#ff0000', opacity: 1 },
          ],
        },
      })),
    ];
    const blob = await exportArtboardRaster({
      artboard: board,
      locale: 'en',
      format: 'png',
      pixelRatio: 1,
      transparent: false,
    });
    const image = await createImageBitmap(blob);
    ctx.drawImage(image, 0, 0);
    image.close();
    return [
      ctx.getImageData(160, 260, 1, 1).data[0],
      ctx.getImageData(3800, 2100, 1, 1).data[2],
    ];
  });
  expect(desktop).toEqual([255, 153]);
  await page.setViewportSize({ width: 390, height: 844 });
  const stopped = await page.evaluate(async () => {
    const load = (path: string) => import('/src/' + path + '.ts');
    const { createDefaultProject } = await load('lib/schema/defaults');
    const { exportArtboardRaster } = await load('editor/export/rasterExport');
    const { ExportBudgetError } = await load('editor/export/exportBudget');
    const board = createDefaultProject({ name: 'Oversized' }).artboards[0];
    board.layers = [
      {
        type: 'shape',
        shape: 'rect',
        id: 'large',
        name: 'Large',
        visible: true,
        opacity: 1,
        x: 0,
        y: 0,
        w: 4000,
        h: 3000,
        rotation: 0,
        locked: false,
        fill: { type: 'solid', color: '#ffffff' },
        effects: {
          stack: [{ type: 'outerGlow', opacity: 1, color: '#000000', blur: 2 }],
        },
      },
    ];
    try {
      await exportArtboardRaster({
        artboard: board,
        locale: 'en',
        format: 'png',
        pixelRatio: 1,
        transparent: false,
      });
    } catch (error) {
      return error instanceof ExportBudgetError;
    }
    return false;
  });
  expect(stopped).toBe(true);
});
