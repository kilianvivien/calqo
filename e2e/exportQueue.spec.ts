import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import type { CalqoProject } from '../src/lib/schema';

/**
 * Roadmap 1.4, slice 7: animated images play back what was drawn, a queue of
 * boards, languages and formats goes on after the page closes in the middle, and
 * a phone animates and exports.
 */

test.beforeEach(({ page }) =>
  page.addInitScript(() => localStorage.setItem('calqo-welcome-seen', '1')),
);

/** Three animated boards in two languages, open in Animate mode. */
const addProject = (page: Page, duration: number) =>
  page.evaluate(async (ms) => {
    const load = (path: string) => import('/src/' + path + '.ts');
    const { createDefaultProject } = await load('lib/schema/index');
    const { adoptProject } = await load('editor/commands/projectCommands');
    const { selectionStore } = await load('lib/state/selectionStore');
    const { workspaceStore } = await load('lib/state/workspaceStore');
    const base = { rotation: 0, opacity: 1, visible: true, locked: false };
    const project = createDefaultProject({ name: 'Queue' });
    project.contentLocales = ['en', 'fr'];
    project.activeContentLocale = 'en';
    project.clipSettings = { fps: 24 };
    project.artboards = ['Square', 'Story', 'Wide'].map((name, i) => {
      const [width, height] = [[480, 480], [360, 640], [640, 360]][i];
      return {
        ...project.artboards[0],
        id: `board-${i}`,
        name,
        width,
        height,
        background: {
          type: 'linear',
          angle: 45,
          stops: [
            { offset: 0, color: '#ff7a59' },
            { offset: 1, color: '#2b59ff' },
          ],
        },
        timing: { duration: ms },
        layers: [
          {
            ...base, id: `title-${i}`, name: 'Title', type: 'text',
            x: 30, y: height / 2 - 50, w: width - 60, h: 100,
            text: { en: 'Summer sale', fr: 'Soldes d’été' },
            style: { fontFamily: 'Arial', fontSize: 44, fontWeight: 700, color: '#ffffff', align: 'center', lineHeight: 1.2, letterSpacing: 0 },
            animation: { mode: 'preset', enter: { kind: 'slide', duration: 600, delay: 100, direction: 'up' } },
          },
        ],
      };
    });
    await adoptProject(project);
    workspaceStore.getState().setMode(project.id, 'animate');
    selectionStore.getState().setActiveArtboard('board-0');
    return project.id;
  }, duration);

test('animated images show the frames that were drawn', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/');
  await addProject(page, 1000);
  const results = await page.evaluate(async () => {
    const load = (path: string) => import('/src/' + path + '.ts');
    const { exportAnimatedImage } = await load('editor/export/animatedImageExport');
    const { projectStore } = await load('lib/state/projectStore');
    const projects: { name: string }[] = Object.values(projectStore.getState().projects);
    const project = projects.find(({ name }) => name === 'Queue') as CalqoProject;
    const run = async (format: string, transparent: boolean) => {
      // Keep the pixels that went in.
      const drawn: Uint8ClampedArray[] = [];
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
      const { blob, width, height } = await exportAnimatedImage({
        project,
        artboard: project.artboards[0],
        locale: 'en',
        format,
        transparent,
        sampleFrame(source: CanvasImageSource, w: number, h: number) {
          if (canvas.width !== w) [canvas.width, canvas.height] = [w, h];
          ctx.clearRect(0, 0, w, h);
          ctx.drawImage(source, 0, 0, w, h);
          const { data } = ctx.getImageData(0, 0, w, h);
          drawn.push(data);
          return data;
        },
      });
      const decoder = new ImageDecoder({
        data: await blob.arrayBuffer(),
        type: format === 'apng' ? 'image/png' : blob.type,
        preferAnimation: true,
      });
      await decoder.tracks.ready;
      await decoder.completed;
      const frames = decoder.tracks.selectedTrack!.frameCount;
      let ms = 0;
      let worst = 0;
      let clear = 0;
      for (let i = 0; i < frames; i++) {
        const { image } = await decoder.decode({ frameIndex: i });
        ms += image.duration! / 1000;
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(image, 0, 0);
        image.close();
        const { data } = ctx.getImageData(0, 0, width, height);
        let sum = 0;
        for (let p = 0; p < data.length; p += 4) {
          // Colors count as much as they are seen.
          const [a, b] = [data[p + 3] / 255, drawn[i][p + 3] / 255];
          for (let c = 0; c < 3; c++)
            sum += Math.abs(data[p + c] * a - drawn[i][p + c] * b);
          sum += Math.abs(data[p + 3] - drawn[i][p + 3]);
        }
        worst = Math.max(worst, sum / (width * height * 4));
        if (!data[3]) clear++;
      }
      return { size: blob.size, frames, drawn: drawn.length, ms: Math.round(ms), worst, clear };
    };
    return {
      gif: await run('gif', true),
      webp: await run('webp', false),
      webpClear: await run('webp', true),
      apng: await run('apng', false),
      apngClear: await run('apng', true),
    };
  });
  for (const [name, result] of Object.entries(results)) {
    expect(result.frames, name).toBe(result.drawn);
    expect(Math.abs(result.ms - 1000), name).toBeLessThanOrEqual(12);
    expect(result.clear > 0, name).toBe(name.endsWith('Clear'));
  }
  expect(results.gif.worst).toBeLessThan(4);
  expect(results.webp.worst).toBeLessThan(3);
  expect(results.webpClear.worst).toBeLessThan(3);
  expect(results.apng.worst).toBe(0);
  expect(results.apngClear.worst).toBeLessThan(0.05);
});

