import { expect, test, type Page } from '@playwright/test';

/**
 * Roadmap 1.2, Phase 5 acceptance: seed a clipped French headline, a missing
 * translation and a low-resolution photo across three formats. Find each from
 * one review screen while offline, fix the sources, run the checks again and
 * see the warnings clear.
 */

const issuesOf = (page: Page, kind: string) =>
  page.getByTestId('review-panel').locator(`[data-testid="review-issue"][data-kind="${kind}"]`);

test('the review screen finds and clears format and language issues offline', async ({ page, context }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Instagram square/i }).click();
  await expect(page.locator('.konvajs-content canvas').first()).toBeVisible();

  const projectId = await page.evaluate(async () => {
    const commands = await import('/src/editor/commands/projectCommands.ts');
    const { projectStore } = await import('/src/lib/state/projectStore.ts');
    const { assetStorage } = await import('/src/lib/adapters/index.ts');
    const project = Object.values(projectStore.getState().projects)[0] as never as { id: string };
    commands.addContentLocale(project.id, 'fr', { copyFrom: 'en' });
    commands.addArtboard(project.id, 'story');
    commands.addArtboard(project.id, 'linkedin-post');

    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 200;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#4F7CAC';
    ctx.fillRect(0, 0, 320, 200);
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/png'));
    const small = await assetStorage.saveAsset(project.id, blob, {
      name: 'photo.png',
      mimeType: 'image/png',
      kind: 'raster',
      width: 320,
      height: 200,
    });

    const base = { rotation: 0, opacity: 1, visible: true, locked: false };
    commands.editProject(project.id, (draft) => {
      draft.assets.push(small as never);
      for (const board of draft.artboards) {
        board.layers = [
          { ...base, id: `photo-${board.id}`, name: 'Photo', type: 'image', assetId: small.id, fit: 'cover', x: 0, y: 200, w: board.width, h: 400 },
          {
            ...base,
            id: `headline-${board.id}`,
            name: 'Headline',
            type: 'text',
            x: 40,
            y: 40,
            w: 420,
            h: 60,
            text: { en: 'Summer sale', fr: 'Les grandes soldes d’été commencent aujourd’hui dans tous nos magasins' },
            style: { fontFamily: 'Inter', fontSize: 40, fontWeight: 700, color: '#111111', align: 'left', lineHeight: 1.2, letterSpacing: 0 },
          },
          {
            ...base,
            id: `subtitle-${board.id}`,
            name: 'Subtitle',
            type: 'text',
            x: 40,
            y: 120,
            w: 420,
            h: 50,
            text: { en: 'This weekend only', fr: '' },
            style: { fontFamily: 'Inter', fontSize: 28, fontWeight: 400, color: '#111111', align: 'left', lineHeight: 1.2, letterSpacing: 0 },
          },
        ] as never;
      }
    });
    return project.id;
  });

  // The app fetches its panels soon after launch. Wait for that to finish.
  await page.evaluate(async () => {
    const { loaders } = await import('/src/app/shell/dialogLoaders.ts');
    await Promise.all(Object.values(loaders).map((load) => load()));
  });
  // Everything below runs on the device.
  await context.setOffline(true);
  // The status bar counts what needs attention.
  await expect(page.getByTestId('review-button')).toContainText(/Review · \d+ issues/);
  await page.getByTestId('review-button').click();
  const panel = page.getByTestId('review-panel');
  await expect(panel).toBeVisible();

  await expect(issuesOf(page, 'textOverflow')).toHaveCount(3);
  await expect(issuesOf(page, 'missingTranslation')).toHaveCount(3);
  await expect(issuesOf(page, 'resolution')).toHaveCount(3);
  await expect(issuesOf(page, 'textOverflow').first()).toContainText('Headline');

  // Jump to a clipped headline: its format, its language and the layer.
  await issuesOf(page, 'textOverflow').nth(1).getByRole('button', { name: 'Show layer' }).click();
  const focus = await page.evaluate(async (id) => {
    const { projectStore } = await import('/src/lib/state/projectStore.ts');
    const { selectionStore } = await import('/src/lib/state/selectionStore.ts');
    const project = projectStore.getState().projects[id] as never as { activeContentLocale: string };
    const selection = selectionStore.getState();
    return { locale: project.activeContentLocale, artboard: selection.activeArtboardId, layers: selection.selectedLayerIds };
  }, projectId);
  expect(focus.locale).toBe('fr');
  expect(focus.layers).toEqual([`headline-${focus.artboard}`]);

  // Fix the sources: shorter French, the missing translation and a sharper photo.
  await page.evaluate(async (id) => {
    const commands = await import('/src/editor/commands/projectCommands.ts');
    const { assetStorage } = await import('/src/lib/adapters/index.ts');
    const { projectStore } = await import('/src/lib/state/projectStore.ts');
    const canvas = document.createElement('canvas');
    canvas.width = 1600;
    canvas.height = 1000;
    canvas.getContext('2d')!.fillRect(0, 0, 1600, 1000);
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/png'));
    const sharp = await assetStorage.saveAsset(id, blob, {
      name: 'photo-large.png',
      mimeType: 'image/png',
      kind: 'raster',
      width: 1600,
      height: 1000,
    });
    const project = projectStore.getState().projects[id] as never as { artboards: { id: string }[] };
    for (const board of project.artboards) {
      commands.updateTextForLocale(id, `headline-${board.id}`, 'fr', 'Soldes d’été');
      commands.updateTextForLocale(id, `subtitle-${board.id}`, 'fr', 'Ce week-end');
    }
    commands.editProject(id, (draft) => {
      draft.assets.push(sharp as never);
      for (const board of draft.artboards)
        for (const layer of board.layers as { type: string; assetId?: string }[])
          if (layer.type === 'image') layer.assetId = sharp.id;
    });
  }, projectId);

  await expect(panel).toContainText('The document changed since the last check');
  await panel.getByRole('button', { name: 'Run again' }).click();
  await expect(issuesOf(page, 'textOverflow')).toHaveCount(0);
  await expect(issuesOf(page, 'missingTranslation')).toHaveCount(0);
  await expect(issuesOf(page, 'resolution')).toHaveCount(0);

  await context.setOffline(false);
});

