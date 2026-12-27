import { expect, test } from '@playwright/test';

test('shape a curve and a spring, undo and reopen', async ({ page }) => {
  await page.goto('/');
  await page
    .getByRole('button', { name: /Instagram square/i })
    .first()
    .click();
  const canvas = page.locator('.konvajs-content canvas').first();
  await expect(canvas).toBeVisible();
  await page.keyboard.press('r');
  await canvas.dragTo(canvas, {
    sourcePosition: { x: 300, y: 240 },
    targetPosition: { x: 380, y: 300 },
    force: true,
  });
  await page.getByRole('radio', { name: 'Animate' }).click();
  await page
    .getByRole('radiogroup', { name: 'Enter' })
    .getByRole('radio', { name: 'Fade' })
    .click();

  const easing = () =>
    page.evaluate(async () => {
      const load = (path: string) => import(/* @vite-ignore */ path);
      const { useProjectStore } = await load('/src/lib/state/projectStore.ts');
      const [project] = Object.values(useProjectStore.getState().projects) as {
        artboards: {
          layers: { animation: { enter: { easing?: unknown } } }[];
        }[];
      }[];
      return project.artboards[0].layers[0].animation.enter.easing;
    });

  await page.getByRole('button', { name: /^Easing:/ }).click();
  await page.getByRole('option', { name: 'Custom' }).click();
  const start = page.getByRole('slider', { name: 'Start handle' });
  await expect(start).toBeVisible();
  const before = await easing();
  const box = (await start.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, box.y + 20, { steps: 5 });
  // Nothing is saved until the handle is released.
  expect(await easing()).toEqual(before);
  await page.mouse.up();
  await expect.poll(easing).not.toEqual(before);
  await start.focus();
  const dragged = (await easing()) as { x1: number; y1: number };
  await page.keyboard.press('ArrowUp');
  await expect
    .poll(async () => ((await easing()) as { y1: number }).y1)
    .toBeCloseTo(dragged.y1 + 0.05, 5);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(easing).toEqual(dragged);

  await page.getByRole('option', { name: 'Spring' }).click();
  await page.getByRole('slider', { name: 'Bounce' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect
    .poll(easing)
    .toEqual({ type: 'spring', bounce: 0.35 });

  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await page.keyboard.press('ControlOrMeta+s');
  await page.waitForTimeout(800);
  await page.reload();
  await expect(canvas).toBeVisible();
  await expect.poll(easing).toEqual({ type: 'spring', bounce: 0.35 });
});
