import { expect, test, type Page } from '@playwright/test';
async function setup(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: /Instagram square/i }).click();
}
test('draw a curved logo, close, edit handles, insert and continue', async ({
  page,
}) => {
  await setup(page);
  await page.locator('[data-tool="pen"]').click();
  const svg = page.getByLabel('Path editor', { exact: true });
  await expect(svg).toBeVisible();
  const box = (await svg.boundingBox())!;
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await page.mouse.click(x - 100, y + 80);
  await page.mouse.move(x, y - 90);
  await page.mouse.down();
  await page.mouse.move(x + 55, y - 90, { steps: 5 });
  await page.mouse.up();
  await page.mouse.click(x + 110, y + 80);
  await page.mouse.click(x - 100, y + 80);
  await page.getByRole('button', { name: 'Edit nodes' }).click();
  const anchors = svg.locator('[data-part="anchor"]');
  await expect(anchors).toHaveCount(3);
  await anchors.nth(1).click();
  const h = svg.locator('[data-part="out"]');
  await expect(h).toHaveCount(1);
  await h.dragTo(svg, {
    targetPosition: { x: box.width / 2 + 60, y: box.height / 2 - 120 },
  });
  await page.getByRole('button', { name: 'Add anchor' }).click();
  await expect(anchors).toHaveCount(4);
  await page.getByRole('button', { name: 'Break path' }).click();
  await page.getByRole('button', { name: 'Continue path' }).click();
  await page.mouse.click(x + 130, y);
  await page.keyboard.press('Enter');
  await expect(svg).toHaveCount(0);
  const result = await page.evaluate(async () => {
    const load = (p: string) => import('/src/' + p + '.ts');
    const { projectStore } = await load('lib/state/projectStore');
    const p = Object.values(
      projectStore.getState().projects,
    )[0] as import('../src/lib/schema').CalqoProject;
    const { exportArtboardSvg } = await load('editor/export/svgExport');
    const { exportArtboardHtmlLayout } = await load(
      'editor/export/htmlLayoutExport',
    );
    return {
      svg: (await exportArtboardSvg(p.artboards[0], 'en')).svg,
      html: (await exportArtboardHtmlLayout(p.artboards[0], 'en')).html,
    };
  });
  expect(result.svg).toMatch(/<path d="M[^"]+C/);
  expect(result.html).toContain('<path');
});
test('boolean outputs stay editable through SVG import, undo and portable save', async ({
  page,
}) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const load = (p: string) => import('/src/' + p + '.ts');
    const { projectStore } = await load('lib/state/projectStore');
    const { createDefaultProject } = await load('lib/schema/defaults');
    const {
      createShapeLayer,
      adoptProject,
      pathOperation,
      undoProject,
      importSvgFile,
    } = await load('editor/commands/projectCommands');
    const p = createDefaultProject(),
      board = p.artboards[0];
    board.width = board.height = 300;
    board.layers = [
      createShapeLayer('ellipse', 30, 50, 180, 180),
      createShapeLayer('ellipse', 100, 70, 160, 160),
    ];
    for (const l of board.layers) {
      l.fill.color = '#ff0000';
      delete l.stroke;
    }
    const id = await adoptProject(p);
    const current = () => projectStore.getState().projects[id].artboards[0];
    const { exportArtboardSvg } = await load('editor/export/svgExport');
    const { exportArtboardRaster } = await load('editor/export/rasterExport');
    const { blobToImageData } = await load('editor/images/raster/rasterCodec');
    const sample = async (b: typeof board) => {
      const img = await blobToImageData(
        await exportArtboardRaster({
          artboard: b,
          locale: 'en',
          format: 'png',
          transparent: false,
          pixelRatio: 1,
        }),
      );
      return [60, 155, 235].map((x) => img.data[(145 * 300 + x) * 4 + 1] < 100);
    };
    const ops = [];
    for (const op of ['union', 'subtract', 'intersect', 'exclude']) {
      const ids = current().layers.map((l: { id: string }) => l.id);
      await pathOperation(id, ids, op, 'en', 'Logo');
      const b = current(),
        last = b.layers.at(-1);
      ops.push([
        last.shape,
        b.layers[0].visible,
        b.layers[1].visible,
        await sample(b),
      ]);
      if (op !== 'exclude') undoProject(id);
    }
    const { svg } = await exportArtboardSvg(current(), 'en');
    await importSvgFile(
      id,
      board.id,
      new File([svg], 'logo.svg', { type: 'image/svg+xml' }),
    );
    const b = current();
    const { buildCalqoFileText, importProjectText } = await load(
      'editor/export/calqoFile',
    );
    const saved = await importProjectText(
      await buildCalqoFileText(projectStore.getState().projects[id]),
    );
    const copy = projectStore.getState().projects[saved].artboards[0];
    return {
      ops,
      svg,
      kind: b.layers.at(-1).shape,
      copy: copy.layers.at(-1).shape,
      colors: await sample(copy),
    };
  });
  expect(result.ops).toEqual(
    [
      [true, true, true],
      [true, false, false],
      [false, true, false],
      [true, false, true],
    ].map((row) => ['path', false, false, row]),
  );
  expect(result.svg).toContain('C');
  expect(result.kind).toBe('path');
  expect(result.copy).toBe('path');
  expect(result.colors).toEqual([true, false, true]);
});
test('locale outlines and simplified brush strokes retain editable curves', async ({
  page,
}) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const load = (p: string) => import('/src/' + p + '.ts');
    const { operate } = await load('editor/paths/operations');
    const { createDefaultProject } = await load('lib/schema/defaults');
    const { createTextLayer, createShapeLayer } = await load(
      'editor/commands/projectCommands',
    );
    const text = createTextLayer(createDefaultProject(), 0, 0);
    text.text = { en: 'I', fr: 'OÔ' };
    const a = await operate([text], 'convert', 'en'),
      b = await operate([text], 'convert', 'fr');
    const brush = createShapeLayer('freehand', 0, 0, 500, 40);
    brush.points = Array.from({ length: 100 }, (_, i) => [
      i * 5,
      10 + Math.sin(i / 15) * 10,
    ]).flat();
    const c = await operate([brush], 'simplify', 'en');
    return [
      a.nodes.length,
      b.nodes.length,
      b.nodes.filter((n: { close: boolean }) => n.close).length,
      c.nodes.length,
    ];
  });
  expect(result[0]).toBeGreaterThan(2);
  expect(result[1]).toBeGreaterThan(result[0]);
  expect(result[2]).toBeGreaterThanOrEqual(4);
  expect(result[3]).toBeLessThan(100);
});

