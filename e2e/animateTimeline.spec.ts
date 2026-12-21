import { expect, test, type Page } from '@playwright/test';

/**
 * Roadmap 1.2, Phase 1 §1 smoke: stagger three layers by 150 ms, shift them
 * together by 500 ms from the keyboard, undo, redo, then save and reopen. Starts are read
 * from the timeline bars' accessible labels.
 */

async function openFreshApp(page: Page) {
  await page.goto('/');
  await page.evaluate(async () => {
    localStorage.clear();
    localStorage.setItem('calqo-welcome-seen', '1');
    const databases = await indexedDB.databases?.();
    await Promise.all(
      (databases ?? [])
        .map((db) => db.name)
        .filter((name): name is string => Boolean(name))
        .map(
          (name) =>
            new Promise<void>((resolve) => {
              const request = indexedDB.deleteDatabase(name);
              request.onsuccess = () => resolve();
              request.onerror = () => resolve();
              request.onblocked = () => resolve();
            }),
        ),
    );
  });
  await page.reload();
}

async function enterStarts(page: Page): Promise<string[]> {
  const bars = page.getByRole('gridcell', { name: /Enter from/ });
  const labels = await bars.evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute('aria-label') ?? ''),
  );
  return labels
    .map((label) => /from (\d+\.\d+)s/.exec(label)?.[1] ?? '?')
    .sort();
}

test('stagger, shift and undo on the expanded timeline', async ({ page }) => {
  await openFreshApp(page);
  await page.getByRole('button', { name: /Instagram square/i }).click();
  const canvas = page.locator('.konvajs-content canvas').first();
  await expect(canvas).toBeVisible();

  for (const [x, y] of [
    [300, 240],
    [420, 300],
    [540, 360],
  ]) {
    await page.locator('[data-tool="rect"]').click();
    await canvas.dragTo(canvas, {
      sourcePosition: { x, y },
      targetPosition: { x: x + 60, y: y + 40 },
      force: true,
    });
  }

  await page.getByRole('radio', { name: 'Animate' }).click();
  await page.keyboard.press('ControlOrMeta+a');

  // Give each selected rectangle a fade entrance through its row.
  await page.getByRole('button', { name: 'Expand timeline' }).click();
  const rows = page.getByRole('rowheader');
  await expect(rows).toHaveCount(3);
  for (let i = 0; i < 3; i++) {
    await rows.nth(i).click();
    await page
      .getByRole('radiogroup', { name: 'Enter' })
      .getByRole('radio', { name: 'Fade' })
      .click();
  }
  await expect.poll(() => enterStarts(page)).toEqual(['0.00', '0.00', '0.00']);

  // Stagger the three layers by 150 ms.
  await rows.nth(0).click();
  for (let i = 1; i < 3; i++) await rows.nth(i).click({ modifiers: ['Shift'] });
  await page.getByRole('button', { name: 'Stagger', exact: true }).click();
  const stagger = page.getByRole('dialog', { name: 'Stagger' });
  await stagger.getByRole('spinbutton').fill('150');
  await stagger.getByRole('button', { name: 'Apply' }).click();
  await expect.poll(() => enterStarts(page)).toEqual(['0.00', '0.15', '0.30']);

  // Select the three bars and shift them together by 500 ms (Shift+→ = 10 frames).
  const bars = page.getByRole('gridcell', { name: /Enter from/ });
  await bars.nth(0).focus();
  await page.keyboard.press('Enter');
  for (let i = 1; i < 3; i++) {
    await bars.nth(i).focus();
    await page.keyboard.press('Shift+Enter');
  }
  const grid = page.getByRole('grid', { name: 'Timeline' });
  await grid.focus();
  // 30 fps: 15 frames = 500 ms.
  await page.keyboard.press('Shift+ArrowRight');
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
  await expect.poll(() => enterStarts(page)).toEqual(['0.50', '0.65', '0.80']);

  // Each nudge is one undo step; undo the six, then redo them.
  for (let i = 0; i < 6; i++) await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => enterStarts(page)).toEqual(['0.00', '0.15', '0.30']);
  for (let i = 0; i < 6; i++)
    await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(() => enterStarts(page)).toEqual(['0.50', '0.65', '0.80']);

  // Save and reopen: timing comes back from the project; zoom and the
  // expanded layout are editor-local and start collapsed again.
  await page.waitForTimeout(1500);
  await page.reload();
  await page.getByRole('radio', { name: 'Animate' }).click();
  await page.getByRole('button', { name: 'Expand timeline' }).click();
  await expect.poll(() => enterStarts(page)).toEqual(['0.50', '0.65', '0.80']);
});