for (const language of ['en', 'fr']) {
  const say = (en: string, fr: string) => (language === 'en' ? en : fr);
  test(`a queue goes on after the page closes: ${language}`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.addInitScript(
      (lng) => localStorage.setItem('calqo-language', lng),
      language,
    );
    await page.goto('/');
    await addProject(page, 1500);
    await page.keyboard.press('Control+e');
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'GIF', exact: true }).click();
    await dialog.getByRole('button', { name: 'WebP', exact: true }).click();
    // This Chromium may have no H.264 encoder, so leave the video out.
    const mp4 = dialog.getByRole('button', { name: 'MP4', exact: true });
    if ((await mp4.getAttribute('aria-pressed')) === 'true') await mp4.click();
    await dialog
      .getByRole('radio', { name: say('All animated (3)', 'Tous les animés (3)') })
      .click();
    await dialog.getByRole('radio', { name: say('All (2)', 'Toutes (2)') }).click();
    await dialog
      .getByRole('button', { name: say('Export 12 files', 'Exporter 12 fichiers') })
      .click();

    const save = page.getByRole('button', {
      name: say('Save queue', 'Enregistrer queue'),
    });
    await expect(page.getByRole('progressbar')).toBeVisible();
    await expect.poll(() => save.count()).toBeGreaterThan(1);
    const before = await save.count();
    expect(before).toBeLessThan(12);

    // The page goes away in the middle of a file.
    await page.reload();
    await page
      .getByRole('button', { name: say('Resume', 'Reprendre') })
      .click();
    await page.getByRole('button', { name: say('Show', 'Afficher'), exact: true }).click();
    // What was finished shows at once, before the rest is drawn.
    await expect(page.getByRole('listitem').filter({ has: save }).nth(before - 1)).toBeVisible();
    await expect(save).toHaveCount(12, { timeout: 60_000 });

    const first = page.getByRole('listitem').filter({ has: save }).first();
    await expect(first).toContainText(/480 × 480 · .*\d\s(kB|MB|ko|Mo)/u);
    const [one] = await Promise.all([
      page.waitForEvent('download'),
      save.first().click(),
    ]);
    expect(one.suggestedFilename()).toBe('queue-square-en.gif');
    expect(readFileSync(await one.path()).subarray(0, 6).toString()).toBe('GIF89a');
    await expect(first).toContainText(say('Saved', 'Enregistré'));

    const [zip] = await Promise.all([
      page.waitForEvent('download'),
      page
        .getByRole('button', { name: say('Save all (12)', 'Tout enregistrer (12)') })
        .click(),
    ]);
    const names = readFileSync(await zip.path()).toString('latin1');
    for (const name of ['en/queue-story-en.webp', 'fr/queue-wide-fr.gif'])
      expect(names).toContain(name);
    await page.getByRole('button', { name: say('Clear all', 'Tout effacer'), exact: true }).click();
    await expect(save).toHaveCount(0);
  });
}

test('a phone animates a layer and exports it', async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await addProject(page, 1000);
  await page.reload();
  await page.getByRole('button', { name: /Queue/ }).first().click();
  // Select the title at rest, before its entrance takes it off the board.
  await page.locator('.konvajs-content').first().click();
  await expect(page.getByRole('button', { name: 'Text', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Animate' }).click();
  const time = page.getByText(/^\d\.\d \/ 1\.0$/);
  await expect(time).toHaveText('0.0 / 1.0');
  await page.getByRole('button', { name: 'Play' }).click();
  await expect(time).not.toHaveText('0.0 / 1.0');

  // A moving title can be outside the board. The layer list freezes the
  // preview and still lets the user choose the title at that instant.
  await page.getByRole('button', { name: 'Layers', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Title' }).click();
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Effects' }).click();
  const enter = page.getByRole('radiogroup', { name: 'Enter' });
  await enter.getByRole('radio', { name: 'Fade' }).click();
  await expect(enter.getByRole('radio', { name: 'Fade' })).toBeChecked();
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('button', { name: 'GIF', exact: true }).click();
  const mp4 = sheet.getByRole('button', { name: 'MP4', exact: true });
  if ((await mp4.getAttribute('aria-pressed')) === 'true') await mp4.click();
  await sheet.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Save queue-square.gif' }),
  ).toBeVisible({ timeout: 30_000 });
});