test('curve booleans match geometric membership across twenty fixture pairs', async ({
  page,
}) => {
  await setup(page);
  const failures = await page.evaluate(async () => {
    const load = (p: string) => import('/src/' + p + '.ts');
    const { operate, parsePath } = await load('editor/paths/operations');
    const { pathData } = await load('editor/paths/geometry');
    const { createShapeLayer } = await load('editor/commands/projectCommands');
    const ctx = document.createElement('canvas').getContext('2d')!;
    const errors: string[] = [];
    for (let i = 0; i < 20; i++) {
      const a = createShapeLayer(i % 2 ? 'rect' : 'ellipse', 10, 10, 100, 100);
      const b = createShapeLayer(
        'ellipse',
        [10, 60, 101, 109.5, 110][i % 5],
        10,
        100,
        100,
      );
      if (i >= 10) {
        a.shape = 'path';
        a.fillRule = 'evenodd';
        a.pathSegments = parsePath(
          i < 15 ? 'M0 0H1V1H0Z M.25 .25H.75V.75H.25Z' : 'M0 0L1 1L0 1L1 0Z',
        );
      }
      const shape = async (layers: unknown[], op: string) =>
        new Path2D(pathData((await operate(layers, op, 'en')).nodes));
      const one = await shape([a], 'convert'),
        two = await shape([b], 'convert');
      for (const action of ['union', 'subtract', 'intersect', 'exclude']) {
        const result = await shape([a, b], action);
        let mismatch = 0;
        for (let y = 10.4; y < 110; y += 4)
          for (let x = 10.9; x < 210; x += 4) {
            const u = ctx.isPointInPath(one, x, y, a.fillRule ?? 'nonzero'),
              v = ctx.isPointInPath(two, x, y);
            const expected =
              action === 'union'
                ? u || v
                : action === 'subtract'
                  ? u && !v
                  : action === 'intersect'
                    ? u && v
                    : u !== v;
            if (expected !== ctx.isPointInPath(result, x, y)) mismatch++;
          }
        if (mismatch > 3) errors.push([i, action, mismatch].join('/'));
      }
    }
    return errors;
  });
  expect(failures).toEqual([]);
});

