import { expect, test, type Page } from '@playwright/test';

async function openApp(page: Page, language = 'en') {
  await page.addInitScript((lang) => {
    localStorage.setItem('calqo-welcome-seen', '1');
    localStorage.setItem('calqo-language', lang);
  }, language);
  await page.goto('/');
  await page
    .getByRole('button', { name: /1080 x 1080/ })
    .first()
    .click();
  await expect(page.locator('canvas').first()).toBeVisible();
}

async function command(page: Page, query: string) {
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByRole('combobox', { name: 'Find anything' }).fill(query);
  await page.keyboard.press('Enter');
}

/** Paint the first artboard, and read what it is now. */
const paint = (page: Page, color: string) =>
  page.evaluate(async (fill) => {
    const load = (path: string) => import(/* @vite-ignore */ path);
    const { workspaceStore } = await load('/src/lib/state/workspaceStore.ts');
    const { editProject } = await load(
      '/src/editor/commands/projectCommands.ts',
    );
    editProject(
      workspaceStore.getState().activeProjectId,
      (draft: { artboards: { background: unknown }[] }) => {
        draft.artboards[0].background = { type: 'solid', color: fill };
      },
      { undoable: true },
    );
  }, color);
const color = (page: Page) =>
  page.evaluate(async () => {
    const load = (path: string) => import(/* @vite-ignore */ path);
    const { workspaceStore } = await load('/src/lib/state/workspaceStore.ts');
    const { projectStore } = await load('/src/lib/state/projectStore.ts');
    const id = workspaceStore.getState().activeProjectId;
    return projectStore.getState().projects[id].artboards[0].background.color;
  });

test('a version is compared, restored without losing the present, and undone', async ({
  page,
}) => {
  await openApp(page);
  await paint(page, '#ff0000');
  await command(page, 'Versions');
  const dialog = page.getByRole('dialog', { name: 'Versions' });
  await expect(dialog.getByText('No version yet.')).toBeVisible();
  await dialog.getByRole('textbox', { name: 'Name of the version' }).fill('Red');
  await dialog.getByRole('button', { name: 'Save version' }).click();
  await expect(dialog.getByRole('status')).toHaveText('“Red” is saved.');
  await expect(
    dialog.getByText('Every artboard is the same as now.'),
  ).toBeVisible();
  await page.keyboard.press('Escape');

  await paint(page, '#0000ff');
  await command(page, 'Versions');
  await expect(dialog.getByText('1 artboard is different.')).toBeVisible();
  // Both sides are drawn: the version in red, and today in blue.
  const middles = () =>
    dialog.locator('canvas').evaluateAll((all) =>
      (all as HTMLCanvasElement[]).map((canvas) => [
        ...canvas
          .getContext('2d')!
          .getImageData(canvas.width / 2, canvas.height / 2, 1, 1)
          .data.slice(0, 3),
      ]),
    );
  await expect.poll(middles).toEqual([
    [255, 0, 0],
    [0, 0, 255],
  ]);

  await dialog.getByRole('button', { name: 'Restore' }).click();
  await expect(dialog.getByRole('status')).toHaveText('“Red” is back.');
  expect(await color(page)).toBe('#ff0000');
  const kept = dialog.getByRole('list').getByRole('listitem');
  await expect(kept).toHaveCount(2);
  await expect(kept.first()).toContainText('Before “Red”');

  // The present of before is a version too.
  await kept.first().getByRole('button').first().click();
  await expect.poll(middles).toEqual([
    [0, 0, 255],
    [255, 0, 0],
  ]);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => color(page)).toBe('#0000ff');

  // Versions stay after a reload.
  await page.waitForTimeout(1200);
  await page.reload();
  await expect(page.locator('canvas').first()).toBeVisible();
  await command(page, 'Versions');
  await expect(kept).toHaveCount(2);
});
