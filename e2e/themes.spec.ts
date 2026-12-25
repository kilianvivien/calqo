import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

/** Roadmap 1.3, phase 6: roles, design themes, animation themes, templates. */
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

test.beforeEach(({ page }) =>
  page.addInitScript(() => localStorage.setItem('calqo-welcome-seen', '1')),
);

const openStarter = async (page: Page, id: string) => {
  await page.goto('/');
  const envelope = JSON.parse(
    readFileSync(`public/starters/${id}.calqo`, 'utf8'),
  ) as unknown;
  await page.evaluate(async (file) => {
    const load = (path: string): Promise<Any> =>
      import(/* @vite-ignore */ path);
    const { createProjectFromStarter } = await load(
      '/src/editor/starters/starterService.ts',
    );
    await createProjectFromStarter(file);
  }, envelope);
  await expect(page.locator('.konvajs-content').first()).toBeVisible();
};

const run = (page: Page, name: string) =>
  page.evaluate(async (command) => {
    const load = (path: string): Promise<Any> =>
      import(/* @vite-ignore */ path);
    const { invokeAppCommand } = await load('/src/app/commands/appCommands.ts');
    await invokeAppCommand(command);
  }, name);

const state = (page: Page) =>
  page.evaluate(async () => {
    const load = (path: string): Promise<Any> =>
      import(/* @vite-ignore */ path);
    const { projectStore } = await load('/src/lib/state/projectStore.ts');
    const { workspaceStore } = await load('/src/lib/state/workspaceStore.ts');
    const { historyStore } = await load('/src/lib/state/historyStore.ts');
    const { runPreflight } = await load('/src/editor/preflight/preflight.ts');
    const id = workspaceStore.getState().activeProjectId;
    const project = projectStore.getState().projects[id] as Any;
    return {
      project,
      undo: (historyStore.getState().histories[id]?.past.length ?? 0) as number,
      issues: (runPreflight(project) as Any[])
        .filter((i) => /contrast|textOverflow|readingTime/i.test(i.kind))
        .map((i) => `${i.kind}:${i.layerId}:${i.locale ?? ''}`) as string[],
    };
  });

const dialog = (page: Page) => page.getByRole('dialog');

async function apply(page: Page, kind: 'design' | 'motion', name: string) {
  await run(page, `object.${kind}Theme`);
  await dialog(page)
    .getByRole('radio', { name: new RegExp(`^(Aa ?)?${name}`) })
    .click();
  await dialog(page).getByRole('button', { name: 'Apply' }).click();
  await expect(dialog(page)).toBeHidden();
}

test('Editorial, a shuffle and Calm, then both undone', async ({ page }) => {
  await openStarter(page, 'campaign-kit');
  const before = (await state(page)).project;

  await run(page, 'object.designTheme');
  await dialog(page).getByRole('radio', { name: 'Editorial' }).click();
  await dialog(page).getByRole('button', { name: 'Shuffle colors' }).click();
  // Looking changes nothing.
  expect((await state(page)).project).toEqual(before);
  await dialog(page).getByRole('button', { name: 'Cancel' }).click();
  expect((await state(page)).undo).toBe(0);

  await run(page, 'object.designTheme');
  await dialog(page).getByRole('radio', { name: 'Editorial' }).click();
  await dialog(page).getByRole('button', { name: 'Shuffle colors' }).click();
  await dialog(page).getByRole('button', { name: 'Apply' }).click();
  await expect(dialog(page)).toBeHidden();
  expect(JSON.stringify((await state(page)).project)).toContain(
    'theme-editorial-light-1',
  );
  await apply(page, 'motion', 'Calm');
  const after = await state(page);
  expect(after.undo).toBe(2);
  expect(
    after.project.artboards.every((b: Any) =>
      b.layers.some((l: Any) => l.animation),
    ),
  ).toBe(true);

  await run(page, 'edit.undo');
  await run(page, 'edit.undo');
  expect((await state(page)).project.artboards).toEqual(before.artboards);
});

