import { expect, test, type Page } from '@playwright/test';

/**
 * Roadmap 1.2, Phase 2 smoke (badge workflow): draw a constrained rect and a
 * star, edit a corner and the star depth on the canvas, then marquee-select.
 * Each completed edit is one undo step, and gestures cancelled with Escape
 * leave the project untouched.
 */

type LayerInfo = {
  id: string;
  shape?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  cornerRadius?: number;
  cornerRadii?: number[];
  polygon?: { kind: string; sides: number; innerRatio?: number };
};

async function layers(page: Page): Promise<LayerInfo[]> {
  return page.evaluate(async () => {
    const { projectStore } = await import('/src/lib/state/projectStore.ts');
    const project = Object.values(projectStore.getState().projects)[0] as {
      artboards: { layers: LayerInfo[] }[];
    };
    return project.artboards[0].layers.map((l) => ({
      id: l.id,
      shape: l.shape,
      x: l.x,
      y: l.y,
      w: l.w,
      h: l.h,
      cornerRadius: l.cornerRadius,
      cornerRadii: l.cornerRadii,
      polygon: l.polygon,
    }));
  });
}

async function selection(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const { selectionStore } = await import('/src/lib/state/selectionStore.ts');
    return selectionStore.getState().selectedLayerIds;
  });
}

async function zoom(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const { useUiStore } = await import('/src/lib/state/uiStore.ts');
    return useUiStore.getState().zoom;
  });
}

async function dragHandle(
  page: Page,
  testId: string,
  dx: number,
  dy: number,
  cancel = false,
) {
  const handle = page.getByTestId(testId);
  const box = (await handle.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 6 });
  if (cancel) await page.keyboard.press('Escape');
  await page.mouse.up();
}

test('badge workflow: constrained drafting, shape handles, marquee and cancel', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Instagram square/i }).click();
  const canvas = page.locator('.konvajs-content canvas').first();
  await expect(canvas).toBeVisible();
  const c = (await canvas.boundingBox())!;
  const cx = c.x + c.width / 2;
  const cy = c.y + c.height / 2;

  // Shift locks the rect to a square, with a live size label.
  await page.locator('[data-tool="rect"]').click();
  await page.mouse.move(cx - 160, cy - 120);
  await page.mouse.down();
  await page.keyboard.down('Shift');
  await page.mouse.move(cx - 20, cy - 60, { steps: 6 });
  await expect(page.getByTestId('draft-label')).toContainText('×');
  await page.mouse.up();
  await page.keyboard.up('Shift');
  const rect = (await layers(page)).find((l) => l.shape === 'rect')!;
  expect(Math.abs(rect.w - rect.h)).toBeLessThan(1);
  const startRadius = rect.cornerRadius ?? 0;

  // Corner handle: Escape cancels, a completed drag is one undo step.
  await expect(page.getByTestId('shape-handle-corner-0')).toBeVisible();
  await dragHandle(page, 'shape-handle-corner-0', 25, 25, true);
  expect(
    (await layers(page)).find((l) => l.id === rect.id)!.cornerRadius ?? 0,
  ).toBe(startRadius);
  await dragHandle(page, 'shape-handle-corner-0', 25, 25);
  const rounded = (await layers(page)).find((l) => l.id === rect.id)!;
  expect(rounded.cornerRadius).toBeGreaterThan(startRadius);
  await page.keyboard.press('ControlOrMeta+z');
  expect(
    (await layers(page)).find((l) => l.id === rect.id)!.cornerRadius ?? 0,
  ).toBe(startRadius);

  // A star keeps its parametric spec, and its depth is editable on canvas.
  await page.locator('[data-tool="polygon-group"]').click();
  await page.locator('[data-tool="star"]').click();
  await page.mouse.move(cx + 40, cy + 20);
  await page.mouse.down();
  await page.mouse.move(cx + 170, cy + 150, { steps: 6 });
  await page.mouse.up();
  const star = (await layers(page)).find((l) => l.polygon?.kind === 'star')!;
  expect(star.polygon).toMatchObject({ kind: 'star', sides: 5 });
  await dragHandle(page, 'shape-handle-depth', -12, -12);
  const deeper = (await layers(page)).find((l) => l.id === star.id)!;
  expect(deeper.polygon!.innerRatio).not.toBe(star.polygon!.innerRatio);

  // Escape cancels a move: the layer goes back where it was.
  const before = (await layers(page)).find((l) => l.id === star.id)!;
  const starCentre = { x: cx + 105, y: cy + 85 };
  await page.mouse.move(starCentre.x, starCentre.y);
  await page.mouse.down();
  await page.mouse.move(starCentre.x + 60, starCentre.y + 40, { steps: 6 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  const after = (await layers(page)).find((l) => l.id === star.id)!;
  expect([after.x, after.y]).toEqual([before.x, before.y]);

  // Selection drag from empty canvas picks both shapes; Escape cancels one.
  const pickAll = async (cancel = false) => {
    await page.mouse.move(c.x + 8, c.y + 8);
    await page.mouse.down();
    await page.mouse.move(c.x + c.width - 8, c.y + c.height - 8, { steps: 8 });
    if (cancel) {
      await expect(page.getByTestId('marquee-label')).toContainText('2');
      await page.keyboard.press('Escape');
    }
    await page.mouse.up();
  };
  // A plain click on empty canvas clears, and a quick selection drag right
  // after it is not mistaken for a zooming double click.
  const zoomBefore = await zoom(page);
  await page.mouse.click(c.x + 8, c.y + c.height - 40);
  expect(await selection(page)).toEqual([]);
  await pickAll(true);
  expect(await selection(page)).toEqual([]);
  await pickAll();
  expect((await selection(page)).sort()).toEqual([rect.id, star.id].sort());
  expect(await zoom(page)).toBe(zoomBefore);
});
