import { expect, test, type Page } from '@playwright/test';

async function setup(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: /Instagram square/i }).click();
  await page.evaluate(async () => {
    const load = (p: string) => import('/src/' + p + '.ts');
    (await load('lib/flags')).useFlagsStore
      .getState()
      .setFlag('textEffects', true);
  });
}

/** Share of ink pixels in each image with ink in the other within 2 px, so
 * anti-aliasing differences pass but a misplaced glyph does not. */
async function inkMatch(page: Page, a: string, b: string) {
  return page.evaluate(
    async ([first, second]) => {
      const mask = async (src: string) => {
        const image = new Image();
        image.src = src;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(image, 0, 0);
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        const out = new Uint8Array(canvas.width * canvas.height);
        for (let i = 0; i < out.length; i++)
          out[i] =
            data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2] < 384 ? 1 : 0;
        return { out, w: canvas.width, h: canvas.height };
      };
      const [p, q] = await Promise.all([mask(first), mask(second)]);
      const near = (m: typeof p, x: number, y: number) => {
        for (let dy = -2; dy <= 2; dy++)
          for (let dx = -2; dx <= 2; dx++) {
            const nx = x + dx,
              ny = y + dy;
            if (
              nx >= 0 &&
              ny >= 0 &&
              nx < m.w &&
              ny < m.h &&
              m.out[ny * m.w + nx]
            )
              return true;
          }
        return false;
      };
      const ratio = (from: typeof p, to: typeof p) => {
        let ink = 0,
          hit = 0;
        for (let y = 0; y < from.h; y++)
          for (let x = 0; x < from.w; x++)
            if (from.out[y * from.w + x]) {
              ink++;
              if (near(to, x, y)) hit++;
            }
        return { ink, share: ink ? hit / ink : 0 };
      };
      const ab = ratio(p, q),
        ba = ratio(q, p);
      return { ink: ab.ink, match: Math.min(ab.share, ba.share) };
    },
    [a, b],
  );
}

test('curved FR text matches between PNG and native SVG textPath, and flags overflow', async ({
  page,
}) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const load = (p: string) => import('/src/' + p + '.ts');
    const { createDefaultProject } = await load('lib/schema/defaults');
    const { textLayerSchema } = await load('lib/schema/schema');
    const { adoptProject } = await load('editor/commands/projectCommands');
    const { exportArtboardRaster } = await load('editor/export/rasterExport');
    const { exportArtboardSvg } = await load('editor/export/svgExport');
    const { exportArtboardHtmlLayout } = await load(
      'editor/export/htmlLayoutExport',
    );
    const { detectTextOverflow } = await load(
      'editor/i18n-content/translationPipeline',
    );
    const project = createDefaultProject({ name: 'Curves' });
    project.contentLocales = ['en', 'fr'];
    const board = project.artboards[0];
    board.width = board.height = 400;
    board.background = { type: 'solid', color: '#ffffff' };
    const arc = textLayerSchema.parse({
      id: 'arc',
      name: 'Arc',
      type: 'text',
      x: 40,
      y: 120,
      w: 320,
      h: 120,
      text: { en: 'SUMMER SALE', fr: 'SOLDES D’ÉTÉ EXCEPTIONNELLES' },
      style: {
        fontFamily: 'Inter',
        fontSize: 36,
        fontWeight: 700,
        color: '#111827',
        align: 'center',
      },
      textEffects: { shape: { kind: 'arc', radius: 180, direction: 'up' } },
    });
    const seal = textLayerSchema.parse({
      id: 'seal',
      name: 'Seal',
      type: 'text',
      x: 150,
      y: 280,
      w: 100,
      h: 100,
      text: { en: 'NEW', fr: 'NOUVELLE COLLECTION AUTOMNE HIVER' },
      style: { fontFamily: 'Inter', fontSize: 20, color: '#111827' },
      textEffects: {
        shape: {
          kind: 'circle',
          radius: 30,
          direction: 'clockwise',
          startAngle: 0,
        },
      },
    });
    board.layers = [arc, seal];
    await adoptProject(project);
    await document.fonts.ready;
    const asData = (blob: Blob) =>
      new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.readAsDataURL(blob);
      });
    const fr = { ...board, layers: [arc] };
    const png = await exportArtboardRaster({
      artboard: fr,
      locale: 'fr',
      format: 'png',
      pixelRatio: 1,
      transparent: false,
    });
    const svg = await exportArtboardSvg(fr, 'fr');
    const html = await exportArtboardHtmlLayout(board, 'fr');
    return {
      png: await asData(png),
      svg: await asData(new Blob([svg.svg], { type: 'image/svg+xml' })),
      markup: svg.svg,
      warnings: svg.warnings,
      html: html.html,
      overflow: {
        arcEn: detectTextOverflow(arc, 'en') ?? null,
        arcFr: detectTextOverflow(arc, 'fr') ?? null,
        sealEn: detectTextOverflow(seal, 'en') ?? null,
        sealFr: detectTextOverflow(seal, 'fr') ?? null,
      },
    };
  });
  expect(result.markup).toContain('<textPath');
  expect(result.markup).toContain('SOLDES');
  expect(result.markup).not.toContain('<image');
  expect(result.html).toContain('data-rasterized="textEffects"');
  const { match, ink } = await inkMatch(page, result.png, result.svg);
  expect(ink).toBeGreaterThan(2000);
  expect(match).toBeGreaterThan(0.97);
  expect(result.overflow.arcEn).toBeNull();
  // The FR string is ~2.5× longer: it fits the half-arc only well below 85%
  // scale or past the box, so the per-locale check asks for a look.
  expect(result.overflow.arcFr).toMatchObject({
    hasOverflow: true,
    suggestedAction: 'manual-check',
  });
  expect(result.overflow.sealEn).toBeNull();
  expect(result.overflow.sealFr).toMatchObject({
    hasOverflow: true,
    suggestedAction: 'manual-check',
  });
});

