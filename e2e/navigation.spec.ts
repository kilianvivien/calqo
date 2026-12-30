import { expect, test, type Page } from '@playwright/test';

/** Canvas navigation: camera position comes from the artboard's Konva layer,
 * layer geometry from the node itself. */
async function open(page: Page) {
  await page.goto('/');
  await page
    .getByRole('button', { name: /Instagram square/i })
    .first()
    .click();
  const stage = page.locator('.konvajs-content').first();
  await expect(stage).toBeVisible();
  await page.keyboard.press('r');
  const box = (await stage.boundingBox())!;
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(center.x - 60, center.y - 60);
  await page.mouse.down();
  await page.mouse.move(center.x + 60, center.y + 60, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator('[data-tool="select"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  return { box, center };
}

async function state(page: Page) {
  return page.evaluate(async () => {
    const load = (path: string) => import(/* @vite-ignore */ path);
    const { useUiStore } = await load('/src/lib/state/uiStore.ts');
    const { useSelectionStore } = await load(
      '/src/lib/state/selectionStore.ts',
    );
    const { useProjectStore } = await load('/src/lib/state/projectStore.ts');
    const { zoom, pan, activeTool, viewFitted } = useUiStore.getState();
    const [project] = Object.values(useProjectStore.getState().projects) as {
      artboards: { layers: { x: number; y: number }[] }[];
    }[];
    const layers = project.artboards[0].layers;
    return {
      zoom,
      pan,
      activeTool,
      viewFitted,
      selected: useSelectionStore.getState().selectedLayerIds.length,
      layers: layers.map(({ x, y }) => ({ x, y })),
    };
  });
}

async function drag(
  page: Page,
  from: { x: number; y: number },
  dx: number,
  dy: number,
) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 6 });
  await page.mouse.up();
}

test('the hand moves the canvas and never a layer', async ({ page }) => {
  const { center } = await open(page);
  const before = await state(page);
  await page.locator('[data-tool="pan"]').click();
  await drag(page, center, 70, -45);
  const after = await state(page);
  expect(after.pan).toEqual({ x: before.pan.x + 70, y: before.pan.y - 45 });
  expect(after.layers).toEqual(before.layers);
  expect(after.zoom).toBe(before.zoom);

  // Space borrows the hand from the select tool, then gives it back.
  await page.locator('[data-tool="select"]').click();
  await page.keyboard.down('Space');
  await expect(page.getByTestId('hand-surface')).toBeVisible();
  await drag(page, center, -20, 10);
  await page.keyboard.up('Space');
  await expect(page.getByTestId('hand-surface')).toHaveCount(0);
  const borrowed = await state(page);
  expect(borrowed.pan).toEqual({ x: after.pan.x - 20, y: after.pan.y + 10 });
  expect(borrowed.layers).toEqual(before.layers);
  expect(borrowed.activeTool).toBe('select');
});

test('only the select tool moves layers', async ({ page }) => {
  const { center } = await open(page);
  const before = await state(page);
  await page.locator('[data-tool="marquee"]').click();
  await drag(page, { x: center.x - 20, y: center.y - 20 }, 40, 40);
  const swept = await state(page);
  expect(swept.layers).toEqual(before.layers);
  expect(swept.selected).toBe(1);
  expect(swept.activeTool).toBe('select');
  await drag(page, center, 40, 0);
  const moved = await state(page);
  expect(moved.layers[0].x).toBeGreaterThan(before.layers[0].x);
  expect(moved.pan).toEqual(before.pan);
});

