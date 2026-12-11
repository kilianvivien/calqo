import { expect, test } from '@playwright/test';

test('all blend modes, group isolation and effects match across canvas, PNG, SVG and HTML', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Instagram square/i }).click();
  const result = await page.evaluate(async () => {
    const load = (path: string) => import('/src/' + path + '.ts');
    const { BLEND_MODES } = await load('lib/schema/schema');
    const { createDefaultProject } = await load('lib/schema/defaults');
    const { adoptProject, createShapeLayer } = await load(
      'editor/commands/projectCommands',
    );
    const project = createDefaultProject({ name: 'Blend grid' });
    const board = project.artboards[0];
    board.width = board.height = 400;
    board.background = { type: 'solid', color: '#3974cc' };
    const rect = (index: number) => {
      const layer = createShapeLayer(
        'rect',
        (index % 4) * 100 + 10,
        Math.floor(index / 4) * 80 + 10,
        80,
        60,
      );
      layer.fill = { type: 'solid', color: '#da572e' };
      return layer;
    };
    board.layers = BLEND_MODES.map((blendMode: string, i: number) => ({
      ...rect(i),
      blendMode,
    }));
    for (const isolated of [false, true]) {
      const group = {
        ...rect(isolated ? 17 : 16),
        type: 'group',
        isolated,
        children: [{ ...rect(0), x: 0, y: 0, blendMode: 'multiply' }],
      };
      board.layers.push(group);
    }
    board.layers.push({
      ...rect(18),
      name: 'Violet',
      blendMode: 'screen',
      effects: {
        stack: [
          { type: 'colorOverlay', color: '#8000ff', opacity: 1 },
          {
            type: 'dropShadow',
            color: '#ffffff',
            blur: 0,
            offsetX: 7,
            offsetY: 0,
            opacity: 1,
          },
        ],
      },
    });
    board.layers.push({
      ...rect(19),
      name: 'Ramp',
      effects: {
        stack: [
          {
            type: 'gradientOverlay',
            color: '#000000',
            endColor: '#ffffff',
            angle: 0,
            opacity: 1,
          },
        ],
      },
    });
    await adoptProject(project);
    const { exportArtboardRaster } = await load('editor/export/rasterExport');
    const { exportArtboardSvg } = await load('editor/export/svgExport');
    const { exportArtboardHtmlLayout } = await load(
      'editor/export/htmlLayoutExport',
    );
    const png = await exportArtboardRaster({
      artboard: board,
      locale: 'en',
      format: 'png',
      pixelRatio: 1,
      transparent: false,
    });
    const svg = await exportArtboardSvg(board, 'en');
    const html = await exportArtboardHtmlLayout(board, 'en');
    const asData = (blob: Blob) =>
      new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.readAsDataURL(blob);
      });
    return {
      html: html.html,
      svg: await asData(new Blob([svg.svg], { type: 'image/svg+xml' })),
      png: await asData(png),
      svgWarnings: svg.warnings,
      htmlWarnings: html.warnings,
    };
  });
  const samples = async (src: string) =>
    page.evaluate(async (url) => {
      const image = new Image();
      image.src = url;
      await image.decode();
      const c = document.createElement('canvas');
      c.width = c.height = 400;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(image, 0, 0, 400, 400);
      return Array.from({ length: 21 }, (_, i) =>
        Array.from(
          ctx.getImageData(
            i === 20 ? 294 : (i % 4) * 100 + 50,
            i === 20 ? 360 : Math.floor(i / 4) * 80 + 40,
            1,
            1,
          ).data,
        ),
      );
    }, src);
  const png = await samples(result.png);
  const compare = (actual: number[][]) =>
    actual.forEach((rgba, index) => {
      const delta = Math.max(
        ...rgba.map((v, i) => Math.abs(v - png[index][i])),
      );
      expect(
        delta,
        'sample ' + index + ': ' + rgba + ' vs ' + png[index],
      ).toBeLessThanOrEqual(3);
    });
  expect(png[16]).toEqual(png[1]);
  expect(png[17]).toEqual(png[0]);
  expect(png[20]).toEqual([255, 255, 255, 255]);
  expect(result.svgWarnings.join(' ')).toContain('Violet');
  expect(result.htmlWarnings).toContainEqual(
    expect.objectContaining({ layerName: 'Violet', reason: 'effects' }),
  );
  compare(await samples(result.svg));
  await expect(
    page.getByRole('button', { name: 'Blend grid', exact: true }),
  ).toBeVisible();
  const canvas = await page
    .locator('.konvajs-content canvas')
    .nth(1)
    .evaluate((c: HTMLCanvasElement) => {
      const ctx = c.getContext('2d')!,
        { width: w, height: h } = c;
      const data = ctx.getImageData(0, 0, w, h).data;
      let x = w,
        y = h,
        right = 0,
        bottom = 0;
      for (let i = 0; i < w * h; i++)
        if (data[i * 4 + 3] > 180) {
          x = Math.min(x, i % w);
          y = Math.min(y, Math.floor(i / w));
          right = Math.max(right, i % w);
          bottom = Math.max(bottom, Math.floor(i / w));
        }
      const out = document.createElement('canvas');
      out.width = out.height = 400;
      out
        .getContext('2d')!
        .drawImage(c, x, y, right - x + 1, bottom - y + 1, 0, 0, 400, 400);
      return out.toDataURL();
    });
  compare(await samples(canvas));
  await page.setContent(result.html);
  const html = await page.locator('.calqo-artboard').screenshot();
  compare(await samples('data:image/png;base64,' + html.toString('base64')));
});

