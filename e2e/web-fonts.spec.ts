import { expect, test } from '@playwright/test';
import { type Any } from './helpers/identityKit';

/** Roadmap 1.3, phase 11: a slow font server delays the boards, not the app. */
test('starts before the web fonts and draws boards after them', async ({
  page,
}) => {
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route(/fonts\.googleapis\.com/, async (route) => {
    await held;
    await route.fulfill({ contentType: 'text/css', body: '' });
  });
  await page.addInitScript(() =>
    localStorage.setItem('calqo-welcome-seen', '1'),
  );
  await page.goto('/', { waitUntil: 'commit' });
  await expect(page.locator('#root button').first()).toBeVisible();

  const ready = page.evaluate(async () => {
    const load = (path: string): Promise<Any> =>
      import(/* @vite-ignore */ path);
    const { loadCanvasFontFaces } = await load(
      '/src/editor/canvas/canvasFonts.ts',
    );
    const state = window as Any;
    state.fontsReady = false;
    void loadCanvasFontFaces([
      { family: 'Merriweather', weight: 700, style: 'normal' },
    ]).then(() => (state.fontsReady = true));
    await new Promise((resolve) => setTimeout(resolve, 300));
    return state.fontsReady;
  });
  expect(await ready).toBe(false);
  answer();
  await page.waitForFunction(() => (window as Any).fontsReady);
  // Exports still find the stylesheet to embed.
  await expect(
    page.locator('link[rel="stylesheet"][href*="fonts.googleapis.com/css2"]'),
  ).toHaveCount(1);
});
