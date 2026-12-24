import { expect, test, type Page } from '@playwright/test';

/** Roadmap 1.3, phase 4: large photos and exports stay out of the way. */
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

async function openWithPhoto(page: Page) {
  await page.goto('/');
  await page
    .getByRole('button', { name: /Instagram square/i })
    .first()
    .click();
  await expect(page.locator('.konvajs-content').first()).toBeVisible();
  // 24 megapixels with fine detail, so a reduced copy would show in an export.
  await page.evaluate(async () => {
    const load = (path: string): Promise<Any> => import(/* @vite-ignore */ path);
    const canvas = new OffscreenCanvas(6000, 4000);
    const context = canvas.getContext('2d')!;
    const colors = context.createLinearGradient(0, 0, 6000, 4000);
    colors.addColorStop(0, '#d9480f');
    colors.addColorStop(1, '#1864ab');
    context.fillStyle = colors;
    context.fillRect(0, 0, 6000, 4000);
    context.fillStyle = '#fff';
    for (let x = 0; x < 6000; x += 6) context.fillRect(x, 0, 2, 4000);
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
    const { pasteIntoProject } = await load('/src/app/commands/appCommands.ts');
    await pasteIntoProject({
      image: new File([blob], 'photo.jpg', { type: 'image/jpeg' }),
      svg: null,
      html: null,
      text: null,
    });
    const { projectStore } = await load('/src/lib/state/projectStore.ts');
    const { workspaceStore } = await load('/src/lib/state/workspaceStore.ts');
    const commands = await load('/src/editor/commands/projectCommands.ts');
    const id = workspaceStore.getState().activeProjectId;
    const [layer] = projectStore.getState().projects[id].artboards[0].layers;
    commands.updateLayerInActiveArtboard(id, layer.id, { x: 0, y: 0, w: 1080, h: 720 });
  });
}

const canvasPhoto = (page: Page) =>
  page.evaluate(async () => {
    const load = (path: string): Promise<Any> => import(/* @vite-ignore */ path);
    const usage = (await load('/src/editor/canvas/imagePreviews.ts')).previewCacheUsage();
    return usage as { total: number; used: number; count: number };
  });

const exportHash = (page: Page) =>
  page.evaluate(async () => {
    const load = (path: string): Promise<Any> => import(/* @vite-ignore */ path);
    const { exportArtboardRaster } = await load('/src/editor/export/rasterExport.ts');
    const { projectStore } = await load('/src/lib/state/projectStore.ts');
    const { workspaceStore } = await load('/src/lib/state/workspaceStore.ts');
    const project =
      projectStore.getState().projects[workspaceStore.getState().activeProjectId];
    const blob = await exportArtboardRaster({
      artboard: project.artboards[0],
      locale: project.activeContentLocale,
      format: 'png',
      pixelRatio: 2,
      transparent: false,
    });
    const hash = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
    return [...new Uint8Array(hash)].join();
  });

test('shows a reduced photo, exports the original and frees it on close', async ({ page }) => {
  await openWithPhoto(page);
  // The photo is 91 MB decoded. The canvas holds a fraction of it.
  await expect
    .poll(async () => (await canvasPhoto(page)).used, { timeout: 15_000 })
    .toBe(1500 * 1000 * 4);
  const before = await exportHash(page);
  await page.evaluate(async () => {
    const load = (path: string): Promise<Any> => import(/* @vite-ignore */ path);
    (await load('/src/editor/canvas/imagePreviews.ts')).releaseUnusedPreviews();
  });
  expect(await exportHash(page)).toBe(before);

  // Zooming in loads the detail.
  await page.evaluate(async () => {
    const load = (path: string): Promise<Any> => import(/* @vite-ignore */ path);
    (await load('/src/lib/state/uiStore.ts')).useUiStore.getState().setZoom(4);
  });
  await expect
    .poll(async () => (await canvasPhoto(page)).used, { timeout: 15_000 })
    .toBeGreaterThan(24_000_000);
  expect(await exportHash(page)).toBe(before);

  await page.evaluate(async () => {
    const load = (path: string): Promise<Any> => import(/* @vite-ignore */ path);
    const { closeProject } = await load('/src/editor/commands/projectCommands.ts');
    const { workspaceStore } = await load('/src/lib/state/workspaceStore.ts');
    await closeProject(workspaceStore.getState().activeProjectId);
  });
  // Only the thumbnail of the start page is left.
  await expect
    .poll(async () => (await canvasPhoto(page)).total)
    .toBeLessThan(200_000);
});