test('Labs stack edits and Brand Lite style references', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Instagram square/i }).click();
  await page.evaluate(async () => {
    const load = (path: string) => import('/src/' + path + '.ts');
    const { useFlagsStore } = await load('lib/flags');
    useFlagsStore.getState().setFlag('effects', true);
    const { projectStore } = await load('lib/state/projectStore');
    const { createShapeLayer, addLayerToActiveArtboard } = await load(
      'editor/commands/projectCommands',
    );
    addLayerToActiveArtboard(
      Object.keys(projectStore.getState().projects)[0],
      createShapeLayer('rect', 60, 60, 220, 220),
    );
  });
  const add = page.getByRole('combobox', { name: 'Add effect' });
  await add.selectOption('dropShadow');
  await add.selectOption('outerGlow');
  await page.getByRole('button', { name: 'Move effect up' }).last().click();
  await page.getByText('Layer styles', { exact: true }).click();
  await page.getByLabel('Style name').fill('Glacier haze');
  await page.getByRole('button', { name: 'Save style', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Glacier haze', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Remove Outer glow' }).click();
  await page.getByRole('button', { name: 'Glacier haze', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Remove Outer glow' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Open settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await settings.getByRole('tab', { name: 'Brand' }).click();
  await settings.getByRole('button', { name: 'Add', exact: true }).click();
  await settings.getByRole('checkbox', { name: 'Glacier haze' }).check();
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const path = '/src/editor/backup/appBackup.ts';
        const backup = await (await import(path)).buildAppBackup();
        return (
          backup.brandProfiles[0].profile.styleIds?.[0] ===
          backup.settings['layer.styles'][0].id
        );
      }),
    )
    .toBe(true);
  const restored = await page.evaluate(async () => {
    const path = '/src/editor/backup/appBackup.ts';
    const { buildAppBackup, restoreAppBackup } = await import(path);
    await restoreAppBackup(await buildAppBackup());
    const backup = await buildAppBackup();
    return {
      styles: backup.settings['layer.styles'].map(
        (style: { id: string }) => style.id,
      ),
      refs: backup.brandProfiles.map(
        (entry: { profile: { styleIds: string[] } }) =>
          entry.profile.styleIds[0],
      ),
    };
  });
  expect(new Set(restored.styles).size).toBe(2);
  expect(restored.refs.sort()).toEqual(restored.styles.sort());
});