test('gradient, outlines, warp and highlight render, export and stay editable', async ({
  page,
}) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const load = (p: string) => import('/src/' + p + '.ts');
    const { createDefaultProject } = await load('lib/schema/defaults');
    const { textLayerSchema } = await load('lib/schema/schema');
    const { adoptProject } = await load('editor/commands/projectCommands');
    const { exportArtboardRaster } = await load('editor/export/rasterExport');
    const { exportArtboardSvg } = await load('editor/export/svgExport');
    const { exportArtboardHtmlLayout } = await load(
      'editor/export/htmlLayoutExport',
    );
    const project = createDefaultProject({ name: 'Effects' });
    const board = project.artboards[0];
    board.width = board.height = 400;
    board.background = { type: 'solid', color: '#ffffff' };
    const base = {
      type: 'text',
      x: 20,
      w: 360,
      style: {
        fontFamily: 'Inter',
        fontSize: 40,
        fontWeight: 800,
        color: '#111827',
        align: 'center',
      },
    };
    board.layers = [
      textLayerSchema.parse({
        ...base,
        id: 'grad',
        name: 'Gradient',
        y: 20,
        h: 70,
        text: { en: 'GRADIENT' },
        textEffects: {
          fill: {
            type: 'linear',
            angle: 0,
            stops: [
              { offset: 0, color: '#ff0000' },
              { offset: 1, color: '#0000ff' },
            ],
          },
          outlines: [{ color: '#00ff00', width: 6 }],
        },
      }),
      textLayerSchema.parse({
        ...base,
        id: 'warp',
        name: 'Warp',
        y: 120,
        h: 100,
        text: { en: 'BULGE' },
        textEffects: { shape: { kind: 'warp', preset: 'bulge', bend: 0.8 } },
      }),
      textLayerSchema.parse({
        ...base,
        id: 'caption',
        name: 'Caption',
        y: 250,
        h: 130,
        text: { en: 'Caption boxes wrap per line' },
        style: { ...base.style, fontSize: 28, color: '#ffffff' },
        textEffects: {
          highlight: { color: '#111827', padding: 10, radius: 6, opacity: 1 },
        },
      }),
    ];
    await adoptProject(project);
    await document.fonts.ready;
    const png = await exportArtboardRaster({
      artboard: board,
      locale: 'en',
      format: 'png',
      pixelRatio: 1,
      transparent: false,
    });
    const bitmap = await createImageBitmap(png);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0);
    const count = (
      y0: number,
      y1: number,
      test: (r: number, g: number, b: number) => boolean,
    ) => {
      const data = ctx.getImageData(0, y0, 400, y1 - y0).data;
      let n = 0;
      for (let i = 0; i < data.length; i += 4)
        if (test(data[i], data[i + 1], data[i + 2])) n++;
      return n;
    };
    const svg = await exportArtboardSvg(board, 'en');
    const html = await exportArtboardHtmlLayout(board, 'en');
    return {
      red: count(20, 90, (r, g, b) => r > 180 && g < 80 && b < 120),
      blue: count(20, 90, (r, g, b) => b > 180 && r < 120 && g < 80),
      green: count(20, 90, (r, g, b) => g > 200 && r < 80 && b < 80),
      warpInk: count(120, 220, (r, g, b) => r + g + b < 200),
      box: count(250, 380, (r, g, b) => r + g + b < 120),
      svg: svg.svg,
      html: html.html,
    };
  });
  expect(result.red).toBeGreaterThan(100);
  expect(result.blue).toBeGreaterThan(100);
  expect(result.green).toBeGreaterThan(100);
  expect(result.warpInk).toBeGreaterThan(500);
  expect(result.box).toBeGreaterThan(3000);
  expect(result.svg).toContain('<linearGradient');
  expect(result.svg).toMatch(/<text transform="translate\(/);
  expect(result.svg).toContain('<rect');
  expect(result.html).toContain('box-decoration-break:clone');

  // The canvas paints the same layers, and the effect UI edits them.
  const edited = await page.evaluate(async () => {
    const load = (p: string) => import('/src/' + p + '.ts');
    const { selectionStore } = await load('lib/state/selectionStore');
    selectionStore.getState().selectOne('grad');
    return true;
  });
  expect(edited).toBe(true);
  await page.getByRole('button', { name: 'Arc', exact: true }).click();
  const shape = await page.evaluate(async () => {
    const load = (p: string) => import('/src/' + p + '.ts');
    const { projectStore } = await load('lib/state/projectStore');
    const p = Object.values(projectStore.getState().projects).at(-1) as {
      artboards: {
        layers: { id: string; textEffects?: { shape?: { kind: string } } }[];
      }[];
    };
    return p.artboards[0].layers.find((l) => l.id === 'grad')?.textEffects
      ?.shape?.kind;
  });
  expect(shape).toBe('arc');
});

