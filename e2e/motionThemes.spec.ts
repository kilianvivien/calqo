import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

/** Roadmap 1.4, slice 4: tuning, roles, still layers, saved and brand themes,
 * and Reduce Motion followed while a preview plays. */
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

const openThemes = (page: Page) =>
  page.evaluate(async () => {
    const load = (path: string): Promise<Any> =>
      import(/* @vite-ignore */ path);
    const { invokeAppCommand } = await load('/src/app/commands/appCommands.ts');
    await invokeAppCommand('object.motionTheme');
  });

const state = (page: Page) =>
  page.evaluate(async () => {
    const load = (path: string): Promise<Any> =>
      import(/* @vite-ignore */ path);
    const { projectStore } = await load('/src/lib/state/projectStore.ts');
    const { workspaceStore } = await load('/src/lib/state/workspaceStore.ts');
    const { historyStore } = await load('/src/lib/state/historyStore.ts');
    const id = workspaceStore.getState().activeProjectId;
    return {
      layers: projectStore.getState().projects[id].artboards[0].layers as Any[],
      undo: (historyStore.getState().histories[id]?.past.length ?? 0) as number,
    };
  });

const dialog = (page: Page) => page.getByRole('dialog');

test('tunes a theme, corrects a role and keeps a layer still, in one undo', async ({
  page,
}) => {
  await openStarter(page, 'campaign-kit');
  const { layers } = await state(page);
  await openThemes(page);
  const box = dialog(page);
  await box.getByRole('radio', { name: /^Paper/ }).click();
  await box.getByRole('slider', { name: /^Intensity/ }).fill('50');
  await box.getByText('Roles and still layers').click();
  const list = box.getByRole('listitem');
  const names = await list
    .locator('span[title]')
    .evaluateAll((all) => all.map((el) => el.getAttribute('title')!));
  await list.nth(0).getByRole('checkbox').check();
  await list.nth(1).getByRole('combobox').selectOption('logo');
  // Nothing changes before Apply.
  expect((await state(page)).layers).toEqual(layers);
  await box.getByRole('button', { name: 'Apply' }).click();
  const after = await state(page);
  expect(after.undo).toBe(1);
  const top = [...after.layers].filter((l) => l.visible).reverse();
  expect(top[0]).toMatchObject({ name: names[0], still: true });
  expect(top[0].animation).toBeUndefined();
  expect(top[1]).toMatchObject({ name: names[1], role: 'logo' });
  expect(after.layers.find((l) => l.animation).animation.theme).toMatchObject({
    id: 'paper',
    intensity: 50,
  });

  // The dialog starts from there again.
  await openThemes(page);
  await expect(box.getByRole('radio', { name: /^Paper/ })).toBeChecked();
  await expect(box.getByRole('slider', { name: /^Intensity/ })).toHaveValue(
    '50',
  );
});

test('saves the motion of a design, attaches it to a brand and finds it first', async ({
  page,
}) => {
  await openStarter(page, 'campaign-kit');
  await openThemes(page);
  const box = dialog(page);
  await box.getByRole('radio', { name: /^Neon/ }).click();
  await box.getByRole('button', { name: 'Apply' }).click();
  await openThemes(page);
  await box.getByLabel('Theme name').fill('Night shift');
  await box.getByRole('button', { name: 'Save to library' }).click();
  await expect(box.getByRole('radio', { name: /^Night shift/ })).toBeChecked();
  await box.getByRole('button', { name: 'Cancel' }).click();

  await page.evaluate(async () => {
    const load = (path: string): Promise<Any> =>
      import(/* @vite-ignore */ path);
    const { createBrandProfile } = await load(
      '/src/editor/brand/brandService.ts',
    );
    await createBrandProfile('Bar Lune');
    window.dispatchEvent(new CustomEvent('calqo:open-ai-settings'));
  });
  await dialog(page).getByRole('tab', { name: 'Brand' }).click();
  const [themeId] = await dialog(page)
    .getByLabel(/^Animation theme/)
    .selectOption({ label: 'Night shift' });
  await page.keyboard.press('Escape');

  // Settings updates optimistically. Confirm the write before openStarter
  // navigates away and cancels outstanding IndexedDB transactions.
  await expect.poll(() =>
    page.evaluate(async () => {
      const path = '/src/editor/brand/brandService.ts';
      const { listBrandProfiles } = await import(/* @vite-ignore */ path);
      const profiles = await listBrandProfiles();
      return profiles.find((p: { name: string }) => p.name === 'Bar Lune')
        ?.motionThemeId;
    }),
  ).toBe(themeId);

  await openStarter(page, 'quote-serif');
  await openThemes(page);
  const first = box
    .getByRole('radiogroup', { name: 'Animation' })
    .getByRole('radio')
    .first();
  await expect(first).toHaveAccessibleName(
    /Night shift.*Bar Lune/,
  );
  await expect(first).toBeChecked();
});