test('pen snaps to artboard guides, constrains angles and supports draft undo', async ({
  page,
}) => {
  await setup(page);
  await page.locator('[data-tool="pen"]').click();
  const editor = page.getByLabel('Path editor', { exact: true });
  const box = (await editor.boundingBox())!;
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await page.mouse.click(x + 3, y - 80);
  await page.keyboard.down('Shift');
  await page.mouse.click(x + 105, y - 70);
  await page.keyboard.up('Shift');
  const anchors = editor.locator('[data-part="anchor"]');
  await expect(anchors).toHaveCount(2);
  expect(Number(await anchors.first().getAttribute('cx'))).toBeCloseTo(540);
  expect(await anchors.first().getAttribute('cy')).toBe(
    await anchors.last().getAttribute('cy'),
  );
  await page.keyboard.press('Control+z');
  await expect(anchors).toHaveCount(1);
  await page.keyboard.press('Control+Shift+z');
  await expect(anchors).toHaveCount(2);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Edit nodes' })).toBeVisible();
});
test('simple external SVG curves, rounded rectangles, stars and joined lines stay vector', async ({
  page,
}) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const load = (p: string) => import('/src/' + p + '.ts');
    const { editableSvg } = await load('editor/paths/svgPaths');
    const { operate } = await load('editor/paths/operations');
    const { createShapeLayer, createPolygonShapeLayer } = await load(
      'editor/commands/projectCommands',
    );
    const markup =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path fill-rule="evenodd" d="M5 5Q50 80 95 5Z M20 10L50 20 80 10Z"/></svg>';
    const svg = editableSvg(markup, 'Fixture', 20, 10, 2)[0];
    const fallback = editableSvg(
      markup.replace('fill-rule', 'filter="url(#shadow)" fill-rule'),
      'Fixture',
      0,
      0,
      1,
    );
    const rect = await operate(
      [createShapeLayer('rect', 10, 10, 200, 100)],
      'convert',
      'en',
    );
    const star = await operate(
      [createPolygonShapeLayer('star', 10, 10, 200, 200)],
      'convert',
      'en',
    );
    const join = await operate(
      [
        createShapeLayer('line', 0, 0, 20, 20),
        createShapeLayer('line', 20, 20, 20, 20),
      ],
      'join',
      'en',
    );
    return [
      svg.x,
      svg.fillRule,
      svg.pathSegments.some((n: { outY: number }) => n.outY),
      fallback,
      rect.nodes.length,
      star.nodes.length,
      join.nodes.length,
    ];
  });
  expect(result).toEqual([30, 'evenodd', true, null, 8, 10, 3]);
});

test.describe('tablet pen', () => {
  test.use({ hasTouch: true, viewport: { width: 1024, height: 820 } });
  test('touch closes a path and exposes node editing', async ({ page }) => {
    await setup(page);
    await page.locator('[data-tool="pen"]').tap();
    const surface = page.getByLabel('Path editor', { exact: true });
    const box = (await surface.boundingBox())!;
    const x = box.x + box.width / 2,
      y = box.y + box.height / 2;
    for (const [dx, dy] of [
      [-60, 40],
      [0, -60],
      [60, 40],
      [-60, 40],
    ])
      await page.touchscreen.tap(x + dx, y + dy);
    await expect(surface).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: 'Edit nodes' }),
    ).toBeVisible();
  });
});

test('French pen controls stay grouped and the fill rule fits the inspector', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 840 });
  await setup(page);
  await page.evaluate(async () => {
    const path = '/src/lib/i18n/index.ts';
    await (await import(path)).default.changeLanguage('fr');
  });
  await page.locator('[data-tool="pen"]').click();
  const svg = page.getByLabel('Éditeur de tracé', { exact: true });
  const box = (await svg.boundingBox())!;
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await page.mouse.click(x - 100, y + 80);
  await page.mouse.click(x, y - 90);
  await page.mouse.click(x + 110, y + 80);
  const add = page.getByRole('button', { name: 'Ajouter un nœud' });
  const done = page.getByRole('button', { name: 'Terminé', exact: true });
  const centerY = async (button: typeof add) =>
    button.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return rect.top + rect.height / 2;
    });
  expect(Math.abs((await centerY(add)) - (await centerY(done)))).toBeLessThan(
    2,
  );
  await done.click();
  const rule = page.getByRole('radiogroup', { name: 'Règle de remplissage' });
  const edit = page.getByRole('button', { name: 'Modifier les nœuds' });
  await expect(rule).toBeVisible();
  expect((await rule.boundingBox())!.y).toBeGreaterThan(
    (await edit.boundingBox())!.y,
  );
  const option = rule.getByRole('radio', { name: 'Pair-impair' });
  await option.click();
  await expect(option).toBeChecked();
  expect(await option.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
});