test('put text on a path in one undo step', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const load = (p: string) => import('/src/' + p + '.ts');
    const { createDefaultProject } = await load('lib/schema/defaults');
    const { textLayerSchema, shapeLayerSchema } =
      await load('lib/schema/schema');
    const { adoptProject, placeTextOnPath, undoProject } = await load(
      'editor/commands/projectCommands',
    );
    const { projectStore } = await load('lib/state/projectStore');
    const project = createDefaultProject({ name: 'On path' });
    const board = project.artboards[0];
    board.layers = [
      shapeLayerSchema.parse({
        id: 'curve',
        name: 'Curve',
        type: 'shape',
        shape: 'path',
        x: 100,
        y: 300,
        w: 600,
        h: 200,
        pathSegments: [
          { x: 0, y: 1, outX: 0.3, outY: -1 },
          { x: 1, y: 1, inX: -0.3, inY: -1 },
        ],
        fill: { type: 'solid', color: 'transparent' },
        stroke: { color: '#000000', width: 2 },
      }),
      textLayerSchema.parse({
        id: 'words',
        name: 'Words',
        type: 'text',
        x: 10,
        y: 10,
        w: 300,
        h: 60,
        text: { en: 'Along the curve' },
        style: { fontSize: 40 },
      }),
    ];
    const id = await adoptProject(project);
    placeTextOnPath(id, 'words', 'curve');
    const after = projectStore.getState().projects[id].artboards[0].layers;
    const placed = {
      text: after.find((l: { id: string }) => l.id === 'words'),
      pathVisible: after.find((l: { id: string }) => l.id === 'curve').visible,
    };
    undoProject(id);
    const undone = projectStore.getState().projects[id].artboards[0].layers;
    return {
      placed,
      undone: {
        effects:
          undone.find((l: { id: string }) => l.id === 'words').textEffects ??
          null,
        pathVisible: undone.find((l: { id: string }) => l.id === 'curve')
          .visible,
      },
    };
  });
  expect(result.placed.text).toMatchObject({
    x: 100,
    y: 300,
    w: 600,
    h: 200,
    textEffects: { shape: { kind: 'path' } },
  });
  expect(result.placed.pathVisible).toBe(false);
  expect(result.undone).toEqual({ effects: null, pathVisible: true });
});

