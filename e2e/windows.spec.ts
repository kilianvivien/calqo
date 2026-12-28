import { expect, test, type Page } from '@playwright/test';

const load = 'const load = (path) => import(/* @vite-ignore */ path);';

async function openApp(page: Page) {
  await page.addInitScript(() =>
    localStorage.setItem('calqo-welcome-seen', '1'),
  );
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

const state = (page: Page) =>
  page.evaluate(
    `(async () => { ${load}
      const { projectStore } = await load('/src/lib/state/projectStore.ts');
      const { workspaceStore } = await load('/src/lib/state/workspaceStore.ts');
      const { historyStore } = await load('/src/lib/state/historyStore.ts');
      const { openTabIds, activeProjectId } = workspaceStore.getState();
      return {
        tabs: openTabIds,
        active: activeProjectId,
        name: projectStore.getState().projects[activeProjectId]?.name,
        layers: projectStore.getState().projects[activeProjectId]?.artboards[0].layers.length,
        undo: historyStore.getState().histories[activeProjectId]?.past.length ?? 0,
      };
    })()`,
  ) as Promise<{
    tabs: string[];
    active: string;
    name: string;
    layers: number;
    undo: number;
  }>;

const addText = (page: Page, text: string) =>
  page.evaluate(
    `(async () => { ${load}
      const { projectStore } = await load('/src/lib/state/projectStore.ts');
      const { workspaceStore } = await load('/src/lib/state/workspaceStore.ts');
      const { createTextLayer, editProject } = await load('/src/editor/commands/projectCommands.ts');
      const id = workspaceStore.getState().activeProjectId;
      const project = projectStore.getState().projects[id];
      editProject(id, (draft) => {
        draft.artboards[0].layers.push({
          ...createTextLayer(project, 100, 200 * (draft.artboards[0].layers.length + 1)),
          text: { en: ${JSON.stringify(text)} },
        });
      }, { undoable: true });
    })()`,
  );

const newProject = (page: Page) =>
  page.evaluate(
    `(async () => { ${load}
      const { createProject } = await load('/src/editor/commands/projectCommands.ts');
      await createProject({ preset: 'ig-square' });
    })()`,
  );

const tabs = (page: Page) =>
  page.getByRole('tablist', { name: 'Open projects' }).getByRole('tab');

test('a tab moves to a new window with its undo history, and has one owner', async ({
  page,
  context,
}) => {
  await openApp(page);
  await addText(page, 'Stays');
  const first = (await state(page)).active;
  await newProject(page);
  await expect(tabs(page)).toHaveCount(2);
  await addText(page, 'Moves');
  await addText(page, 'Moves too');
  const moved = (await state(page)).active;

  const opened = context.waitForEvent('page');
  await command(page, 'Move Tab to New Window');
  const other = await opened;
  await expect(other.locator('canvas').first()).toBeVisible();
  await expect
    .poll(() => state(other))
    .toMatchObject({ tabs: [moved], active: moved, layers: 2, undo: 2 });
  expect(new URL(other.url()).searchParams.get('open')).toBeNull();
  // One tab needs no tab bar.
  await expect(tabs(page)).toHaveCount(0);
  expect((await state(page)).tabs).toEqual([first]);

  // The other window cannot take it: it is told where the project is.
  await page.evaluate(
    `(async () => { ${load}
      const { openProject } = await load('/src/editor/commands/projectCommands.ts');
      await openProject(${JSON.stringify(moved)});
    })()`,
  );
  await expect(
    page.getByText('This project is open in another Calqo window.'),
  ).toBeVisible();
  expect((await state(page)).tabs).toEqual([first]);

  // Each window keeps its own tabs over a reload.
  await other.reload();
  await expect.poll(async () => (await state(other)).name).toBeTruthy();
  expect((await state(other)).tabs).toEqual([moved]);
  await page.reload();
  await expect.poll(async () => (await state(page)).name).toBeTruthy();
  expect((await state(page)).tabs).toEqual([first]);

  // Closing the window frees the project.
  await other.close();
  await page.evaluate(
    `(async () => { ${load}
      const { openProject } = await load('/src/editor/commands/projectCommands.ts');
      await openProject(${JSON.stringify(moved)});
    })()`,
  );
  await expect(tabs(page)).toHaveCount(2);
  expect((await state(page)).layers).toBe(2);
});

test('the appearance and the language follow in every window', async ({
  page,
  context,
}) => {
  await openApp(page);
  const opened = context.waitForEvent('page');
  await command(page, 'New Window');
  const other = await opened;
  await expect(
    other.getByRole('button', { name: /1080 x 1080/ }).first(),
  ).toBeVisible();
  const theme = () =>
    other.evaluate(() => document.documentElement.dataset.theme);
  const before = await theme();
  await page.evaluate(
    `(async () => { ${load}
      const { useUiStore } = await load('/src/lib/state/uiStore.ts');
      useUiStore.getState().toggleTheme();
      const i18n = (await load('/src/lib/i18n/index.ts')).default;
      await i18n.changeLanguage('fr');
    })()`,
  );
  await expect.poll(theme).not.toBe(before);
  await expect(other.locator('html')).toHaveAttribute('lang', 'fr');
});

test('the playback window follows the design, its clip and the playhead', async ({
  page,
}) => {
  await openApp(page);
  await page.evaluate(
    `(async () => { ${load}
      const { projectStore } = await load('/src/lib/state/projectStore.ts');
      const { workspaceStore } = await load('/src/lib/state/workspaceStore.ts');
      const { createShapeLayer, editProject } = await load('/src/editor/commands/projectCommands.ts');
      const id = workspaceStore.getState().activeProjectId;
      const project = projectStore.getState().projects[id];
      editProject(id, (draft) => {
        draft.artboards[0].background = { type: 'solid', color: '#0000ff' };
        draft.artboards[0].layers = [];
      });
    })()`,
  );
  const opened = page.waitForEvent('popup');
  await command(page, 'Playback Window');
  const playback = await opened;
  const middle = () =>
    playback.evaluate(() => {
      const canvas = document.querySelector('canvas');
      const { data } = canvas!
        .getContext('2d')!
        .getImageData(canvas!.width / 2, canvas!.height / 2, 1, 1);
      return [...data.slice(0, 3)];
    });
  await expect(playback.locator('canvas').first()).toBeVisible();
  await expect.poll(middle).toEqual([0, 0, 255]);
  await expect(playback).toHaveTitle(/· Playback$/);
  const box = await playback.locator('canvas').first().boundingBox();
  const view = playback.viewportSize()!;
  expect(Math.round(box!.height)).toBe(Math.min(view.width, view.height));

  // Every edit shows, and so does another project tab.
  await page.evaluate(
    `(async () => { ${load}
      const { workspaceStore } = await load('/src/lib/state/workspaceStore.ts');
      const { editProject } = await load('/src/editor/commands/projectCommands.ts');
      editProject(workspaceStore.getState().activeProjectId, (draft) => {
        draft.artboards[0].background = { type: 'solid', color: '#ff0000' };
      });
    })()`,
  );
  await expect.poll(middle).toEqual([255, 0, 0]);
  await newProject(page);
  await expect.poll(middle).toEqual([255, 255, 255]);
});
