import { expect, test } from '@playwright/test';

test('clip a photo to translated type, round trip it, apply and paint', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Instagram square/i }).click();
  const id = await page.evaluate(async () => {
    const load = (path: string) => import('/src/' + path + '.ts');
    const { assetStorage } = await load('lib/adapters/index');
    const { createDefaultProject } = await load('lib/schema/defaults');
    const { adoptProject, createTextLayer } = await load(
      'editor/commands/projectCommands',
    );
    const p = createDefaultProject({ name: 'Masked headline' });
    p.contentLocales = ['en', 'fr'];
    const b = p.artboards[0];
    b.width = 400;
    b.height = 180;
    const c = document.createElement('canvas');
    c.width = 400;
    c.height = 180;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#ff0000';
    ctx.fillRect(0, 0, 400, 180);
    const asset = await assetStorage.saveAsset(
      p.id,
      await new Promise((r) => c.toBlob(r)),
      { name: 'red.png', kind: 'raster', mimeType: 'image/png' },
    );
    p.assets.push(asset);
    const text = createTextLayer(p, 25, 30);
    text.style.fontSize = 70;
    text.text = { en: 'I', fr: 'OUI' };
    b.layers = [
      text,
      {
        id: 'photo',
        type: 'image',
        name: 'Red',
        assetId: asset.id,
        fit: 'stretch',
        x: 10,
        y: 10,
        w: 380,
        h: 160,
        rotation: 0,
        opacity: 1,
        visible: true,
        locked: false,
      },
    ];
    await adoptProject(p);
    (await load('lib/flags')).useFlagsStore.getState().setFlag('masks', true);
    (await load('lib/state/selectionStore')).selectionStore
      .getState()
      .selectOne('photo');
    return p.id;
  });
  await page.getByRole('button', { name: 'Clip to layer below' }).click();
  const red = () =>
    page
      .locator('.konvajs-content canvas')
      .nth(1)
      .evaluate((c: HTMLCanvasElement) => {
        const data = c
          .getContext('2d')!
          .getImageData(0, 0, c.width, c.height).data;
        let count = 0;
        for (let i = 0; i < data.length; i += 4)
          if (data[i] > 240 && data[i + 1] < 10 && data[i + 3] > 200) count++;
        return count;
      });
  await expect.poll(red).toBeGreaterThan(10);
  await expect.poll(red).toBeLessThan(15000);
  const result = await page.evaluate(async (pid) => {
    const load = (path: string) => import('/src/' + path + '.ts');
    const { projectStore } = await load('lib/state/projectStore');
    const { importProjectText, buildCalqoFileText } = await load(
      'editor/export/calqoFile',
    );
    const { exportArtboardRaster } = await load('editor/export/rasterExport');
    const { exportArtboardSvg } = await load('editor/export/svgExport');
    const { exportArtboardHtmlLayout } = await load(
      'editor/export/htmlLayoutExport',
    );
    (await load('lib/flags')).useFlagsStore.getState().setFlag('masks', false);
    const copy = await importProjectText(
      await buildCalqoFileText(projectStore.getState().projects[pid]),
    );
    const b = projectStore.getState().projects[copy].artboards[0];
    const pixels = async (blob: Blob) => {
      const img = new Image();
      img.src = URL.createObjectURL(blob);
      await img.decode();
      const c = document.createElement('canvas');
      c.width = 400;
      c.height = 180;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      URL.revokeObjectURL(img.src);
      const data = ctx.getImageData(0, 0, 400, 180).data;
      let count = 0;
      for (let i = 0; i < data.length; i += 4)
        if (data[i] > 240 && data[i + 1] < 10 && data[i + 3] > 200) count++;
      return count;
    };
    const png = (locale: string) =>
      exportArtboardRaster({
        artboard: b,
        locale,
        format: 'png',
        pixelRatio: 1,
        transparent: false,
      }).then(pixels);
    const { svg } = await exportArtboardSvg(b, 'fr');
    const { html } = await exportArtboardHtmlLayout(b, 'fr');
    return {
      en: await png('en'),
      fr: await png('fr'),
      svg: await pixels(new Blob([svg], { type: 'image/svg+xml' })),
      vector: svg.includes('<mask ') && svg.includes('OUI'),
      css: html.includes('mask-image:url(data:image/png'),
    };
  }, id);
  expect(result.vector).toBe(true);
  expect(result.css).toBe(true);
  expect(result.en).toBeGreaterThan(20);
  expect(result.fr).toBeGreaterThan(result.en * 2);
  expect(result.svg / result.fr).toBeGreaterThan(0.7);
  expect(result.svg / result.fr).toBeLessThan(1.3);
  await page.evaluate(async () => {
    const load = (p: string) => import('/src/' + p + '.ts');
    (await load('lib/flags')).useFlagsStore.getState().setFlag('masks', true);
    (await load('lib/state/selectionStore')).selectionStore
      .getState()
      .selectOne('photo');
  });
  await page.getByRole('button', { name: 'Apply mask' }).click();
  await page
    .getByRole('group', { name: 'Layer mask' })
    .getByRole('button', { name: 'Brush', exact: true })
    .click();
  await page.getByRole('button', { name: 'Paint mask' }).click();
  await page.getByTestId('mask-paint').click();
  await page.getByLabel('View mask', { exact: true }).check();
  await page.getByLabel('Disable', { exact: true }).check();
  await expect(page.getByTestId('mask-paint')).toHaveCount(0);
  await page.getByRole('button', { name: 'Delete mask' }).click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByLabel('Disable', { exact: true })).toBeChecked();
});