test('image-filled text paints the image, embeds a PNG in SVG and remaps on copy', async ({
  page,
}) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const load = (p: string) => import('/src/' + p + '.ts');
    const { assetStorage } = await load('lib/adapters/index');
    const { createDefaultProject } = await load('lib/schema/defaults');
    const { textLayerSchema } = await load('lib/schema/schema');
    const { adoptProject } = await load('editor/commands/projectCommands');
    const { exportArtboardRaster } = await load('editor/export/rasterExport');
    const { exportArtboardSvg } = await load('editor/export/svgExport');
    const { remapProjectAssetIds } = await load('editor/assets/assetRemap');
    const { collectLayerExportIssues } = await load(
      'editor/export/exportReadiness',
    );
    const project = createDefaultProject({ name: 'Image text' });
    const board = project.artboards[0];
    board.width = board.height = 400;
    board.background = { type: 'solid', color: '#ffffff' };
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const cctx = c.getContext('2d')!;
    cctx.fillStyle = '#00c000';
    cctx.fillRect(0, 0, 64, 64);
    const asset = await assetStorage.saveAsset(
      project.id,
      await new Promise<Blob | null>((r) => c.toBlob(r)),
      { name: 'green.png', kind: 'raster', mimeType: 'image/png' },
    );
    project.assets.push(asset);
    board.layers = [
      textLayerSchema.parse({
        id: 'img',
        name: 'Image text',
        type: 'text',
        x: 20,
        y: 140,
        w: 360,
        h: 120,
        text: { en: 'IMAGE' },
        style: {
          fontFamily: 'Inter',
          fontSize: 96,
          fontWeight: 900,
          color: '#111827',
          align: 'center',
        },
        textEffects: {
          fill: { type: 'image', assetId: asset.id, fit: 'cover' },
        },
      }),
    ];
    await adoptProject(project);
    await document.fonts.ready;
    const png = await exportArtboardRaster({
      artboard: board,
      locale: 'en',
      format: 'png',
      pixelRatio: 1,
      transparent: false,
    });
    const bitmap = await createImageBitmap(png);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0);
    const data = ctx.getImageData(0, 0, 400, 400).data;
    let green = 0,
      dark = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 1] > 150 && data[i] < 60 && data[i + 2] < 60) green++;
      if (data[i] + data[i + 1] + data[i + 2] < 150) dark++;
    }
    const svg = await exportArtboardSvg(board, 'en');
    const issues = collectLayerExportIssues([board], ['en'], true);
    const map = new Map([[asset.id, 'asset-copy']]);
    const copy = remapProjectAssetIds(project, map);
    return {
      green,
      dark,
      svg: svg.svg,
      warnings: svg.warnings,
      issues: issues.map((i: { key: string }) => i.key),
      copied: copy.artboards[0].layers[0].textEffects.fill.assetId,
    };
  });
  expect(result.green).toBeGreaterThan(1500);
  expect(result.dark).toBe(0);
  expect(result.svg).toContain('<image');
  expect(result.warnings.join(' ')).toMatch(/PNG/);
  expect(result.issues).toContain('export.warnSvgEffects');
  expect(result.copied).toBe('asset-copy');
});

