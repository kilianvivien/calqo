import { expect, test, type Page } from '@playwright/test';

/**
 * Roadmap 1.4, slice 3: animate a color and morph a shape from the inspector,
 * see both on the canvas at the playhead, then find, zoom and delete their
 * keyframes in the timeline.
 */

/** The picture at a point of the stage, all canvases together. */
async function pixel(page: Page, x: number, y: number): Promise<number[]> {
  return page.evaluate(
    ([px, py]) => {
      const out = [0, 0, 0];
      for (const canvas of document.querySelectorAll<HTMLCanvasElement>(
        '.konvajs-content canvas',
      )) {
        const ratio = canvas.width / canvas.clientWidth;
        const [r, g, b, a] = canvas
          .getContext('2d')!
          .getImageData(px * ratio, py * ratio, 1, 1).data;
        [r, g, b].forEach((value, i) => {
          out[i] = Math.round(out[i] * (1 - a / 255) + value * (a / 255));
        });
      }
      return out;
    },
    [x, y] as const,
  );
}

test('animates a color and a shape on tracks of their own', async ({
  page,
}) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.setItem('calqo-welcome-seen', '1'));
  await page.reload();
  await page.getByRole('button', { name: /Instagram square/i }).click();
  const canvas = page.locator('.konvajs-content canvas').first();
  await expect(canvas).toBeVisible();
  await page.keyboard.press('r');
  await canvas.dragTo(canvas, {
    sourcePosition: { x: 300, y: 200 },
    targetPosition: { x: 420, y: 320 },
    force: true,
  });

  await page.getByRole('radio', { name: 'Animate' }).click();
  const add = page.getByRole('combobox', { name: 'Add', exact: true });
  await expect(add).toBeVisible();
  const slider = page.getByRole('slider', { name: 'Playhead' });
  // The first track unlocks the playhead.
  await add.selectOption('path');
  await slider.focus();
  await page.keyboard.press('End');
  await page
    .getByRole('combobox', { name: 'Morph into…' })
    .selectOption('basic|star');
  // Inside the rectangle's corner, outside the star.
  const corner = () => pixel(page, 308, 312);
  const center = () => pixel(page, 360, 262);
  await expect.poll(corner).toEqual(await pixel(page, 250, 250));
  const fill = await center();

  await add.selectOption('color');
  const color = page.getByRole('group', { name: 'Color', exact: true });
  await color.getByRole('button', { name: 'Color', exact: true }).click();
  const hex = page.getByRole('dialog').getByRole('textbox').first();
  await hex.fill('#00ff00');
  await hex.press('Enter');
  await page.keyboard.press('Escape');
  await expect.poll(center).toEqual([0, 255, 0]);

  // At the start the layer is as designed.
  await slider.focus();
  await page.keyboard.press('Home');
  await expect.poll(center).toEqual(fill);
  await expect.poll(corner).toEqual(fill);

  // One more keyframe, half-way.
  await slider.fill('1500');
  await page
    .getByRole('button', { name: 'Keyframe for Color at the playhead' })
    .click();

  await page.getByRole('button', { name: 'Expand timeline' }).click();
  await page.getByRole('button', { name: /^Properties of/ }).click();
  const keys = page.getByRole('gridcell', { name: /: (Color|Shape) at/ });
  await expect(keys).toHaveCount(5);

  // A pinch zooms around the pointer: the keyframe under it stays there.
  const first = page.getByRole('gridcell', { name: /: Color at 0\.00/ });
  const middle = page.getByRole('gridcell', { name: /: Color at 1\.50/ });
  const before = (await middle.boundingBox())!;
  const wide = before.x - (await first.boundingBox())!.x;
  await page.mouse.move(
    before.x + before.width / 2,
    before.y + before.height / 2,
  );
  await page.keyboard.down('Control');
  for (let i = 0; i < 5; i++) await page.mouse.wheel(0, -12);
  await page.keyboard.up('Control');
  const spread = async () =>
    (await middle.boundingBox())!.x - (await first.boundingBox())!.x;
  await expect.poll(spread).toBeGreaterThan(wide * 1.3);
  expect(Math.abs((await middle.boundingBox())!.x - before.x)).toBeLessThan(3);

  // Delete is about the selected keyframe, not the layer.
  await middle.click();
  await page.getByRole('group', { name: 'Timeline' }).focus();
  await page.keyboard.press('Delete');
  await expect(keys).toHaveCount(4);
  await expect(page.locator('[data-timeline-name]')).toHaveCount(3);
});
