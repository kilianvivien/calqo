import { expect, test } from '@playwright/test';

// Every other spec runs as a returning user (see playwright.config.ts).
test.use({ storageState: { cookies: [], origins: [] }, locale: 'en-US' });

// Set CALQO_TOUR_SHOTS to a folder to review each step as an image.
const shots = process.env.CALQO_TOUR_SHOTS;

test('a new user builds the poster and opens the template gallery', async ({
  page,
}) => {
  test.setTimeout(60_000);
  const shot = async (name: string) => {
    if (shots) await page.screenshot({ path: `${shots}/${name}.png` });
  };
  const errors: string[] = [];
  page.on('console', (message) => {
    if (/missing key|unique "key"|Invalid/.test(message.text()))
      errors.push(message.text());
  });
  await page.goto('/');
  await expect(
    page.getByRole('dialog', { name: /Make one post/ }),
  ).toBeVisible();
  const dialog = page.getByRole('dialog');
  const begin = page.getByRole('button', { name: 'Build the poster' });
  await expect(begin).toBeFocused();
  if (shots) {
    await page.waitForTimeout(700);
    await shot('0-layers');
    await page.waitForTimeout(1900);
    await page.mouse.move(150, 120);
    await page.waitForTimeout(400);
    await shot('0-intro');
  }
  await page.keyboard.press('Enter');

  const next = page.getByRole('button', { name: 'Next', exact: true });
  await shot('1-before');
  await page.getByRole('button', { name: 'Remove background' }).click();
  if (shots) {
    await page.waitForTimeout(480);
    await shot('1-scan');
  }
  await expect(dialog.getByText('Done')).toBeVisible();
  const wipe = page.getByRole('slider', { name: /Compare the original/ });
  await shot('1-after');
  await wipe.press('End');
  await expect(wipe).toHaveValue('100');
  // Arrow keys move the slider here, not the tour.
  await expect(dialog).toContainText('Cut out the photo');
  await next.click();

  await shot('2-bare');
  const looks = dialog.getByRole('switch');
  await expect(looks).toHaveCount(4);
  for (let i = 0; i < 4; i++) {
    await looks.nth(i).click();
    if (shots) await page.waitForTimeout(1300);
    await shot(`2-look-${i}`);
  }
  await expect(page.locator('.tour-seal textPath')).toHaveCount(1);
  await expect(dialog.getByText('Done')).toBeVisible();
  await next.click();

  // No language or format may push the headline out of the poster.
  const fits = async () => {
    await page.waitForTimeout(800);
    for (const frame of await page.locator('.tour-frame').all()) {
      const art = (await frame.boundingBox())!;
      const text = (await frame.locator('.tour-headline').boundingBox())!;
      expect(text.x + text.width).toBeLessThan(art.x + art.width);
    }
  };
  for (const name of ['English', 'Français', 'Español', 'Deutsch']) {
    await dialog.getByText(name, { exact: true }).click();
    await fits();
    await shot(`3-${name}`);
    await page.getByRole('button', { name: 'Sizes' }).click();
    for (const size of ['Story', 'Landscape']) {
      const box = dialog.getByRole('checkbox', { name: size });
      if (!(await box.isChecked()))
        await dialog.getByText(size, { exact: true }).click();
      await fits();
    }
    await shot(`4-${name}`);
    await expect(page.locator('.tour-frame')).toHaveCount(3);
    const stage = (await page.locator('.tour-canvas').boundingBox())!;
    for (const frame of await page.locator('.tour-frame').all()) {
      const box = (await frame.boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(stage.y);
      expect(box.y + box.height).toBeLessThanOrEqual(stage.y + stage.height);
    }
    await page.getByRole('button', { name: 'Languages' }).click();
  }
  await page.getByRole('button', { name: 'Sizes' }).click();

  await next.focus();
  await page.keyboard.press('Enter');
  const browse = dialog.getByRole('button', { name: 'Browse templates' });
  await expect(dialog).toContainText('MP4');
  await expect(browse).toBeFocused();
  await page.getByRole('button', { name: 'Play the poster again' }).click();
  if (shots) {
    await page.waitForTimeout(600);
    await shot('5-playing');
    await page.waitForTimeout(1500);
    await shot('5-share');
  }
  await browse.click();
  await expect(
    page.getByRole('dialog', { name: 'Choose a template' }),
  ).toBeVisible();
  expect(errors).toEqual([]);

  await page.reload();
  await expect(
    page.getByRole('button', { name: /Instagram square/i }),
  ).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('phone tour skips desktop-only tools, can be skipped and reopened', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 700 });
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' });
  await page.goto('/');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Make one post');
  await page.evaluate(
    () => (document.documentElement.dataset.transparency = 'solid'),
  );
  await expect(
    page.getByRole('button', { name: 'Type and shapes' }),
  ).toHaveCount(0);
  if (shots) await page.screenshot({ path: shots + '/p0.png' });
  for (const [i, name] of ['Photo', 'Languages', 'Sizes'].entries()) {
    await page.getByRole('button', { name, exact: true }).click();
    if (shots) await page.screenshot({ path: `${shots}/p${i + 1}.png` });
  }
  await page.setViewportSize({ width: 740, height: 360 });
  if (shots) await page.screenshot({ path: shots + '/p-landscape.png' });
  await page.setViewportSize({ width: 375, height: 700 });
  await page.getByRole('button', { name: 'Skip tour' }).click();
  await expect(dialog).toHaveCount(0);

  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Take the tour' }).click();
  await expect(
    page.getByRole('dialog', { name: /Make one post/ }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.getByText('MP4')).toHaveCount(0);
  if (shots) await page.screenshot({ path: shots + '/p4.png' });
  await page.getByRole('button', { name: 'Start blank' }).click();
  await expect(
    page.getByRole('button', { name: /Instagram square/i }),
  ).toBeVisible();
});

test('someone with saved work is not interrupted', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Skip tour' }).click();
  await page.getByRole('button', { name: /Instagram square/i }).click();
  await expect(page.locator('.konvajs-content canvas').first()).toBeVisible();
  await page.waitForTimeout(1500);
  await page.evaluate(() => localStorage.removeItem('calqo-welcome-seen'));
  await page.reload();
  // The app marks the tour as seen once it has found the saved work.
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('calqo-welcome-seen')))
    .toBe('1');
  await page.waitForTimeout(500);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