test('the inspector Arc preset fits a starter headline for every locale, in one undo step', async ({
  page,
}) => {
  await setup(page);
  const before = await page.evaluate(async () => {
    const load = (p: string) => import('/src/' + p + '.ts');
    const { fetchBundledStarterIndex, loadBundledStarterEnvelope } = await load(
      'editor/starters/starterService',
    );
    const { safeImportProject } = await load('lib/schema/migrations');
    const { adoptProject } = await load('editor/commands/projectCommands');
    const { selectionStore } = await load('lib/state/selectionStore');
    const index = await fetchBundledStarterIndex();
    const entry = index.find(
      (e: { id: string }) => e.id === 'multilingual-card',
    );
    const result = safeImportProject(
      (await loadBundledStarterEnvelope(entry)).project,
    );
    await adoptProject(result.project);
    await document.fonts.ready;
    selectionStore.getState().selectOne('layer-starter-037');
    const l = result.project.artboards[0].layers[1];
    return { id: result.project.id, x: l.x, y: l.y, w: l.w, h: l.h };
  });
  await page.getByRole('button', { name: 'Arc', exact: true }).click();
  const state = () =>
    page.evaluate(async (id) => {
      const load = (p: string) => import('/src/' + p + '.ts');
      const { projectStore } = await load('lib/state/projectStore');
      const { detectTextOverflow } = await load(
        'editor/i18n-content/translationPipeline',
      );
      const l = projectStore
        .getState()
        .projects[id].artboards[0].layers.find(
          (x: { id: string }) => x.id === 'layer-starter-037',
        );
      return {
        x: l.x,
        y: l.y,
        w: l.w,
        h: l.h,
        shape: l.textEffects?.shape ?? null,
        overflow: ['en', 'fr', 'tr'].map(
          (loc) => detectTextOverflow(l, loc) ?? null,
        ),
      };
    }, before.id);
  const after = await state();
  expect(after.shape?.kind).toBe('arc');
  expect(after.h).toBeGreaterThan(before.h);
  expect(after.x + after.w / 2).toBeCloseTo(before.x + before.w / 2, 0);
  expect(after.y + after.h / 2).toBeCloseTo(before.y + before.h / 2, 0);
  expect(after.overflow).toEqual([null, null, null]);
  await page.evaluate(async (id) => {
    const load = (p: string) => import('/src/' + p + '.ts');
    const { undoProject } = await load('editor/commands/projectCommands');
    undoProject(id);
  }, before.id);
  const undone = await state();
  const { id: _id, ...box } = before;
  expect(undone).toMatchObject({ ...box, shape: null });
});