test('platform guides stay out of exports and overlaps can be marked as intended', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Instagram square/i }).click();
  await expect(page.locator('.konvajs-content canvas').first()).toBeVisible();

  await page.evaluate(async () => {
    const commands = await import('/src/editor/commands/projectCommands.ts');
    const { projectStore } = await import('/src/lib/state/projectStore.ts');
    const project = Object.values(projectStore.getState().projects)[0] as never as { id: string };
    const base = { rotation: 0, opacity: 1, visible: true, locked: false };
    const style = { fontFamily: 'Inter', fontSize: 40, fontWeight: 700, color: '#111111', align: 'left', lineHeight: 1.2, letterSpacing: 0 };
    commands.editProject(project.id, (draft) => {
      draft.artboards[0]!.layers = [
        { ...base, id: 'title', name: 'Title', type: 'text', x: 60, y: 400, w: 600, h: 60, text: { en: 'Overlapping title' }, style },
        { ...base, id: 'badge', name: 'Badge', type: 'text', x: 200, y: 400, w: 300, h: 60, text: { en: 'New' }, style },
      ] as never;
    });
  });

  await page.getByTestId('review-button').click();
  const panel = page.getByTestId('review-panel');
  const collisions = panel.locator('[data-testid="review-issue"][data-kind="collision"]');
  await expect(collisions).toHaveCount(1);
  await collisions.getByRole('button', { name: 'Mark as intended' }).click();
  await expect(collisions).toHaveCount(0);
  await panel.getByRole('button', { name: /1 marked as intended/ }).click();
  await panel.getByRole('button', { name: 'Restore', exact: true }).click();
  await expect(collisions).toHaveCount(1);

  // Instagram guides draw on the editor canvas but never reach the artwork:
  // an export with them on matches one with them off, byte for byte.
  const exportPng = () =>
    page.evaluate(async () => {
      const { projectStore } = await import('/src/lib/state/projectStore.ts');
      const { exportArtboardRaster } = await import('/src/editor/export/rasterExport.ts');
      const project = Object.values(projectStore.getState().projects)[0] as never as {
        artboards: never[];
        activeContentLocale: string;
      };
      const blob = await exportArtboardRaster({
        artboard: project.artboards[0],
        locale: project.activeContentLocale,
        format: 'png',
        pixelRatio: 0.25,
        transparent: false,
      });
      return Array.from(new Uint8Array(await blob.arrayBuffer())).join(',');
    });
  const without = await exportPng();
  await panel.getByRole('radio', { name: 'Platforms' }).click();
  await panel.getByTestId('platform-select').selectOption('auto');
  const onCanvas = await page.evaluate(async () => {
    const { default: Konva } = await import('/node_modules/.vite/deps/konva.js');
    return Konva.stages.some((stage) => stage.find('.platform-overlay').length > 0);
  });
  expect(onCanvas).toBe(true);
  expect(await exportPng()).toBe(without);
});
