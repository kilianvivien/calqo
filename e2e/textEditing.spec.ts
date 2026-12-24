import { expect, test, type Page } from '@playwright/test';

/** Open the text layer of a template in the editor on the canvas. */
async function edit(page: Page, words: string) {
  const id = await page.evaluate(async (text) => {
    const load = (path: string) => import(/* @vite-ignore */ path);
    const { importProjectText } = await load('/src/editor/export/calqoFile.ts');
    const { projectStore } = await load('/src/lib/state/projectStore.ts');
    if (!Object.keys(projectStore.getState().projects).length) {
      const file = await fetch('/starters/feature-update.calqo');
      await importProjectText(await file.text());
    }
    type Layer = {
      id: string;
      text?: Record<string, string>;
      children?: Layer[];
    };
    const find = (layers: Layer[]): Layer | undefined =>
      layers
        .flatMap((layer) => [layer, ...(layer.children ?? [])])
        .find((layer) => layer.text?.en === text);
    const [project] = Object.values(projectStore.getState().projects) as {
      artboards: { layers: Layer[] }[];
    }[];
    return find(project.artboards[0].layers)!.id;
  }, words);
  await expect(page.locator('.konvajs-content').first()).toBeVisible();
  const field = page.getByRole('textbox', { name: 'Edit text' });
  await expect(async () => {
    if (!(await field.count())) {
      // Opening a project resets the selection a moment later, so select again.
      await page.evaluate(async (layerId) => {
        const path = '/src/lib/state/selectionStore.ts';
        const { selectionStore } = await import(/* @vite-ignore */ path);
        selectionStore.getState().selectOne(layerId);
      }, id);
      await page.keyboard.press('Enter');
    }
    await expect(field).toBeFocused({ timeout: 1000 });
  }).toPass();
  return { id, field };
}

const runs = (page: Page, id: string) =>
  page.evaluate(async (layerId) => {
    const path = '/src/lib/state/projectStore.ts';
    const { projectStore } = await import(/* @vite-ignore */ path);
    const text = JSON.stringify(projectStore.getState().projects);
    const layers: { id?: string; text?: unknown; runs?: unknown }[] = [];
    JSON.parse(text, (_key, value) => {
      if (value?.id === layerId) layers.push(value);
      return value;
    });
    return { text: layers[0].text, runs: layers[0].runs };
  }, id);

const toolbar = (page: Page) =>
  // The inspector has one of its own.
  page.locator('[role="toolbar"][style*="fixed"]');

test('shows styles in the text while it is edited, and keeps them', async ({
  page,
}) => {
  await page.goto('/');
  const { id, field } = await edit(page, 'Version 2.0');
  // Everything is selected, so the toolbar is ready.
  const bold = toolbar(page).getByRole('button', { name: 'Bold' });
  await bold.click();
  await toolbar(page).getByRole('button', { name: 'Underline' }).click();
  await expect(bold).toHaveAttribute('aria-pressed', 'true');
  const span = field.locator('span').first();
  await expect(span).toHaveCSS('font-weight', '700');
  await expect(span).toHaveCSS('text-decoration-line', 'underline');

  await page.keyboard.press('End');
  await page.keyboard.type(' beta');
  await page.keyboard.press('Control+z');
  await expect(field).toHaveText('Version 2.0');
  await page.keyboard.press('Control+z');
  await expect(span).toHaveCSS('text-decoration-line', 'none');
  await page.keyboard.press('Control+Shift+z');
  await page.keyboard.press('Control+Enter');
  await expect(field).toHaveCount(0);
  expect(await runs(page, id)).toEqual({
    text: { en: 'Version 2.0', fr: 'Version 2.0' },
    runs: {
      en: [{ start: 0, end: 11, fontWeight: 700, textDecoration: 'underline' }],
    },
  });
});

test('styles one word, breaks lines and gives up on Escape', async ({
  page,
}) => {
  await page.goto('/');
  const { id, field } = await edit(page, 'Dark mode is live');
  await page.keyboard.press('ArrowRight');
  for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('ControlOrMeta+i');
  await expect(field.locator('span').last()).toHaveText('live');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await page.keyboard.type('now');
  expect(await field.evaluate((node) => node.textContent)).toBe(
    'Dark mode is live\nnow',
  );
  await page.keyboard.press('Escape');
  await expect(field).toHaveCount(0);
  expect((await runs(page, id)).runs).toBeUndefined();
});

test('the editor lies exactly over turned text', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Instagram square/i }).click();
  await page.locator('[data-tool=text]').click();
  await page
    .locator('.konvajs-content canvas')
    .first()
    .click({ position: { x: 400, y: 250 }, force: true });
  await page.keyboard.press('Escape');
  const box = await page.evaluate(async () => {
    const load = (p: string) => import(/* @vite-ignore */ '/src/' + p + '.ts');
    const { projectStore } = await load('lib/state/projectStore');
    const { selectionStore } = await load('lib/state/selectionStore');
    const commands = await load('editor/commands/projectCommands');
    const [project] = Object.values(projectStore.getState().projects) as Record<
      string,
      never
    >[];
    const layer = (project.artboards as never[])[0]['layers'][0] as {
      id: string;
    };
    commands.updateLayerInActiveArtboard(project.id, layer.id, {
      x: 350,
      y: 250,
      w: 500,
      h: 300,
      rotation: 30,
    });
    selectionStore.getState().setSelection([layer.id]);
    return { w: 500, h: 300 };
  });
  await page.keyboard.press('Enter');
  const field = page.locator('.calqo-styled-text');
  await expect(field).toBeVisible();
  const drawn = await field.evaluate((element) => {
    const frame = element.parentElement as HTMLElement;
    return {
      turn: frame.style.transform,
      ratio: frame.offsetWidth / frame.offsetHeight,
    };
  });
  expect(drawn.turn).toMatch(/^rotate\((30|29\.9+|30\.0+)\d*deg\)$/);
  expect(drawn.ratio).toBeCloseTo(box.w / box.h, 1);
});