test('a warped underline takes the gradient fill and runs across spaces', async ({
  page,
}) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const load = (p: string) => import('/src/' + p + '.ts');
    const { createDefaultProject } = await load('lib/schema/defaults');
    const { textLayerSchema } = await load('lib/schema/schema');
    const { exportArtboardRaster } = await load('editor/export/rasterExport');
    const project = createDefaultProject({ name: 'Underline' });
    const board = project.artboards[0];
    board.width = board.height = 400;
    board.background = { type: 'solid', color: '#ffffff' };
    board.layers = [
      textLayerSchema.parse({
        id: 'u',
        name: 'Underlined',
        type: 'text',
        x: 20,
        y: 100,
        w: 360,
        h: 100,
        text: { en: 'AB   CD' },
        style: {
          fontFamily: 'Inter',
          fontSize: 40,
          fontWeight: 700,
          align: 'center',
          textDecoration: 'underline',
        },
        textEffects: {
          fill: {
            type: 'linear',
            angle: 0,
            stops: [
              { offset: 0, color: '#ff0000' },
              { offset: 1, color: '#0000ff' },
            ],
          },
          shape: { kind: 'warp', preset: 'wave', bend: 0 },
        },
      }),
    ];
    await document.fonts.ready;
    const png = await exportArtboardRaster({
      artboard: board,
      locale: 'en',
      format: 'png',
      pixelRatio: 1,
      transparent: false,
    });
    const bitmap = await createImageBitmap(png);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 400;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0);
    // The underline sits half a line below the box middle (y = 150).
    const band = ctx.getImageData(0, 166, 400, 10).data;
    let coloured = 0,
      dark = 0;
    for (let i = 0; i < band.length; i += 4) {
      const [r, g, b] = [band[i], band[i + 1], band[i + 2]];
      if (g < 90 && r + b > 200) coloured++;
      if (r + g + b < 90) dark++;
    }
    // Middle of the word gap.
    const gap = ctx.getImageData(195, 166, 10, 10).data;
    let gapInk = 0;
    for (let i = 0; i < gap.length; i += 4)
      if (gap[i + 1] < 90 && gap[i] + gap[i + 2] > 200) gapInk++;
    return { coloured, dark, gapInk };
  });
  expect(result.coloured).toBeGreaterThan(150);
  expect(result.dark).toBe(0);
  expect(result.gapInk).toBeGreaterThan(10);
});

test('phone renders curved gradient text and keeps it editable', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByRole('radio', { name: 'Blank' }).click();
  await page.getByRole('button', { name: /Instagram square/i }).click();
  const id = await page.evaluate(async () => {
    const load = (path: string) => import('/src/' + path + '.ts');
    const { createTextLayer, addLayerToActiveArtboard } = await load(
      'editor/commands/projectCommands',
    );
    const { projectStore } = await load('lib/state/projectStore');
    const id = Object.keys(projectStore.getState().projects)[0];
    const p = projectStore.getState().projects[id];
    const layer = createTextLayer(p, 140, 300);
    Object.assign(layer, { w: 800, h: 400 });
    layer.id = 'phone-arc';
    layer.text = { [p.activeContentLocale]: 'CURVED' };
    layer.style.fontSize = 120;
    layer.style.fontWeight = 900;
    layer.textEffects = {
      fill: {
        type: 'linear',
        angle: 0,
        stops: [
          { offset: 0, color: '#ff0000' },
          { offset: 1, color: '#0000ff' },
        ],
      },
      shape: { kind: 'arc', radius: 500, direction: 'up' },
    };
    addLayerToActiveArtboard(id, layer);
    return id;
  });
  const canvas = page.locator('.konvajs-content canvas').first();
  await expect
    .poll(() =>
      canvas.evaluate((c: HTMLCanvasElement) => {
        const data = c
          .getContext('2d')!
          .getImageData(0, 0, c.width, c.height).data;
        let red = 0,
          blue = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i] > 180 && data[i + 1] < 80 && data[i + 2] < 120) red++;
          if (data[i + 2] > 180 && data[i] < 120 && data[i + 1] < 80) blue++;
        }
        return Math.min(red, blue);
      }),
    )
    .toBeGreaterThan(50);
  await page.evaluate(async () => {
    const { default: Konva } = await import('/node_modules/.vite/deps/konva.js');
    const node = Konva.stages[0].findOne('#phone-arc');
    node.fire('dbltap', { evt: new TouchEvent('touchend') }, true);
  });
  const editor = page.locator('textarea');
  await expect(editor).toBeVisible();
  await editor.fill('ROUND');
  await editor.blur();
  const text = await page.evaluate(async (pid) => {
    const { projectStore } = await import('/src/lib/state/projectStore.ts');
    const p = projectStore.getState().projects[pid];
    const layer = p.artboards[0].layers.find(
      (l: { id: string }) => l.id === 'phone-arc',
    );
    return layer.text[p.activeContentLocale];
  }, id);
  expect(text).toBe('ROUND');
});