test('restyles a three-board campaign in four looks and four motions', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await openStarter(page, 'campaign-kit');
  const before = await state(page);
  for (const [look, motion] of [
    ['Bold', 'Snap'],
    ['Luxe', 'Calm'],
    ['Handmade', 'Bounce'],
    ['Editorial', 'Editorial'],
  ]) {
    await apply(page, 'design', look);
    const styled = await state(page);
    expect(styled.undo).toBe(1);
    expect(
      styled.issues.filter((i) => !before.issues.includes(i)),
      look,
    ).toEqual([]);
    await apply(page, 'motion', motion);
    const moving = await state(page);
    expect(moving.undo).toBe(2);
    expect(
      moving.issues.filter((i) => !before.issues.includes(i)),
      motion,
    ).toEqual([]);
    if (look !== 'Editorial') {
      await run(page, 'edit.undo');
      await run(page, 'edit.undo');
      expect((await state(page)).project.artboards).toEqual(
        before.project.artboards,
      );
    }
  }

  // Save, reopen, and export what was reopened.
  const saved = (await state(page)).project;
  await page.evaluate(async () => {
    const load = (path: string): Promise<Any> =>
      import(/* @vite-ignore */ path);
    const { workspaceStore } = await load('/src/lib/state/workspaceStore.ts');
    const { projectStore } = await load('/src/lib/state/projectStore.ts');
    const { storage } = await load('/src/lib/adapters/index.ts');
    const id = workspaceStore.getState().activeProjectId;
    await storage.saveProject(projectStore.getState().projects[id]);
  });
  await page.reload();
  await expect(page.locator('.konvajs-content').first()).toBeVisible();
  const reopened = (await state(page)).project;
  expect(reopened.artboards).toEqual(saved.artboards);
  expect(reopened.variables).toEqual(saved.variables);
  const png = await page.evaluate(async () => {
    const load = (path: string): Promise<Any> =>
      import(/* @vite-ignore */ path);
    const { workspaceStore } = await load('/src/lib/state/workspaceStore.ts');
    const { projectStore } = await load('/src/lib/state/projectStore.ts');
    const { exportArtboardRaster } = await load(
      '/src/editor/export/rasterExport.ts',
    );
    const project =
      projectStore.getState().projects[
        workspaceStore.getState().activeProjectId
      ];
    const sizes = [];
    for (const artboard of project.artboards)
      for (const locale of project.contentLocales) {
        const blob = await exportArtboardRaster({
          artboard,
          locale,
          format: 'png',
          pixelRatio: 1,
          transparent: false,
        });
        const bitmap = await createImageBitmap(blob);
        sizes.push([bitmap.width, bitmap.height]);
      }
    return sizes;
  });
  expect(png).toEqual(
    saved.artboards.flatMap((b: Any) =>
      saved.contentLocales.map(() => [b.width, b.height]),
    ),
  );
  const video = await page.evaluate(async () => {
    const load = (path: string): Promise<Any> =>
      import(/* @vite-ignore */ path);
    const { workspaceStore } = await load('/src/lib/state/workspaceStore.ts');
    const { projectStore } = await load('/src/lib/state/projectStore.ts');
    const { exportAnimatedVideo } = await load(
      '/src/editor/export/animatedFrameExport.ts',
    );
    const project =
      projectStore.getState().projects[
        workspaceStore.getState().activeProjectId
      ];
    const result = await exportAnimatedVideo({
      project,
      artboard: project.artboards[0],
      locale: project.contentLocales[0],
      codec: 'h264',
    });
    const head = new Uint8Array(await result.blob.arrayBuffer()).slice(4, 8);
    return {
      type: String.fromCharCode(...head),
      frames: result.frameCount,
      fps: result.fps,
    };
  });
  expect(video.type).toBe('ftyp');
  expect(video.frames).toBe(
    Math.round((saved.artboards[0].timing.duration / 1000) * video.fps),
  );
});