test('combines detailed outlines without blocking the page', async ({ page }) => {
  await page.goto('/');
  const { longest, nodes, ms } = await page.evaluate(async () => {
    const load = (path: string): Promise<Any> => import(/* @vite-ignore */ path);
    const { operate } = await load('/src/editor/paths/operations.ts');
    const gear = (id: string, x: number) => ({
      id, name: id, type: 'shape', shape: 'path', x, y: 0, w: 1000, h: 1000,
      rotation: 0, opacity: 1, visible: true, locked: false,
      fill: { type: 'solid', color: '#000000' },
      pathSegments: Array.from({ length: 800 }, (_, i) => {
        const angle = (i / 800) * Math.PI * 2;
        const r = i % 2 ? 0.38 : 0.5;
        return { x: 0.5 + r * Math.cos(angle), y: 0.5 + r * Math.sin(angle), close: i === 799 };
      }),
    });
    await operate([gear('a', 0), gear('b', 90)], 'union', 'en'); // warm up
    let last = performance.now(),
      longest = 0,
      running = true;
    const tick = () => {
      const now = performance.now();
      longest = Math.max(longest, now - last);
      last = now;
      if (running) setTimeout(tick, 0);
    };
    tick();
    const start = performance.now();
    const result = await operate([gear('a', 0), gear('b', 120)], 'union', 'en');
    running = false;
    return { longest, nodes: result.nodes.length, ms: performance.now() - start };
  });
  expect(nodes).toBeGreaterThan(400);
  expect(longest).toBeLessThan(Math.max(80, ms / 3));
});

test('exports every board and locale as one ZIP, and cancels between files', async ({ page }) => {
  await page.goto('/');
  await page
    .getByRole('button', { name: /Instagram square/i })
    .first()
    .click();
  await page.evaluate(async () => {
    const load = (path: string): Promise<Any> => import(/* @vite-ignore */ path);
    const { projectStore } = await load('/src/lib/state/projectStore.ts');
    const { workspaceStore } = await load('/src/lib/state/workspaceStore.ts');
    const id = workspaceStore.getState().activeProjectId;
    const project = structuredClone(projectStore.getState().projects[id]);
    const [board] = project.artboards;
    project.artboards = Array.from({ length: 12 }, (_, i) => ({
      ...board,
      id: `board-${i}`,
      name: `Board ${i + 1}`,
    }));
    projectStore.getState().upsertProject(project);
  });
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('All (12)').click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('button', { name: 'Export', exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.zip$/);
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  const zip = Buffer.concat(chunks);
  expect(zip.readUInt16LE(zip.length - 12)).toBe(12);

  await dialog.getByRole('button', { name: 'Export', exact: true }).click();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog.getByText('Export cancelled.')).toBeVisible();
});

test('removes a background off the main thread, with the same pixels', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const load = (path: string): Promise<Any> => import(/* @vite-ignore */ path);
    const raster = await load('/src/editor/images/raster/index.ts');
    const { blobToImageData } = await load('/src/editor/images/raster/rasterCodec.ts');
    const canvas = new OffscreenCanvas(1600, 1200);
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#fdfdfd';
    context.fillRect(0, 0, 1600, 1200);
    context.fillStyle = '#c2255c';
    context.arc(800, 600, 400, 0, 7);
    context.fill();
    const source = await canvas.convertToBlob();
    const ops = raster.colorKeyOpsFromPasses([
      { id: 'a', color: '#ffffff', tolerance: 10, softness: 20, mode: 'connected' },
    ]);
    const failures: string[] = [];
    const warn = console.warn;
    console.warn = (...args) => failures.push(args.join(' '));
    const baked = await raster.bakeRasterEdits(source, ops);
    console.warn = warn;
    const pixels = (await blobToImageData(baked.blob)).data;
    const expected = (await raster.applyRasterEdits(await blobToImageData(source), ops)).data;
    let wrong = 0;
    for (let i = 3; i < pixels.length; i += 4)
      if (pixels[i] !== expected[i]) wrong++;
    return { failures, wrong, corner: pixels[3], width: baked.width };
  });
  expect(result).toEqual({ failures: [], wrong: 0, corner: 0, width: 1600 });
});