test('a preview stops when Reduce Motion turns on, and plays when asked', async ({
  page,
}) => {
  await openStarter(page, 'campaign-kit');
  await openThemes(page);
  const box = dialog(page);
  await box.getByRole('radio', { name: /^Bounce/ }).click();
  const canvas = box.locator('canvas').first();
  const moves = async () => {
    const seen = new Set<string>();
    for (let i = 0; i < 5; i++) {
      seen.add(
        await canvas.evaluate((el) => (el as HTMLCanvasElement).toDataURL()),
      );
      await page.waitForTimeout(150);
    }
    return seen.size > 1;
  };
  await expect.poll(moves).toBe(true);

  // As macOS reports it to the app, while the window is open.
  const system = (on: boolean) =>
    page.evaluate(
      (value) =>
        document.documentElement.toggleAttribute('data-reduce-motion', value),
      on,
    );
  await system(true);
  const play = box.getByRole('button', { name: 'Play once' });
  await expect(play).toBeEnabled();
  expect(await moves()).toBe(false);
  await play.click();
  await expect.poll(moves).toBe(true);
  await system(false);
  await expect(play).toHaveCount(0);

  // The same through the browser.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(play).toBeEnabled();
  expect(await moves()).toBe(false);
});

test('the light sweep brightens the layer and stays inside it', async ({
  page,
}) => {
  await page.goto('/');
  const light = await page.evaluate(async () => {
    const load = (path: string): Promise<Any> =>
      import(/* @vite-ignore */ path);
    const { createDefaultProject } = await load('/src/lib/schema/index.ts');
    const { createOffscreenScene } = await load(
      '/src/editor/rendering/offscreenScene.ts',
    );
    const { createClipFrames } = await load(
      '/src/editor/rendering/clipFrames.ts',
    );
    const { compileClip } = await load('/src/editor/animation/compiler.ts');
    const [artboard] = createDefaultProject('Sweep').artboards;
    Object.assign(artboard, {
      width: 400,
      height: 400,
      background: { type: 'solid', color: '#000000' },
      timing: { duration: 4000 },
      layers: [
        {
          id: 'disc',
          name: 'disc',
          type: 'shape',
          shape: 'ellipse',
          x: 100,
          y: 100,
          w: 200,
          h: 200,
          rotation: 0,
          opacity: 1,
          visible: true,
          locked: false,
          fill: { type: 'solid', color: '#404040' },
          animation: {
            mode: 'preset',
            emphasis: {
              kind: 'shine',
              duration: 4000,
              delay: 0,
              easing: 'linear',
            },
          },
        },
      ],
    });
    const { clip } = compileClip({
      projectId: 'p',
      artboard,
      locale: 'en',
      fps: 30,
    });
    const scene = await createOffscreenScene({ artboard, locale: 'en' });
    const frames = createClipFrames(clip);
    const at = async (time: number, x: number, y: number) => {
      frames.apply(scene, time);
      await scene.render();
      const source = scene.capture().source as HTMLCanvasElement;
      const copy = document.createElement('canvas');
      copy.width = copy.height = 400;
      const context = copy.getContext('2d')!;
      context.drawImage(source, 0, 0);
      return context.getImageData(x, y, 1, 1).data[0];
    };
    return {
      before: await at(0, 200, 200),
      middle: await at(1000, 200, 200),
      // In the band, in the corner of the box that the disc leaves empty.
      corner: await at(1450, 296, 104),
      after: await at(3000, 200, 200),
    };
  });
  expect(light.before).toBe(0x40);
  expect(light.middle).toBeGreaterThan(180);
  expect(light.corner).toBe(0);
  expect(light.after).toBe(0x40);
});