test('scroll pans; wheel, pinch and double tap zoom at the pointer', async ({
  page,
}) => {
  const { box, center } = await open(page);
  const spot = { x: center.x + 80, y: center.y + 60 };
  const send = (init: WheelEventInit) =>
    page.evaluate(
      ([x, y, options]) =>
        document.elementFromPoint(x, y)!.dispatchEvent(
          new WheelEvent('wheel', {
            bubbles: true,
            cancelable: true,
            clientX: x,
            clientY: y,
            ...options,
          }),
        ),
      [spot.x, spot.y, init] as const,
    );
  const start = await state(page);
  await send({ deltaX: 3, deltaY: 6 });
  const scrolled = await state(page);
  expect(scrolled.zoom).toBe(start.zoom);
  expect(scrolled.pan).toEqual({ x: start.pan.x - 3, y: start.pan.y - 6 });

  const anchored = (s: Awaited<ReturnType<typeof state>>) => ({
    x: (spot.x - center.x - s.pan.x) / s.zoom,
    y: (spot.y - center.y - s.pan.y) / s.zoom,
  });
  await send({ deltaY: -10, ctrlKey: true });
  const pinched = await state(page);
  expect(pinched.zoom).toBeGreaterThan(scrolled.zoom);
  expect(anchored(pinched).x).toBeCloseTo(anchored(scrolled).x, 1);
  expect(anchored(pinched).y).toBeCloseTo(anchored(scrolled).y, 1);

  await page.waitForTimeout(300);
  await send({ deltaY: -120 });
  await expect
    .poll(async () => (await state(page)).zoom)
    .toBeGreaterThan(pinched.zoom * 1.15);
  expect(anchored(await state(page)).x).toBeCloseTo(anchored(scrolled).x, 1);

  // Resizing keeps a chosen view; double-clicking empty canvas fits, then zooms.
  const size = page.viewportSize()!;
  await page.waitForTimeout(400);
  const chosen = await state(page);
  await page.setViewportSize({ width: size.width - 80, height: size.height });
  await page.waitForTimeout(200);
  expect((await state(page)).zoom).toBe(chosen.zoom);
  await page.setViewportSize(size);
  await page.waitForTimeout(200);

  const empty = { x: box.x + 30, y: box.y + box.height - 60 };
  await page.mouse.dblclick(empty.x, empty.y);
  await expect.poll(async () => (await state(page)).viewFitted).toBe(true);
  const fitted = await state(page);
  expect(fitted.pan).toEqual({ x: 0, y: 0 });
  await page.waitForTimeout(400);
  await page.mouse.dblclick(empty.x, empty.y);
  await expect
    .poll(async () => (await state(page)).zoom)
    .toBeCloseTo(fitted.zoom * 2, 1);
});

test('a WebKit trackpad pinch zooms at the pointer', async ({ page }) => {
  const { center } = await open(page);
  const before = await state(page);
  const anchor = { x: center.x + 120, y: center.y - 80 };
  await page.evaluate(({ x, y }) => {
    const target = document.querySelector('.konvajs-content')!;
    const send = (type: string, scale: number) =>
      target.dispatchEvent(
        Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
          scale,
          clientX: x,
          clientY: y,
        }),
      );
    send('gesturestart', 1);
    send('gesturechange', 1.2);
    send('gesturechange', 1.5);
    send('gestureend', 1.5);
  }, anchor);
  await expect
    .poll(async () => (await state(page)).zoom)
    .toBeCloseTo(before.zoom * 1.5, 3);
  const after = await state(page);
  // The artboard point under the pointer stays under it.
  expect(after.pan.x).toBeCloseTo(120 - (120 - before.pan.x) * 1.5, 0);
  expect(after.pan.y).toBeCloseTo(-80 - (-80 - before.pan.y) * 1.5, 0);
});

test('two fingers on a trackpad turn the selected layer about its centre', async ({
  page,
}) => {
  const { center } = await open(page);
  const layer = () =>
    page.evaluate(async () => {
      const load = (path: string) => import(/* @vite-ignore */ path);
      const { useProjectStore } = await load('/src/lib/state/projectStore.ts');
      const [project] = Object.values(
        useProjectStore.getState().projects,
      ) as {
        artboards: {
          layers: { x: number; y: number; w: number; h: number; rotation: number }[];
        }[];
      }[];
      const { x, y, w, h, rotation } = project.artboards[0].layers[0];
      const angle = (rotation * Math.PI) / 180;
      return {
        rotation,
        cx: x + (w / 2) * Math.cos(angle) - (h / 2) * Math.sin(angle),
        cy: y + (w / 2) * Math.sin(angle) + (h / 2) * Math.cos(angle),
      };
    });
  const before = await layer();
  const { zoom } = await state(page);
  await page.evaluate(({ x, y }) => {
    const target = document.querySelector('.konvajs-content')!;
    const send = (type: string, rotation: number) =>
      target.dispatchEvent(
        Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
          scale: 1.01,
          rotation,
          clientX: x,
          clientY: y,
        }),
      );
    send('gesturestart', 0);
    for (const rotation of [4, 8, 20, 38]) send('gesturechange', rotation);
    send('gestureend', 38);
  }, center);
  // The first 8° only show that this is a turn.
  await expect.poll(async () => (await layer()).rotation).toBeCloseTo(30, 3);
  const after = await layer();
  expect(after.cx).toBeCloseTo(before.cx, 3);
  expect(after.cy).toBeCloseTo(before.cy, 3);
  expect((await state(page)).zoom).toBe(zoom);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await layer()).rotation).toBe(0);
});