test('saves a theme of your own, and uses it from the library', async ({
  page,
}) => {
  await openStarter(page, 'quote-serif');
  await run(page, 'object.designTheme');
  await dialog(page).getByRole('radio', { name: 'Pastel' }).click();
  await dialog(page).getByRole('button', { name: 'Edit as my theme' }).click();
  await dialog(page).getByLabel('Name').fill('Our autumn');
  await dialog(page).getByRole('button', { name: 'Save to library' }).click();
  await expect(
    dialog(page).getByRole('radio', { name: 'Our autumn' }),
  ).toBeChecked();
  await dialog(page).getByRole('button', { name: 'Cancel' }).click();

  await page.getByRole('tab', { name: 'Library' }).click();
  const download = page.waitForEvent('download');
  await page
    .getByRole('button', { name: 'Share Our autumn as a file' })
    .click();
  expect((await download).suggestedFilename()).toBe('our-autumn.calqotheme');
  await page.getByRole('button', { name: 'Our autumn', exact: true }).click();
  await dialog(page).getByRole('button', { name: 'Apply' }).click();
  await expect(dialog(page)).toBeHidden();
  expect((await state(page)).undo).toBe(1);
});

test('an animation theme can be slowed down, and starts from there again', async ({
  page,
}) => {
  await openStarter(page, 'campaign-kit');
  const entrances = async () =>
    (await state(page)).project.artboards[0].layers
      .map((l: Any) => l.animation?.enter?.duration)
      .filter(Boolean) as number[];
  await apply(page, 'motion', 'Cinematic');
  const usual = await entrances();
  await run(page, 'object.motionTheme');
  const slider = dialog(page).getByRole('slider', { name: /^Duration/ });
  await expect(slider).toHaveValue('100');
  await slider.fill('200');
  await dialog(page)
    .getByRole('radio', { name: /^Cinematic/ })
    .click();
  await dialog(page).getByRole('button', { name: 'Apply' }).click();
  expect(await entrances()).toEqual(usual.map((ms) => ms * 2));
  await run(page, 'object.motionTheme');
  await expect(slider).toHaveValue('200');
  await expect(dialog(page).getByText(/set by hand/)).toHaveCount(0);
});

test('asks before replacing motion set by hand', async ({ page }) => {
  await openStarter(page, 'neon-open-mic');
  const motion = (s: Any) =>
    s.project.artboards[0].layers.map((l: Any) => l.animation);
  const before = motion(await state(page));
  await run(page, 'object.motionTheme');
  const ask = dialog(page).getByRole('checkbox', { name: /set by hand/ });
  await expect(ask).not.toBeChecked();
  await dialog(page).getByRole('radio', { name: /Snap/ }).click();
  await dialog(page).getByRole('button', { name: 'Apply' }).click();
  const kept = motion(await state(page));
  before.forEach((a: Any, i: number) => a && expect(kept[i]).toEqual(a));
  await run(page, 'object.motionTheme');
  await ask.check();
  await dialog(page).getByRole('radio', { name: /Snap/ }).click();
  await dialog(page).getByRole('button', { name: 'Apply' }).click();
  expect(motion(await state(page))).not.toEqual(kept);
});

test('finds a template by search, style and motion, and previews it', async ({
  page,
}) => {
  await page.goto('/');
  await expect(
    page.getByRole('button', { name: /Instagram square/i }).first(),
  ).toBeVisible();
  await page.evaluate(() =>
    window.dispatchEvent(new CustomEvent('calqo:open-starters')),
  );
  const box = dialog(page);
  await box.getByLabel('Search templates').fill('recrutement');
  await expect(box.getByText('No templates match')).toBeVisible();
  await box.getByLabel('Search templates').fill('recruit');
  await expect(box.getByRole('button', { name: /Job opening/ })).toBeVisible();
  await box.getByLabel('Search templates').fill('');
  await box.getByLabel('Filter by style').selectOption('luxe');
  await box.getByLabel('Filter by animation').selectOption('animated');
  const card = box.getByRole('button', { name: /New Year wishes/ });
  await expect(card).toBeVisible();
  await expect(box.getByRole('button', { name: /Save the date/ })).toHaveCount(
    0,
  );
  await expect(box.getByTestId('starter-motion')).toHaveCount(0);
  await card.focus();
  await expect(box.getByTestId('starter-motion')).toHaveCount(1);
});
