import { expect, test, type Page } from '@playwright/test';

/**
 * Roadmap 1.4, slice 6: a range of Numbers and a CSV file become charts, the
 * numbers follow the language, a match move has no jump at its ends, and a clip
 * with a crossfade ends on its first frame.
 */

async function open(page: Page, language = 'en') {
  await page.addInitScript(
    (lng) => localStorage.setItem('calqo-language', lng),
    language,
  );
  await page.goto('/');
  await page
    .getByRole('button', { name: /Instagram square|Carré Instagram/i })
    .click();
  await expect(page.locator('.konvajs-content canvas').first()).toBeVisible();
}

test('pastes a range, drops a CSV file and edits the table', async ({
  page,
}) => {
  await open(page);
  await page.locator('body').evaluate((body) => {
    const data = new DataTransfer();
    data.setData(
      'text/plain',
      '\tSales\tCosts\n2024\t1,800\t1,100\n2025\t2,600\t1,300',
    );
    body.dispatchEvent(
      new ClipboardEvent('paste', {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  const cell = page.getByLabel('Row 2, series 1');
  await expect(cell).toHaveValue('2600');
  await cell.fill('3000');
  await cell.press('Enter');
  await expect(cell).toHaveValue('3000');
  await page.getByLabel('Type').first().selectOption('line');
  await expect(cell).toHaveValue('3000');

  await page
    .locator('.konvajs-content')
    .first()
    .evaluate((stage) => {
      const data = new DataTransfer();
      data.items.add(
        new File(['Month;Visitors\nJan;12\nFeb;30\nMar;45'], 'v.csv', {
          type: 'text/csv',
        }),
      );
      const box = stage.getBoundingClientRect();
      for (const type of ['dragover', 'drop'])
        stage.dispatchEvent(
          new DragEvent(type, {
            dataTransfer: data,
            bubbles: true,
            cancelable: true,
            clientX: box.x + box.width / 2,
            clientY: box.y + box.height / 2,
          }),
        );
    });
  await expect(page.getByLabel('Label of row 3')).toHaveValue('Mar');
});

test('is written the way of each language in every still format', async ({
  page,
}) => {
  await open(page);
  const made = await page.evaluate(async () => {
    const load = (path: string) => import('/src/' + path + '.ts');
    const { createDefaultProject } = await load('lib/schema/index');
    const { createChartLayer } = await load('editor/charts/chartData');
    const { exportArtboardHtmlLayout } = await load(
      'editor/export/htmlLayoutExport',
    );
    const { exportArtboardSvg } = await load('editor/export/svgExport');
    const project = createDefaultProject({ name: 'Chart' });
    const board = project.artboards[0];
    const chart = createChartLayer({
      kind: 'counter',
      locale: 'en',
      name: 'Counter',
      board,
    });
    chart.data.rows[0].values = [12345.5];
    chart.format = { style: 'currency', currency: 'EUR' };
    board.layers = [chart];
    const out: string[] = [];
    for (const locale of ['en', 'fr']) {
      const { html } = await exportArtboardHtmlLayout(
        // On a web page the number counts up in steps.
        {
          ...board,
          layers: [
            {
              ...chart,
              animation: {
                mode: 'preset',
                enter: { kind: 'grow', delay: 0, duration: 1000 },
              },
            },
          ],
        },
        locale,
        { project },
      );
      const svg = await exportArtboardSvg(board, locale);
      out.push(html, svg.svg);
    }
    return out.map((text) =>
      // Only the words: the fonts are inside too.
      (
        new DOMParser().parseFromString(
          text.replace(/<style[\s\S]*?<\/style>/g, ''),
          'text/html',
        ).body.textContent ?? ''
      )
        .replace(/[\u00a0\u202f]/g, ' ')
        .trim(),
    );
  });
  expect(made[0]).toContain('€12,345.50');
  expect(made[0].match(/€/g)!.length).toBeGreaterThan(10);
  expect(made[1]).toContain('€12,345.50');
  expect(made[2]).toContain('12 345,50 €');
  expect(made[3]).toContain('12 345,50 €');
});

test('moves shared layers without a jump and closes the loop', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await open(page);
  const result = await page.evaluate(async () => {
    const load = (path: string) => import('/src/' + path + '.ts');
    const { createDefaultProject } = await load('lib/schema/index');
    const { createSceneSequenceRenderer } = await load(
      'editor/rendering/sceneSequenceRenderer',
    );
    const { exportAnimatedVideo } = await load(
      'editor/export/animatedFrameExport',
    );
    const project = createDefaultProject({ name: 'Match' });
    const [first] = project.artboards;
    const base = { rotation: 0, opacity: 1, visible: true, locked: false };
    const rect = (
      id: string,
      x: number,
      y: number,
      w: number,
      h: number,
      color: string,
      more = {},
    ) => ({
      ...base,
      id,
      name: id.slice(2),
      type: 'shape',
      shape: 'rect',
      x,
      y,
      w,
      h,
      fill: { type: 'solid', color },
      ...more,
    });
    const slide = {
      mode: 'custom',
      windows: [
        {
          start: 0,
          duration: 1000,
          tracks: [
            {
              prop: 'dx',
              keyframes: [
                { t: 0, value: 0 },
                { t: 1, value: 120 },
              ],
            },
          ],
        },
      ],
    };
    const board = (id: string, color: string, layers: unknown[]) => ({
      ...first,
      id,
      name: id,
      width: 400,
      height: 400,
      timing: { duration: 1000 },
      background: { type: 'solid', color },
      layers,
    });
    const a = board('a', '#ffffff', [
      rect('a-Card', 20, 20, 160, 100, '#2255ff', {
        rotation: 12,
        animation: slide,
      }),
      rect('a-Gone', 300, 300, 60, 60, '#22aa66'),
    ]);
    const b = board('b', '#112233', [
      rect('b-Card', 100, 180, 240, 150, '#ff7744'),
    ]);
    const read = (canvas: HTMLCanvasElement) => {
      const small = document.createElement('canvas');
      small.width = small.height = 100;
      const ctx = small.getContext('2d')!;
      ctx.drawImage(canvas, 0, 0, 100, 100);
      return ctx.getImageData(0, 0, 100, 100).data;
    };
    const apart = (x: Uint8ClampedArray, y: Uint8ClampedArray) => {
      let sum = 0;
      for (let i = 0; i < x.length; i++) sum += Math.abs(x[i] - y[i]);
      return sum / x.length;
    };
    const clip = {
      ...project,
      artboards: [a, b],
      clipSettings: {
        fps: 30,
        scenes: [
          { artboardId: 'a' },
          { artboardId: 'b', transition: 'match', transitionDurationMs: 600 },
        ],
        loopFade: 300,
      },
    };
    const renderer = await createSceneSequenceRenderer({
      project: clip,
      locale: 'en',
      outputWidth: 400,
      outputHeight: 400,
    });
    const at = async (ms: number) => {
      await renderer.renderAt(ms);
      return read(renderer.canvas);
    };
    const [start, before, begin, middle, end, after, last] = [
      await at(0),
      await at(999.9),
      await at(1000.1),
      await at(1300),
      await at(1599.9),
      await at(1600.1),
      await at(2599.9),
    ];
    // Half way, the card is one shape between both places.
    const card = middle.slice((50 * 100 + 47) * 4, (50 * 100 + 47) * 4 + 3);
    renderer.dispose();

    const frames: Uint8ClampedArray[] = [];
    let canvas: HTMLCanvasElement;
    await exportAnimatedVideo({
      project: { ...clip, clipSettings: { fps: 30, loopFade: 400 } },
      artboard: a,
      locale: 'en',
      codec: 'h264',
      bitrate: 1e6,
      adapter: {
        begin: async (options: { canvas: HTMLCanvasElement }) => {
          canvas = options.canvas;
          return {
            addFrame: async () => {
              frames.push(read(canvas));
            },
            finalize: async () => ({ byteLength: 0, streamed: false }),
            cancel: async () => {},
          };
        },
      },
    });
    return {
      into: apart(before, begin),
      moved: apart(begin, middle),
      out: apart(end, after),
      clipLoop: apart(last, start),
      card: [...card],
      videoLoop: apart(frames[frames.length - 1], frames[0]),
      videoMoves: apart(frames[15], frames[0]),
    };
  });
  expect(result.into).toBeLessThan(1);
  expect(result.out).toBeLessThan(1);
  expect(result.moved).toBeGreaterThan(10);
  expect(result.clipLoop).toBeLessThan(1);
  expect(result.videoMoves).toBeGreaterThan(3);
  // One frame before the end of the fade.
  expect(result.videoLoop).toBeLessThan(result.videoMoves / 4);
  // Between blue and orange.
  expect(result.card[0]).toBeGreaterThan(90);
  expect(result.card[0]).toBeLessThan(200);
});

test('previews a loop before it changes anything', async ({ page }) => {
  await open(page);
  await page
    .getByRole('button', { name: 'Icons, emoji, QR codes and charts' })
    .click();
  await page.getByRole('menuitem', { name: 'Countdown' }).click();
  await page.getByRole('radio', { name: 'Animate' }).click();
  await page.getByRole('button', { name: 'Perfect loop' }).click();
  const dialog = page.getByRole('dialog', { name: 'Perfect loop' });
  await expect(dialog).toContainText('Countdown');
  await dialog.getByRole('radio', { name: 'Crossfade' }).click();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Perfect loop' }).click();
  await expect(
    dialog.getByRole('button', { name: 'Remove crossfade' }),
  ).toHaveCount(0);
  await dialog.getByRole('radio', { name: 'Crossfade' }).click();
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await page.getByRole('button', { name: 'Perfect loop' }).click();
  await expect(
    dialog.getByRole('button', { name: 'Remove crossfade' }),
  ).toBeVisible();
});

test('adds a chart on a phone, in French', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem('calqo-language', 'fr'));
  await page.goto('/');
  await page.getByRole('button', { name: 'Nouveau projet' }).click();
  await page
    .getByRole('button', { name: /carré Instagram/ })
    .first()
    .click();
  await page.getByRole('button', { name: 'Ajouter', exact: true }).click();
  await page.getByRole('button', { name: 'Graphique' }).click();
  await expect(page.getByLabel('Ligne 1, série 1')).toHaveValue('24');
});