test('shape, gradient and brush alpha agree across PNG and SVG', async ({
  page,
}) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const load = (path: string) => import('/src/' + path + '.ts');
    const { createDefaultProject } = await load('lib/schema/defaults');
    const { createShapeLayer } = await load('editor/commands/projectCommands');
    const { exportArtboardRaster } = await load('editor/export/rasterExport');
    const { exportArtboardSvg } = await load('editor/export/svgExport');
    const b = createDefaultProject({ name: 'Alpha' }).artboards[0];
    b.width = 400;
    b.height = 100;
    b.background = { type: 'solid', color: '#ffffff' };
    const stroke = {
      mode: 'erase',
      opacity: 1,
      hardness: 1,
      size: 40,
      points: [0.5, 0.1, 0.5, 0.9],
    };
    b.layers = [
      { kind: 'shape', shape: 'circle' },
      { kind: 'linear', angle: 0 },
      { kind: 'radial', radius: 0.5 },
      {
        kind: 'brush',
        maskStrokes: [
          stroke,
          { ...stroke, mode: 'restore', size: 10, points: [0.5, 0.5] },
        ],
      },
    ].map((layerMask, i) => ({
      ...createShapeLayer('rect', 100 * i, 0, 100, 100),
      layerMask,
      fill: { type: 'solid', color: '#000000' },
    }));
    const samples = async (blob: Blob) => {
      const img = new Image();
      img.src = URL.createObjectURL(blob);
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = 400;
      canvas.height = 100;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      URL.revokeObjectURL(img.src);
      return [
        [5, 5],
        [50, 50],
        [150, 50],
        [250, 50],
        [295, 50],
        [350, 20],
        [350, 50],
        [310, 20],
      ].map(([x, y]) => ctx.getImageData(x, y, 1, 1).data[0]);
    };
    const png = await exportArtboardRaster({
      artboard: b,
      locale: 'en',
      format: 'png',
      pixelRatio: 1,
      transparent: false,
    });
    const { svg } = await exportArtboardSvg(b, 'en');
    return {
      png: await samples(png),
      svg: await samples(new Blob([svg], { type: 'image/svg+xml' })),
      clip: svg.includes('<clipPath'),
    };
  });
  expect(result.clip).toBe(true);
  for (const values of [result.png, result.svg]) {
    [255, 0, 129, 4, 232, 255, 0, 0].forEach((value, i) =>
      expect(Math.abs(value - values[i]), JSON.stringify(values)).toBeLessThan(
        5,
      ),
    );
  }
});

test('phone renders a saved inverted mask with editing off', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByRole('radio', { name: 'Blank' }).click();
  await page.getByRole('button', { name: /Instagram square/i }).click();
  await page.evaluate(async () => {
    const load = (path: string) => import('/src/' + path + '.ts');
    const { createShapeLayer, addLayerToActiveArtboard } = await load(
      'editor/commands/projectCommands',
    );
    const { projectStore } = await load('lib/state/projectStore');
    const id = Object.keys(projectStore.getState().projects)[0];
    const b = projectStore.getState().projects[id].artboards[0];
    const layer = createShapeLayer('rect', 0, 0, b.width, b.height);
    layer.fill = { type: 'solid', color: '#ff0000' };
    layer.layerMask = { kind: 'shape', shape: 'circle', invert: true };
    addLayerToActiveArtboard(id, layer);
  });
  const canvas = page.locator('.konvajs-content canvas').first();
  await expect
    .poll(() =>
      canvas.evaluate((c: HTMLCanvasElement) => {
        const data = c
          .getContext('2d')!
          .getImageData(0, 0, c.width, c.height).data;
        let red = 0,
          white = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i] < 245 || data[i + 3] < 245) continue;
          if (data[i + 1] < 10) red++;
          if (data[i + 1] > 245) white++;
        }
        return Math.round((100 * red) / (red + white));
      }),
    )
    .toBeCloseTo(21, -1);
  await expect(page.getByRole('group', { name: 'Layer mask' })).toHaveCount(0);
});
